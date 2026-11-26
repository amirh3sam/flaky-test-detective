import type { ParsedReport } from "../../model/types";

/**
 * Cucumber's own JUnit formatter (cucumber-jvm `--plugin junit:`, cucumber-js `--format junit:`, both
 * built on cucumber/junit-xml-formatter) writes one bare <testsuite name="Cucumber" timestamp=...>
 * for the whole run: classname = feature name, name = scenario name, outline rows as
 * "Outline - Examples - #1.1" (or "Outline - #1.1: pickle name"). No hostname, no properties.
 * The Surefire + Cucumber JUnit Platform combination is a different dialect and stays "surefire":
 * its rules run first and its suite is named after the runner class.
 */
export function looksLikeCucumber(report: ParsedReport): boolean {
  const [suite] = report.suites;
  return (
    report.suites.length === 1 &&
    suite?.name === "Cucumber" &&
    suite.suites.length === 0 &&
    suite.hostname === undefined &&
    report.name === undefined &&
    report.totals === undefined &&
    Object.keys(suite.properties).length === 0
  );
}
