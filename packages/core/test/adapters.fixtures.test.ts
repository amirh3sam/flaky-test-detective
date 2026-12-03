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
const PLAYWRIGHT_RETRIES = "playwright/template-retries";
const PLAYWRIGHT_NO_RETRIES = "playwright/template-no-retries";
const CUCUMBER_SET = "cucumber/cucumber-java-framework";
const DOGFOOD_SET = "vitest-playwright/ftd-ci";
// Real Surefire reruns (`rerunFailingTestsCount=2`): flakyFailure/rerunFailure elements, passedOnRetry from them.
const BDD_RERUNS = "surefire/bdd-cucumber-reruns";
const MYFRAMEWORK_RERUNS = "surefire/myframework-reruns";
const SUREFIRE_RERUN_SETS = [BDD_RERUNS, MYFRAMEWORK_RERUNS];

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
      "cucumber/cucumber-java-framework": ["cucumber"],
      "gradle/kafka-flaky-jdk17": ["gradle"],
      "gradle/kafka-flaky-jdk25": ["gradle"],
      "jest-junit/vsts-retrospectives": ["jest-junit"],
      "playwright/template-no-retries": ["playwright"],
      "playwright/template-retries": ["playwright"],
      "pytest/dbt-databricks-sql-endpoint": ["pytest"],
      "pytest/sqlmesh-windows": ["pytest"],
      "surefire/bdd-cucumber": ["surefire"],
      "surefire/bdd-cucumber-no-reruns": ["surefire"],
      "surefire/bdd-cucumber-reruns": ["surefire"],
      "surefire/myframework-reruns": ["surefire"],
      "vitest-playwright/ftd-ci": ["playwright", "vitest"],
    });
  });

  it("reads our own CI: unit-junit.xml is vitest (never playwright) and e2e-junit.xml is playwright, in every run", () => {
    const ours = real.filter((p) => p.set === DOGFOOD_SET);
    expect(ours).toHaveLength(10);
    for (const { name, report } of ours) {
      expect(detectProducer(report), name).toBe(
        name.endsWith("unit-junit.xml") ? "vitest" : "playwright",
      );
    }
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

  it("keeps Playwright, Cucumber, BDD and jest-junit case counts unchanged", () => {
    for (const { set, report, adapted } of real) {
      if (set.startsWith("gradle/") || set.startsWith("pytest/")) continue;
      expect(casesOf(adapted), set).toHaveLength(flattenCases(report).length);
      if (set !== PLAYWRIGHT_RETRIES && !SUREFIRE_RERUN_SETS.includes(set)) {
        expect(casesOf(adapted).every((c) => !c.passedOnRetry && c.retryCount === 0)).toBe(true);
      }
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

describe("adapting real Playwright fixtures", () => {
  const withRetries = real.filter((p) => p.set === PLAYWRIGHT_RETRIES);
  const without = real.filter((p) => p.set === PLAYWRIGHT_NO_RETRIES);
  const perRun = (files: typeof real, pick: (c: NormalizedCase) => boolean) =>
    files.map(({ adapted }) => casesOf(adapted).filter(pick).length);

  it("finds the planted flaky tests that passed on retry, per run", () => {
    expect(withRetries).toHaveLength(12);
    expect(perRun(withRetries, (c) => c.passedOnRetry)).toEqual([
      1, 1, 0, 1, 0, 0, 0, 2, 1, 1, 1, 1,
    ]);
  });

  it("only marks the two planted flaky tests as passedOnRetry, always after exactly 1 retry", () => {
    const hits = withRetries.flatMap(({ adapted }) =>
      casesOf(adapted).filter((c) => c.passedOnRetry),
    );
    expect(hits).toHaveLength(9);
    for (const hit of hits) {
      expect(hit.name).toMatch(/random failure ~30%|race against a tight timeout/);
      expect(hit).toMatchObject({ status: "passed", retryCount: 1 });
      expect(hit.attempts.map((a) => `${a.kind}:${a.status}`)).toEqual([
        "rerun:failed",
        "primary:passed",
      ]);
    }
  });

  it("keeps the always-failing test failed with 2 retries in every run", () => {
    for (const { adapted } of withRetries) {
      const always = casesOf(adapted).filter((c) => c.name.includes("always fails"));
      expect(always).toHaveLength(1);
      expect(always[0]).toMatchObject({ status: "failed", passedOnRetry: false, retryCount: 2 });
    }
  });

  it("sees no retry in any no-retries run", () => {
    expect(without).toHaveLength(10);
    expect(perRun(without, (c) => c.passedOnRetry || c.retryCount > 0)).toEqual(Array(10).fill(0));
  });
});

describe("adapting real Cucumber fixtures", () => {
  const cucumber = real.filter((p) => p.set === CUCUMBER_SET);

  it("keeps all 8 scenarios per run, outline rows included, without merging", () => {
    expect(cucumber).toHaveLength(23);
    for (const { name, adapted } of cucumber) {
      const found = casesOf(adapted);
      expect(found, name).toHaveLength(8);
      expect(
        found.filter((c) => /- #1\.\d+: /.test(c.name)),
        name,
      ).toHaveLength(2);
    }
  });

  it("reads the two failing runs as failures without retries", () => {
    const failed = cucumber.map(
      ({ adapted }) => casesOf(adapted).filter((c) => c.status === "failed").length,
    );
    expect(failed.filter((n) => n > 0)).toEqual([1, 7]);
    for (const { adapted } of cucumber) {
      expect(casesOf(adapted).every((c) => !c.passedOnRetry && c.retryCount === 0)).toBe(true);
    }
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

  it.each([
    ["playwright retries run08 (two passedOnRetry)", PLAYWRIGHT_RETRIES, "run08"],
    ["playwright no-retries run10", PLAYWRIGHT_NO_RETRIES, "run10"],
    ["cucumber run01 (outline rows)", CUCUMBER_SET, "run01-"],
    ["cucumber run05 (one failure)", CUCUMBER_SET, "run05-"],
    ["surefire reruns (bdd) run01: two tests failed after 2 reruns", BDD_RERUNS, "run01"],
    [
      "surefire reruns (bdd) run02: two passedOnRetry, one failed after reruns",
      BDD_RERUNS,
      "run02",
    ],
  ])("%s", (_label, set, run) => {
    const file = real.find((p) => p.set === set && p.run.split("/")[1]?.startsWith(run));
    expect(outline((file as (typeof real)[number]).adapted)).toMatchSnapshot();
  });

  it("surefire reruns (MyFrameWorkTemp) run07: the race test passed on its second rerun", () => {
    const file = real.find(
      (p) => p.run === "myframework-reruns/run07" && p.name.includes("Planted"),
    ) as (typeof real)[number];
    expect(outline(file.adapted)).toMatchSnapshot();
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
