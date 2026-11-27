// The bundled sample sets (FR-10). One list shared by the build script (which zips them) and the
// UI (which shows the labels and the "About this sample" text), so the two cannot drift.
/**
 * @typedef {object} Sample
 * @property {string} id
 * @property {string} button Text of the button that loads it.
 * @property {string} label Shown while and after it is loaded.
 * @property {string} fixtureDir Folder under packages/core/fixtures.
 * @property {"files-are-runs" | "run-folders"} layout Whether each XML file is one run, or the folders already are runs.
 * @property {string} zipName
 * @property {string} summary One line for the "About" panel.
 * @property {string[]} planted What to look for in it.
 * @property {string} source
 * @property {string} licence
 * @property {string} [licenceUrl]
 * @property {string} modified What was changed from the original reports.
 */

/** @type {Sample[]} */
export const SAMPLES = [
  {
    id: "playwright",
    button: "Try sample data",
    label: "Sample: Playwright demo project (planted flaky tests)",
    fixtureDir: "playwright/template-retries",
    layout: "files-are-runs",
    zipName: "playwright-demo.zip",
    summary:
      "12 CI-style runs of the owner's Playwright + TypeScript template, run with --retries=2. Playwright's JUnit file hides a test that failed and then passed on retry; the detector reads the retry attachments and still flags it.",
    planted: [
      "random failure ~30% of attempts: fails about 3 times in 10, then passes on retry",
      "race against a tight timeout: a button appears after 0 to 1.6 s and the check waits 1 s",
      "always fails: a consistently failing test, which is a bug and not flakiness",
    ],
    source:
      "Runs of the owner's sdet-playwright-ts-template (Playwright 1.65.1, Chromium), with the three planted tests added.",
    licence: "The owner's own code and reports.",
    modified: "Light cleaning only (personal paths replaced), as described in the fixtures README.",
  },
  {
    id: "playwright-no-retries",
    button: "Try sample without retries",
    label: "Sample: Playwright demo project, no retries (flips and an outage)",
    fixtureDir: "playwright/template-no-retries",
    layout: "files-are-runs",
    zipName: "playwright-no-retries.zip",
    summary:
      "10 runs of the same project with --retries=0, oldest first. Without retries a flaky test shows up as a plain pass-fail flip across runs.",
    planted: [
      "random failure ~30% of attempts: fails in runs 1, 8 and 10",
      "race against a tight timeout: fails in runs 2, 3, 6, 9 and 10",
      "always fails: fails in every run",
      "GET /users/2 and POST /users (reqres.in): a real HTTP 429 rate limit in the last 2 runs, one failure cluster for both tests",
    ],
    source:
      "Runs of the owner's sdet-playwright-ts-template (Playwright 1.65.1, Chromium), with the three planted tests added.",
    licence: "The owner's own code and reports.",
    modified: "Light cleaning only (personal paths replaced), as described in the fixtures README.",
  },
  {
    id: "kafka",
    button: "Try real Kafka CI data",
    label: "Sample: Apache Kafka CI, tests tagged @Flaky (JDK 17)",
    fixtureDir: "gradle/kafka-flaky-jdk17",
    layout: "run-folders",
    zipName: "kafka-jdk17.zip",
    summary:
      "12 real Gradle runs from Apache Kafka's public CI (trunk, 23 to 25 Nov 2026). Gradle retries a failed test and reports it twice in one file; the detector merges them and marks the test as passed on retry.",
    planted: [
      "ConsumerBounceTest.testClassicClose: fails with 'Thread leak detected', then passes on retry (2 of the 12 runs)",
    ],
    source:
      "Artifact junit-xml-17-flaky-nonew of the CI workflow in github.com/apache/kafka. Long logs are cut; failures are untouched.",
    licence: "Apache-2.0 (Apache Kafka).",
    licenceUrl: "https://github.com/apache/kafka/blob/trunk/LICENSE",
    modified:
      "Modified: long logs trimmed for size, and personal paths and runner names replaced. Failures, names and times are untouched.",
  },
  {
    id: "ftd-ci",
    button: "Try this project's CI data",
    label: "Sample: this project's own CI (Vitest + Playwright, no flaky tests)",
    fixtureDir: "vitest-playwright/ftd-ci",
    layout: "run-folders",
    zipName: "ftd-ci.zip",
    summary:
      "The last 5 CI runs of this project on main (27 Nov 2026), 2 report files each: Vitest unit tests (about 1,300 tests) and the Playwright end-to-end report. A healthy suite: nothing failed, so the detector should find no flaky test. The honest answer is part of the demo.",
    planted: [
      "No flaky tests: 0 in the Flaky list, 0 failure clusters. That is the correct result for these runs",
      "Two report dialects in one run folder: Vitest (unit-junit.xml) and Playwright (e2e-junit.xml)",
      "Test IDs stay the same although CI used a different machine in some runs, and the suite grew from 1,277 to 1,388 unit tests",
    ],
    source:
      "The CI workflow of this project (artifact junit-reports), fetched with the project's own CLI: flaky-test-detective fetch.",
    licence: "MIT (this project, public at launch).",
    modified:
      "Modified: CI machine names replaced, and the names of the privacy-check unit tests changed so they hold no secret-like text. Results and times are untouched.",
  },
];

/** Where an XML file of the fixture folder goes inside the zip. `relative` uses `/`. */
export function zipPath(layout, relative) {
  if (layout === "run-folders") return relative;
  // One file per run: give it its own run folder (run01.xml -> run01/report.xml).
  const name = relative.replace(/\.xml$/i, "");
  return `${name}/report.xml`;
}

/** Only XML reports go in; anything else in a fixture folder (a README, logs) is left out. */
export const isReport = (relative) => relative.toLowerCase().endsWith(".xml");

/** @param {{ path: string, bytes: number }[]} files */
export function runFolders(files) {
  return [...new Set(files.map((f) => f.path.split("/")[0]))].sort();
}

/**
 * The manifest next to the zips. `built` holds, per sample id, the zip size and the files inside.
 * @param {Sample[]} samples
 * @param {Record<string, { zipBytes: number, files: { path: string, bytes: number }[] }>} built
 */
export function buildManifest(samples, built) {
  return {
    version: 1,
    samples: samples.map((sample) => {
      const info = built[sample.id];
      if (info === undefined) throw new Error(`sample ${sample.id} was not built`);
      const runs = runFolders(info.files);
      return {
        id: sample.id,
        label: sample.label,
        zip: sample.zipName,
        zipBytes: info.zipBytes,
        runs: runs.length,
        files: info.files.length,
        runFolders: runs,
      };
    }),
  };
}
