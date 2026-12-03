import { describe, expect, it } from "vitest";
import {
  type MergeResult,
  type Result,
  type Run,
  scoreTests,
  type TestCase,
  trendSeries,
} from "../src/index";

type Cell = "P" | "F" | "E" | "S" | "R" | "-";
const STATUS = { P: "passed", F: "failed", E: "error", S: "skipped", R: "passed" } as const;

/** One string per test, one letter per run: P pass, F fail, E error, S skip, R pass on retry, - absent. */
function build(
  tests: Record<string, string>,
  runExtra: (index: number) => Partial<Run> = () => ({}),
): MergeResult {
  const length = Math.max(...Object.values(tests).map((s) => s.length));
  const runs: Run[] = Array.from({ length }, (_, i) => ({
    id: `r${i}`,
    projectId: "p",
    label: `run${i + 1}`,
    source: "file",
    ...runExtra(i),
  }));
  const results: Result[] = [];
  runs.forEach((run, i) => {
    for (const [testId, line] of Object.entries(tests)) {
      const cell = (line[i] ?? "-") as Cell;
      if (cell === "-") continue;
      results.push({
        runId: run.id,
        testId,
        status: STATUS[cell],
        attempts: [{ status: STATUS[cell] }],
        passedOnRetry: cell === "R",
      });
    }
  });
  const cases: TestCase[] = Object.keys(tests).map((id) => ({
    id,
    suite: "s",
    name: id,
    producer: "gradle",
  }));
  return { runs, tests: cases, results };
}

const isFlaky = (verdict: string) =>
  verdict === "flaky-same-commit" || verdict === "flaky-retry" || verdict === "flipped";

/** The Flaky tab's own answer for the first `count` runs: score that prefix from scratch. */
function flakyOnPrefix(merge: MergeResult, count: number): number {
  const ids = new Set(merge.runs.slice(0, count).map((r) => r.id));
  const prefix: MergeResult = {
    ...merge,
    runs: merge.runs.slice(0, count),
    results: merge.results.filter((r) => ids.has(r.runId)),
  };
  return scoreTests(prefix).filter((s) => isFlaky(s.verdict)).length;
}

describe("trendSeries hand cases", () => {
  // a: P F P P F    b: P P P F F    c: F F F F F (always failing)
  const merge = build({ a: "PFPPF", b: "PPPFF", c: "FFFFF" });
  const points = trendSeries(merge);

  it("has one point per run, in run order, with the run's label", () => {
    expect(points.map((p) => p.label)).toEqual(["run1", "run2", "run3", "run4", "run5"]);
    expect(points.map((p) => p.runId)).toEqual(["r0", "r1", "r2", "r3", "r4"]);
  });

  it("counts tests, failures and the pass rate per run", () => {
    expect(points.map((p) => p.tests)).toEqual([3, 3, 3, 3, 3]);
    expect(points.map((p) => p.failed)).toEqual([1, 2, 1, 2, 3]);
    expect(points.map((p) => p.passRate)).toEqual([2 / 3, 1 / 3, 2 / 3, 1 / 3, 0]);
  });

  it("counts a flip against the test's own previous run (the first run has none)", () => {
    // run2: a P->F; run3: a F->P; run4: b P->F; run5: a P->F
    expect(points.map((p) => p.flips)).toEqual([0, 1, 1, 1, 1]);
  });

  it("flaky so far: a is flipped from run 3 (3 runs, 2 flips), b from run 4, c never", () => {
    expect(points.map((p) => p.flakySoFar)).toEqual([0, 0, 1, 2, 2]);
  });

  it("equals scoreTests on every prefix of runs", () => {
    points.forEach((point, i) => {
      expect(point.flakySoFar).toBe(flakyOnPrefix(merge, i + 1));
    });
  });
});

