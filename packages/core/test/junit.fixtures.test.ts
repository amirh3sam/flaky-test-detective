import { describe, expect, it } from "vitest";
import {
  flattenCases,
  type ParsedCase,
  type ParsedReport,
  ParsedReportSchema,
  parseJunit,
} from "../src/index";
import { FIXTURES, pathParts, read, xmlFiles } from "./helpers";

const files = xmlFiles(FIXTURES);
const setOf = (path: string) => pathParts(path).slice(0, 2).join("/");

const parsed = files.map((path) => ({
  path,
  set: setOf(path),
  run: pathParts(path).slice(1, 3).join("/"),
  report: parseJunit(read(path), { fileName: pathParts(path).join("/") }),
}));
const allCases = parsed.flatMap(({ report }) => flattenCases(report));
const failureElements = (cases: ParsedCase[]) =>
  cases.flatMap((c) => c.attempts).filter((a) => a.kind === "primary" && a.status !== "passed");

const EXPECTED_CASES_PER_SET: Record<string, number> = {
  "cucumber/cucumber-java-framework": 184,
  "gradle/kafka-flaky-jdk17": 218,
  "gradle/kafka-flaky-jdk25": 217,
  "jest-junit/vsts-retrospectives": 16356,
  "pytest/dbt-databricks-sql-endpoint": 2413,
  "pytest/sqlmesh-windows": 17559,
  "playwright/template-no-retries": 80,
  "playwright/template-retries": 96,
  "surefire/bdd-cucumber": 4,
  "surefire/bdd-cucumber-no-reruns": 60,
  "surefire/bdd-cucumber-reruns": 60,
  "surefire/myframework-reruns": 110,
  "vitest-playwright/ftd-ci": 6832,
};

describe("real fixtures", () => {
  it("parses all 405 files and every result passes the schema", () => {
    expect(parsed).toHaveLength(405);
    for (const { path, report } of parsed) {
      expect(ParsedReportSchema.safeParse(report).success, path).toBe(true);
    }
  });

  it("keeps every case and failure/error element", () => {
    expect(allCases).toHaveLength(44189);
    const attempts = allCases.flatMap((c) => c.attempts);
    // 255 = 132 failure/error elements + the 15 flakyFailure and 108 rerun elements of the real Surefire rerun sets.
    expect(attempts.filter((a) => a.status === "failed" || a.status === "error")).toHaveLength(255);
    expect(failureElements(allCases).filter((a) => a.status !== "skipped")).toHaveLength(132);
  });

  it("has the expected case count per set", () => {
    const counts = Object.fromEntries(
      Object.keys(EXPECTED_CASES_PER_SET).map((set) => [
        set,
        parsed.filter((p) => p.set === set).flatMap((p) => flattenCases(p.report)).length,
      ]),
    );
    expect(counts).toEqual(EXPECTED_CASES_PER_SET);
  });

  it("reads Kafka ConsumerBounceTest failing then passing in the three flaky runs", () => {
    const hits = parsed.flatMap(({ run, report }) =>
      flattenCases(report)
        .filter((c) => c.classname?.endsWith("ConsumerBounceTest") && c.status === "failed")
        .map((c) => ({ run, name: c.name })),
    );
    const runs = hits.map((h) => h.run).sort();
    expect(runs).toEqual([
      "kafka-flaky-jdk17/run02-45626333917",
      "kafka-flaky-jdk17/run12-45254867448",
      "kafka-flaky-jdk25/run07-45494264708",
    ]);

    for (const { run, report } of parsed.filter((p) => runs.includes(p.run))) {
      const bounce = flattenCases(report).filter((c) =>
        c.classname?.endsWith("ConsumerBounceTest"),
      );
      const failed = bounce.find((c) => c.status === "failed");
      if (!failed) continue;
      const sameTest = bounce.filter(
        (c) => c.name === failed.name && c.classname === failed.classname,
      );
      expect(
        sameTest.map((c) => c.status),
        run,
      ).toEqual(["failed", "passed"]);
    }
  });

  it("reads the Cucumber case with an empty name as an error", () => {
    const cucumber = parsed.filter((p) => p.set === "surefire/bdd-cucumber");
    const unnamed = cucumber.flatMap((p) => flattenCases(p.report)).filter((c) => c.name === "");
    expect(unnamed.length).toBeGreaterThan(0);
    expect(unnamed.every((c) => c.status === "error")).toBe(true);
  });

  it("keeps Cucumber outline example names", () => {
    const names = parsed
      .filter((p) => p.set === "surefire/bdd-cucumber")
      .flatMap((p) => flattenCases(p.report))
      .map((c) => c.name);
    expect(names.some((n) => /Example #\d+\.\d+/.test(n))).toBe(true);
  });

  it("decodes &amp; in Playwright names and keeps -retry1 output", () => {
    const playwright = parsed.filter((p) => p.set.startsWith("playwright/"));
    const names = playwright.flatMap((p) => flattenCases(p.report)).map((c) => c.name);
    expect(names.some((n) => n.startsWith("REST API Contract & Payload"))).toBe(true);
    expect(names.some((n) => n.includes("&amp;"))).toBe(false);
    const outputs = playwright.flatMap((p) => flattenCases(p.report)).map((c) => c.systemOut ?? "");
    expect(outputs.some((o) => o.includes("-retry1"))).toBe(true);
  });
});

// A compact view keeps the snapshot readable: no stacks or output, just identity and outcome.
function outline(report: ParsedReport) {
  const suite = (s: ParsedReport["suites"][number]): unknown => ({
    name: s.name,
    durationMs: s.durationMs,
    cases: s.cases.map((c) => ({
      name: c.name,
      classname: c.classname,
      durationMs: c.durationMs,
      status: c.status,
      attempts: c.attempts.map((a) => `${a.kind}:${a.status}`),
      failure: c.failure?.message?.slice(0, 80),
    })),
    suites: s.suites.map(suite),
  });
  return { totals: report.totals, suites: report.suites.map(suite) };
}

// The Jest and pytest reports hold thousands of cases each; they are checked by count and by
// targeted tests, not by whole-report snapshots.
const SNAPSHOT_SETS = [
  "cucumber/cucumber-java-framework",
  "gradle/kafka-flaky-jdk17",
  "gradle/kafka-flaky-jdk25",
  "playwright/template-no-retries",
  "playwright/template-retries",
  "surefire/bdd-cucumber",
  "surefire/bdd-cucumber-no-reruns",
  "surefire/bdd-cucumber-reruns",
  "surefire/myframework-reruns",
  "vitest-playwright/ftd-ci",
];

describe("fixture snapshots", () => {
  const firstOfEachSet = SNAPSHOT_SETS.map((set) => {
    const first = parsed.find((p) => p.set === set);
    if (!first) throw new Error(`no fixture in ${set}`);
    return [set, first] as const;
  });

  it.each(firstOfEachSet)("%s", (_set, { report }) => {
    expect(outline(report)).toMatchSnapshot();
  });
});
