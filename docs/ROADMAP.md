# Roadmap — Flaky Test Detective

About 10 h/week. Each task is about 1 session. Tags point to PRD requirements.
Target: **MVP (M1) by about 2027-01-08** (5 weeks + 1–2 for the CLI) · **Launch (M2) by about 2027-01-22**.

## M0 — Setup & validation

- [ ] Competitor check (Judge's cheapest next test): load 10+ real JUnit runs into Flakiness.io and Allure with history, and write `docs/COMPETITORS.md` with 3 things they miss. **If fewer than 3, stop and rethink.** (FR-15)
- [ ] Collect real fixtures: run sdet-playwright-ts-template, sdet-bdd-framework-template and MyFrameWorkTemp 10+ times with planted flaky tests, plus one public repo's artifacts (FR-2, FR-10)
- [ ] Spike, max 1 h: can the browser download a GitHub Actions artifact (direct / via the redirect URL / via a relay)? Log the result in DECISIONS (FR-11)
- [x] Phase 3: agents, community skills, workflow commands
- [x] Scaffold the npm-workspaces monorepo (apps/web, packages/core, packages/cli) + Biome + Vitest + Playwright + one smoke test
- [ ] CI workflow (lint → typecheck → test → build → e2e) + Vercel project + private GitHub repo

## M1 — MVP

**Core (packages/core)**

- [ ] Data model + zod schemas (FR-3, FR-4)
- [ ] Base JUnit parser, safe XML settings, nested suites (FR-2)
- [ ] Producer adapters + snapshot fixtures: Surefire/Failsafe (retries), Gradle (FR-2)
- [ ] Producer adapters + fixtures: jest-junit, pytest (FR-2)
- [ ] Producer adapters + fixtures: Playwright junit, Cucumber junit (FR-2)
- [ ] Test identity + parameter families (FR-3)
- [ ] Merge runs + run metadata from properties/filenames (FR-3, FR-4)
- [ ] Verdicts + flaky score, unit-tested hand cases (FR-5)
- [ ] Error normalization + clusters (FR-6)
- [ ] Duration stats: median, CV (FR-7)
- [ ] Markdown + quarantine export (FR-9)

**Web (apps/web)**

- [ ] Parse worker with comlink + progress (FR-1)
- [ ] Dropzone: files, folders, .zip (fflate), error list (FR-1)
- [ ] IndexedDB projects/runs + reload keeps data + delete all (FR-13)
- [ ] Project overview: Flaky tab with filters + verdict badges (FR-5)
- [ ] Clusters tab (FR-6)
- [ ] Slow & variable tab with sparklines (FR-7)
- [ ] Test detail + SVG timeline (FR-8)
- [ ] Runs tab: edit labels/commits (FR-4)
- [ ] Export buttons (FR-9)
- [ ] Sample data in one click (FR-10)
- [ ] Project export/import file (FR-13)

**Getting many runs**

- [ ] GitHub fetch: token form, list runs, pick N (FR-11)
- [ ] GitHub fetch: download + unzip + import with SHA/branch (direct or relay, per the M0 spike) (FR-11)
- [ ] CLI `collect` → `.ftd.json` bundle with CI env metadata (FR-12)
- [ ] CLI `fetch owner/repo` (FR-12)
- [ ] App imports bundles (FR-12)

**Quality**

- [ ] E2E: sample → flaky list; drop → results; bundle; export; persistence (all)
- [ ] Performance check: 60k results under 5 s, no long tasks over 100 ms (NFR)
- [ ] Accessibility pass (NFR)

## M2 — Launch

- [ ] Landing page with a fair comparison table + "what is a flaky test" (FR-15)
- [ ] PWA: manifest, service worker, works offline (FR-14)
- [ ] README with GIF, architecture, fixture-suite story; MIT license; make the repo public
- [ ] Publish the CLI to npm
- [ ] Custom subdomain + link from amirhesambadiei.com and the GitHub profile
- [ ] Dogfood: this repo's CI artifacts in the demo
- [ ] Write-up post (dev.to / LinkedIn) + ask 3 SDET leads for feedback

## Later

- [ ] Playwright JSON parser
- [ ] Cucumber JSON parser
- [ ] GitHub Action that comments a flaky summary on PRs (run `/evaluate` first)
- [ ] Claude Code skill: explain top flaky tests (run `/evaluate` first; weakest idea per council)
- [ ] Trend over time per project
