import { describe, expect, it } from "vitest";
import {
  adaptReport,
  type MergeResult,
  mergeRuns,
  parseJunit,
  runMetaFromFiles,
  scoreTests,
  type TestStats,
} from "../src/index";
import { fixtureRuns } from "./helpers";

const cache = new Map<string, { merge: MergeResult; stats: TestStats[] }>();
function load(set: string) {
  let hit = cache.get(set);
  if (!hit) {
    const inputs = fixtureRuns(set).map((files) => {
      const parsed = files.map((f) => ({
        name: f.name,
        report: adaptReport(parseJunit(f.xml, { fileName: f.name })),
      }));
      return { meta: runMetaFromFiles(parsed), files: parsed.map((p) => p.report) };
    });
    const merge = mergeRuns(inputs);
    hit = { merge, stats: scoreTests(merge) };
    cache.set(set, hit);
  }
  return hit;
}

const idsOf = (list: TestStats[]) => list.map((s) => s.testId).sort();

describe("scoreTests on real fixtures", () => {
  it("Kafka jdk17: ConsumerBounceTest (2 retry-passes in 12 runs) tops the ranking", () => {
    const { stats } = load("gradle/kafka-flaky-jdk17");
    expect(stats[0]?.testId).toContain("ConsumerBounceTest");
    expect(stats[0]).toMatchObject({ runs: 12, retriesPassed: 2, verdict: "flaky-retry" });
    expect(stats[0]?.score).toBeGreaterThan(stats[1]?.score ?? 0);
    expect(stats.filter((s) => s.verdict === "flaky-retry")).toHaveLength(1);
  });

  it("Kafka jdk25: ConsumerBounceTest (1 retry-pass) is flagged and ranks first", () => {
    const { stats } = load("gradle/kafka-flaky-jdk25");
    expect(stats[0]?.testId).toContain("ConsumerBounceTest");
    expect(stats[0]).toMatchObject({ retriesPassed: 1, verdict: "flaky-retry" });
    expect(stats[0]?.score).toBeGreaterThan(stats[1]?.score ?? 0);
  });

  it("Playwright retries: the 2 planted flaky tests rank top, the always-failing one is consistently-failing", () => {
    const { stats } = load("playwright/template-retries");
    const flaky = stats.filter((s) => s.retriesPassed > 0);
    expect(flaky).toHaveLength(2);
    expect(idsOf(stats.slice(0, 2))).toEqual(idsOf(flaky));
    for (const s of flaky) expect(s.verdict).toBe("flaky-retry");
    const failing = stats.filter((s) => s.verdict === "consistently-failing");
    expect(failing).toHaveLength(1);
    expect(failing[0]).toMatchObject({ runs: 12, fails: 12, score: 0 });
  });

  it("Playwright without retries: nothing is retry-passed or same-commit", () => {
    const { stats } = load("playwright/template-no-retries");
    expect(stats.every((s) => s.retriesPassed === 0 && !s.sameCommitFlake)).toBe(true);
  });

  it("Cucumber: 7 of 8 tests failed once or twice, all flipped (commit unknown); the [TC] rename keeps 8 ids", () => {
    const { stats, merge } = load("cucumber/cucumber-java-framework");
    expect(merge.tests).toHaveLength(8);
    expect(stats).toHaveLength(8);
    expect(stats.every((s) => s.runs === 23)).toBe(true);
    const failing = stats.filter((s) => s.fails > 0);
    expect(failing).toHaveLength(7);
    for (const s of failing)
      expect(s).toMatchObject({ verdict: "flipped", sameCommitFlake: false });
    expect(stats.reduce((sum, s) => sum + s.fails, 0)).toBe(8);
    // two failures (4 flips) outrank one failure (2 flips)
    expect(stats[0]).toMatchObject({ fails: 2, flips: 4, score: 17 });
    expect(stats[0]?.testId).toContain("Search users by username and status");
    expect(stats.filter((s) => s.verdict === "stable")).toHaveLength(1);
  });

  it("dbt: the 5 retry-passed tests are flaky-retry and rank above the single-failure flips", () => {
    const { stats } = load("pytest/dbt-databricks-sql-endpoint");
    const retried = stats.filter((s) => s.retriesPassed > 0);
    expect(retried).toHaveLength(5);
    expect(retried.every((s) => s.verdict === "flaky-retry" && s.score > 0)).toBe(true);
    expect(idsOf(stats.slice(0, 5))).toEqual(idsOf(retried));
    expect(stats.slice(0, 5).map((s) => s.score)).toEqual([8, 6, 4, 2, 2]);
    expect(stats[5]).toMatchObject({ verdict: "flipped", score: 19 });
  });

  it("no commit is known in any set, so no test is flaky-same-commit", () => {
    for (const set of [
      "gradle/kafka-flaky-jdk17",
      "gradle/kafka-flaky-jdk25",
      "cucumber/cucumber-java-framework",
      "playwright/template-retries",
      "pytest/dbt-databricks-sql-endpoint",
      "vitest-playwright/ftd-ci",
    ]) {
      for (const s of load(set).stats) {
        expect(s.sameCommitFlake, `${set} ${s.testId}`).toBe(false);
        expect(s.verdict, `${set} ${s.testId}`).not.toBe("flaky-same-commit");
      }
    }
  });

  it("finds no flaky test in this project's own CI runs (5 runs, nothing failed)", () => {
    const { merge, stats } = load("vitest-playwright/ftd-ci");
    expect(merge.runs).toHaveLength(5);
    expect(stats).toHaveLength(1394);
    const verdicts: Record<string, number> = {};
    for (const s of stats) verdicts[s.verdict] = (verdicts[s.verdict] ?? 0) + 1;
    // Two tests are seen in too few runs for a verdict (the CI e2e file holds a different spec per run).
    expect(verdicts).toEqual({ stable: 1392, insufficient: 2 });
    expect(stats.every((s) => s.score === 0)).toBe(true);
  });

  it("is deterministic: scoring twice gives the same list", () => {
    const { merge, stats } = load("playwright/template-retries");
    expect(scoreTests(merge)).toEqual(stats);
  });
});
