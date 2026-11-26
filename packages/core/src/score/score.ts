import type { MergeResult, Result, TestStats, Verdict } from "../model/types";

export interface ScoreWeights {
  flip: number;
  fail: number;
  retryPass: number;
  recency: number;
}

export interface ScoreOptions {
  weights?: Partial<ScoreWeights>;
  /** Fewest non-skipped runs a test needs before it can be judged (FR-5: 3). */
  minRuns?: number;
}

export const DEFAULT_WEIGHTS: Readonly<ScoreWeights> = {
  flip: 0.45,
  fail: 0.25,
  retryPass: 0.2,
  recency: 0.1,
};
export const DEFAULT_MIN_RUNS = 3;
/** Recency looks at this many of the latest non-skipped runs. */
export const RECENCY_WINDOW = 5;

/** One non-skipped run of one test, in run order. */
export interface Observation {
  failed: boolean;
  passedOnRetry: boolean;
  commit?: string;
  durationMs?: number;
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** Tent function: 0 at 0% and 100% failures, 1 at 50%. Always-failing is not flaky. */
export function failRatePrime(failRate: number): number {
  return 2 * Math.min(failRate, 1 - failRate);
}

/** A known commit with a pass (retry-pass included) and a fail. Unknown commits never count. */
function hasSameCommitPassAndFail(series: Observation[]): boolean {
  const seen = new Map<string, { pass: boolean; fail: boolean }>();
  for (const o of series) {
    if (o.commit === undefined) continue;
    const entry = seen.get(o.commit) ?? { pass: false, fail: false };
    if (o.failed) entry.fail = true;
    else entry.pass = true;
    seen.set(o.commit, entry);
  }
  return [...seen.values()].some((e) => e.pass && e.fail);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] as number)
    : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

/** Population standard deviation / mean. Needs two durations and a mean above zero. */
function variation(values: number[]): number | undefined {
  if (values.length < 2) return undefined;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  if (mean <= 0) return undefined;
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance) / mean;
}

/** Stats for one test from its non-skipped results in run order. Pure. */
export function scoreSeries(
  testId: string,
  series: Observation[],
  options: ScoreOptions = {},
): TestStats {
  const weights = { ...DEFAULT_WEIGHTS, ...options.weights };
  const minRuns = options.minRuns ?? DEFAULT_MIN_RUNS;
  const runs = series.length;
  const fails = series.filter((o) => o.failed).length;
  const retriesPassed = series.filter((o) => o.passedOnRetry).length;
  const flipsAt = series.map((o, i) => i > 0 && o.failed !== (series[i - 1] as Observation).failed);
  const flips = flipsAt.filter(Boolean).length;

  // Only a known commit with both outcomes may claim "same commit" (FR-4). A retry-pass is its own
  // verdict: real evidence even with few runs, but it names no commit.
  const sameCommitFlake = hasSameCommitPassAndFail(series);

  let verdict: Verdict;
  if (sameCommitFlake) verdict = "flaky-same-commit";
  else if (retriesPassed > 0) verdict = "flaky-retry";
  else if (runs === 0 || runs < minRuns) verdict = "insufficient";
  else if (fails === runs) verdict = "consistently-failing";
  else if (flips > 0) verdict = "flipped";
  else verdict = "stable";

  let score = 0;
  if (verdict !== "insufficient") {
    const windowStart = Math.max(0, runs - RECENCY_WINDOW);
    const recent = series.slice(windowStart);
    const unstableRecent = recent.filter(
      (o, i) => o.passedOnRetry || flipsAt[windowStart + i] === true,
    ).length;
    const parts =
      weights.flip * (runs > 1 ? flips / (runs - 1) : 0) +
      weights.fail * failRatePrime(fails / runs) +
      weights.retryPass * (retriesPassed / runs) +
      weights.recency * (unstableRecent / recent.length);
    score = Math.round(100 * clamp01(parts));
  }

  const durations = series.flatMap((o) => (o.durationMs === undefined ? [] : [o.durationMs]));
  const cv = variation(durations);
  return {
    testId,
    runs,
    fails,
    flips,
    retriesPassed,
    sameCommitFlake,
    score,
    verdict,
    ...(durations.length === 0 ? {} : { medianMs: median(durations) }),
    ...(cv === undefined ? {} : { cv }),
  };
}

/** Strongest evidence first. */
const VERDICT_RANK: Record<Verdict, number> = {
  "flaky-same-commit": 0,
  "flaky-retry": 1,
  flipped: 2,
  "consistently-failing": 3,
  stable: 4,
  insufficient: 5,
};

/**
 * One TestStats per TestCase, sorted by verdict strength, then score (high first), then id.
 * Pure and deterministic.
 */
export function scoreTests(merge: MergeResult, options: ScoreOptions = {}): TestStats[] {
  const runIndex = new Map(merge.runs.map((run, i) => [run.id, i]));
  const commitOf = new Map(merge.runs.map((run) => [run.id, run.commit]));
  const byTest = new Map<string, Result[]>();
  for (const result of merge.results) {
    // A result of a run that is not in `runs` has no place in the order: ignore it.
    if (result.status === "skipped" || !runIndex.has(result.runId)) continue;
    const list = byTest.get(result.testId);
    if (list === undefined) byTest.set(result.testId, [result]);
    else list.push(result);
  }
  const stats = merge.tests.map((test) => {
    const results = [...(byTest.get(test.id) ?? [])].sort(
      (a, b) => (runIndex.get(a.runId) as number) - (runIndex.get(b.runId) as number),
    );
    const series = results.map((r): Observation => {
      const commit = commitOf.get(r.runId);
      return {
        failed: r.status === "failed" || r.status === "error",
        passedOnRetry: r.passedOnRetry && r.status === "passed",
        ...(commit === undefined ? {} : { commit }),
        ...(r.durationMs === undefined ? {} : { durationMs: r.durationMs }),
      };
    });
    return scoreSeries(test.id, series, options);
  });
  return stats.sort(
    (a, b) =>
      VERDICT_RANK[a.verdict] - VERDICT_RANK[b.verdict] ||
      b.score - a.score ||
      (a.testId < b.testId ? -1 : 1),
  );
}
