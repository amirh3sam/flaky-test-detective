# Roadmap — Flaky Test Detective

About 10 h/week. Each task is about 1 session. Tags point to PRD requirements.
Target: **MVP (M1) by about 2027-01-08** (5 weeks + 1–2 for the CLI) · **Launch (M2) by about 2027-01-22**.

## M0 — Setup & validation

- [x] Competitor check (Judge's cheapest next test): Allure 3 tested with history on 24 real Kafka runs; Flakiness.io tested locally only (owner skipped the account/upload test). Gate **passed narrowly by owner decision**: 1 hard + 2 soft gaps, see `docs/COMPETITORS.md`. (FR-15)
  - Still open: the Flakiness.io account test (skipped). Covered by the M2 re-check task.
- [x] Collect real fixtures: Kafka Gradle retry flakes (24 runs), sdet-playwright-ts-template with planted flaky tests (22 runs), one Surefire + Cucumber report from sdet-bdd-framework-template. 5 sets in `packages/core/fixtures/` (FR-2, FR-10)
- [x] More fixtures: sdet-bdd-framework-template (10 runs without and 10 with Surefire reruns) and MyFrameWorkTemp (10 runs with reruns), planted flaky tests, real `flakyFailure`/`rerunFailure` (FR-2, FR-10)
- [x] Spike, max 1 h: can the browser download a GitHub Actions artifact? **Yes, directly** (Chromium, Firefox, WebKit); no relay needed. See DECISIONS (FR-11)
- [x] Phase 3: agents, community skills, workflow commands
- [x] Scaffold the npm-workspaces monorepo (apps/web, packages/core, packages/cli) + Biome + Vitest + Playwright + one smoke test
- [ ] CI workflow (lint → typecheck → test → build → e2e) + Vercel project + private GitHub repo (Root Directory `apps/web`; on the first preview deploy verify the CSP hashes: `curl -I` must show real `'sha256-...'` in `script-src`, see DECISIONS "Security headers (CSP)" #3)

## M1 — MVP

**Core (packages/core)**

- [x] Data model + zod schemas: parse-time slice (ParsedReport/Suite/Case/Attempt); Run/Result types come with the merge task (FR-3, FR-4)
- [x] Base JUnit parser, safe XML settings, nested suites + decode built-in XML entities and numeric references with entity processing off, with a test (FR-2)
- [x] Producer adapters + snapshot fixtures: Surefire/Failsafe (retries), Gradle (FR-2). Surefire retry samples are hand-written; real rerun reports came with the Java fixtures
- [x] Producer adapters + fixtures: jest-junit, pytest (FR-2)
- [x] Producer adapters + fixtures: Playwright junit (`-retryN` attachments), Cucumber junit (FR-2)
- [x] Test identity + parameter families (FR-3)
- [x] Merge runs + run metadata from properties/filenames (FR-3, FR-4)
- [x] Verdicts + flaky score, unit-tested hand cases (FR-5)
- [x] Error normalization + clusters (FR-6)
- [x] Duration stats: median, CV (FR-7)
- [x] Markdown + quarantine export (FR-9)

**Web (apps/web)**

- [x] Parse worker with comlink + progress (FR-1)
- [x] Dropzone: files, folders, .zip (fflate), error list (FR-1)
- [x] Remove the /dev/worker probe once the dropzone covers its e2e
- [x] Security headers + CSP (default-src 'self', worker-src 'self', connect-src 'self' + GitHub API, frame-ancestors 'none', no-referrer) with an e2e header test (privacy)
- [x] IndexedDB projects/runs + reload keeps data + delete all (FR-13)
- [x] Project overview: Flaky tab with filters + verdict badges (FR-5)
- [x] Clusters tab (FR-6)
- [x] Slow & variable tab with sparklines (FR-7)
- [x] Test detail + SVG timeline (FR-8)
- [x] Runs tab: edit labels/commits (FR-4)
- [x] Export buttons (FR-9)
- [x] Narrow screens: report tables must not scroll the whole page sideways at 360 px (FR-5 to FR-8 tabs)
- [x] Sample data in one click (FR-10)
- [x] Project export/import file (FR-13)

**Getting many runs**

- [x] GitHub fetch: token form, list runs, pick N (FR-11)
- [x] GitHub fetch: download + unzip + import with SHA/branch (direct from the browser, per the M0 spike) (FR-11)
- [x] CLI `collect` → `.ftd.json` bundle with CI env metadata (FR-12)
- [x] CLI `fetch owner/repo` (FR-12)
- [x] App imports bundles (FR-12)

**Quality**

- [x] E2E: sample → flaky list; drop → results; bundle; export; persistence (all)
- [x] Performance check: 60k results under 5 s, no long tasks over 100 ms (NFR) (summary after 3 s, import long task under 80 ms; background save about 4 s, per-run storage waits for the owner, see DECISIONS)
- [x] Accessibility pass (NFR) (WCAG 2.2 AA audit, 8 fixes, contrast and e2e tests; axe scan added later, see DECISIONS)

## M2 — Launch

- [x] Re-check Flakiness.io (no local cross-run mode found) and add Trunk free tier + the CLIs to `docs/COMPETITORS.md` (FR-15). Found flakemap, a close local CLI competitor
- [ ] Flakiness.io account test + does `flakiness show` send data (needs an account; owner) (FR-15)
- [x] Landing page with a fair comparison table + "what is a flaky test" (FR-15)
- [x] PWA: manifest, service worker, works offline (FR-14)
- [x] README with screenshots, architecture, fixture-suite story; MIT license (no GIF: screenshots only, see DECISIONS)
- [x] Make the repo public (owner decision, done 2026-12-03 after a history scan for secrets and personal data)
- [x] ~~Publish the CLI to npm~~: not needed (owner decision 2026-12-03); the CLI runs from a clone
- [x] ~~Custom subdomain~~: not needed (owner decision 2026-12-03); link from amirhesambadiei.com and the GitHub profile once hosted
- [x] Dogfood: this repo's CI artifacts in the demo (4th sample, 5 runs of `main`, no flaky test found; Vitest detection fixed)
- [ ] Write-up post (dev.to / LinkedIn) + ask 3 SDET leads for feedback

## Later

- [x] Playwright JSON parser (ids match the JUnit adapter; files, folders and zips)
- [x] Cucumber JSON parser (24 real runs; ids match the Cucumber JUnit adapter; files, folders and zips)
- [ ] GitHub Action that comments a flaky summary on PRs (run `/evaluate` first)
- [ ] Claude Code skill: explain top flaky tests (run `/evaluate` first; weakest idea per council)
- [x] Trend over time per project (Trends tab: pass rate, flips and retry-passes, flaky tests so far)
