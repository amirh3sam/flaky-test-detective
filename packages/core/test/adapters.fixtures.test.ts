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
      "playwright/template-no-retries": ["unknown"],
      "playwright/template-retries": ["unknown"],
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
    const hits = real.flatMap(({ run, adapted }) =>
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
    const total = real.reduce((sum, { adapted }) => sum + casesOf(adapted).length, 0);
    const parsedTotal = real.reduce((sum, { report }) => sum + flattenCases(report).length, 0);
    expect(total).toBe(parsedTotal - 3);
    for (const { run, report, adapted } of real) {
      const merged = casesOf(adapted).some((c) => c.passedOnRetry) ? 1 : 0;
      expect(casesOf(adapted).length, run).toBe(flattenCases(report).length - merged);
    }
  });

  it("keeps Playwright and BDD case counts unchanged", () => {
    for (const { set, report, adapted } of real) {
      if (set.startsWith("gradle/")) continue;
      expect(casesOf(adapted)).toHaveLength(flattenCases(report).length);
      expect(casesOf(adapted).every((c) => !c.passedOnRetry)).toBe(true);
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

  it.each(samples.map((s) => [s.name, s] as const))("sample %s", (_name, { report }) => {
    expect(outline(adaptReport(report))).toMatchSnapshot();
  });
});
