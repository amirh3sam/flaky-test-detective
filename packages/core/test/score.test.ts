import { describe, expect, it } from "vitest";
import {
  DEFAULT_WEIGHTS,
  type MergeResult,
  type Observation,
  type Result,
  scoreSeries,
  scoreTests,
  TestStatsSchema,
} from "../src/index";

const P = (extra: Partial<Observation> = {}): Observation => ({
  failed: false,
  passedOnRetry: false,
  ...extra,
});
const F = (extra: Partial<Observation> = {}): Observation => ({
  failed: true,
  passedOnRetry: false,
  ...extra,
});
const R = (extra: Partial<Observation> = {}): Observation => P({ passedOnRetry: true, ...extra });
const many = <T>(n: number, make: () => T): T[] => Array.from({ length: n }, make);
const of = (...parts: (Observation | Observation[])[]): Observation[] => parts.flat();
const stats = (series: Observation[], options = {}) => scoreSeries("t", series, options);

describe("scoreSeries hand cases: 100 x (.45 flip + .25 fail' + .2 retry + .1 recency)", () => {
  it("always passes (10 runs): every part is 0 -> 0, stable", () => {
    expect(stats(many(10, P))).toMatchObject({
      runs: 10,
      fails: 0,
      flips: 0,
      score: 0,
      verdict: "stable",
      sameCommitFlake: false,
    });
  });

  it("always fails (10 runs): flip 0, fail' = 2*min(1,0) = 0, recency 0 -> 0, consistently-failing", () => {
    expect(stats(many(10, F))).toMatchObject({
      fails: 10,
      flips: 0,
      score: 0,
      verdict: "consistently-failing",
    });
  });

  it("alternates PF x5 (10 runs): 100x(.45x9/9 + .25x1 + 0 + .1x5/5) = 80, flipped", () => {
    const series = of(...many(5, () => [P(), F()]));
    expect(stats(series)).toMatchObject({
      runs: 10,
      fails: 5,
      flips: 9,
      score: 80,
      verdict: "flipped",
    });
  });

  it("one fail in the last of 10: 100x(.45/9 + .25x.2 + .1x1/5) = 5+5+2 = 12, flipped", () => {
    expect(stats(of(many(9, P), [F()]))).toMatchObject({ flips: 1, score: 12, verdict: "flipped" });
  });

  it("recency: the same single fail at run 1 scores lower (5+5+0 = 10) than at run 10 (12)", () => {
    const old = stats(of([F()], many(9, P)));
    expect(old.score).toBe(10);
    expect(old.score).toBeLessThan(stats(of(many(9, P), [F()])).score);
  });

  it("retry-pass once in 10 (last run): 100x(0 + 0 + .2x1/10 + .1x1/5) = 2+2 = 4, flaky-retry", () => {
    expect(stats(of(many(9, P), [R()]))).toMatchObject({
      runs: 10,
      fails: 0,
      flips: 0,
      retriesPassed: 1,
      score: 4,
      verdict: "flaky-retry",
      sameCommitFlake: false,
    });
  });

  it("a retry-pass counts as a pass for flips: F R P is 1 flip", () => {
    expect(stats([F(), R(), P()])).toMatchObject({ flips: 1, fails: 1, retriesPassed: 1 });
  });

  it("same known commit, P F P: 100x(.45x2/2 + .25x2/3 + 0 + .1x2/3) = 45+16.67+6.67 -> 68", () => {
    const sha = "abc1234";
    const result = stats([P({ commit: sha }), F({ commit: sha }), P({ commit: sha })]);
    expect(result).toMatchObject({
      score: 68,
      verdict: "flaky-same-commit",
      sameCommitFlake: true,
    });
  });

  it("pass and fail on different commits is only flipped", () => {
    const result = stats([
      P({ commit: "aaa1111" }),
      F({ commit: "bbb2222" }),
      P({ commit: "ccc3333" }),
    ]);
    expect(result).toMatchObject({ verdict: "flipped", sameCommitFlake: false });
  });

  it("flips with unknown commits are 'flipped', never same-commit", () => {
    const result = stats(of(many(3, P), many(3, F), many(3, P)));
    expect(result.verdict).toBe("flipped");
    expect(result.sameCommitFlake).toBe(false);
  });

  it("a known commit on one side only (the other unknown) is not same-commit", () => {
    expect(stats([P({ commit: "abc1234" }), F(), P()]).verdict).toBe("flipped");
  });

  it("fewer than 3 runs: insufficient with score 0, even if it flipped", () => {
    expect(stats([P(), F()])).toMatchObject({
      runs: 2,
      flips: 1,
      score: 0,
      verdict: "insufficient",
    });
    expect(stats([])).toMatchObject({ runs: 0, score: 0, verdict: "insufficient" });
  });

  it("a single run with a retry-pass: flaky-retry, 100x(.2x1/1 + .1x1/1) = 30", () => {
    expect(stats([R()])).toMatchObject({
      verdict: "flaky-retry",
      score: 30,
      sameCommitFlake: false,
    });
  });

  it("no runs is insufficient with score 0 even when minRuns is 0", () => {
    expect(stats([], { minRuns: 0 })).toMatchObject({ runs: 0, score: 0, verdict: "insufficient" });
  });

  it("known-commit evidence beats a retry-pass: flaky-same-commit", () => {
    const sha = "abc1234";
    expect(stats([R({ commit: sha }), F({ commit: sha })]).verdict).toBe("flaky-same-commit");
  });

  it("fewer than 3 runs but flaky evidence still wins over insufficient", () => {
    expect(stats([P({ commit: "abc1234" }), F({ commit: "abc1234" })]).verdict).toBe(
      "flaky-same-commit",
    );
  });

  it("minRuns is tunable", () => {
    expect(stats([P(), F()], { minRuns: 2 }).verdict).toBe("flipped");
    expect(stats(many(4, P), { minRuns: 5 }).verdict).toBe("insufficient");
  });

  it("P P P F F F is 1 flip -> flipped, not consistently failing", () => {
    expect(stats(of(many(3, P), many(3, F))).verdict).toBe("flipped");
  });

  it("weights override: only fail' counts -> PF x5 = 25; partial overrides keep the rest", () => {
    const series = of(...many(5, () => [P(), F()]));
    const failOnly = { flip: 0, fail: 0.25, retryPass: 0, recency: 0 };
    expect(stats(series, { weights: failOnly }).score).toBe(25);
    expect(stats(series, { weights: { flip: 0 } }).score).toBe(35); // 25 + 10
    expect(DEFAULT_WEIGHTS).toEqual({ flip: 0.45, fail: 0.25, retryPass: 0.2, recency: 0.1 });
  });

  it("the score is clamped to 100", () => {
    const big = { flip: 5, fail: 5, retryPass: 5, recency: 5 };
    expect(stats(of(...many(5, () => [P(), F()])), { weights: big }).score).toBe(100);
  });

  it("median and cv of durations: [10, 20, 30] -> median 20, cv = sqrt(200/3)/20", () => {
    const result = stats([P({ durationMs: 10 }), P({ durationMs: 20 }), P({ durationMs: 30 })]);
    expect(result.medianMs).toBe(20);
    expect(result.cv).toBeCloseTo(Math.sqrt(200 / 3) / 20, 10);
    expect(stats([P({ durationMs: 10 }), P({ durationMs: 20 })]).medianMs).toBe(15);
  });

  it("no durations: no median or cv; one duration: median only; zero mean: no cv", () => {
    expect(stats(many(3, P))).not.toHaveProperty("medianMs");
    const one = stats([P({ durationMs: 5 }), P(), P()]);
    expect(one.medianMs).toBe(5);
    expect(one).not.toHaveProperty("cv");
    expect(stats([P({ durationMs: 0 }), P({ durationMs: 0 })])).not.toHaveProperty("cv");
  });

  it("is deterministic and the output matches the schema", () => {
    const series = of([P(), F(), R()], many(4, P));
    expect(stats(series)).toEqual(stats(series));
    expect(TestStatsSchema.safeParse(stats(series)).success).toBe(true);
  });
});

