import { identifyReport } from "../identity";
import type {
  AdaptedReport,
  IdentifiedCase,
  MergeResult,
  Result,
  Run,
  RunMeta,
  Status,
  TestCase,
} from "../model/types";
import { normalizeTimestamp } from "./meta";

export interface RunInput {
  meta: RunMeta & { label: string };
  files: AdaptedReport[];
}

export interface MergeOptions {
  projectId?: string;
}

/** Worst first. When one run holds the same test twice, the worst copy is the run's result. */
const SEVERITY: Record<Status, number> = { error: 3, failed: 2, passed: 1, skipped: 0 };

export const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** "run2" before "run10": digit runs compare as numbers. */
function compareNatural(a: string, b: string): number {
  const left = a.match(/\d+|\D+/g) ?? [];
  const right = b.match(/\d+|\D+/g) ?? [];
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const x = left[i] as string;
    const y = right[i] as string;
    if (x === y) continue;
    if (/^\d/.test(x) && /^\d/.test(y)) {
      const diff = Number(x) - Number(y);
      if (diff !== 0) return diff;
    }
    return compareText(x, y);
  }
  return left.length - right.length;
}

/**
 * Run order: runs with a start time first, oldest first; then label (natural order, so run2 comes
 * before run10); runs without a start time come last, ordered by label. The sort is stable, so
 * identical labels keep input order.
 */
export function compareRuns(a: Run, b: Run): number {
  if (a.startedAt !== undefined && b.startedAt !== undefined) {
    const diff = Date.parse(a.startedAt) - Date.parse(b.startedAt);
    if (diff !== 0) return diff;
  } else if (a.startedAt !== undefined) {
    return -1;
  } else if (b.startedAt !== undefined) {
    return 1;
  }
  return compareNatural(a.label, b.label);
}

/** FNV-1a, 32 bit: tiny, deterministic, enough to tell runs apart (collisions get a suffix). */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/**
 * Run ids are `run-<hash>` of the run's own metadata (label, start, commit, branch, source,
 * producer), so adding or reordering other runs never changes an id. Runs with identical metadata
 * get `-2`, `-3` in input order. `meta.id` wins when given.
 */
function assignRunIds(inputs: RunInput[], projectId: string): Run[] {
  const taken = new Set<string>();
  return inputs.map(({ meta }) => {
    // Hash the normalized instant, so one moment written two ways gives one id.
    const startedAt = meta.startedAt === undefined ? undefined : normalizeTimestamp(meta.startedAt);
    const base =
      meta.id ??
      `run-${hash(
        [meta.label, startedAt, meta.commit, meta.branch, meta.source, meta.producer].join(
          "\u0000",
        ),
      )}`;
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
    taken.add(id);
    return {
      id,
      projectId,
      label: meta.label,
      source: meta.source ?? "file",
      ...(startedAt === undefined ? {} : { startedAt }),
      ...(meta.commit === undefined ? {} : { commit: meta.commit }),
      ...(meta.branch === undefined ? {} : { branch: meta.branch }),
      ...(meta.producer === undefined ? {} : { producer: meta.producer }),
      ...(meta.ciRunUrl === undefined ? {} : { ciRunUrl: meta.ciRunUrl }),
    };
  });
}

function resultOf(runId: string, c: IdentifiedCase): Result {
  const primaryMessage = c.failure?.message;
  return {
    runId,
    testId: c.identity.id,
    status: c.status,
    ...(c.durationMs === undefined ? {} : { durationMs: c.durationMs }),
    attempts: c.attempts.map((a) => ({
      status: a.status,
      ...(a.message === undefined ? {} : { message: a.message }),
      ...(a.stack === undefined ? {} : { stack: a.stack }),
    })),
    passedOnRetry: c.passedOnRetry,
    ...(primaryMessage === undefined ? {} : { message: primaryMessage }),
  };
}

/**
 * The same test twice in one run (shards, a re-uploaded file): one Result.
 * - status, duration and message come from the worst copy (error, then failed, then passed, then
 *   skipped; the earlier copy wins a tie), so a failure is never hidden by a pass elsewhere;
 * - attempts are all copies' attempts, in file order. They are NOT a retry sequence across copies,
 *   so FR-5 scoring must use status + passedOnRetry per run, never count flips inside attempts;
 * - passedOnRetry is true only when the final status is passed and some copy passed on retry.
 */
function combine(first: Result, second: Result): Result {
  const worst = SEVERITY[second.status] > SEVERITY[first.status] ? second : first;
  const attempts = [...first.attempts, ...second.attempts];
  const passedOnRetry = worst.status === "passed" && (first.passedOnRetry || second.passedOnRetry);
  return { ...worst, attempts, passedOnRetry };
}

/**
 * Merge the runs of one project: one TestCase per test id, one Result per (run, test).
 * Pure and deterministic: no clock, no randomness. Output order: runs by `compareRuns`, tests by
 * id, results by run then test id. TestCase fields (name, suite, file, family, producer) come from
 * the first run in run order that has the test.
 */
export function mergeRuns(inputs: RunInput[], options: MergeOptions = {}): MergeResult {
  const projectId = options.projectId ?? "local";
  const withRun = assignRunIds(inputs, projectId).map((run, index) => ({
    run,
    files: inputs[index]?.files ?? [],
  }));
  withRun.sort((a, b) => compareRuns(a.run, b.run));

  const tests = new Map<string, TestCase>();
  const results: Result[] = [];
  for (const { run, files } of withRun) {
    const inRun = new Map<string, Result>();
    for (const file of files) {
      for (const c of identifyReport(file)) {
        const { id, family, suite, name, file: path, producer } = c.identity;
        if (!tests.has(id)) {
          tests.set(id, {
            id,
            suite,
            name,
            producer,
            ...(family === undefined ? {} : { family }),
            ...(path === undefined ? {} : { file: path }),
          });
        }
        const result = resultOf(run.id, c);
        const earlier = inRun.get(id);
        inRun.set(id, earlier === undefined ? result : combine(earlier, result));
      }
    }
    results.push(...[...inRun.values()].sort((a, b) => compareText(a.testId, b.testId)));
  }
  return {
    runs: withRun.map(({ run }) => run),
    tests: [...tests.values()].sort((a, b) => compareText(a.id, b.id)),
    results,
  };
}