describe("trendSeries rules", () => {
  it("a skip is no signal: it is not a test run, and does not hide a flip", () => {
    const points = trendSeries(build({ a: "PSF", b: "SSS" }));
    expect(points.map((p) => [p.tests, p.skipped, p.failed])).toEqual([
      [1, 1, 0],
      [0, 2, 0],
      [1, 1, 1],
    ]);
    expect(points[1]?.passRate).toBeUndefined();
    expect(points[0]?.passRate).toBe(1);
    // a: P, (skip), F is a flip across the skip, but only 2 judged runs: not flaky yet
    expect(points.map((p) => p.flips)).toEqual([0, 0, 1]);
    expect(points.map((p) => p.flakySoFar)).toEqual([0, 0, 0]);
  });

  it("a retry-pass counts in its run and makes the test flaky at once", () => {
    const points = trendSeries(build({ a: "PRP", b: "RRP" }));
    expect(points.map((p) => p.retryPasses)).toEqual([1, 2, 0]);
    expect(points.map((p) => p.flakySoFar)).toEqual([1, 2, 2]);
    expect(points.map((p) => p.flips)).toEqual([0, 0, 0]);
  });

  it("an error counts as a failure", () => {
    const points = trendSeries(build({ a: "PE", b: "FP" }));
    expect(points.map((p) => p.failed)).toEqual([1, 1]);
    expect(points.map((p) => p.flips)).toEqual([0, 2]);
  });

  it("a test that is absent from a run is no flip, and appears later without one", () => {
    const points = trendSeries(build({ a: "PP-FP", b: "--FFP" }));
    expect(points.map((p) => p.tests)).toEqual([1, 1, 1, 2, 2]);
    // a: P, P, (gone), F -> flip at run 4, F -> P flip at run 5. b: F, F, P -> flip at run 5.
    expect(points.map((p) => p.flips)).toEqual([0, 0, 0, 1, 2]);
  });

  it("same commit: a pass and a fail on a known commit is flaky from the second run on", () => {
    const merge = build({ a: "PF", b: "PF" }, () => ({ commit: "abc" }));
    expect(trendSeries(merge).map((p) => p.flakySoFar)).toEqual([0, 2]);
    // without a commit, 2 runs are too few for a flip
    expect(trendSeries(build({ a: "PF" })).map((p) => p.flakySoFar)).toEqual([0, 0]);
    // different commits never match
    const apart = build({ a: "PF" }, (i) => ({ commit: `c${i}` }));
    expect(trendSeries(apart).map((p) => p.flakySoFar)).toEqual([0, 0]);
  });

  it("a commit known on only some runs: only known commits can match", () => {
    // Commit on runs 0 and 2 only. a: P (abc), F (unknown), P (abc) -> no commit has both outcomes.
    const some = (i: number) => (i === 0 || i === 2 ? { commit: "abc" } : {});
    expect(trendSeries(build({ a: "PFP" }, some)).map((p) => p.flakySoFar)).toEqual([0, 0, 1]);
    // b: P (abc), P (unknown), F (abc): pass and fail share a known commit at run 3 (flipped needs 3 runs and a flip: also true).
    // c: F, P (unknown), P (abc): no shared commit, but 3 runs with a flip make it flipped too.
    expect(trendSeries(build({ b: "PPF", c: "FPP" }, some)).map((p) => p.flakySoFar)).toEqual([
      0, 0, 2,
    ]);
    // d: P (abc), F (abc) with the runs in between unknown: same commit, flaky at run 3 even with 2 runs of history.
    expect(trendSeries(build({ d: "PSF" }, some)).map((p) => p.flakySoFar)).toEqual([0, 0, 1]);
    // e: pass on an unknown commit, then a fail on a known one: not the same commit, and 2 runs are too few.
    expect(
      trendSeries(build({ e: "PF" }, (i) => (i === 1 ? { commit: "abc" } : {}))).map(
        (p) => p.flakySoFar,
      ),
    ).toEqual([0, 0]);
  });

  it("ignores results of a test that is not in merge.tests, like scoreTests", () => {
    const merge = build({ a: "PPP", ghost: "PFP" });
    const without: MergeResult = { ...merge, tests: merge.tests.filter((t) => t.id !== "ghost") };
    const points = trendSeries(without);
    expect(points.map((p) => p.tests)).toEqual([1, 1, 1]);
    expect(points.map((p) => p.flips)).toEqual([0, 0, 0]);
    expect(points.at(-1)?.flakySoFar).toBe(0);
    expect(points.at(-1)?.flakySoFar).toBe(flakyOnPrefix(without, 3));
  });

  it("minRuns moves the flipped threshold", () => {
    expect(trendSeries(build({ a: "PF" }), { minRuns: 2 }).map((p) => p.flakySoFar)).toEqual([
      0, 1,
    ]);
  });

  it("follows merge.runs order, not result order, and ignores results of unknown runs", () => {
    const merge = build({ a: "PFP" });
    const shuffled: MergeResult = {
      ...merge,
      results: [
        ...[...merge.results].reverse(),
        { runId: "ghost", testId: "a", status: "failed", attempts: [], passedOnRetry: false },
      ],
    };
    expect(trendSeries(shuffled)).toEqual(trendSeries(merge));
  });

  it("copies the start time, and is empty for no runs", () => {
    const merge = build({ a: "PPP" }, (i) => ({ startedAt: `2026-01-0${i + 1}T00:00:00.000Z` }));
    expect(trendSeries(merge).map((p) => p.startedAt)).toEqual([
      "2026-01-01T00:00:00.000Z",
      "2026-01-02T00:00:00.000Z",
      "2026-01-03T00:00:00.000Z",
    ]);
    expect(trendSeries({ runs: [], tests: [], results: [] })).toEqual([]);
    expect(trendSeries(build({ a: "PPP" })).every((p) => !("startedAt" in p))).toBe(true);
  });

  it("is deterministic and does not change its input", () => {
    const merge = build({ a: "PFPF", b: "RRPF" });
    const before = JSON.stringify(merge);
    expect(trendSeries(merge)).toEqual(trendSeries(merge));
    expect(JSON.stringify(merge)).toBe(before);
  });
});

