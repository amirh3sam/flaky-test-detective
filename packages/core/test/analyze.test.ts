import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { type AnalysisResult, analyzeRuns, groupFilesIntoRuns } from "../src/index";
import { FIXTURES, read, xmlFiles } from "./helpers";

function fixtureFiles(set: string): { path: string; text: string }[] {
  return xmlFiles(join(FIXTURES, set)).map((file) => ({
    path: relative(FIXTURES, file).split(sep).join("/"),
    text: read(file),
  }));
}

const JUNIT = `<testsuite name="s" tests="1"><testcase classname="a.B" name="ok"/></testsuite>`;

describe("groupFilesIntoRuns", () => {
  it("groups files under one run folder and keeps other files apart", () => {
    const runs = groupFilesIntoRuns([
      { path: "run01-123/a.xml", text: "" },
      { path: "run01-123/sub/b.xml", text: "" },
      { path: "run02-456/a.xml", text: "" },
      { path: "other/c.xml", text: "" },
      { path: "d.xml", text: "" },
    ]);
    expect(runs.map((r) => [r.name, r.files.map((f) => f.name)])).toEqual([
      ["run01-123", ["run01-123/a.xml", "run01-123/sub/b.xml"]],
      ["run02-456", ["run02-456/a.xml"]],
      ["other/c.xml", ["other/c.xml"]],
      ["d.xml", ["d.xml"]],
    ]);
  });

  it("finds the run folder below a parent folder, with backslashes, and by commit SHA", () => {
    const runs = groupFilesIntoRuns([
      { path: String.raw`artifacts\run-3\x.xml`, text: "" },
      { path: String.raw`artifacts\run-3\y.xml`, text: "" },
      { path: "9f8e7d6c5b4a/z.xml", text: "" },
      { path: "9f8e7d6c5b4a/w.xml", text: "" },
    ]);
    expect(runs.map((r) => [r.name, r.files.length])).toEqual([
      ["artifacts/run-3", 2],
      ["9f8e7d6c5b4a", 2],
    ]);
  });

  it("does not treat a file called run01.xml or a word like deadbeef as a run folder", () => {
    const runs = groupFilesIntoRuns([
      { path: "run01.xml", text: "" },
      { path: "deadbeef/a.xml", text: "" },
      { path: "deadbeef/b.xml", text: "" },
    ]);
    expect(runs.map((r) => r.name)).toEqual(["run01.xml", "deadbeef/a.xml", "deadbeef/b.xml"]);
  });
});

describe("analyzeRuns", () => {
  it("skips broken and non-JUnit files with a reason and loads the rest", () => {
    const result = analyzeRuns({
      runs: [
        { name: "r1", files: [{ name: "r1/ok.xml", text: JUNIT }] },
        {
          name: "r2",
          files: [
            { name: "r2/ok.xml", text: JUNIT },
            { name: "r2/broken.xml", text: "<testsuite><testcase></testsuite>" },
            { name: "r2/notes.xml", text: "<html><body/></html>" },
            { name: "r2/empty.xml", text: "   " },
            { name: "r2/readme.txt", text: "hello" },
          ],
        },
        { name: "r3", files: [{ name: "r3/bad.xml", text: "nope" }] },
      ],
    });
    expect(result.merge.runs).toHaveLength(2);
    expect(result.merge.tests).toHaveLength(1);
    expect(result.skipped.map((s) => [s.file, s.run, s.code])).toEqual([
      ["r2/broken.xml", "r2", "invalid-xml"],
      ["r2/notes.xml", "r2", "not-junit"],
      ["r2/empty.xml", "r2", "empty"],
      ["r2/readme.txt", "r2", "invalid-xml"],
      ["r3/bad.xml", "r3", "invalid-xml"],
    ]);
    expect(result.skipped[1]?.reason).toBe(
      "Not a JUnit report: root element is <html>, expected <testsuites>",
    );
    expect(result.skipped[2]?.reason).toBe("The file is empty");
    expect(result.skipped.every((s) => !s.reason.includes(s.file))).toBe(true);
  });

  it("returns an empty analysis when nothing can be read", () => {
    const result = analyzeRuns({ runs: [{ name: "x", files: [{ name: "x.xml", text: "<a/>" }] }] });
    expect(result.merge.runs).toEqual([]);
    expect(result.stats).toEqual([]);
    expect(result.skipped).toHaveLength(1);
    expect(analyzeRuns({ runs: [] }).skipped).toEqual([]);
  });

  it("reports progress from 0 to the file count, one event per file", () => {
    const events: { done: number; total: number; file?: string }[] = [];
    analyzeRuns(
      {
        runs: [
          { name: "a", files: [{ name: "a.xml", text: JUNIT }] },
          { name: "b", files: [{ name: "b.xml", text: "x" }] },
        ],
      },
      { onProgress: (p) => events.push({ ...p }) },
    );
    expect(events).toEqual([
      { done: 0, total: 2 },
      { done: 1, total: 2, file: "a.xml" },
      { done: 2, total: 2, file: "b.xml" },
    ]);
  });

  it("applies hints per run name", () => {
    const result = analyzeRuns(
      { runs: [{ name: "r", files: [{ name: "r/a.xml", text: JUNIT }] }] },
      { hints: { r: { commit: "abcdef1234567" } } },
    );
    expect(result.merge.runs[0]?.commit).toBe("abcdef1234567");
  });

  it("survives a structured clone (plain data only)", () => {
    const result = analyzeRuns({
      runs: groupFilesIntoRuns(fixtureFiles("playwright/template-retries")),
    });
    expect(structuredClone(result)).toEqual(result);
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  });
});

