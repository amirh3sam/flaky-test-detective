import type {
  AdaptedReport,
  AdaptedSuite,
  Attempt,
  NormalizedCase,
  ParsedCase,
  ParsedReport,
  ParsedSuite,
  Producer,
} from "../model/types";

const RETRY_KINDS = new Set(["flaky", "rerun"]);
/** Parsed reports are plain JSON data, so a JSON round trip is a faithful deep copy. */
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));

const isRetry = (attempt: Attempt) => RETRY_KINDS.has(attempt.kind);

function allSuites(suites: ParsedSuite[]): ParsedSuite[] {
  return suites.flatMap((suite) => [suite, ...allSuites(suite.suites)]);
}

/**
 * Guesses the producer from the parsed report alone.
 * - surefire: a flaky/rerun attempt (Gradle never writes those), else a suite property named
 *   java.* (Surefire/Failsafe copy the JVM system properties into every report).
 * - gradle: no <testsuites> totals (Gradle writes a bare <testsuite> root), every suite has both
 *   hostname and timestamp, and no properties anywhere.
 * Anything else, including mixed signals, is unknown.
 * A pytest-style bare <testsuite> (hostname, timestamp, no properties) also looks like gradle. That
 * is harmless: gradle only changes anything for an adjacent same-name fail-then-pass pair.
 */
export function detectProducer(report: ParsedReport): Producer {
  const suites = allSuites(report.suites);
  const hasRetryAttempt = suites.some((suite) => suite.cases.some((c) => c.attempts.some(isRetry)));
  if (hasRetryAttempt) return "surefire";

  const hasJavaProperty = suites.some((suite) =>
    Object.keys(suite.properties).some((name) => name.startsWith("java.")),
  );
  if (hasJavaProperty) return "surefire";
  const hasAnyProperty =
    Object.keys(report.properties).length > 0 ||
    suites.some((suite) => Object.keys(suite.properties).length > 0);

  const looksLikeGradle =
    suites.length > 0 &&
    report.totals === undefined &&
    !hasAnyProperty &&
    suites.every((suite) => suite.hostname !== undefined && suite.timestamp !== undefined);
  return looksLikeGradle ? "gradle" : "unknown";
}

/** Returns a copy of the report whose cases carry passedOnRetry and retryCount. Never mutates. */
export function adaptReport(
  report: ParsedReport,
  producer: Producer = detectProducer(report),
): AdaptedReport {
  const adaptSuite = (suite: ParsedSuite): AdaptedSuite => {
    const cases = producer === "gradle" ? mergeGradleRetries(suite.cases) : suite.cases;
    return {
      ...clone({ ...suite, cases: [], suites: [] }),
      cases: cases.map(normalize),
      suites: suite.suites.map(adaptSuite),
    };
  };
  return { ...clone({ ...report, suites: [] }), suites: report.suites.map(adaptSuite) };
}

function normalize(testCase: ParsedCase): NormalizedCase {
  const copy = clone(testCase);
  return {
    ...copy,
    passedOnRetry: copy.status === "passed" && copy.attempts.some((a) => a.kind === "flaky"),
    retryCount: copy.attempts.filter(isRetry).length,
  };
}

const isFailing = (testCase: ParsedCase) =>
  testCase.status === "failed" || testCase.status === "error";

const sameTest = (a: ParsedCase, b: ParsedCase) => a.classname === b.classname && a.name === b.name;

/**
 * Gradle's test retry plugin writes every try as its own <testcase>, back to back. A run of
 * adjacent same-name cases that fails until its last entry passes is one flaky case; any other
 * pattern (including same-name cases that are not adjacent) is left alone.
 */
function mergeGradleRetries(cases: ParsedCase[]): ParsedCase[] {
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

function compactAttempt(attempt: Attempt): Attempt {
  return Object.fromEntries(
    Object.entries(attempt).filter(([, value]) => value !== undefined),
  ) as Attempt;
}
