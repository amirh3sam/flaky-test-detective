# Progress log

Newest on top.

## 2026-11-25
- **Done:**
  - Owner approved the docs ("go"). Phase 3: 11 subagents, 8 workflow commands, 4 community skills (owner picked 1 3 4 6).
  - Scaffolded the monorepo; lint, typecheck, unit (3), build, e2e (1) and dev server all checked locally.
  - CI workflow written. Private GitHub repo created and pushed (Phase 4).
  - M0 competitor check: Allure 3 tested on 24 real Kafka runs (0 of 3 retry flakes flagged). Flakiness.io account test skipped by the owner. Gate **passed narrowly** (see COMPETITORS.md).
  - Added Flaky Test Detective to the "Currently building" section on amirhesambadiei.com (deployed).
  - Competitor check merged (PR #1). Fixtures collected: 240 real reports in 5 sets (Kafka, Playwright template with planted flaky tests, BDD Surefire). Found that Playwright's JUnit hides retry-passes.
  - Fixtures merged (PR #2). M0 spike: GitHub artifacts download straight from the browser in Chromium, Firefox and WebKit, so no relay is needed (FR-11).
  - Spike merged (PR #3). M1 started: data model (parse-time slice) and base JUnit parser, 339 tests, core coverage 99%. Reviewer + privacy-security must-fixes fixed (quadratic DOCTYPE pre-check, Infinity durations, loose root-level cases).
  - Base parser merged (PR #4). Surefire/Gradle adapters: `passedOnRetry` on exactly the 3 Kafka flakes, 382 tests.
  - Surefire/Gradle adapters merged (PR #5). Real jest-junit (Microsoft) and pytest (SQLMesh, Databricks) fixtures added; jest-junit and pytest adapters: pytest-rerunfailures reruns found (7 passed on retry in 10 dbt runs). 429 tests.
  - Flaky tab merged (PR #18). Clusters tab built: cards per failure cluster with members; cluster examples now show the hidden cause (e.g. "Received: 429"). A subagent hit the usage limit mid-task; the main session finished docs and tests.
  - Performance check (NFR) on `test/performance`: 60k results (30 runs x 2,000 tests) generated in the tests. Analysis 3 s in the worker (target 5 s), longest main-thread task while importing 72 ms (target 100 ms). The summary shows after about 3 s; the save to IndexedDB (3.7 to 4.3 s for 60,000 records) now runs in the background with a "Saving..." then "Saved" status, and anything touching saved data waits for it. Fixed on the way: sliced IndexedDB writes and reads, saved data validated in the worker, no pointless re-read after the first save (import was 10.5 s with a 2 s freeze). Numbers and the proposed storage change (one record per run, waiting for the owner's OK) are in DECISIONS "Performance (NFR)".
  - Dogfood (M2): fetched our own CI artifacts with our own CLI (20 runs of `main`, 40 files, no problems), kept the newest 5 as fixture set `vitest-playwright/ftd-ci` (1.4 MB) and added it as a 4th sample "Try this project's CI data". Found and fixed a real bug: Vitest's JUnit file was read as Playwright, so its changing CI machine name would have split every test into new IDs per run; Vitest root name now read as `unknown` (no schema change; a `vitest` producer waits for the owner's OK). CI e2e reports now one file per Playwright project. Honest result: no flaky test in our own CI (nothing failed in 50 runs).
  - Playwright JSON parser (branch `feat/playwright-json`): 11 real runs of the planted template (retries=2), parser, routing, tests, docs; ids equal the JUnit ones.
  - Trends tab (branch `feat/trends`): core `trendSeries` (one pass; "flaky so far" equals `scoreTests` on every prefix), three plain-SVG charts with data tables, unit, fixture and e2e tests, docs.
  - Cucumber JSON parser (branch `feat/cucumber-json`): 24 real runs of the same project as the JUnit set (the workflow also writes `cucumber.json`), parser, routing, tests, docs; ids equal the JUnit ones for runs 01 to 23.
  - JSON reports inside zips (branch `feat/json-in-zips`): shared zip rules keep Playwright/Cucumber `.json` entries (2 KB sniff, same caps), CLI fetch includes them, collect reads named `.json` files, tests, docs.
  - Performance check (branch `perf/import-long-task`): import long task measured 80 to 107 ms (gate 100). Not a regression from a later commit (the 2026-11-27 commit measures the same); it was the receive of the 60k results. Worker now sends them in slices of 4,000: no long task over 50 ms in 5 of 5 runs. Unit tests for the slicing.
  - Performance follow-up (branch `perf/reload-slices`): the page now sends saved and imported results to the worker in slices too. Second 60k import: longest task 107 to 145 ms before, 52 to 60 ms or none over 50 ms after (asserted at 100 ms). Reload of `/project`: send task gone; the 82 to 100 ms left is layout and paint of the report (reported only).
  - Axe run (branch `a11y/axe`): `@axe-core/playwright` 4.14.1 added with the owner's OK; `axe.spec.ts` scans every view, 0 violations, canary test proves it detects. DECISIONS "Axe run".
- **Next:** README + MIT license are written on `docs/readme` (screenshots in `docs/images/`, DECISIONS "README and license"); the owner decides when to make the repo public; then publish the CLI to npm and the rest of M2. Earlier: Landing page (FR-15) is built on `feat/landing` (what is a flaky test, how it works, fair comparison table dated 2026-11-27, FAQ; `landing.spec.ts`; DECISIONS "Landing content (FR-15)"); then the rest of M2 (README, npm publish, subdomain). Earlier: PWA (FR-14) is built on `feat/pwa` (manifest, hand-written service worker generated at build time, offline e2e in the new `pwa` project; DECISIONS "PWA (FR-14)"); then the rest of M2. Earlier: Accessibility pass (NFR) is built on `a11y/pass` (WCAG 2.2 AA audit in DECISIONS, 8 fixes, contrast unit test and `a11y.spec.ts`); an axe run needs the owner's OK for a new dependency; then the owner decides on the per-run storage change (DECISIONS "Performance (NFR)", Waiting for owner) and the rest of M1. Earlier: E2E user journey (`journey.spec.ts`) was built on `test/e2e-journey`; then the owner decides on the per-run storage change (DECISIONS "Performance (NFR)", Waiting for owner); then accessibility pass and the rest of M1. Before that: CLI `fetch owner/repo` (FR-12) is built on `feat/cli-fetch` (shared GitHub helpers and zip rules moved to core); then the rest of M1 (quality tasks). Earlier: CLI `collect` and bundle import (FR-12) were built on `feat/cli-collect`. Earlier: GitHub fetch (FR-11) was built on `feat/github-fetch` (form, run list, download, import with SHA/branch; token in memory, optional sessionStorage; CSP has the blob host); then the CLI tasks (FR-12). Earlier: narrow-screen pass is done on `fix/narrow-screens` (page never scrolls sideways at 360 and 320 px; tables scroll inside labelled regions); then the next M1 task. (Project file: PR #26.) (Sample data: PR #25.) (Export buttons: PR #24.) (Runs tab: PR #23.) (Test detail: PR #21, Slow & variable tab: PR #20.)
- **Earlier next:** M1 web tasks: the Flaky tab is built on `feat/overview-flaky-tab` (route `/project`, FR-5); next the Clusters, Slow & variable and Runs tabs and test detail (security headers + CSP is built on `feat/security-headers`). The dropzone (files, folders, .zip) is built on `feat/dropzone`; saved data (IndexedDB, FR-13) on `feat/indexeddb`; Markdown + quarantine export (FR-9) is built on `feat/markdown-export`. Vercel setup needs the owner's login; Maven fixtures wait for the owner's OK.
- **Blockers:** none. Note: TS 7 misses Next's generated global types (see DECISIONS).

## 2026-11-20

- **Done:**
  - Ran the idea council: BUILD, BUT (6/10); the owner chose "go anyway".
  - Phase 1 init: git, CLAUDE.md, docs.
  - Phase 2 answers: GitHub fetch + CLI both in v1, defaults for the rest.
  - Wrote PRD, ARCHITECTURE, ROADMAP, DECISIONS, roadmap.html.
  - Subagents set to Sonnet (also saved globally and in `../StartupPrompt-TEMPLATE.txt`).
- **Next:** owner approves the docs → Phase 3 (agents, skills, commands, scaffold) → Phase 4 (GitHub backup).
- **Blockers:** none. Open risk: GitHub artifact CORS (M0 spike).
