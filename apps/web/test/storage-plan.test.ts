import { analyzeRuns, type MergeResult } from "@ftd/core";
import { describe, expect, it } from "vitest";
import {
  flattenRunResults,
  groupResultsByRun,
  mergeFromRecords,
  nextProject,
  panelMessage,
  planSave,
  type RunResults,
  type SavedRecords,
  StorageError,
  sliceByWeight,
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
    expect(plan.runResults).toHaveLength(2);
    expect(plan.runResults.every((r) => r.projectId === "p" && r.results.length === 2)).toBe(true);
    expect(plan.runResults.map((r) => r.runId)).toEqual(plan.runs.map((r) => r.id));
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
    expect(plan.runResults.map((r) => r.runId)).toEqual(plan.runs.map((r) => r.id));
    expect(plan.runResults.flatMap((r) => r.results.map((x) => x.runId))).toEqual(
      plan.runs.flatMap((r) => [r.id, r.id]),
    );
    expect(plan.tests.map((t) => t.name)).toEqual(["only-run3"]);
  });

  it("plans nothing for a repeated import", () => {
    const all = merge("run1", "run2");
    const plan = planSave(all, "p", {
      runIds: new Set(all.runs.map((r) => r.id)),
      testIds: new Set(all.tests.map((t) => t.id)),
    });
    expect(plan).toEqual({ runs: [], tests: [], runResults: [], addedRuns: 0 });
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
      results: flattenRunResults(
        [...plan.runResults].sort((a, b) => (a.runId < b.runId ? -1 : 1)),
        "p",
        100,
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
    const results = flattenRunResults(plan.runResults, "default", 100);
    return { runs: plan.runs, tests: plan.tests, results } satisfies SavedRecords;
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

describe("flattenRunResults", () => {
  const result = (runId: string, testId: string) =>
    ({ runId, testId }) as RunResults["results"][number];
  const record = (runId: string, ...tests: string[]): RunResults => ({
    projectId: "p",
    runId,
    results: tests.map((t) => result(runId, t)),
  });

  it("lists the results of every record in order", () => {
    const all = flattenRunResults([record("a", "t1", "t2"), record("b", "t1")], "p", 10);
    expect(all.map((r) => `${r.runId}:${r.testId}`)).toEqual(["a:t1", "a:t2", "b:t1"]);
  });

  it.each([
    ["a record of another project", [{ ...record("a", "t1"), projectId: "x" }], 10],
    ["a result that belongs to another run", [{ ...record("a"), results: [result("b", "t")] }], 10],
    [
      "a record without a results list",
      [{ projectId: "p", runId: "a" } as unknown as RunResults],
      10,
    ],
    ["more results than allowed in total", [record("a", "1", "2"), record("b", "3", "4")], 3],
    ["a run with more results than allowed", [record("a", "1", "2", "3")], 2],
    ["a result that is null", [{ ...record("a"), results: [null as never] }], 10],
    ["a result that is not an object", [{ ...record("a"), results: ["x" as never] }], 10],
  ])("throws a damaged error for %s", (_name, records, max) => {
    expect(() => flattenRunResults(records, "p", max)).toThrow(StorageError);
  });
});

describe("groupResultsByRun (storage v1 to v2)", () => {
  const old = (projectId: string, runId: string, testId: string) =>
    ({ projectId, runId, testId }) as Parameters<typeof groupResultsByRun>[0][number];

  it("makes one record per run and drops the project id from the results", () => {
    const groups = groupResultsByRun([
      old("p", "r1", "a"),
      old("p", "r1", "b"),
      old("p", "r2", "a"),
    ]);
    expect(groups).toEqual([
      {
        projectId: "p",
        runId: "r1",
        results: [
          { runId: "r1", testId: "a" },
          { runId: "r1", testId: "b" },
        ],
      },
      { projectId: "p", runId: "r2", results: [{ runId: "r2", testId: "a" }] },
    ]);
  });

  it("keeps the same run id of two projects apart and handles an empty store", () => {
    expect(groupResultsByRun([old("p", "r", "a"), old("q", "r", "a")])).toHaveLength(2);
    expect(groupResultsByRun([])).toEqual([]);
  });

  it("loses and invents nothing: the flattened groups equal the old results", () => {
    const merged = merge("run1", "run2", "run3");
    const plan = planSave(merged, "p", none);
    const legacy = plan.runResults.flatMap((g) => g.results.map((r) => ({ ...r, projectId: "p" })));
    const back = flattenRunResults(groupResultsByRun(legacy), "p", 100);
    expect(back).toEqual(merged.results);
  });
});

describe("sliceByWeight", () => {
  it("fills slices up to the limit and gives a heavy item its own slice", () => {
    const slices = sliceByWeight([1, 1, 5, 1, 1, 1], (n) => n, 3);
    expect(slices).toEqual([[1, 1], [5], [1, 1, 1]]);
  });
  it("returns nothing for nothing", () => {
    expect(sliceByWeight([], () => 1, 3)).toEqual([]);
  });
});

describe("toStorageError", () => {
  const named = (name: string) => Object.assign(new Error("raw detail"), { name });

  it.each([
    ["QuotaExceededError", "quota", "no space left"],
    ["SecurityError", "unavailable", "does not allow saving"],
    ["VersionError", "newerVersion", "newer version is open in another tab"],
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

  it("shows storage problems with their own wording in the saved data panel, the rest as damaged", () => {
    expect(panelMessage(new StorageError("tooBig", "too big"))).toBe("too big");
    expect(panelMessage(new StorageError("newerVersion", "newer"))).toBe("newer");
    expect(panelMessage(new StorageError("blocked", "close tabs"))).toBe("close tabs");
    expect(panelMessage(new StorageError("quota", "no space"))).toBe("no space");
    expect(panelMessage(new StorageError("other", "x"))).toContain("looks damaged");
    expect(panelMessage(new Error("raw"))).toContain("looks damaged");
  });

  it("keeps a StorageError and handles non-errors", () => {
    const own = new StorageError("quota", "x");
    expect(toStorageError(own)).toBe(own);
    expect(toStorageError("nope").problem).toBe("other");
    expect(toStorageError(undefined).problem).toBe("other");
  });
});
