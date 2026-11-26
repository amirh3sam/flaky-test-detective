import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  type AdaptedReport,
  AdaptedReportSchema,
  adaptReport,
  detectProducer,
  flattenCases,
  type NormalizedCase,
  type Producer,
  parseJunit,
} from "../src/index";
import { FIXTURES, pathParts, read, xmlFiles } from "./helpers";

const SAMPLES = join(import.meta.dirname, "samples", "surefire-retry");
const FLAKY_RUNS = [
  "kafka-flaky-jdk17/run02-45626333917",
  "kafka-flaky-jdk17/run12-45254867448",
  "kafka-flaky-jdk25/run07-45494264708",
];

const DBT_SET = "pytest/dbt-databricks-sql-endpoint";
const SQLMESH_SET = "pytest/sqlmesh-windows";
const JEST_SET = "jest-junit/vsts-retrospectives";

const real = xmlFiles(FIXTURES).map((path) => {
  const parts = pathParts(path);
  const report = parseJunit(read(path), { fileName: parts.join("/") });
  return {
    path,
    name: parts.join("/"),
    set: parts.slice(0, 2).join("/"),
    run: parts.slice(1, 3).join("/"),
    report,
    adapted: adaptReport(report),
  };
});
const samples = readdirSync(SAMPLES)
  .filter((name) => name.endsWith(".xml"))
  .map((name) => ({
    name,
    report: parseJunit(read(join(SAMPLES, name)), { fileName: name }),
  }));

const casesOf = (report: AdaptedReport) => report.suites.flatMap(collect);
const collect = (suite: AdaptedReport["suites"][number]): NormalizedCase[] => [
  ...suite.cases,
  ...suite.suites.flatMap(collect),
];

describe("producer detection on real fixtures", () => {
  it("classifies every file by set", () => {
    const bySet = new Map<string, Set<Producer>>();
    for (const { set, report } of real) {
      bySet.set(set, (bySet.get(set) ?? new Set()).add(detectProducer(report)));
    }
    expect(Object.fromEntries([...bySet].map(([set, found]) => [set, [...found]]))).toEqual({
      "gradle/kafka-flaky-jdk17": ["gradle"],
      "gradle/kafka-flaky-jdk25": ["gradle"],
      "jest-junit/vsts-retrospectives": ["jest-junit"],
      "playwright/template-no-retries": ["unknown"],
      "playwright/template-retries": ["unknown"],
      "pytest/dbt-databricks-sql-endpoint": ["pytest"],
      "pytest/sqlmesh-windows": ["pytest"],
      "surefire/bdd-cucumber": ["surefire"],
    });
  });

  it("classifies the synthetic Surefire and Failsafe samples as surefire", () => {
    expect(samples.length).toBeGreaterThanOrEqual(4);
    for (const { name, report } of samples) expect(detectProducer(report), name).toBe("surefire");
  });
});

describe("adapting real fixtures", () => {
  it("adapts all files and every result passes the schema", () => {
    for (const { name, adapted } of real) {
      expect(AdaptedReportSchema.safeParse(adapted).success, name).toBe(true);
    }
  });

  it("finds passedOnRetry exactly in the three known Kafka flake runs", () => {
    const hits = real
      .filter((p) => p.set.startsWith("gradle/"))
      .flatMap(({ run, adapted }) =>
        casesOf(adapted)
          .filter((c) => c.passedOnRetry)
          .map((c) => ({ run, name: c.name, classname: c.classname, retryCount: c.retryCount })),
      );
    expect(hits.map((h) => h.run).sort()).toEqual(FLAKY_RUNS);
    for (const hit of hits) {
      expect(hit.classname).toMatch(/ConsumerBounceTest$/);
      expect(hit.retryCount).toBe(1);
    }
  });

  it("drops exactly one duplicate case per flake file and changes nothing else", () => {
    const gradle = real.filter((p) => p.set.startsWith("gradle/"));
    const total = gradle.reduce((sum, { adapted }) => sum + casesOf(adapted).length, 0);
    const parsedTotal = gradle.reduce((sum, { report }) => sum + flattenCases(report).length, 0);
    expect(total).toBe(parsedTotal - 3);
    for (const { run, report, adapted } of gradle) {
      const merged = casesOf(adapted).some((c) => c.passedOnRetry) ? 1 : 0;
      expect(casesOf(adapted).length, run).toBe(flattenCases(report).length - merged);
    }
  });

  it("keeps Playwright, BDD and jest-junit case counts unchanged", () => {
    for (const { set, report, adapted } of real) {
      if (set.startsWith("gradle/") || set.startsWith("pytest/")) continue;
      expect(casesOf(adapted)).toHaveLength(flattenCases(report).length);
      expect(casesOf(adapted).every((c) => !c.passedOnRetry)).toBe(true);
    }
  });
});

