# PRD — Flaky Test Detective

Status: draft for owner approval · 2026-11-20 · Owner: amirh3sam

## 1. Problem

Flaky tests (they pass and fail without any code change) waste CI time and teach teams to ignore red builds. They are worst in browser/E2E suites (Selenium, Playwright, Cucumber).

- **Paid tools** (BuildPulse, Trunk, Datadog Test Optimization, Currents) need CI integration and send your test data to a vendor.
- **Free tools** need setup. Allure needs its history folder copied between runs. Flakiness.io uses its own report format and a hosted service. The small CLIs (flakewall, flakemap and others) are Python tools with no UI.
- **Gap:** nothing lets you drop in reports from many runs and get flaky tests, failure groups and an exportable report in seconds, in the browser, with nothing uploaded.

## 2. Target users

1. **Primary: a solo SDET / QA automation engineer** (the owner first) checking their own repo's CI history.
2. **Secondary: a QA lead** who shares findings with the team through the Markdown export.
3. **Audience for the portfolio:** hiring managers and tech leads looking at the repo, the live demo and the fixture suite.

## 3. Goals and non-goals

**Goals**

- Find flaky tests across runs, with an honest score, in under 10 seconds from first visit (sample data).
- Get many runs in without downloading files by hand (GitHub fetch + CLI bundle).
- Correct test-ID merging across the common JUnit producers, proven by a real fixture suite.
- Keep it private: report data never leaves the device unless the user exports it. See FR-11 for the one exception that might be needed.

**Non-goals (MVP)**

- Accounts, team dashboards, server-side history, paid plans.
- Automatic fixing of flaky tests.
- Playwright JSON and Cucumber JSON parsers (Later; JUnit output from both works now).
- A PR-comment GitHub Action, or a Claude Code skill (Later).

## 4. User stories

- As an SDET, I drop 20 JUnit files from my last CI runs and see which tests are flaky, ranked, so I know what to fix or quarantine first.
- As an SDET, I enter my GitHub repo and token and the app pulls the last N runs' test reports, so I don't download them one by one.
- As an SDET on Jenkins/GitLab, I run `npx flaky-test-detective collect` and drop one bundle file into the app.
- As an SDET, I see "47 failures = 3 root causes" so I fix causes, not symptoms.
- As a QA lead, I copy a Markdown report into a PR or Jira ticket.
- As a first-time visitor, I click "Try sample data" and understand the tool in 10 seconds.

## 5. MVP scope

**In:** JUnit XML (single files, folders, .zip), producer-aware parsing, ID merging, run metadata, flaky score, failure clusters, slow/variable tests, per-test timeline, Markdown + quarantine export, sample data, GitHub Actions fetch, CLI bundle (+ CLI GitHub fetch), local history in IndexedDB with export/import/clear, installable PWA, comparison section on the landing page.
**Out:** everything in Non-goals.

## 6. Functional requirements

**FR-1 Import reports.** Drag-and-drop or pick JUnit `.xml` files, folders or `.zip` archives. Parsing runs in a Web Worker.

- Given 20 JUnit files, when I drop them, then each file becomes one run (or files from the same run are grouped), and the UI stays responsive while a progress indicator shows.
- Given a non-JUnit or broken file, when I drop it, then that file is skipped with a clear reason and the rest still load.

**FR-2 Producer-aware JUnit parsing.** Support output from Maven Surefire/Failsafe, Gradle, jest-junit, pytest, Playwright `junit` reporter and Cucumber's JUnit formatter. This includes nested `<testsuite>`, `<properties>`, `<skipped>`, `<error>`, and retry elements (`flakyFailure`, `rerunFailure`, `flakyError`, `rerunError`).

- Given a Surefire report with `<flakyFailure>` on a passing test, when parsed, then the result is "passed after retry" (counts as a flaky signal) with the attempts kept.
- Given a fixture from each listed producer, when parsed, then the output matches the stored expected JSON (snapshot) exactly.

**FR-3 Test identity and merging.** Build a stable test ID from producer-specific fields (classname/file/name, parameter suffix, Cucumber scenario-outline rows), and merge the same test across runs.

