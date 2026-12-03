import { describe, expect, it } from "vitest";
import {
  adaptReport,
  type MergeResult,
  mergeRuns,
  parseJunit,
  runMetaFromFiles,
  scoreTests,
  trendSeries,
} from "../src/index";
import { fixtureRuns } from "./helpers";

function load(set: string): MergeResult {
  const inputs = fixtureRuns(set).map((files) => {
    const parsed = files.map((f) => ({
      name: f.name,
      report: adaptReport(parseJunit(f.xml, { fileName: f.name })),
    }));
    return { meta: runMetaFromFiles(parsed), files: parsed.map((p) => p.report) };
  });
  return mergeRuns(inputs);
}

const isFlaky = (verdict: string) =>
  verdict === "flaky-same-commit" || verdict === "flaky-retry" || verdict === "flipped";

describe("trendSeries on real fixtures", () => {
  it("Playwright retries (12 runs): retry-passes per run are the known 1,1,0,1,0,0,0,2,1,1,1,1", () => {
    const merge = load("playwright/template-retries");
    const points = trendSeries(merge);
    expect(points).toHaveLength(12);
    expect(points.map((p) => p.retryPasses)).toEqual([1, 1, 0, 1, 0, 0, 0, 2, 1, 1, 1, 1]);
    // 2 planted flaky tests: one is seen retrying in run 1, the other joins later.
    expect(points[0]?.flakySoFar).toBe(1);
    expect(points.at(-1)?.flakySoFar).toBe(2);
    expect(points.at(-1)?.flakySoFar).toBe(
      scoreTests(merge).filter((s) => isFlaky(s.verdict)).length,
    );
    for (const p of points) expect(p.tests).toBe(points[0]?.tests);
  });

  it("Cucumber JUnit set (23 runs): the only flips are the failures at run 5 and run 20, each flipping in and out", () => {
    const merge = load("cucumber/cucumber-java-framework");
    const points = trendSeries(merge);
    expect(points).toHaveLength(23);
    expect(points.map((p) => p.failed)).toEqual(
      Array.from({ length: 23 }, (_, i) => (i === 4 ? 1 : i === 19 ? 7 : 0)),
    );
    // 1 test fails in run 5 (flip in) and passes again in run 6 (flip out); 7 do the same at run 20.
    expect(points.map((p) => p.flips)).toEqual(
      Array.from({ length: 23 }, (_, i) => (i === 4 || i === 5 ? 1 : i === 19 || i === 20 ? 7 : 0)),
    );
    expect(points.every((p) => p.retryPasses === 0 && p.tests === 8)).toBe(true);
    expect(points.at(-1)?.flakySoFar).toBe(7);
    expect(points.at(-1)?.flakySoFar).toBe(
      scoreTests(merge).filter((s) => isFlaky(s.verdict)).length,
    );
    // Run 5's failing test has 3 runs by run 5 and 1 flip: flaky from run 5 on.
    expect(points[3]?.flakySoFar).toBe(0);
    expect(points[4]?.flakySoFar).toBe(1);
    expect(points[19]?.flakySoFar).toBe(7);
  });

  it("every prefix equals scoreTests on three real sets", () => {
    for (const set of [
      "gradle/kafka-flaky-jdk17",
      "playwright/template-retries",
      "cucumber/cucumber-java-framework",
    ]) {
      const merge = load(set);
      const points = trendSeries(merge);
      merge.runs.forEach((_, i) => {
        const ids = new Set(merge.runs.slice(0, i + 1).map((r) => r.id));
        const prefix: MergeResult = {
          ...merge,
          runs: merge.runs.slice(0, i + 1),
          results: merge.results.filter((r) => ids.has(r.runId)),
        };
        const expected = scoreTests(prefix).filter((s) => isFlaky(s.verdict)).length;
        expect(points[i]?.flakySoFar, `${set} run ${i + 1}`).toBe(expected);
      });
    }
  });
});
