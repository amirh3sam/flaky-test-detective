import type {
  Cluster,
  ClusterKind,
  MergeResult,
  Producer,
  Result,
  ResultAttempt,
} from "../model/types";
import { errorKind } from "./kind";
import { failureExample, failureFingerprint } from "./signature";

export const NO_MESSAGE_SIGNATURE = "(no message)";
const NO_MESSAGE_EXAMPLE = "(the report holds no error message for this failure)";

export const resultKey = (runId: string, testId: string): string => `${runId}\u0000${testId}`;

export interface ClusterReport {
  clusters: Cluster[];
  /**
   * `resultKey(runId, testId)` -> signature of the failure that explains the result: the first
   * observation only. A retry-pass whose attempts failed in several ways keeps the first signature
   * here but counts once in each of those clusters.
   */
  signatures: Map<string, string>;
}

interface Observation {
  signature: string;
  example: string;
  kind: ClusterKind;
  recovered: boolean;
}

const isFailed = (status: ResultAttempt["status"]) => status === "failed" || status === "error";

function observe(
  message: string | undefined,
  stack: string | undefined,
  producer: Producer | undefined,
  recovered: boolean,
): Observation | undefined {
  const fingerprint = failureFingerprint(message, stack, producer);
  if (fingerprint === undefined) {
    // A silent retry attempt is not worth a bucket; a failed result nobody explained is.
    if (recovered) return undefined;
    return {
      signature: NO_MESSAGE_SIGNATURE,
      example: NO_MESSAGE_EXAMPLE,
      kind: "other",
      recovered,
    };
  }
  return {
    signature: fingerprint.signature,
    example: failureExample(message, stack),
    kind: errorKind(fingerprint.kindText),
    recovered,
  };
}

/**
 * Failed result: one observation, the primary failure (the result message plus the stack of the first
 * failed attempt that has one), so retries that repeat the error do not split a cluster.
 * Passed on retry: one observation per distinct failed attempt, marked recovered.
 */
function observationsOf(result: Result, producer: Producer | undefined): Observation[] {
  const failed = result.attempts.filter((attempt) => isFailed(attempt.status));
  if (isFailed(result.status)) {
    const chosen =
      failed.find((attempt) => attempt.stack) ?? failed.find((attempt) => attempt.message);
    const message = result.message || chosen?.message;
    const found = observe(message, chosen?.stack, producer, false);
    return found === undefined ? [] : [found];
  }
  if (result.status !== "passed" || !result.passedOnRetry) return [];
  const seen = new Set<string>();
  const out: Observation[] = [];
  for (const attempt of failed) {
    const found = observe(attempt.message, attempt.stack, producer, true);
    if (found === undefined || seen.has(found.signature)) continue;
    seen.add(found.signature);
    out.push(found);
  }
  return out;
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Groups failures by error signature (FR-6). Counts failed/error results (primary failure) plus the
 * failed attempts of results that passed on retry; a (run, test) counts once per distinct signature.
 */
export function clusterFailures(merge: MergeResult): ClusterReport {
  const producers = new Map(merge.tests.map((test) => [test.id, test.producer]));
  const byKey = new Map<
    string,
    { example: string; kind: ClusterKind; tests: Set<string>; members: Cluster["members"] }
  >();
  const signatures = new Map<string, string>();

  for (const result of merge.results) {
    const found = observationsOf(result, producers.get(result.testId));
    const first = found[0];
    if (first === undefined) continue;
    signatures.set(resultKey(result.runId, result.testId), first.signature);
    for (const item of found) {
      let entry = byKey.get(item.signature);
      if (entry === undefined) {
        entry = { example: item.example, kind: item.kind, tests: new Set(), members: [] };
        byKey.set(item.signature, entry);
      }
      entry.tests.add(result.testId);
      entry.members.push({ runId: result.runId, testId: result.testId, recovered: item.recovered });
    }
  }

  const clusters: Cluster[] = [...byKey.entries()].map(([signature, entry]) => ({
    signature,
    example: entry.example,
    kind: entry.kind,
    testIds: [...entry.tests].sort(),
    resultCount: entry.members.length,
    members: entry.members,
  }));
  clusters.sort((a, b) => b.resultCount - a.resultCount || compareText(a.signature, b.signature));
  return { clusters, signatures };
}

/** Copy of the merge with `Result.signature` filled in; the input is not changed. */
export function withSignatures(merge: MergeResult): MergeResult {
  const { signatures } = clusterFailures(merge);
  return {
    ...merge,
    results: merge.results.map((result) => {
      const signature = signatures.get(resultKey(result.runId, result.testId));
      return signature === undefined ? result : { ...result, signature };
    }),
  };
}
