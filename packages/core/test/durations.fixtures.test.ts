import { describe, expect, it } from "vitest";
import {
  adaptReport,
  durationStats,
  type MergeResult,
  mergeRuns,
  mostVariableTests,
  parseJunit,
  runMetaFromFiles,
  scoreTests,
  slowestTests,
  suites,
} from "../src/index";
import { fixtureRuns } from "./helpers";

const cache = new Map<string, ReturnType<typeof loadUncached>>();
function load(set: string) {
  let hit = cache.get(set);
  if (!hit) {
    hit = loadUncached(set);
    cache.set(set, hit);
  }
  return hit;
}

function loadUncached(set: string) {
  const inputs = fixtureRuns(set).map((files) => {
    const parsed = files.map((f) => ({
      name: f.name,
      report: adaptReport(parseJunit(f.xml, { fileName: f.name })),
    }));
    return { meta: runMetaFromFiles(parsed), files: parsed.map((p) => p.report) };
  });
  const merge: MergeResult = mergeRuns(inputs);
  return { merge, rows: durationStats(merge, scoreTests(merge)) };
}

const SETS = [
  "gradle/kafka-flaky-jdk17",
  "pytest/dbt-databricks-sql-endpoint",
  "pytest/sqlmesh-windows",
  "playwright/template-retries",
];

describe("durationStats on real fixtures", () => {
  for (const set of SETS) {
    it(`${set}: series length equals the run count and the lists respect their limits`, () => {
      const { merge, rows } = load(set);
      expect(rows.length).toBeGreaterThan(0);
      for (const r of rows) {
        expect(r.series).toHaveLength(merge.runs.length);
        expect(r.samples).toBe(r.series.filter((d) => d !== null).length);
      }
      const slow = slowestTests(rows);
      expect(slow.length).toBeLessThanOrEqual(20);
      for (let i = 1; i < slow.length; i++) {
        expect(slow[i - 1]?.medianMs).toBeGreaterThanOrEqual(slow[i]?.medianMs ?? 0);
      }
      for (const r of mostVariableTests(rows)) {
        expect(r.samples).toBeGreaterThanOrEqual(3);
        expect(r.medianMs).toBeGreaterThanOrEqual(100);
      }
      expect(suites(rows).length).toBeGreaterThan(0);
    });
  }

  it("the slowest test of each set", () => {
    const top = (set: string) => slowestTests(load(set).rows)[0];
    expect(top("gradle/kafka-flaky-jdk17")).toMatchObject({ medianMs: 42515.5, samples: 12 });
    expect(top("gradle/kafka-flaky-jdk17")?.testId).toContain(
      "UserQuotaTest::testThrottledProducerConsumer",
    );
    expect(top("pytest/dbt-databricks-sql-endpoint")?.testId).toContain("test_full_lifecycle");
    expect(top("pytest/dbt-databricks-sql-endpoint")?.medianMs).toBe(559968.5);
    expect(top("pytest/sqlmesh-windows")?.testId).toContain("test_plan_enable_preview_default");
    expect(top("pytest/sqlmesh-windows")?.medianMs).toBe(10258.5);
    expect(top("playwright/template-retries")?.medianMs).toBe(1855);
    expect(top("playwright/template-retries")?.testId).toContain("Successful login");
  });

  it("sqlmesh: the guards keep 3-5 ms tests (CV above 2) out of the variable list", () => {
    const { rows } = load("pytest/sqlmesh-windows");
    const unguarded = mostVariableTests(rows, { minSamples: 2, minMedianMs: 0 })[0];
    expect(unguarded?.cv).toBeGreaterThan(2);
    expect(unguarded?.medianMs).toBeLessThan(10);
    const guarded = mostVariableTests(rows)[0];
    expect(guarded?.medianMs).toBeGreaterThanOrEqual(100);
    expect(guarded?.cv).toBeLessThan(1.2);
  });
});
