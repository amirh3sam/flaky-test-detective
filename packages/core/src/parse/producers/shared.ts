import type { Attempt, NormalizedCase, ParsedCase, ParsedSuite } from "../../model/types";

const RETRY_KINDS = new Set(["flaky", "rerun"]);

/** Parsed reports are plain JSON data, so a JSON round trip is a faithful deep copy. */
export const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));

/** A suite and all suites nested below it, in document order. */
export function allSuites(suites: ParsedSuite[]): ParsedSuite[] {
  return suites.flatMap((suite) => [suite, ...allSuites(suite.suites)]);
}

export const isRetry = (attempt: Attempt) => RETRY_KINDS.has(attempt.kind);

/** Copy of the case with the retry facts the base parser already knows (Surefire flaky/rerun attempts). */
export function normalize(testCase: ParsedCase): NormalizedCase {
  const copy = clone(testCase);
  return {
    ...copy,
    passedOnRetry: copy.status === "passed" && copy.attempts.some((a) => a.kind === "flaky"),
    retryCount: copy.attempts.filter(isRetry).length,
  };
}

export function compactAttempt(attempt: Attempt): Attempt {
  return Object.fromEntries(
    Object.entries(attempt).filter(([, value]) => value !== undefined),
  ) as Attempt;
}
