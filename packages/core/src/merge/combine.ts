import type { MergeResult, Result, TestCase } from "../model/types";
import { compareRuns, compareText } from "./merge";

/**
 * Union of two merges of the same project (saved runs `a`, newly imported runs `b`).
 * - A run id in both is the same run (the id is a hash of its metadata): `a`'s copy is kept and
 *   `b`'s results for it are dropped, so importing the same files twice changes nothing.
 * - Output order is the one `mergeRuns` gives: runs by start time then natural label (stable, `a`
 *   before `b` on a tie), tests by id, results by run then test id.
 * - A TestCase comes from the earliest run that has the test, as in `mergeRuns`; `a` wins a tie.
 * Pure and deterministic. Signatures on results are kept as they are.
 */
export function combineMerges(a: MergeResult, b: MergeResult): MergeResult {
  const inA = new Set(a.runs.map((run) => run.id));
  const addedRuns = b.runs.filter((run) => !inA.has(run.id));
  const runs = [...a.runs, ...addedRuns].sort(compareRuns);
  const fromB = new Set(addedRuns.map((run) => run.id));

  const rank = new Map(runs.map((run, index) => [run.id, index]));
  const byRun = (x: Result, y: Result) =>
    (rank.get(x.runId) ?? 0) - (rank.get(y.runId) ?? 0) || compareText(x.testId, y.testId);
  const results = [...a.results, ...b.results.filter((r) => fromB.has(r.runId))].sort(byRun);

  const testsA = new Map(a.tests.map((test) => [test.id, test]));
  const testsB = new Map(b.tests.map((test) => [test.id, test]));
  const tests = new Map<string, TestCase>();
  for (const result of results) {
    if (tests.has(result.testId)) continue;
    const [first, other] = fromB.has(result.runId) ? [testsB, testsA] : [testsA, testsB];
    const test = first.get(result.testId) ?? other.get(result.testId);
    if (test !== undefined) tests.set(result.testId, test);
  }
  // Tests with no result at all (mergeRuns never makes one) are kept, so nothing is lost.
  for (const test of [...a.tests, ...b.tests]) if (!tests.has(test.id)) tests.set(test.id, test);
  return {
    runs,
    tests: [...tests.values()].sort((x, y) => compareText(x.id, y.id)),
    results,
  };
}