describe("adapting real jest-junit fixtures", () => {
  const jest = real.filter((p) => p.set === JEST_SET);

  it("keeps the duplicate-title pairs separate", () => {
    expect(jest).toHaveLength(6);
    for (const { adapted } of jest) {
      const counts = new Map<string, number>();
      for (const c of casesOf(adapted)) {
        const key = JSON.stringify([c.classname, c.name]);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      expect([...counts.values()].filter((n) => n > 1)).toHaveLength(6);
    }
  });

  it("never marks a retry", () => {
    for (const { adapted } of jest) {
      expect(casesOf(adapted).some((c) => c.passedOnRetry || c.retryCount > 0)).toBe(false);
    }
  });
});

describe("adapting real pytest fixtures", () => {
  const dbt = real.filter((p) => p.set === DBT_SET);
  const retried = (adapted: AdaptedReport) => casesOf(adapted).filter((c) => c.retryCount > 0);

  it("merges reruns that are not adjacent (xdist) and counts passedOnRetry per run", () => {
    const perRun = Object.fromEntries(
      dbt.map(({ run, adapted }) => [
        run.split("/")[1]?.slice(0, 5),
        casesOf(adapted).filter((c) => c.passedOnRetry).length,
      ]),
    );
    expect(perRun).toEqual({
      run01: 1,
      run02: 0,
      run03: 0,
      run04: 1,
      run05: 2,
      run06: 0,
      run07: 0,
      run08: 2,
      run09: 0,
      run10: 1,
    });
    const retries = dbt.map(({ adapted }) =>
      retried(adapted).reduce((n, c) => n + c.retryCount, 0),
    );
    expect(retries).toEqual([1, 0, 14, 1, 3, 0, 0, 2, 0, 2]);
  });

  it("keeps the 7 run03 tests that errored after 2 reruns as errors", () => {
    const run03 = dbt.find((p) => p.run.includes("run03"));
    const errored = retried((run03 as (typeof dbt)[number]).adapted);
    expect(errored).toHaveLength(7);
    for (const c of errored) {
      expect(c).toMatchObject({ status: "error", passedOnRetry: false, retryCount: 2 });
      expect(c.attempts.map((a) => `${a.kind}:${a.status}`)).toEqual([
        "rerun:failed",
        "rerun:failed",
        "primary:error",
      ]);
    }
  });

  it("derives the adapted case count from the parsed count minus merged copies", () => {
    for (const { run, report, adapted } of dbt) {
      const merged = retried(adapted).reduce((n, c) => n + c.retryCount, 0);
      expect(casesOf(adapted).length, run).toBe(flattenCases(report).length - merged);
    }
  });

  it("leaves the sqlmesh reports unchanged apart from the retry fields", () => {
    for (const { report, adapted, set } of real) {
      if (set !== SQLMESH_SET) continue;
      expect(casesOf(adapted)).toHaveLength(flattenCases(report).length);
      expect(casesOf(adapted).every((c) => !c.passedOnRetry && c.retryCount === 0)).toBe(true);
    }
    const errors = real
      .filter((p) => p.set === SQLMESH_SET)
      .flatMap((p) => casesOf(p.adapted))
      .filter((c) => c.status === "error");
    expect(errors).toHaveLength(3);
  });

  it("keeps skipped collection cases with an empty classname", () => {
    const sqlmesh = real.find((p) => p.set === SQLMESH_SET);
    const skips = casesOf((sqlmesh as (typeof real)[number]).adapted).filter(
      (c) => c.status === "skipped" && c.classname === "",
    );
    expect(skips.length).toBeGreaterThan(0);
  });
});

// A compact view keeps the snapshot readable: identity, outcome and retry facts only.
function outline(report: AdaptedReport) {
  return casesOf(report).map((c) => ({
    name: c.name,
    classname: c.classname,
    status: c.status,
    attempts: c.attempts.map((a) => `${a.kind}:${a.status}`),
    passedOnRetry: c.passedOnRetry,
    retryCount: c.retryCount,
    failure: c.failure?.message?.slice(0, 80),
  }));
}

describe("adapter snapshots", () => {
  const flakyFiles = real.filter(
    (p) => FLAKY_RUNS.includes(p.run) && casesOf(p.adapted).some((c) => c.passedOnRetry),
  );
  const bdd = real.filter((p) => p.set === "surefire/bdd-cucumber");
  const firstOf = (set: string) => real.find((p) => p.set === set) as (typeof real)[number];

  it("finds one flaky file in each Kafka flake run", () => {
    expect(flakyFiles.map((p) => p.run).sort()).toEqual(FLAKY_RUNS);
  });

  it.each(FLAKY_RUNS)("kafka %s", (run) => {
    const file = flakyFiles.find((p) => p.run === run);
    expect(outline((file as (typeof real)[number]).adapted)).toMatchSnapshot();
  });

  it.each(bdd.map((p) => [p.name, p] as const))("%s", (_name, { adapted }) => {
    expect(outline(adapted)).toMatchSnapshot();
  });

  it.each([JEST_SET, SQLMESH_SET, "pytest/dbt-databricks-sql-endpoint"])(
    "first 30 cases of %s",
    (set) => {
      expect(outline(firstOf(set).adapted).slice(0, 30)).toMatchSnapshot();
    },
  );

  it("snapshots the dbt run with reruns that passed (run05)", () => {
    const run05 = real.find((p) => p.run.includes("run05-43764314276")) as (typeof real)[number];
    expect(outline(run05.adapted).filter((c) => c.retryCount > 0)).toMatchSnapshot();
  });

  it.each(samples.map((s) => [s.name, s] as const))("sample %s", (_name, { report }) => {
    expect(outline(adaptReport(report))).toMatchSnapshot();
  });
});
