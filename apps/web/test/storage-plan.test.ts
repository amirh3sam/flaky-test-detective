import { analyzeRuns, type MergeResult } from "@ftd/core";
import { describe, expect, it } from "vitest";
import {
  mergeFromRecords,
  nextProject,
  planSave,
  StorageError,
  toStorageError,
} from "../src/lib/storage-plan";

const report = (name: string, cases: [string, boolean][]) => ({
  name,
  files: [
    {
      name: `${name}/r.xml`,
      text: `<testsuite name="s">${cases
        .map(
          ([test, fails]) =>
            `<testcase classname="s" name="${test}">${fails ? '<failure message="boom"/>' : ""}</testcase>`,
        )
        .join("")}</testsuite>`,
    },
  ],
});

const merge = (...names: string[]): MergeResult =>
  analyzeRuns({
    runs: names.map((name) =>
      report(name, [
        ["a", name.endsWith("2")],
        [`only-${name}`, false],
      ]),
    ),
  }).merge;

const none = { runIds: new Set<string>(), testIds: new Set<string>() };

describe("planSave", () => {
  it("writes everything for an empty store, tagged with the project id", () => {
    const plan = planSave(merge("run1", "run2"), "p", none);
    expect(plan.addedRuns).toBe(2);
    expect(plan.runs.every((r) => r.projectId === "p")).toBe(true);
    expect(plan.results).toHaveLength(4);
    expect(plan.results.every((r) => r.projectId === "p")).toBe(true);
    expect(plan.tests.map((t) => t.id)).toHaveLength(3);
  });

  it("skips runs and tests that are stored, with the results of those runs", () => {
    const first = merge("run1", "run2");
    const second = merge("run2", "run3");
    const plan = planSave(second, "p", {
      runIds: new Set(first.runs.map((r) => r.id)),
      testIds: new Set(first.tests.map((t) => t.id)),
    });
    expect(plan.addedRuns).toBe(1);
    expect(plan.runs.map((r) => r.label)).toEqual(["run3"]);
    expect(plan.results.map((r) => r.runId)).toEqual(plan.runs.flatMap((r) => [r.id, r.id]));
    expect(plan.tests.map((t) => t.name)).toEqual(["only-run3"]);
  });

  it("plans nothing for a repeated import", () => {
    const all = merge("run1", "run2");
    const plan = planSave(all, "p", {
      runIds: new Set(all.runs.map((r) => r.id)),
      testIds: new Set(all.tests.map((t) => t.id)),
    });
    expect(plan).toEqual({ runs: [], tests: [], results: [], addedRuns: 0 });
  });
});

describe("nextProject", () => {
  it("creates the default project and keeps name and creation time later", () => {
    const first = nextProject(undefined, ["r1"], () => "2026-01-01T00:00:00.000Z");
    expect(first).toEqual({
      id: "default",
      name: "My project",
      createdAt: "2026-01-01T00:00:00.000Z",
      runIds: ["r1"],
    });
    const next = nextProject(first, ["r1", "r2"], () => "later");
    expect(next).toEqual({ ...first, runIds: ["r1", "r2"] });
  });
});

describe("mergeFromRecords", () => {
  it("round-trips a merge from records in key order", () => {
    const original = merge("run1", "run2", "run10");
    const plan = planSave(original, "p", none);
    // IndexedDB gives records back sorted by key, not in run order.
    const byKey = {
      runs: [...plan.runs].sort((a, b) => (a.id < b.id ? -1 : 1)),
      tests: [...plan.tests].reverse(),
      results: [...plan.results].sort((a, b) =>
        `${a.runId}${a.testId}` < `${b.runId}${b.testId}` ? -1 : 1,
      ),
    };
    // Runs come back with the stored project id; everything else is as imported.
    expect(mergeFromRecords(byKey, "p")).toEqual({
      ...original,
      runs: original.runs.map((run) => ({ ...run, projectId: "p" })),
    });
  });
});

describe("mergeFromRecords checks what it reads", () => {
  const records = () => {
    const plan = planSave(merge("run1", "run2"), "default", none);
    return { runs: plan.runs, tests: plan.tests, results: plan.results };
  };

  it("accepts valid records of the project", () => {
    expect(mergeFromRecords(records()).runs).toHaveLength(2);
  });

  type Records = ReturnType<typeof records>;
  const damages: [string, (r: Records) => void][] = [
    ["a run with no label", (r) => Object.assign(r.runs, [{ ...r.runs[0], label: "" }])],
    ["a run of another project", (r) => Object.assign(r.runs, [{ ...r.runs[0], projectId: "x" }])],
    [
      "a test of another project",
      (r) => Object.assign(r.tests, [{ ...r.tests[0], projectId: "x" }]),
    ],
    [
      "a result with a bad status",
      (r) => Object.assign(r.results, [{ ...r.results[0], status: "nope" }]),
    ],
    [
      "a result of another project",
      (r) => Object.assign(r.results, [{ ...r.results[0], projectId: "x" }]),
    ],
  ];
  it.each(damages)("throws a damaged error for %s", (_name, damage) => {
    const data = records();
    damage(data);
    expect(() => mergeFromRecords(data)).toThrow(StorageError);
    try {
      mergeFromRecords(data);
    } catch (error) {
      expect((error as StorageError).problem).toBe("damaged");
    }
  });
});

describe("toStorageError", () => {
  const named = (name: string) => Object.assign(new Error("raw detail"), { name });

  it.each([
    ["QuotaExceededError", "quota", "no space left"],
    ["SecurityError", "unavailable", "does not allow saving"],
    ["InvalidStateError", "other", "Saving in this browser failed"],
    ["UnknownError", "other", "Saving in this browser failed"],
    ["SomethingElse", "other", "Saving in this browser failed"],
  ])("%s gives a %s message", (name, problem, text) => {
    const error = toStorageError(named(name));
    expect(error).toBeInstanceOf(StorageError);
    expect(error.problem).toBe(problem);
    expect(error.message).toContain(text);
    expect(error.message).not.toContain("raw detail");
  });

  it("keeps a StorageError and handles non-errors", () => {
    const own = new StorageError("quota", "x");
    expect(toStorageError(own)).toBe(own);
    expect(toStorageError("nope").problem).toBe("other");
    expect(toStorageError(undefined).problem).toBe("other");
  });
});
