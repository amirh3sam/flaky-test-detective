import type { ParsedCase } from "../../model/types";
import { compactAttempt } from "./shared";

const isFailing = (testCase: ParsedCase) =>
  testCase.status === "failed" || testCase.status === "error";

const sameTest = (a: ParsedCase, b: ParsedCase) => a.classname === b.classname && a.name === b.name;

/**
 * Gradle's test retry plugin writes every try as its own <testcase>, back to back. A run of
 * adjacent same-name cases that fails until its last entry passes is one flaky case; any other
 * pattern (including same-name cases that are not adjacent) is left alone.
 */
export function mergeGradleRetries(cases: ParsedCase[]): ParsedCase[] {
  const result: ParsedCase[] = [];
  let index = 0;
  while (index < cases.length) {
    let end = index + 1;
    while (end < cases.length && sameTest(cases[index] as ParsedCase, cases[end] as ParsedCase)) {
      end++;
    }
    const run = cases.slice(index, end);
    result.push(...(isRetryRun(run) ? [mergeRun(run)] : run));
    index = end;
  }
  return result;
}

function isRetryRun(run: ParsedCase[]): boolean {
  const last = run[run.length - 1];
  return run.length >= 2 && last?.status === "passed" && run.slice(0, -1).every(isFailing);
}

function mergeRun(run: ParsedCase[]): ParsedCase {
  const final = run[run.length - 1] as ParsedCase;
  const earlier = run.slice(0, -1).flatMap((entry) =>
    entry.attempts.map((attempt, position) =>
      compactAttempt({
        ...attempt,
        kind: "flaky" as const,
        // Per-attempt time and output stay on the attempt so nothing is lost; the case keeps the
        // final run's duration because that is the run that counted (attempt times feed stats later).
        durationMs: attempt.durationMs ?? (position === 0 ? entry.durationMs : undefined),
        systemOut: attempt.systemOut ?? (position === 0 ? entry.systemOut : undefined),
        systemErr: attempt.systemErr ?? (position === 0 ? entry.systemErr : undefined),
      }),
    ),
  );
  return { ...final, attempts: [...earlier, ...final.attempts] };
}