describe("scoreTests on a hand-made MergeResult", () => {
  const run = (n: number, commit?: string) => ({
    id: `r${n}`,
    projectId: "p",
    label: `run${n}`,
    source: "file" as const,
    ...(commit === undefined ? {} : { commit }),
  });
  const test = (id: string) => ({ id, suite: "s", name: id, producer: "unknown" as const });
  const result = (
    n: number,
    testId: string,
    status: Result["status"],
    extra: Partial<Result> = {},
  ): Result => ({
    runId: `r${n}`,
    testId,
    status,
    attempts: [{ status }],
    passedOnRetry: false,
    ...extra,
  });

  it("skips are ignored, results are read in run order, ties sort by id", () => {
    const merge: MergeResult = {
      runs: [run(1), run(2), run(3), run(4)],
      tests: [test("a"), test("b"), test("flip"), test("skippy")],
      // flip's results are listed out of run order on purpose
      results: [
        result(4, "flip", "passed", { durationMs: 40 }),
        result(1, "flip", "passed"),
        result(3, "flip", "failed"),
        result(2, "flip", "skipped"),
        result(1, "a", "passed"),
        result(2, "a", "passed"),
        result(3, "a", "passed"),
        result(1, "b", "passed"),
        result(2, "b", "passed"),
        result(3, "b", "passed"),
        result(1, "skippy", "skipped"),
        result(2, "skippy", "skipped"),
        result(3, "skippy", "skipped"),
      ],
    };
    const out = scoreTests(merge);
    expect(out.map((s) => s.testId)).toEqual(["flip", "a", "b", "skippy"]);
    // flip is P F P once the skip is dropped: flips 2 -> 45 + 16.67 + 6.67 = 68
    expect(out[0]).toMatchObject({
      runs: 3,
      fails: 1,
      flips: 2,
      score: 68,
      verdict: "flipped",
      medianMs: 40,
    });
    expect(out[1]).toMatchObject({ runs: 3, verdict: "stable", score: 0 });
    expect(out[3]).toMatchObject({ runs: 0, verdict: "insufficient" });
    expect(scoreTests({ ...merge, results: [...merge.results].reverse() })).toEqual(out);
  });

  it("error is a fail; passedOnRetry on a failed result is ignored; commit comes from the run", () => {
    const merge: MergeResult = {
      runs: [run(1, "abc1234"), run(2, "abc1234"), run(3, "def5678")],
      tests: [test("e"), test("x")],
      results: [
        result(1, "e", "passed"),
        result(2, "e", "error"),
        result(3, "e", "passed"),
        result(1, "x", "failed", { passedOnRetry: true }),
        result(2, "x", "failed"),
        result(3, "x", "failed"),
      ],
    };
    const out = scoreTests(merge);
    expect(out.find((s) => s.testId === "e")).toMatchObject({
      fails: 1,
      verdict: "flaky-same-commit",
    });
    expect(out.find((s) => s.testId === "x")).toMatchObject({
      retriesPassed: 0,
      verdict: "consistently-failing",
    });
  });
});

