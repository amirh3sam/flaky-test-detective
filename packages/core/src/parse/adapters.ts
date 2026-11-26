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
 * - jest-junit: root <testsuites name="jest tests">.
 * - pytest: root <testsuites name="pytest tests">, or a single top-level suite named "pytest".
 * The jest-junit and pytest rules come first and match only the default names. jest-junit's
 * `suiteName` and pytest's `junit_suite_name` are configurable, so a renamed report falls through to
 * the rules below (a bare pytest-style <testsuite> may then look like gradle, which only merges an
 * adjacent same-name fail-then-pass pair). Anything else, including mixed signals, is unknown.
 */
export function detectProducer(report: ParsedReport): Producer {
  if (report.name === "jest tests") return "jest-junit";
  if (
    report.name === "pytest tests" ||
    (report.suites.length === 1 && report.suites[0]?.name === "pytest")
  ) {
    return "pytest";
  }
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
    // Surefire retries are already attempts from the base parser, so surefire, jest-junit and
    // unknown are only normalized (jest-junit never merges: the same classname + name can be two
    // real tests in one file). Only gradle and pytest merge several <testcase> copies.
    const cases =
      producer === "gradle"
        ? mergeGradleRetries(suite.cases)
        : producer === "pytest"
          ? mergePytestReruns(suite.cases)
          : suite.cases;
    return {
      ...clone({ ...suite, cases: [], suites: [] }),
      cases: cases.map(producer === "pytest" ? normalizePytest : normalize),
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

/** pytest-rerunfailures marks a retried case by an earlier "rerun" attempt that failed. */
function normalizePytest(testCase: ParsedCase): NormalizedCase {
  return {
    ...normalize(testCase),
    passedOnRetry:
      testCase.status === "passed" && testCase.attempts.some((a) => a.kind === "rerun"),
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

/**
 * pytest-rerunfailures writes every try as its own <testcase> with the same classname and name. With
 * pytest-xdist the copies are not adjacent (seen in the dbt-databricks fixtures), so copies are
 * grouped by id within the suite, at the position of the first copy. Skipped cases never merge.
 * rerunfailures only reruns failures, so every copy before the last one failed. The report does not
 * record why, and an earlier copy has no <failure> element, so those attempts carry no message.
 * The last copy decides the status and the case duration (same rule as Gradle).
 */
function mergePytestReruns(cases: ParsedCase[]): ParsedCase[] {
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
