import { describe, expect, it } from "vitest";
import {
  adaptReport,
  type Cluster,
  clusterFailures,
  type MergeResult,
  mergeRuns,
  parseJunit,
  runMetaFromFiles,
} from "../src/index";
import { fixtureRuns } from "./helpers";

const cache = new Map<string, { merge: MergeResult; clusters: Cluster[] }>();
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
    const merged = mergeRuns(inputs);
    hit = { merge: merged, clusters: clusterFailures(merged).clusters };
    cache.set(set, hit);
  }
  return hit;
}

const summary = (clusters: Cluster[]) =>
  clusters.map((c) => ({
    kind: c.kind,
    results: c.resultCount,
    tests: c.testIds.length,
    recovered: c.members.filter((m) => m.recovered).length,
    signature: c.signature,
  }));

describe("clusterFailures on real fixtures", () => {
  it("Kafka jdk17: the 2 retry-passed thread leaks are one cluster across 2 runs", () => {
    const { clusters, merge } = load("gradle/kafka-flaky-jdk17");
    expect(clusters).toHaveLength(1);
    const [leak] = clusters;
    expect(leak).toMatchObject({ resultCount: 2, kind: "assertion" });
    expect(leak?.testIds).toHaveLength(1);
    expect(leak?.testIds[0]).toContain("ConsumerBounceTest");
    expect(leak?.signature).toContain("Thread leak detected: <THREAD>");
    expect(leak?.members.every((m) => m.recovered)).toBe(true);
    expect(new Set(leak?.members.map((m) => m.runId)).size).toBe(2);
    expect(merge.runs).toHaveLength(12);
    expect(summary(clusters)).toMatchSnapshot();
  });

  it("Kafka jdk25: the single thread leak is the same signature as jdk17", () => {
    const { clusters } = load("gradle/kafka-flaky-jdk25");
    expect(clusters).toHaveLength(1);
    expect(clusters[0]).toMatchObject({ resultCount: 1, kind: "assertion" });
    expect(clusters[0]?.signature).toBe(load("gradle/kafka-flaky-jdk17").clusters[0]?.signature);
  });

  it("Playwright without retries: 22 failures in 4 clusters; the reqres 429 outage is network", () => {
    const { clusters, merge } = load("playwright/template-no-retries");
    const failing = merge.results.filter((r) => r.status === "failed" || r.status === "error");
    expect(failing).toHaveLength(22);
    expect(clusters.reduce((sum, c) => sum + c.resultCount, 0)).toBe(22);
    expect(clusters.map((c) => [c.kind, c.resultCount, c.testIds.length])).toEqual([
      ["assertion", 10, 1],
      ["timeout", 5, 1],
      ["network", 4, 2],
      ["assertion", 3, 1],
    ]);
    const outage = clusters.find((c) => c.kind === "network");
    expect(outage?.signature).toContain("Received: 429");
    expect(outage?.testIds.every((id) => id.includes("users.api.spec.ts"))).toBe(true);
    expect(clusters.find((c) => c.kind === "timeout")?.signature).toContain(
      "expect(locator).toBeVisible() failed",
    );
    expect(summary(clusters)).toMatchSnapshot();
  });

  it("Playwright with retries: the always-failing test is one cluster although every retry repeats it", () => {
    const { clusters } = load("playwright/template-retries");
    expect(clusters).toHaveLength(1);
    expect(clusters[0]).toMatchObject({ resultCount: 12, kind: "assertion" });
    expect(clusters[0]?.signature.startsWith("planted permanent failure")).toBe(true);
    expect(summary(clusters)).toMatchSnapshot();
  });

  it("dbt-databricks: the 7 AADSTS900023 setup errors of one run are one cluster", () => {
    const { clusters } = load("pytest/dbt-databricks-sql-endpoint");
    expect(clusters).toHaveLength(1);
    const [setup] = clusters;
    expect(setup).toMatchObject({ resultCount: 7, kind: "other" });
    expect(setup?.testIds).toHaveLength(7);
    expect(new Set(setup?.members.map((m) => m.runId)).size).toBe(1);
    expect(setup?.example).toContain("AADSTS900023");
    expect(setup?.signature).toContain(
      'failed on setup with "dbt_common.exceptions.base.DbtDatabaseError',
    );
    expect(summary(clusters)).toMatchSnapshot();
  });

  it("sqlmesh on Windows: the 3 robocopy setup errors are one cluster despite different temp dirs", () => {
    const { clusters } = load("pytest/sqlmesh-windows");
    expect(clusters).toHaveLength(1);
    expect(clusters[0]).toMatchObject({ resultCount: 3, kind: "other" });
    expect(clusters[0]?.testIds).toHaveLength(3);
    expect(clusters[0]?.signature).toContain("robocopy <PATH> <PATH> /E /COPY:D");
    expect(summary(clusters)).toMatchSnapshot();
  });

  it("Cucumber (run20 and others): 8 failures in 4 clusters, one timeout", () => {
    const { clusters } = load("cucumber/cucumber-java-framework");
    expect(clusters.reduce((sum, c) => sum + c.resultCount, 0)).toBe(8);
    expect(clusters.map((c) => [c.kind, c.resultCount])).toEqual([
      ["assertion", 3],
      ["assertion", 3],
      ["timeout", 1],
      ["assertion", 1],
    ]);
    expect(clusters.find((c) => c.kind === "timeout")?.example).toContain(
      "Expected condition failed",
    );
    expect(summary(clusters)).toMatchSnapshot();
  });

  it("jest-junit: the 2 failed tests share one cluster; Surefire BDD has its one", () => {
    expect(load("jest-junit/vsts-retrospectives").clusters).toHaveLength(1);
    expect(load("jest-junit/vsts-retrospectives").clusters[0]).toMatchObject({
      resultCount: 2,
      kind: "assertion",
    });
    expect(load("surefire/bdd-cucumber").clusters).toHaveLength(1);
    expect(load("surefire/bdd-cucumber").clusters[0]).toMatchObject({
      resultCount: 1,
      kind: "other",
    });
  });
});
