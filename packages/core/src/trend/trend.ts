import type { MergeResult, Result } from "../model/types";
import { DEFAULT_MIN_RUNS, type ScoreOptions } from "../score";

/** What happened in one run, in run order. Derived on demand, never stored. */
export interface TrendPoint {
  runId: string;
  label: string;
  startedAt?: string;
  /** Tests with a non-skipped result in this run. */
  tests: number;
  failed: number;
  skipped: number;
  /** Share of the run's tests that passed (0 to 1). Absent when no test ran. */
  passRate?: number;
  /** Tests whose result differs from their own previous non-skipped run. The first sighting is no flip. */
  flips: number;
  /** Tests that passed in this run only after a retry. */
  retryPasses: number;
  /** Tests that have a flaky verdict when only the runs up to and including this one are scored. */
  flakySoFar: number;
}

export type TrendOptions = Pick<ScoreOptions, "minRuns">;

interface TestState {
  runs: number;
  flips: number;
  retries: number;
  lastFailed: boolean;
  /** Known commits seen so far: bit 1 = a pass, bit 2 = a fail. */
  commits?: Map<string, number>;
  sameCommit: boolean;
  flaky: boolean;
}

const PASS = 1;
const FAIL = 2;

/**
 * One point per run in `merge.runs` order. `flakySoFar` follows the Flaky tab's rules
 * (`scoreTests`: flaky-same-commit, flaky-retry or flipped) on the prefix of runs, but keeps one small
 * state per test instead of scoring every prefix again, so it is one pass over the results.
 * Because every signal only ever adds up, a test that is flaky stays flaky: the series never falls.
 * Skipped results are no signal; results of runs outside `runs` are ignored. Pure and deterministic.
 */
export function trendSeries(merge: MergeResult, options: TrendOptions = {}): TrendPoint[] {
  const minRuns = options.minRuns ?? DEFAULT_MIN_RUNS;
  const runIndex = new Map(merge.runs.map((run, i) => [run.id, i]));
  const known = new Set(merge.tests.map((test) => test.id));
  const buckets: Result[][] = merge.runs.map(() => []);
  for (const result of merge.results) {
    const at = runIndex.get(result.runId);
    // Like scoreTests: a result of a run or test that is not in the merge has no place in the series.
    if (at !== undefined && known.has(result.testId)) (buckets[at] as Result[]).push(result);
  }

  const states = new Map<string, TestState>();
  let flakySoFar = 0;
  return merge.runs.map((run, index): TrendPoint => {
    let tests = 0;
    let failed = 0;
    let skipped = 0;
    let flips = 0;
    let retryPasses = 0;
    for (const result of buckets[index] as Result[]) {
      if (result.status === "skipped") {
        skipped++;
        continue;
      }
      const fail = result.status === "failed" || result.status === "error";
      const retried = result.passedOnRetry && result.status === "passed";
      tests++;
      if (fail) failed++;
      if (retried) retryPasses++;

      let state = states.get(result.testId);
      if (state === undefined) {
        state = {
          runs: 0,
          flips: 0,
          retries: 0,
          lastFailed: fail,
          sameCommit: false,
          flaky: false,
        };
        states.set(result.testId, state);
      } else if (state.lastFailed !== fail) {
        state.flips++;
        flips++;
      }
      state.runs++;
      state.lastFailed = fail;
      if (retried) state.retries++;
      if (run.commit !== undefined && !state.sameCommit) {
        state.commits ??= new Map();
        const seen = (state.commits.get(run.commit) ?? 0) | (fail ? FAIL : PASS);
        state.commits.set(run.commit, seen);
        if (seen === (PASS | FAIL)) state.sameCommit = true;
      }
      if (
        !state.flaky &&
        (state.sameCommit || state.retries > 0 || (state.runs >= minRuns && state.flips > 0))
      ) {
        state.flaky = true;
        flakySoFar++;
      }
    }
    return {
      runId: run.id,
      label: run.label,
      ...(run.startedAt === undefined ? {} : { startedAt: run.startedAt }),
      tests,
      failed,
      skipped,
      ...(tests === 0 ? {} : { passRate: (tests - failed) / tests }),
      flips,
      retryPasses,
      flakySoFar,
    };
  });
}
