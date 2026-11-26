import { describe, expect, it } from "vitest";
import {
  type DurationRow,
  DurationRowSchema,
  durationStats,
  type MergeResult,
  mostVariableTests,
  type Result,
  scoreTests,
  slowestTests,
  suites,
} from "../src/index";

function merge(
  tests: { id: string; suite?: string }[],
  runCount: number,
  results: Record<string, (number | "skip" | undefined | null)[]>,
): MergeResult {
  const runs = Array.from({ length: runCount }, (_, i) => ({
    id: `r${i}`,
    projectId: "p",
    label: `run${i}`,
    source: "file" as const,
  }));
  const all: Result[] = [];
  for (const [testId, list] of Object.entries(results)) {
    list.forEach((d, i) => {
      if (d === null) return; // no result in this run
      all.push({
        runId: `r${i}`,
        testId,
        status: d === "skip" ? "skipped" : "passed",
        ...(typeof d === "number" ? { durationMs: d } : {}),
        attempts: [{ status: d === "skip" ? "skipped" : "passed" }],
        passedOnRetry: false,
      });
    });
  }
  return {
    runs,
    tests: tests.map((t) => ({
      id: t.id,
      suite: t.suite ?? "",
      name: t.id,
      producer: "gradle" as const,
    })),
    results: all,
  };
}

const row = (
  id: string,
  medianMs: number,
  cv: number | undefined,
  extra: Partial<DurationRow> = {},
) =>
  ({
    testId: id,
    suite: "",
    name: id,
    medianMs,
    cv,
    samples: 5,
    series: [],
    ...extra,
  }) as DurationRow;

describe("durationStats", () => {
  it("median of an odd and an even count, cv, samples", () => {
    const m = merge([{ id: "odd" }, { id: "even" }], 4, {
      odd: [100, 300, 200, null],
      even: [100, 200, 300, 400],
    });
    const rows = durationStats(m);
    const odd = rows.find((r) => r.testId === "odd");
    const even = rows.find((r) => r.testId === "even");
    expect(odd).toMatchObject({ medianMs: 200, samples: 3, series: [100, 300, 200, null] });
    expect(odd?.cv).toBeCloseTo(Math.sqrt(20000 / 3) / 200, 10);
    expect(even).toMatchObject({ medianMs: 250, samples: 4 });
    for (const r of rows) expect(DurationRowSchema.safeParse(r).success).toBe(true);
  });

  it("cv is 0 for equal durations, absent for one sample or a zero mean", () => {
    const m = merge([{ id: "same" }, { id: "one" }, { id: "zero" }], 3, {
      same: [50, 50, 50],
      one: [70, null, null],
      zero: [0, 0, 0],
    });
    const byId = new Map(durationStats(m).map((r) => [r.testId, r]));
    expect(byId.get("same")?.cv).toBe(0);
    expect(byId.get("one")).toMatchObject({ medianMs: 70, samples: 1 });
    expect(byId.get("one")?.cv).toBeUndefined();
    expect(byId.get("zero")).toMatchObject({ medianMs: 0 });
    expect(byId.get("zero")?.cv).toBeUndefined();
  });

  it("skipped results and missing durations are null gaps; tests without any duration are left out", () => {
    const m = merge([{ id: "a" }, { id: "none" }, { id: "skipped" }], 4, {
      a: [10, "skip", undefined, 30],
      none: [undefined, undefined, null, null],
      skipped: ["skip", "skip", "skip", "skip"],
    });
    const rows = durationStats(m);
    expect(rows.map((r) => r.testId)).toEqual(["a"]);
    expect(rows[0]).toMatchObject({ series: [10, null, null, 30], samples: 2, medianMs: 20 });
  });

  it("ignores results of runs that are not in `runs`", () => {
    const m = merge([{ id: "a" }], 1, { a: [10] });
    m.results.push({ ...(m.results[0] as Result), runId: "ghost", durationMs: 99999 });
    expect(durationStats(m)[0]).toMatchObject({ series: [10], medianMs: 10 });
  });

  it("reuses the numbers from scoreTests when given", () => {
    const m = merge([{ id: "a" }], 3, { a: [10, 20, 60] });
    expect(durationStats(m, scoreTests(m))).toEqual(durationStats(m));
  });
});

describe("slowestTests", () => {
  const rows = [row("b", 100, 0.1), row("a", 100, 0.2), row("c", 300, 0.3), row("d", 50, 0.4)];

  it("sorts by median desc then id and applies the limit", () => {
    expect(slowestTests(rows).map((r) => r.testId)).toEqual(["c", "a", "b", "d"]);
    expect(slowestTests(rows, { limit: 2 }).map((r) => r.testId)).toEqual(["c", "a"]);
  });

  it("filters by suite, does not reorder the input, defaults to 20", () => {
    const withSuites = [row("x", 10, 0, { suite: "S1" }), row("y", 20, 0, { suite: "S2" })];
    expect(slowestTests(withSuites, { suite: "S1" }).map((r) => r.testId)).toEqual(["x"]);
    expect(withSuites.map((r) => r.testId)).toEqual(["x", "y"]);
    const many = Array.from({ length: 30 }, (_, i) => row(`t${String(i).padStart(2, "0")}`, i, 0));
    expect(slowestTests(many)).toHaveLength(20);
  });
});

describe("mostVariableTests", () => {
  it("sorts by cv desc then id", () => {
    const rows = [row("b", 200, 0.5), row("a", 200, 0.5), row("c", 200, 0.9)];
    expect(mostVariableTests(rows).map((r) => r.testId)).toEqual(["c", "a", "b"]);
  });

  it("guards: too few samples, tiny median and missing cv are skipped; limits are tunable", () => {
    const rows = [
      row("noisy", 3, 2),
      row("few", 500, 3, { samples: 2 }),
      row("nocv", 500, undefined),
      row("ok", 100, 0.4),
      row("exact", 100, 0.3, { samples: 3 }),
    ];
    expect(mostVariableTests(rows).map((r) => r.testId)).toEqual(["ok", "exact"]);
    expect(mostVariableTests(rows, { minSamples: 2, minMedianMs: 0 }).map((r) => r.testId)).toEqual(
      ["few", "noisy", "ok", "exact"],
    );
    expect(mostVariableTests(rows, { limit: 1 })).toHaveLength(1);
  });

  it("filters by suite", () => {
    const rows = [row("x", 200, 0.9, { suite: "A" }), row("y", 200, 0.5, { suite: "B" })];
    expect(mostVariableTests(rows, { suite: "B" }).map((r) => r.testId)).toEqual(["y"]);
  });
});

describe("suites", () => {
  it("lists distinct non-empty suites sorted", () => {
    const rows = [
      row("1", 1, 0, { suite: "b" }),
      row("2", 1, 0, { suite: "a" }),
      row("3", 1, 0, { suite: "b" }),
      row("4", 1, 0),
    ];
    expect(suites(rows)).toEqual(["a", "b"]);
  });
});
