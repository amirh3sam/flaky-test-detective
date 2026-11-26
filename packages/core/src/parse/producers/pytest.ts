import type { NormalizedCase, ParsedCase } from "../../model/types";
import { compactAttempt, normalize } from "./shared";

/** pytest-rerunfailures marks a retried case by an earlier "rerun" attempt that failed. */
export function normalizePytest(testCase: ParsedCase): NormalizedCase {
  return {
    ...normalize(testCase),
    passedOnRetry:
      testCase.status === "passed" && testCase.attempts.some((a) => a.kind === "rerun"),
  };
}

/**
 * pytest-rerunfailures writes every try as its own <testcase> with the same classname and name. With
 * pytest-xdist the copies are not adjacent (seen in the dbt-databricks fixtures), so copies are
 * grouped by id within the suite, at the position of the first copy. Skipped cases never merge.
 * rerunfailures only reruns failures, so every copy before the last one failed. The report does not
 * record why, and an earlier copy has no <failure> element, so those attempts carry no message.
 * The last copy decides the status and the case duration (same rule as Gradle).
 */
export function mergePytestReruns(cases: ParsedCase[]): ParsedCase[] {
  const keyOf = (testCase: ParsedCase) => JSON.stringify([testCase.classname, testCase.name]);
  const keys = cases.map((testCase) =>
    testCase.status === "skipped" ? undefined : keyOf(testCase),
  );
  const groups = new Map<string, ParsedCase[]>();
  cases.forEach((testCase, position) => {
    const key = keys[position];
    if (key === undefined) return;
    const group = groups.get(key);
    if (group) group.push(testCase);
    else groups.set(key, [testCase]);
  });
  const result: ParsedCase[] = [];
  cases.forEach((testCase, position) => {
    const key = keys[position];
    const group = key === undefined ? undefined : groups.get(key);
    if (!group || group.length === 1) {
      result.push(testCase);
    } else if (group[0] === testCase) {
      result.push(mergeReruns(group));
    }
  });
  return result;
}

function mergeReruns(copies: ParsedCase[]): ParsedCase {
  const final = copies[copies.length - 1] as ParsedCase;
  const earlier = copies.slice(0, -1).map((copy) => {
    const own = copy.attempts[0];
    // An earlier copy normally has no failure element; if one does, keep what it reported.
    const details = own && own.status !== "passed" ? own : undefined;
    return compactAttempt({
      ...details,
      kind: "rerun" as const,
      status: details?.status ?? "failed",
      durationMs: copy.durationMs,
      systemOut: copy.systemOut,
      systemErr: copy.systemErr,
    });
  });
  return { ...final, attempts: [...earlier, ...final.attempts] };
}