describe("trendSeries equals scoreTests on every prefix (seeded random histories)", () => {
  function rng(seed: number) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), s | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const commitOf = (seed: number, i: number): Partial<Run> => {
    if (seed % 3 === 0) return i % 3 === 1 ? {} : { commit: `c${Math.floor(i / 2)}` };
    return seed % 2 === 0 ? { commit: `c${Math.floor(i / 2)}` } : {};
  };
  const cellOf = (x: number, flakiness: number): Cell => {
    if (x < 0.08) return "-";
    if (x < 0.16) return "S";
    if (x < flakiness * 0.3) return "F";
    if (x < flakiness * 0.38) return "R";
    if (x < flakiness * 0.42) return "E";
    return "P";
  };

  for (let seed = 1; seed <= 25; seed++) {
    it(`seed ${seed}`, () => {
      const next = rng(seed);
      const runCount = 3 + Math.floor(next() * 10);
      const tests: Record<string, string> = {};
      for (let t = 0; t < 12; t++) {
        const flakiness = next();
        let line = "";
        for (let r = 0; r < runCount; r++) line += cellOf(next(), flakiness);
        tests[`t${t}`] = line;
      }
      // Seeds divisible by 2 know every commit (shared by pairs of runs), seeds divisible by 3 only some of them.
      const merge = build(tests, (i) => commitOf(seed, i));
      const points = trendSeries(merge);
      expect(points).toHaveLength(merge.runs.length);
      points.forEach((point, i) => {
        expect(point.flakySoFar, `run ${i + 1}`).toBe(flakyOnPrefix(merge, i + 1));
        expect(point.failed).toBeLessThanOrEqual(point.tests);
        if (i > 0) {
          expect(point.flakySoFar).toBeGreaterThanOrEqual(points[i - 1]?.flakySoFar ?? 0);
        }
      });
    });
  }

  it("the random cases do reach flaky tests of every kind (the check is not vacuous)", () => {
    let flaky = 0;
    let same = 0;
    let retry = 0;
    for (let seed = 1; seed <= 25; seed++) {
      const next = rng(seed);
      const runCount = 3 + Math.floor(next() * 10);
      const tests: Record<string, string> = {};
      for (let t = 0; t < 12; t++) {
        const flakiness = next();
        let line = "";
        for (let r = 0; r < runCount; r++) line += cellOf(next(), flakiness);
        tests[`t${t}`] = line;
      }
      const merge = build(tests, (i) => commitOf(seed, i));
      for (const s of scoreTests(merge)) {
        if (isFlaky(s.verdict)) flaky++;
        if (s.verdict === "flaky-same-commit") same++;
        if (s.verdict === "flaky-retry") retry++;
      }
    }
    expect(flaky).toBeGreaterThan(20);
    expect(same).toBeGreaterThan(0);
    expect(retry).toBeGreaterThan(0);
  });
});

describe("trendSeries speed", () => {
  it("60,000 results (30 runs x 2,000 tests) in one pass, far under a second", () => {
    const tests: Record<string, string> = {};
    let seed = 12345;
    const next = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let t = 0; t < 2000; t++) {
      let line = "";
      for (let r = 0; r < 30; r++) {
        const x = next();
        line += x < 0.02 ? "F" : x < 0.03 ? "R" : x < 0.04 ? "S" : "P";
      }
      tests[`test-${t}`] = line;
    }
    const merge = build(tests, (i) => ({ commit: `c${Math.floor(i / 3)}` }));
    expect(merge.results.length).toBeGreaterThan(55_000);
    const started = performance.now();
    const points = trendSeries(merge);
    const ms = performance.now() - started;
    expect(points).toHaveLength(30);
    expect(points.at(-1)?.flakySoFar).toBeGreaterThan(100);
    // Re-scoring every prefix would be about 15x the work of scoring once (several seconds here).
    expect(ms).toBeLessThan(1500);
  });
});