describe("scoreTests ordering and input edge cases", () => {
  const run = (n: number) => ({
    id: `r${n}`,
    projectId: "p",
    label: `run${n}`,
    source: "file" as const,
  });
  const test = (id: string) => ({ id, suite: "s", name: id, producer: "unknown" as const });
  const res = (n: number, testId: string, status: Result["status"], passedOnRetry = false) => ({
    runId: `r${n}`,
    testId,
    status,
    attempts: [{ status }],
    passedOnRetry,
  });

  it("sorts by verdict strength first, then score, then id", () => {
    const merge: MergeResult = {
      runs: [run(1), run(2), run(3), run(4), run(5)],
      tests: ["retry", "flip", "dead", "ok", "new"].map(test),
      results: [
        // retry: one retry-pass in the first run -> 100x(.2/5) = 4, below "flip" by score
        res(1, "retry", "passed", true),
        ...[2, 3, 4, 5].map((n) => res(n, "retry", "passed")),
        ...[1, 2, 3, 4, 5].map((n) => res(n, "flip", n % 2 === 0 ? "failed" : "passed")),
        ...[1, 2, 3, 4, 5].map((n) => res(n, "dead", "failed")),
        ...[1, 2, 3, 4, 5].map((n) => res(n, "ok", "passed")),
        res(1, "new", "passed"),
      ],
    };
    const out = scoreTests(merge);
    expect(out.map((s) => s.testId)).toEqual(["retry", "flip", "dead", "ok", "new"]);
    expect(out.map((s) => s.verdict)).toEqual([
      "flaky-retry",
      "flipped",
      "consistently-failing",
      "stable",
      "insufficient",
    ]);
    expect(out[0]?.score).toBeLessThan(out[1]?.score ?? 0);
  });

  it("a test missing from some runs is scored only on the runs it appears in", () => {
    const merge: MergeResult = {
      runs: [run(1), run(2), run(3), run(4)],
      tests: [test("late")],
      results: [res(2, "late", "passed"), res(3, "late", "failed"), res(4, "late", "passed")],
    };
    expect(scoreTests(merge)[0]).toMatchObject({ runs: 3, fails: 1, flips: 2, verdict: "flipped" });
  });

  it("results of a run that is not in runs are ignored", () => {
    const merge: MergeResult = {
      runs: [run(1), run(2), run(3)],
      tests: [test("a")],
      results: [
        res(1, "a", "passed"),
        res(2, "a", "passed"),
        res(3, "a", "passed"),
        res(9, "a", "failed"),
      ],
    };
    expect(scoreTests(merge)[0]).toMatchObject({ runs: 3, fails: 0, verdict: "stable" });
  });
});
