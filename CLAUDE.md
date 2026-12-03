# CLAUDE.md — Flaky Test Detective

Project memory. Keep under ~150 lines. Talk to the owner in plain, simple English; keep updates short.

## Overview

Flaky Test Detective finds flaky tests from CI test reports, fully in the browser (nothing uploaded, no account, no server).
Drop in reports from several CI runs (JUnit XML first) → it merges them by test ID and shows:

- **Flaky tests** with a flakiness score (fail rate, pass↔fail flips, recency). "Same commit" only when the commit is known; otherwise "flipped across runs".
- **Failure clusters**: failures grouped by normalized error / stack trace.
- **Slowest and most variable tests**, a **per-test pass/fail timeline**.
- **Export**: Markdown report and a quarantine list.
  Main goal: a portfolio piece that shows SDET skill. Free and open source.
  Idea-council verdict: **BUILD, BUT** (6/10). Conditions in `docs/DECISIONS.md`.
  Getting many runs: drop files/.zip, **GitHub Actions fetch** (user token stays in browser), or a **CLI bundle** (`npx flaky-test-detective collect|fetch`).
  MVP = JUnit XML only. Repo is public under MIT (since 2026-12-03). No npm release and no custom domain (owner decision).
  Full requirements: `docs/PRD.md`.

## Tech stack

npm-workspaces monorepo: `apps/web` (Next.js 16.4, React 19.3, TS 7.0 strict, Tailwind 4.3), `packages/core` (pure TS: fast-xml-parser 5.12 with DTD/entities off, zod 4.6, fflate 0.8 for the shared zip rules), `packages/cli` (commander 15.1, tsup 9.0; fflate only as a devDependency for tests).
Browser: Web Worker via comlink 4.4 · fflate 0.8 (unzip) · idb 8.0 (IndexedDB) · plain SVG charts.
Quality: Vitest 5.1 · Playwright 1.65 · axe-core 4.14 (@axe-core/playwright) · Biome 2.6 · GitHub Actions · Vercel Hobby. Node 24.
Details: `docs/ARCHITECTURE.md`.

## Commands

| Task    | Command |
| ------- | ------- |
| Install | `npm install` (once: `npx playwright install chromium` in apps/web) |
| Dev     | `npm run dev` → http://localhost:3000 |
| Test    | `npm test` (unit) · `npm run test:e2e` (needs `npm run build` first; 4 steps incl. offline `pwa`) · `npm run test:coverage` · `npm run test:perf` (60k timing, local only, not in CI) |
| Lint    | `npm run lint` · fix/format: `npm run format` · types: `npm run typecheck` |
| Build   | `npm run build` (core → cli → web: samples, next build, CSP hashes, service worker) |
| Deploy  | TBD (Vercel) |

## Folder map

```
.claude/agents/    subagents (one .md per agent)
.claude/skills/    workflow commands + installed community skills
apps/web/          Next.js app (src/app, e2e/ Playwright specs)
packages/core/     @ftd/core: pure TS parse/merge/score/cluster (src/, test/, fixtures/)
packages/cli/      flaky-test-detective CLI (commander, tsup bundles core in)
docs/              PRD, ARCHITECTURE, ROADMAP, DECISIONS, PROGRESS
.github/workflows/ ci.yml: lint → typecheck → unit → build → e2e
StartupPrompt.txt  the setup brief this project was started from
```

## Code conventions

- TypeScript strict.
- Parsing, merging, scoring and clustering live in a pure-TS core with unit tests; UI stays thin.
- Every parser change is tested against real report fixtures (Surefire, jest-junit, pytest, Playwright, Cucumber).
- No network calls with report data (privacy). No new dependency without asking.
- Small, focused changes. Match the style of the code around you.
- Clear names over comments; comment only the "why".
- Every feature ships with tests.

## Workflow

- Start every session with `/start-day`. End it with `/end-day`.
- One task at a time: plan → build → test → review → document → commit → push.
- Before a task that needs know-how we don't have, check find-skills for a matching skill; show the owner options before installing.
- `main` always works. New work goes on `feat/…` or `fix/…` branches and reaches `main` through `/ship`.
- Hand research, test runs and reviews to subagents so the main chat stays clean.
- **Subagents run on Sonnet**: `model: sonnet` in every `.claude/agents/*.md`, and pass `model: "sonnet"` when starting any other subagent.
- Conventional commits: `feat`, `fix`, `docs`, `test`, `refactor`, `chore`.
- New decision → `docs/DECISIONS.md`. Scope change → update PRD and ROADMAP first. Big new feature idea → run `/evaluate` on it first.

## Golden rules

- Never commit or print secrets. Keys live in `.env` (git-ignored); keep `.env.example` updated with placeholders.
- Ask the owner before: adding dependencies or skills not in ARCHITECTURE.md / CLAUDE.md, deleting files, changing the data schema, force-pushing, or anything that costs money.
- Never say "done" or "it works" unless you ran it and saw it pass.
- Unsure what the owner wants? Ask. Something you can decide yourself? Pick a sensible default and log it in DECISIONS.md.
- If a task gets bigger than planned, stop and re-plan with the owner.
- Prefer simple, proven, well-supported tech. Keep CLAUDE.md short and current.

## Definition of Done

- Tests pass and lint is clean.
- Reviewer's must-fixes are fixed.
- Docs and CHANGELOG are updated.
- Work is committed and pushed.

## Agents, commands & skills

- **Agents** (`.claude/agents/`, all Sonnet): researcher, planner, developer, tester, reviewer, doc-writer, devops, roadmap-agent + specialists report-formats (JUnit dialects, fixtures), ui-designer, privacy-security.
- **Commands** (`.claude/skills/`): owner-only `/start-day` `/ship` `/backup` `/end-day`; Claude may use `/feature` `/bugfix` `/qa` `/fixture`.
- **Community skills** (project-level, locked in `skills-lock.json`): playwright-cli (microsoft), vitest (antfu), accessibility (addyosmani), next-best-practices (vercel-labs).

## Links

- GitHub: https://github.com/amirh3sam/flaky-test-detective (public, MIT)
- Web: TBD

## Docs index

- `docs/PRD.md` — problem, users, MVP scope, FR-1…FR-15
- `docs/ARCHITECTURE.md` — stack, data model, algorithms, deploy
- `docs/ROADMAP.md` — milestones and tasks
- `docs/roadmap.html` — visual progress page, published at https://claude.ai/artifact/7S7mtsokeNCeoxHmwFpYCH (slug `341899d2-0d7b-41c4-8dc1-79212519a7e2`). When ROADMAP.md changes, update the `M` data block in it and republish.
- `docs/COMPETITORS.md` — M0 comparison with Flakiness.io / Allure (gate passed narrowly; positioning)
- `docs/DECISIONS.md` — decision log
- `docs/PROGRESS.md` — daily log