- Given the same test in 10 runs from one producer, when merged, then it appears as one test with 10 results.
- Given parameterized tests `add[1]`, `add[2]`, when merged, then they are separate tests that share a "family" for grouping.

**FR-4 Run metadata.** Each run has a label, date, and an optional commit SHA and branch, read from `<properties>`, the file/folder name (`run-<n>`, `<sha>`), the GitHub API (FR-11) or CLI bundle metadata (FR-12). Users can edit labels and commits.

- Given runs with no commit info, when shown, then the commit column shows "unknown" and no "same commit" claim is made.

**FR-5 Flaky detection and score.** Classify each test: stable pass, stable fail, flaky, or new/insufficient data (fewer than 3 runs). The score (0–100) combines fail rate, pass↔fail flips, retries-that-passed and recency (formula documented in ARCHITECTURE §6 and unit-tested).

- Given a test that passed and failed on the same commit, when scored, then it is labelled **"flaky (same commit)"**, the strongest signal.
- Given a test that flips across runs with unknown commits, when scored, then it is labelled **"flipped across runs"**, never "same commit".
- Given a test that failed in every run, when scored, then it is "consistently failing", not flaky.

**FR-6 Failure clusters.** Normalize error messages and stack traces (strip timestamps, ids/GUIDs, numbers, ports, temp paths, memory addresses; keep the top frames) into a signature, and group failures by signature.

- Given 47 failures that are 3 kinds of error, when clustered, then 3 clusters show with counts, affected tests and an example message.
- Given a cluster, when opened, then I see every test and run in it.

**FR-7 Slow and variable tests.** List the slowest tests (median duration) and the most variable (coefficient of variation), filterable by suite.

- Given duration data, when I open "Slow & variable", then the top 20 by each measure show with sparkline durations.

**FR-8 Test detail and timeline.** For each test, show the pass/fail/retry timeline across runs (ordered by date), durations, messages and its cluster(s).

- Given a flaky test, when opened, then the timeline makes the flips visible at a glance and each dot links to that run's message.

**FR-9 Export.** Copy or download a Markdown report (summary, top flaky tests, clusters, slow tests) and a quarantine list (plain text and JSON of test IDs).

- Given an analysis, when I click "Copy Markdown", then valid GitHub-flavored Markdown is on my clipboard and renders correctly in a GitHub PR comment.

