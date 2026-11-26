import { describe, expect, it } from "vitest";
import {
  analyzeRuns,
  fromProjectFile,
  MAX_PROJECT_RUNS,
  type MergeResult,
  MergeResultSchema,
  ProjectFileError,
  parseProjectFileText,
  projectFileText,
  toProjectFile,
} from "../src/index";

const xml = (n: number) =>
  `<testsuite name="com.A" tests="2"><testcase classname="com.A" name="t" time="1">${
    n % 2 === 0 ? '<failure message="boom 1">trace</failure>' : ""
  }</testcase><testcase classname="com.A" name="only${n}" time="1"/></testsuite>`;

const sample = (): MergeResult =>
  analyzeRuns({
    runs: [1, 2, 3, 4].map((n) => ({
      name: `run0${n}`,
      files: [{ name: `run0${n}/r.xml`, text: xml(n) }],
    })),
  }).merge;

const roundTrip = (merge: MergeResult) =>
  JSON.parse(projectFileText(toProjectFile(merge, "My project"))) as Record<string, unknown>;

const reason = (json: unknown): string => {
  try {
    fromProjectFile(json);
  } catch (error) {
    expect(error).toBeInstanceOf(ProjectFileError);
    return (error as Error).message;
  }
  return "no error";
};

describe("project file", () => {
  it("round-trips a merge unchanged", () => {
    const merge = sample();
    const back = parseProjectFileText(projectFileText(toProjectFile(merge, "P")));
    expect(back).toEqual(merge);
    expect(MergeResultSchema.safeParse(back).success).toBe(true);
  });

  it("is the same bytes for the same data, whatever the input order", () => {
    const merge = sample();
    const shuffled: MergeResult = {
      runs: [...merge.runs].reverse(),
      tests: [...merge.tests].reverse(),
      results: [...merge.results].reverse(),
    };
    expect(projectFileText(toProjectFile(shuffled, "P"))).toBe(
      projectFileText(toProjectFile(merge, "P")),
    );
  });

  it("holds parsed data only", () => {
    const file = roundTrip(sample());
    expect(Object.keys(file).sort()).toEqual([
      "exportedFrom",
      "format",
      "project",
      "results",
      "runs",
      "tests",
      "version",
    ]);
  });

  it("rejects a wrong format and non-objects", () => {
    expect(reason({ format: "ftd-bundle", version: 1 })).toMatch(/Not a Flaky Test Detective/);
    expect(reason(null)).toMatch(/Not a Flaky Test Detective/);
    expect(reason([])).toMatch(/Not a Flaky Test Detective/);
    expect(() => parseProjectFileText("{nope")).toThrow("Not valid JSON");
  });

  it("rejects a newer or unknown version with a clear message", () => {
    const file = roundTrip(sample());
    expect(reason({ ...file, version: 2 })).toMatch(/version 2, from a newer app/);
    expect(reason({ ...file, version: "1" })).toMatch(/Unknown project file version/);
  });

  it("rejects incomplete data", () => {
    const { runs: _runs, ...rest } = roundTrip(sample());
    expect(reason(rest)).toMatch(/damaged or incomplete/);
  });

  it("rejects results that point at a missing run or test", () => {
    const file = roundTrip(sample()) as unknown as MergeResult & Record<string, unknown>;
    const first = file.results[0];
    if (first === undefined) throw new Error("no results");
    expect(reason({ ...file, results: [{ ...first, runId: "nope" }] })).toMatch(/does not list/);
    expect(reason({ ...file, results: [{ ...first, testId: "nope" }] })).toMatch(/does not list/);
  });

  it("rejects duplicate ids", () => {
    const file = roundTrip(sample()) as unknown as MergeResult & Record<string, unknown>;
    const run = file.runs[0];
    const test = file.tests[0];
    const result = file.results[0];
    if (!run || !test || !result) throw new Error("empty");
    expect(reason({ ...file, runs: [run, run] })).toMatch(/same run twice/);
    expect(reason({ ...file, tests: [test, test] })).toMatch(/same test twice/);
    expect(reason({ ...file, results: [result, result] })).toMatch(/two results/);
  });

  it("rejects too many runs before reading them", () => {
    const file = roundTrip(sample());
    const runs = Array.from({ length: MAX_PROJECT_RUNS + 1 }, () => 0);
    expect(reason({ ...file, runs })).toMatch(/more than 2000 runs/);
  });

  it("ignores __proto__ keys and does not pollute Object.prototype", () => {
    const text = projectFileText(toProjectFile(sample(), "P")).replace(
      '"format"',
      '"__proto__": {"polluted": true}, "format"',
    );
    const back = parseProjectFileText(text);
    expect(back.runs).toHaveLength(4);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.hasOwn(back, "polluted")).toBe(false);
  });

  it("rejects text over the size cap before parsing it", () => {
    const text = projectFileText(toProjectFile(sample(), "P"));
    expect(() => parseProjectFileText(text, text.length - 1)).toThrow(/over \d+ MB/);
    expect(() => parseProjectFileText("x".repeat(2 * 1048576), 1048576)).toThrow(
      "Project file is over 1 MB",
    );
    expect(parseProjectFileText(text, text.length).runs).toHaveLength(4);
  });

  it("caps file-only strings and lists", () => {
    const file = roundTrip(sample()) as unknown as {
      project: { name: string };
      runs: Record<string, unknown>[];
      results: { attempts: unknown[] }[];
    } & Record<string, unknown>;
    const run = file.runs[0];
    const result = file.results[0];
    if (!run || !result) throw new Error("empty");
    expect(reason({ ...file, project: { name: "x".repeat(201) } })).toMatch(/damaged/);
    expect(reason({ ...file, runs: [{ ...run, label: "x".repeat(5000) }] })).toMatch(/damaged/);
    expect(reason({ ...file, runs: [{ ...run, commit: "a".repeat(5000) }] })).toMatch(/damaged/);
    const attempt = result.attempts[0];
    expect(
      reason({ ...file, results: [{ ...result, attempts: Array(101).fill(attempt) }] }),
    ).toMatch(/damaged/);
  });

  it("writes a __proto__ key as plain data without changing the object", () => {
    const hostile = JSON.parse('{"__proto__":{"x":1},"b":2,"a":1}');
    const text = projectFileText(hostile);
    expect(text).toContain('"__proto__"');
    expect(text.indexOf('"__proto__"')).toBeLessThan(text.indexOf('"a"'));
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });

  it("accepts an empty project", () => {
    expect(
      parseProjectFileText(
        projectFileText(toProjectFile({ runs: [], tests: [], results: [] }, "E")),
      ),
    ).toEqual({
      runs: [],
      tests: [],
      results: [],
    });
  });
});
