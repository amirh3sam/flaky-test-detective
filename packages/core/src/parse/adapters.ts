import type {
  AdaptedReport,
  AdaptedSuite,
  NormalizedCase,
  ParsedCase,
  ParsedReport,
  ParsedSuite,
  Producer,
} from "../model/types";
import { looksLikeCucumber } from "./producers/cucumber";
import { mergeGradleRetries } from "./producers/gradle";
import { looksLikePlaywright, normalizePlaywright } from "./producers/playwright";
import { mergePytestReruns, normalizePytest } from "./producers/pytest";
import { allSuites, clone, isRetry, normalize } from "./producers/shared";

/**
 * Guesses the producer from the parsed report alone.
 * - jest-junit: root <testsuites name="jest tests">.
 * - vitest: root <testsuites name="vitest tests"> (its JUnit reporter), checked
 *   before playwright. Vitest also writes totals, flat suites with hostname and timestamp, and classname =
 *   file, so it would pass for Playwright, whose identity uses the hostname. Vitest's hostname is the CI machine,
 *   different on every run, which would give every test a new ID in every run.
 * - pytest: root <testsuites name="pytest tests">, or a single top-level suite named "pytest".
 * - playwright: root <testsuites> with totals (any name), flat suites that all have hostname (the
 *   project) and timestamp, no properties, and every classname equal to its suite name (the file).
 * - surefire: a flaky/rerun attempt (Gradle never writes those), else a suite property named
 *   java.* (Surefire/Failsafe copy the JVM system properties into every report).
 * - cucumber: one bare top-level <testsuite name="Cucumber"> with no hostname and no properties.
 * - gradle: no <testsuites> totals (Gradle writes a bare <testsuite> root), every suite has both
 *   hostname and timestamp, and no properties anywhere.
 * The jest-junit and pytest rules come first and match only the default names. jest-junit's
 * `suiteName` and pytest's `junit_suite_name` are configurable, so a renamed report falls through to
 * the rules below (a bare pytest-style <testsuite> may then look like gradle, which only merges an
 * adjacent same-name fail-then-pass pair). Playwright comes before the Surefire rules because its
 * normalizer is a superset of Surefire's (a report written with includeRetries still works), and
 * before gradle so that nothing with <testsuites> totals is ever merged as gradle.
 * Anything else, including mixed signals, is unknown.
 */
export function detectProducer(report: ParsedReport): Producer {
  if (report.name === "jest tests") return "jest-junit";
  if (report.name === "vitest tests") return "vitest";
  if (
    report.name === "pytest tests" ||
    (report.suites.length === 1 && report.suites[0]?.name === "pytest")
  ) {
    return "pytest";
  }
  if (looksLikePlaywright(report)) return "playwright";
  const suites = allSuites(report.suites);
  const hasRetryAttempt = suites.some((suite) => suite.cases.some((c) => c.attempts.some(isRetry)));
  if (hasRetryAttempt) return "surefire";

  const hasJavaProperty = suites.some((suite) =>
    Object.keys(suite.properties).some((name) => name.startsWith("java.")),
  );
  if (hasJavaProperty) return "surefire";
  if (looksLikeCucumber(report)) return "cucumber";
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

/**
 * What each producer needs. `merge` joins several <testcase> copies of one test (only gradle and
 * pytest write retries that way); `normalize` sets passedOnRetry and retryCount. Producers without
 * `merge` never merge: jest-junit and cucumber can hold the same classname + name twice for real
 * tests (repeated titles, outline rows).
 */
const STRATEGIES: Record<
  Producer,
  {
    merge?: (cases: ParsedCase[]) => ParsedCase[];
    normalize: (testCase: ParsedCase) => NormalizedCase;
  }
> = {
  surefire: { normalize },
  gradle: { merge: mergeGradleRetries, normalize },
  "jest-junit": { normalize },
  pytest: { merge: mergePytestReruns, normalize: normalizePytest },
  playwright: { normalize: normalizePlaywright },
  cucumber: { normalize },
  // Vitest's JUnit reporter records no retries: normalize only, never merge.
  vitest: { normalize },
  unknown: { normalize },
};

/** Returns a copy of the report whose cases carry passedOnRetry and retryCount. Never mutates. */
export function adaptReport(
  report: ParsedReport,
  producer: Producer = detectProducer(report),
): AdaptedReport {
  const strategy = STRATEGIES[producer];
  const adaptSuite = (suite: ParsedSuite): AdaptedSuite => ({
    ...clone({ ...suite, cases: [], suites: [] }),
    cases: (strategy.merge?.(suite.cases) ?? suite.cases).map(strategy.normalize),
    suites: suite.suites.map(adaptSuite),
  });
  return {
    ...clone({ ...report, suites: [] }),
    suites: report.suites.map(adaptSuite),
    producer,
  };
}