**FR-10 Sample data.** "Try sample data" loads a bundled set of real-world-style runs (built from the owner's SDET template repos with planted flaky tests) in one click.

- Given a new visitor, when they click "Try sample data", then results show within 3 seconds with no setup.

**FR-11 GitHub Actions fetch.** Enter `owner/repo`, an optional workflow/branch filter, N runs and a fine-grained read-only token. The app lists the runs, downloads their test-report artifacts, unzips them in the browser and imports them with commit SHA and branch filled in.

- The token is kept in memory only (optionally in sessionStorage) and never logged.
- Download path depends on the M0 CORS spike:
  - (a) straight from the browser if GitHub allows it, or
  - (b) through a tiny stateless relay function that stores nothing and is shown in the UI. In that case the "nothing uploaded" claim says "nothing stored", and the CLI is offered as the fully local option.
- Given a repo with 15 runs that upload JUnit artifacts, when I fetch the last 15, then 15 runs import with correct commit SHAs.
- Given a bad token or an expired artifact, when fetching, then a clear error names the run and continues with the others.

**FR-12 CLI.**

- `npx flaky-test-detective collect <globs…> -o bundle.ftd.json` packs reports from any CI into one bundle with metadata (run label, commit, branch, date, from flags or common CI env vars).
- `npx flaky-test-detective fetch owner/repo --runs 20` pulls GitHub artifacts locally (no CORS issue).
- The app imports the bundle as one drop.
- Given 20 report folders, when I run `collect`, then the app imports one bundle as 20 runs with metadata.
- The CLI reuses the same parser core and has its own tests.

**FR-13 Local history.** Imported runs are saved per "project" in IndexedDB. Users can add runs later, export or import a project file, and "Delete all data".

- Given saved runs, when I reload the page, then my project and analysis are still there.
- Given "Delete all data", when confirmed, then IndexedDB is empty.

**FR-14 Installable PWA.** Manifest + service worker. The app opens and analyzes offline after the first visit.

- Given the app was visited once, when offline, then I can open it, drop files and see results.

**FR-15 Honest positioning.** Landing page and README include a short, fair comparison with Allure, Flakiness.io, Trunk's free tier and the CLIs. The content comes from the M0 comparison (docs/COMPETITORS.md).

## 7. Non-functional requirements

- **Performance:**
  - Parse 30 runs × 2,000 tests (about 60k results) in under 5 s on a mid-range laptop, with the main thread never blocked over 100 ms.
  - First load under 200 KB JS for the landing page.
- **Privacy/security:**
  - No analytics on report contents.
  - No third-party scripts.
  - Strict CSP.
  - Tokens are never stored long-term or logged.
  - XML parsing is safe from entity-expansion attacks (no DTD/entity processing), but built-in entities (`&lt;` etc.) and numeric references are still decoded so messages read correctly.
- **Accessibility:**
  - WCAG 2.2 AA.
  - Full keyboard use.
  - The pass/fail timeline uses shape and text as well as color.
  - Respects reduced motion.
- **Compatibility:** latest Chrome, Edge, Firefox, Safari. Desktop first, readable on phone.
- **SEO (landing):** title, description, OG image, a clear "what is a flaky test" section.
- **Quality:** core logic covered by more than 90% of lines in unit tests. Snapshot tests per producer fixture. Playwright E2E for the main flows.

## 8. Success metrics

- **Portfolio:**
  - Live demo + README + fixture suite done by the MVP date.
  - Linked from amirhesambadiei.com and the GitHub profile.
  - Positive feedback from 3 SDET/QA leads.
- **Usage (nice to have):** 50 GitHub stars and 100 CLI downloads/month within 3 months of launch.
- **Quality:** zero known wrong merges on the fixture suite; every bug becomes a fixture.

## 9. Risks (from the idea council)

| Risk                                                                                                     | Source              | Mitigation                                                                                   |
| -------------------------------------------------------------------------------------------------------- | ------------------- | -------------------------------------------------------------------------------------------- |
| Free near-equivalents (Allure, Flakiness.io, Trunk free tier, CLIs) make it look like "another detector" | Skeptic, Judge      | M0 comparison: find 3 things they miss or stop. Fair comparison on the landing page (FR-15). |
| Uploading by hand makes it a one-time demo                                                               | Skeptic, Judge      | FR-11 GitHub fetch + FR-12 CLI in v1. Sample data (FR-10).                                   |
| Browser can't download GitHub artifacts (CORS)                                                           | Research 2026-11-20 | M0 spike. Fallback relay or CLI-only fetch. Be honest in the UI.                             |
| Test-ID merging is wrong across producers, so scores are silently wrong                                  | Skeptic             | Real fixture suite first (M0/M1). Snapshot tests. Every bug becomes a fixture.               |
| JUnit has no commit SHA, so "same commit" claims are false                                               | Skeptic             | FR-4/FR-5: "same commit" only with known SHAs.                                               |
| Error grouping too strict or too loose                                                                   | Skeptic             | Signature rules tested per stack type. Users can see an example message per cluster.         |
| Large files freeze the tab; IndexedDB data gets cleared                                                  | Skeptic             | Web Worker. Ask for persistent storage. Project export (FR-13).                              |
| No moat, no revenue                                                                                      | Investor            | Accepted: portfolio goal.                                                                    |
| Effort guesses are optimistic                                                                            | Investor            | Small one-session tasks. Re-plan if a milestone slips by more than a week.                   |

## 10. Open questions

- Does the browser path for GitHub artifacts work (M0 spike)? If not, relay or CLI-only?
- Which public repo with known flaky CI should supply the second real fixture set?
- npm package name: `flaky-test-detective`, if it's free.
- Brand/domain at launch (for example `flaky.amirhesambadiei.com`).