describe("analyzeRuns on real fixture sets", () => {
  const analyze = (set: string): AnalysisResult =>
    analyzeRuns({ runs: groupFilesIntoRuns(fixtureFiles(set)) });

  it("Playwright with retries: 12 runs, 8 tests, retry-passes make flaky-retry tests", () => {
    const result = analyze("playwright/template-retries");
    expect(result.skipped).toEqual([]);
    expect(result.merge.runs).toHaveLength(12);
    expect(result.merge.tests).toHaveLength(8);
    expect(result.stats.filter((s) => s.verdict === "flaky-retry")).toHaveLength(2);
    expect(result.clusters.length).toBeGreaterThan(0);
    expect(result.durations.length).toBeGreaterThan(0);
    expect(result.merge.results.some((r) => r.signature !== undefined)).toBe(true);
  });

  it("Gradle Kafka: files in run folders are grouped into 12 runs", () => {
    const result = analyze("gradle/kafka-flaky-jdk17");
    expect(result.merge.runs).toHaveLength(12);
    expect(result.skipped).toEqual([]);
    expect(result.merge.tests).toHaveLength(18);
  });

  it("Cucumber: 23 runs", () => {
    expect(analyze("cucumber/cucumber-java-framework").merge.runs).toHaveLength(23);
  });
});

describe("groupFilesIntoRuns folder rules", () => {
  const names = (paths: string[]) =>
    groupFilesIntoRuns(paths.map((path) => ({ path, text: "" }))).map((r) => r.name);

  it("accepts RUN01 and run_3 folders", () => {
    expect(names(["RUN01/a.xml", "RUN01/b.xml", "run_3/c.xml"])).toEqual(["RUN01", "run_3"]);
  });

  it("treats run-2024-report as a run folder but not runner", () => {
    // `run-2024` matches (digits then a separator): documented, a dated folder is a run folder.
    expect(names(["run-2024-report/a.xml", "run-2024-report/b.xml"])).toEqual(["run-2024-report"]);
    expect(names(["runner/a.xml", "runner/b.xml"])).toEqual(["runner/a.xml", "runner/b.xml"]);
  });

  it("keeps duplicate paths together in the same run", () => {
    const runs = groupFilesIntoRuns([
      { path: "run1/a.xml", text: "" },
      { path: "run1/a.xml", text: "" },
    ]);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.files).toHaveLength(2);
  });
});

describe("analyzeRuns input caps and skip text", () => {
  const run = (count: number) => ({
    name: "r",
    files: Array.from({ length: count }, (_, i) => ({ name: `r/${i}.xml`, text: JUNIT })),
  });

  it("skips files past the file count with a visible reason", () => {
    const result = analyzeRuns({ runs: [run(5)] }, { maxFiles: 3 });
    expect(result.merge.runs).toHaveLength(1);
    expect(result.skipped.map((s) => s.file)).toEqual(["r/3.xml", "r/4.xml"]);
    expect(result.skipped[0]?.reason).toBe("Skipped: more than 3 files in one import");
  });

  it("skips files past the total size and keeps the ones that fit", () => {
    const result = analyzeRuns({ runs: [run(4)] }, { maxTotalChars: JUNIT.length * 2 + 1 });
    expect(result.skipped).toHaveLength(2);
    expect(result.skipped[0]?.reason).toMatch(/^Skipped: the import is over \d+ MB in total$/);
  });

  it("still reports progress for capped files", () => {
    let last: { done: number; total: number } | undefined;
    analyzeRuns({ runs: [run(4)] }, { maxFiles: 1, onProgress: (p) => (last = p) });
    expect(last).toEqual({ done: 4, total: 4, file: "r/3.xml" });
  });

  it("truncates and cleans file names and reasons", () => {
    const evil = `a\u202Eb\u0007${"x".repeat(500)}\n.xml`;
    const result = analyzeRuns({ runs: [{ name: evil, files: [{ name: evil, text: "<a" }] }] });
    const [entry] = result.skipped;
    expect(entry?.file.length).toBeLessThanOrEqual(200);
    expect(entry?.run.length).toBeLessThanOrEqual(200);
    expect(entry?.reason.length).toBeLessThanOrEqual(200);
    expect(entry?.file).not.toContain("‮");
    expect(entry?.file).not.toContain("\u0007");
    expect(entry?.file).not.toContain("\n");
  });
});
