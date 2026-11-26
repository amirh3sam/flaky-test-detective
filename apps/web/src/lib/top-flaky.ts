import type { AnalysisResult, Verdict } from "@ftd/core";

const FLAKY: Verdict[] = ["flaky-same-commit", "flaky-retry", "flipped"];
const STRENGTH: Partial<Record<Verdict, number>> = {
  "flaky-same-commit": 0,
  "flaky-retry": 1,
  flipped: 2,
};
export const TOP = 5;

export interface TopFlaky {
  testId: string;
  name: string;
  suite: string;
  verdict: Verdict;
  score: number;
}

/** Flaky verdicts only, strongest verdict first, then score, then id (same order as the Markdown report). */
export function topFlaky(result: AnalysisResult, limit = TOP): { total: number; top: TopFlaky[] } {
  const tests = new Map(result.merge.tests.map((test) => [test.id, test]));
  const flaky = result.stats
    .filter((stat) => FLAKY.includes(stat.verdict))
    .sort(
      (a, b) =>
        (STRENGTH[a.verdict] ?? 9) - (STRENGTH[b.verdict] ?? 9) ||
        b.score - a.score ||
        a.testId.localeCompare(b.testId),
    );
  return {
    total: flaky.length,
    top: flaky.slice(0, limit).map((stat) => ({
      testId: stat.testId,
      name: tests.get(stat.testId)?.name ?? stat.testId,
      suite: tests.get(stat.testId)?.suite ?? "",
      verdict: stat.verdict,
      score: stat.score,
    })),
  };
}
