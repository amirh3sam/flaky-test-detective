import type { Attempt, NormalizedCase, ParsedCase, ParsedReport } from "../../model/types";
import { allSuites, isRetry, normalize } from "./shared";

/**
 * What the Playwright JUnit reporter writes (packages/playwright/src/reporters/junit.ts):
 * <testsuites id="" name=""> (both from env vars, empty by default), one flat <testsuite> per test
 * file with name = file path, hostname = project name and a timestamp, and one <testcase> per test
 * with classname = the same file path. It never writes <properties> on suites. Without
 * includeRetries it keeps only the final result of a test.
 */
export function looksLikePlaywright(report: ParsedReport): boolean {
  const suites = allSuites(report.suites);
  return (
    report.totals !== undefined &&
    Object.keys(report.properties).length === 0 &&
    suites.length === report.suites.length &&
    suites.some((suite) => suite.cases.length > 0) &&
    suites.every(
      (suite) =>
        suite.hostname !== undefined &&
        suite.timestamp !== undefined &&
        Object.keys(suite.properties).length === 0 &&
        suite.cases.every((testCase) => testCase.classname === suite.name),
    )
  );
}

// An attachment line is `[[ATTACHMENT|<path>]]`. A retry writes into a folder whose name ends in
// `-retryN`, so the retry folder must be the last folder of the path: "-retry1/trace.zip" matches,
// "retry-button-chromium/trace.zip", "-retryable/x" and "-retry1x/x" do not. N has at most 3 digits
// so a hostile report cannot ask for a huge number of attempts.
const RETRY_FOLDER = /-retry([1-9]\d{0,2})\/[^/]+$/;
const OPENER = "[[ATTACHMENT|";
const MAX_PATH_LENGTH = 1024;
const MAX_ATTACHMENTS = 10_000;

/**
 * Scans with indexOf instead of one regex so that many openers without a closing `]]` stay linear.
 * The next `]]` is cached because it only moves forward. A path ends at the first `]]`, is at most
 * 1,024 characters and must not span a line break.
 */
export function retriesFromAttachments(systemOut: string | undefined): number {
  const text = systemOut ?? "";
  let highest = 0;
  let from = 0;
  let closer = -2;
  for (let seen = 0; seen < MAX_ATTACHMENTS; seen++) {
    const open = text.indexOf(OPENER, from);
    if (open === -1) break;
    const start = open + OPENER.length;
    from = open + 1;
    if (closer !== -1 && closer < start) closer = text.indexOf("]]", start);
    if (closer === -1) break;
    if (closer - start > MAX_PATH_LENGTH) continue;
    const path = text.slice(start, closer);
    if (path.includes("\n") || path.includes("\r")) continue;
    const found = RETRY_FOLDER.exec(path.replaceAll("\\", "/"));
    if (found) highest = Math.max(highest, Number(found[1]));
    from = closer + 2;
  }
  return highest;
}

/**
 * Playwright's JUnit report holds only the final result, so a test that failed and then passed on
 * retry is a plain passing <testcase>. The only trace is attachments (trace, screenshot, video,
 * error-context) stored under `...-retryN`. retryCount is the highest N, and that many earlier
 * attempts are added as failed "rerun" attempts without a message (the report does not keep why),
 * before the primary like the pytest rule. A report that has no attachments on retries (the default
 * `trace: 'off'`, `screenshot: 'off'`) shows no retries at all: that cannot be detected.
 * With the reporter's includeRetries option the retries are <flakyFailure>/<rerunFailure> elements the
 * base parser already turned into attempts, so those win and attachments are not counted again.
 */
export function normalizePlaywright(testCase: ParsedCase): NormalizedCase {
  const base = normalize(testCase);
  // The JSON parser writes the earlier failed tries as "rerun" attempts before the primary, so a
  // pass after them is a retry-pass (the base rule only knows Surefire's "flaky" kind).
  if (base.retryCount > 0) {
    return {
      ...base,
      passedOnRetry: base.status === "passed" && base.attempts.some((a) => isRetry(a)),
    };
  }
  const retries = retriesFromAttachments(testCase.systemOut);
  if (retries === 0) return base;
  const earlier: Attempt[] = Array.from({ length: retries }, () => ({
    status: "failed",
    kind: "rerun",
  }));
  return {
    ...base,
    attempts: [...earlier, ...base.attempts],
    passedOnRetry: base.status === "passed",
    retryCount: retries,
  };
}
