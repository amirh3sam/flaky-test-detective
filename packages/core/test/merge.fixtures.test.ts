import { describe, expect, it } from "vitest";
import {
  adaptReport,
  type MergeResult,
  MergeResultSchema,
  mergeRuns,
  parseJunit,
  type RunInput,
  runMetaFromFiles,
} from "../src/index";
import { fixtureRuns } from "./helpers";

function inputsOf(set: string): RunInput[] {
  return fixtureRuns(set).map((files) => {
    const parsed = files.map((f) => ({
      name: f.name,
      report: adaptReport(parseJunit(f.xml, { fileName: f.name })),
    }));
    return { meta: runMetaFromFiles(parsed), files: parsed.map((p) => p.report) };
  });
}

const merged = new Map<string, MergeResult>();
function mergeSet(set: string): MergeResult {
  let result = merged.get(set);
  if (!result) {
    result = mergeRuns(inputsOf(set));
    merged.set(set, result);
  }
  return result;
}

const labelsOf = (m: MergeResult) => m.runs.map((r) => r.label);
const numbered = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `run${String(from + i).padStart(2, "0")}`);
const reversed = (labels: string[]) => [...labels].reverse();

const KAFKA17 = "gradle/kafka-flaky-jdk17";
const KAFKA25 = "gradle/kafka-flaky-jdk25";
const CUCUMBER = "cucumber/cucumber-java-framework";
const PW_RETRIES = "playwright/template-retries";
const PW_NONE = "playwright/template-no-retries";
const DBT = "pytest/dbt-databricks-sql-endpoint";

/** [set, runs, distinct tests]; every test appears in every run of these sets. */
const SETS: [string, number, number][] = [
  [KAFKA17, 12, 18],
  [KAFKA25, 12, 18],
  [CUCUMBER, 23, 8],
  [PW_RETRIES, 12, 8],
  [PW_NONE, 10, 8],
  [DBT, 10, 239],
];

describe("mergeRuns on real fixtures", () => {
  it.each(SETS)("%s: %i runs, %i tests, one result per run and test", (set, runs, tests) => {
    const m = mergeSet(set);
    expect(m.runs).toHaveLength(runs);
    expect(m.tests).toHaveLength(tests);
    expect(m.results).toHaveLength(runs * tests);
    expect(new Set(m.results.map((r) => `${r.runId}|${r.testId}`)).size).toBe(runs * tests);
    expect(new Set(m.runs.map((r) => r.id)).size).toBe(runs);
    expect(MergeResultSchema.safeParse(m).success).toBe(true);
  });

  it.each(SETS)("%s: no commit or branch is invented, producer and start time are known", (set) => {
    for (const run of mergeSet(set).runs) {
      expect(run.commit, `${set} ${run.label}`).toBeUndefined();
      expect(run.branch).toBeUndefined();
      expect(run.producer).toBeDefined();
      expect(run.startedAt).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/);
      expect(run.source).toBe("file");
    }
  });

  it("labels drop the CI run id and runs are ordered by time", () => {
    // Kafka and dbt numbering is newest first (run01 is the latest), so time order reverses it.
    expect(labelsOf(mergeSet(KAFKA17))).toEqual(reversed(numbered(1, 12)));
    expect(labelsOf(mergeSet(KAFKA25))).toEqual(reversed(numbered(1, 12)));
    expect(labelsOf(mergeSet(DBT))).toEqual(reversed(numbered(1, 10)));
    expect(labelsOf(mergeSet(CUCUMBER))).toEqual(numbered(1, 23));
    expect(labelsOf(mergeSet(PW_RETRIES))).toEqual(numbered(1, 12));
    expect(labelsOf(mergeSet(PW_NONE))).toEqual(numbered(1, 10));
  });

  it("run order is the same whatever order the runs come in", () => {
    const inputs = inputsOf(KAFKA17);
    const shuffled = [...inputs.slice(5), ...inputs.slice(0, 5)].reverse();
    expect(mergeRuns(shuffled)).toEqual(mergeSet(KAFKA17));
  });

  it("Kafka ConsumerBounceTest: 12 results, passed on retry in exactly the known runs", () => {
    const retries = (set: string) => {
      const m = mergeSet(set);
      const bounce = m.tests.filter((t) => t.id.includes("ConsumerBounceTest"));
      expect(bounce).toHaveLength(1);
      const results = m.results.filter((r) => r.testId === bounce[0]?.id);
      expect(results).toHaveLength(12);
      const label = (runId: string) => m.runs.find((r) => r.id === runId)?.label;
      return results.filter((r) => r.passedOnRetry).map((r) => label(r.runId));
    };
    expect(retries(KAFKA17)).toEqual(["run12", "run02"]);
    expect(retries(KAFKA25)).toEqual(["run07"]);
  });

  it("Kafka: those three results are the only passedOnRetry ones, each with a failed first try", () => {
    const flaky = [...mergeSet(KAFKA17).results, ...mergeSet(KAFKA25).results].filter(
      (r) => r.passedOnRetry,
    );
    expect(flaky).toHaveLength(3);
    for (const r of flaky) {
      expect(r.status).toBe("passed");
      expect(r.attempts[0]?.status).toBe("failed");
      expect(r.attempts.at(-1)?.status).toBe("passed");
    }
  });

  it("Kafka families: parameterized tests share a family", () => {
    const m = mergeSet(KAFKA17);
    const families = new Set(m.tests.flatMap((t) => (t.family ? [t.family] : [])));
    expect(families.size).toBe(7);
    expect(m.tests.filter((t) => t.family).length).toBeGreaterThan(families.size);
  });

  it("Playwright retries: passedOnRetry per run matches the adapter numbers", () => {
    const m = mergeSet(PW_RETRIES);
    const perRun = m.runs.map(
      (run) => m.results.filter((r) => r.runId === run.id && r.passedOnRetry).length,
    );
    expect(perRun).toEqual([1, 1, 0, 1, 0, 0, 0, 2, 1, 1, 1, 1]);
    expect(mergeSet(PW_NONE).results.filter((r) => r.passedOnRetry)).toHaveLength(0);
  });

  it("Cucumber: tagged and untagged runs keep the same 8 tests", () => {
    const m = mergeSet(CUCUMBER);
    for (const test of m.tests) {
      expect(m.results.filter((r) => r.testId === test.id)).toHaveLength(23);
    }
    expect(m.results.filter((r) => r.status === "failed" || r.status === "error")).toHaveLength(8);
  });

  it("dbt: reruns become passedOnRetry results or stay failed", () => {
    const m = mergeSet(DBT);
    const retried = m.results.filter((r) => r.attempts.length > 1);
    expect(retried.length).toBeGreaterThan(0);
    for (const r of retried) {
      expect(r.passedOnRetry).toBe(r.status === "passed");
    }
  });
});
