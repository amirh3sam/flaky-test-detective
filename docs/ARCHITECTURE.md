# Architecture — Flaky Test Detective

Status: draft for owner approval · versions checked on npm 2026-11-20 · Node 24 LTS

## 1. Stack

| Pick                      | Version | Why                                                                                                                                                    |
| ------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| npm workspaces (monorepo) | npm 11  | One parser core shared by the web app and the CLI, with no extra tooling.                                                                              |
| Next.js (App Router)      | 16.4    | Familiar (FastTypingChallenge), static export + one optional route for the relay, first-class on Vercel.                                               |
| React                     | 19.3    | Comes with Next.                                                                                                                                       |
| TypeScript (strict)       | 7.0     | Types for the data model; fast native compiler.                                                                                                        |
| Tailwind CSS              | 4.3     | Fast, consistent styling; matches your other projects.                                                                                                 |
| fast-xml-parser           | 5.12    | Fast, no DOM, runs in a Worker and Node. Entity/DTD processing turned off for safety; the five built-in XML entities and numeric references are still decoded (tested). (saxes 6.0 is the fallback if we need streaming for huge files.) |
| fflate                    | 0.8     | Small, fast unzip for `.zip` drops and GitHub artifacts. The zip safety rules live in `@ftd/core` (so core depends on fflate, pure JS) and are shared by the app and the CLI; the CLI has fflate only as a devDependency (tests).                                                                                |
| comlink                   | 4.4     | Simple typed calls into the parsing Web Worker.                                                                                                        |
| idb                       | 8.0     | Small promise wrapper over IndexedDB for local history.                                                                                                |
| zod                       | 4.6     | Validates bundle/project files and GitHub API responses.                                                                                               |
| commander                 | 15.1    | CLI argument parsing.                                                                                                                                  |
| tsup                      | 9.0     | Builds the core and CLI packages.                                                                                                                      |
| Vitest                    | 5.1     | Unit + snapshot tests for core, CLI and components.                                                                                                    |
| Playwright                | 1.65    | E2E for the main flows (and dogfooding: our own CI's JUnit output becomes a fixture).                                                                  |
| axe-core (`@axe-core/playwright`) | 4.14 | Automated WCAG 2.2 AA scan of every view in e2e (`axe.spec.ts`); devDependency of `apps/web` only, never shipped. |
| Biome                     | 2.6     | One fast tool for lint + format (as in CodeQuest).                                                                                                     |
| GitHub Actions            | —       | CI: install → lint → typecheck → test → build → e2e.                                                                                                   |
| Vercel (Hobby)            | —       | Free hosting; PR previews.                                                                                                                             |

Charts (timeline, sparklines) are plain SVG components. That avoids a chart library and keeps the bundle small; recharts 3.11 is the fallback if needed.

## 2. Diagram

```mermaid
flowchart LR
  subgraph Inputs
    F[JUnit .xml / folder / .zip]
    B[CLI bundle .ftd.json]
    G[GitHub Actions artifacts]
  end
  subgraph Browser
    UI[Next.js UI] -->|comlink| W[Parse Worker]
    W --> CORE[@ftd/core: parse → normalize → merge → score → cluster]
    CORE --> DB[(IndexedDB via idb)]
    UI --> EXP[Markdown / quarantine export]
  end
  F --> UI
  B --> UI
  G -->|token stays in browser| UI
  subgraph CLI [npx flaky-test-detective]
    C1[collect] --> CORE2[@ftd/core]
    C2[fetch owner/repo] --> CORE2
  end
  CORE2 --> B
```

## 3. Folder structure

```
apps/web/                 Next.js app
  src/app/                routes: / (landing + import), /project/[id], /test/[id], /api/gh-relay (only if needed)
  src/components/         UI (timeline, cluster list, tables, dropzone)
  src/worker/             parse worker (comlink)
  src/lib/                db (idb), github fetch, export
  e2e/                    Playwright specs
packages/core/            pure TS, no DOM, no Node APIs
  src/parse/              junit.ts + producer adapters (surefire, gradle, jest, pytest, playwright, cucumber)
  src/model/              types + zod schemas
  src/identity/           test ID normalization
  src/analyze/            merge, score, cluster, durations
  src/export/             markdown, quarantine
  fixtures/<producer>/    real reports + expected .json snapshots
packages/cli/             commander CLI: collect, fetch
docs/                     PRD, ARCHITECTURE, ROADMAP, DECISIONS, PROGRESS, COMPETITORS, roadmap.html
.github/workflows/ci.yml
```

## 4. Data model (core, also stored in IndexedDB)

```ts
type Status = "passed" | "failed" | "error" | "skipped";
interface Run {
  id;
  projectId;
  label;
  startedAt?: string;
  commit?: string;
  branch?: string;
  source: "file" | "bundle" | "github";
  producer?: Producer;
  ciRunUrl?: string;
}
interface TestCase {
  id /* stable, normalized */;
  family?: string;
  suite;
  name;
  file?;
  producer;
}
interface Result {
  runId;
  testId;
  status: Status;
  durationMs?: number;
  attempts: { status: Status; message?: string; stack?: string }[];
  passedOnRetry: boolean;
  message?: string;
  signature?: string;
}
interface Cluster {
  signature;
  example: string;
  kind: "timeout" | "locator" | "network" | "assertion" | "other";
  testIds: string[];
  resultCount: number;
  members: { runId; testId; recovered: boolean }[]; // every failing (run, test); recovered = passed on retry
}
interface TestStats {
  testId;
  runs;
  fails;
  flips;
  retriesPassed;
  sameCommitFlake: boolean;
  score: number;
  verdict: "flaky-same-commit" | "flaky-retry" | "flipped" | "consistently-failing" | "stable" | "insufficient";
  medianMs?: number;
  cv?: number;
}
interface Project {
  id;
  name;
  createdAt;
  runIds: string[];
}
```
Parse-time types (`packages/core/src/model/`, zod schemas with inferred types). These are only the parser's output and are never stored. The merge step maps them into `Result`:

```ts
interface Attempt { status: Status; kind: "primary" | "flaky" | "rerun" | "extra"; message?; type?; stack?; systemOut?; systemErr?; durationMs? }
interface ParsedCase { name; classname?; file?; durationMs?; status: Status; attempts: Attempt[] /* run order, exactly one "primary" */; failure?; systemOut?; systemErr?; properties? }
interface ParsedSuite { name; file?; timestamp?; hostname?; durationMs?; properties; systemOut?; systemErr?; cases: ParsedCase[]; suites: ParsedSuite[] }
interface ParsedReport { format: "junit"; suites: ParsedSuite[]; properties; totals? }
```

IndexedDB `ftd`, schema **version 2** (storage v2, DECISIONS "Storage v2"): `projects` (key `id`), `runs` (key `id`, index `projectId`), `tests` (key `[projectId, id]`) and `runResults` (key `[projectId, runId]`, value `{ projectId, runId, results: Result[] }`: **one record per run** holding all of its results). Version 1 had one record per result (`results` store with `byTest` and `byRun` indexes); the migration in `MIGRATIONS[1]` groups them per run inside the version-change transaction and drops the old store. Raw XML is not kept, only the parsed data. `MIGRATIONS[n]` upgrades n to n + 1, in `apps/web/src/lib/db.ts`.

Bundle file `.ftd.json` (FR-12, built): `{ format: 'ftd-bundle', version: 1, runs: [{ meta: { label?, commit?, branch?, startedAt?, ciRunUrl? }, files: [{ name, content }] }] }`, validated with zod in core (`BundleSchema`, `parseBundleText`; caps 2,000 runs, 20,000 files, 50 MB per file, 200 MB total). Written by the CLI (`collect`), read by the worker; file names are relative `/` paths. Distinct from the project file by `format` and by the `.ftd.json` extension.

Project file `.ftd-project.json` (FR-13, built): `{ format: 'ftd-project', version: 1, exportedFrom?: 'flaky-test-detective', project: { name }, runs: Run[], tests: TestCase[], results: Result[] }`. Parsed data only (what IndexedDB holds), no raw XML and no tokens; written in canonical order with sorted keys. Validated in the worker by `fromProjectFile` (zod, caps of 2,000 runs and 2,000,000 results, unique ids, every result points at a listed run and test; a newer `version` is refused with a clear message). Distinct from the bundle: a different `format` value and extension.

## 5. Routes / API

- `/`: landing, "Try sample data", import (files / bundle / GitHub). GitHub fetch: `components/github-fetch.tsx` (UI), `lib/github.ts` (re-exports the pure helpers that live in `@ftd/core` `src/github`, shared with the CLI), `lib/github-client.ts` (fetch; hands zips to the normal import path, run metadata in `Collected.hints`). See DECISIONS "GitHub fetch (FR-11)".
- `/project`: overview of the one local project with Flaky, Clusters, Slow & variable, Trends and Runs tabs, chosen by `?tab=flaky|clusters|slow|trends|runs` (a client component reading IndexedDB; `useSearchParams` inside a `Suspense` boundary). There is no `[id]` in v1: a dynamic route would not be prerendered and its inline scripts would have no CSP hash (DECISIONS 2026-11-26 "Project overview routing").
- `/project?test=<id>` (planned, FR-8): test detail + timeline as a query parameter, for the same reason. A `/project/[id]/...` layout comes only with several projects and a nonce-based CSP.
- No API routes. The M0 spike showed GitHub artifacts download straight from the browser (CORS allowed on `api.github.com` and the storage host), so the planned `/api/gh-relay` is dropped. See DECISIONS 2026-11-25.

## 6. Key algorithms

- **Test ID:** `producer:location::title` (location = classname, file or suite path), whitespace collapsed, case-sensitive. Parameter suffixes (`[1]`, `(a, b)`, outline rows `#1.2`, Playwright project) stay in the ID; the `family` is the same string without them. Per-producer rules, the Cucumber `[TC-nnn]` tag strip and the `#2` rule for repeats in one report: DECISIONS "Test identity" (code: `packages/core/src/identity/`).
- **Score (0–100):** `100 × clamp(0.45·flipRate + 0.25·failRate′ + 0.2·retryPassRate + 0.1·recency)`.
  - Only non-skipped results count. Retry-passes count as passes for flips and as a flaky signal (`retriesPassed`).
  - `flipRate` = flips / (runs − 1).
  - `failRate′` = 2 × min(r, 1 − r), r = fails / runs: peaks at 50% (a test that always fails is not flaky).
  - `retryPassRate` = retriesPassed / runs.
  - `recency` = share of the last 5 runs that were unstable (a retry-pass, or a result that differs from the run before).
  - Weights 0.45 / 0.25 / 0.2 / 0.1 are exported constants (`DEFAULT_WEIGHTS`), overridable and unit-tested on hand-made cases. The score is rounded to an integer; `insufficient` tests score 0.
  - Verdict rules come before the score, per FR-5: a known commit with pass and fail → `flaky-same-commit`; any retry-pass → `flaky-retry` (it names no commit); under 3 runs → `insufficient`; all fail → `consistently-failing`; any flip → `flipped`; else `stable`. Lists sort by verdict strength (same-commit, retry, flipped, consistently-failing, stable, insufficient), then score, then id. Details: DECISIONS "Flaky score" (code: `packages/core/src/score/`).
- **Error signature:** first meaningful line (plus Playwright `Locator:`/`Received:` and the last `Caused by:`) and the top 3 non-framework frames (the innermost 3 for Python), line numbers dropped. Numbers, hex, UUIDs, ISO dates, ports, IPs, URL query strings and absolute/temp paths become placeholders (`<N>`, `<HEX>`, `<UUID>`, `<DATE>`, `<PORT>`, `<PATH>`, `<ADDR>`). Kind by ordered regexes: timeout, locator, network, assertion, else other. A failed result counts once (its primary failure); failed attempts of retry-passes are clustered too. Details and regexes: DECISIONS "Failure clusters" (code: `packages/core/src/cluster/`).

## 7. Integrations, auth, env vars

- **GitHub REST API:** calls to `actions/runs` and `actions/artifacts` with the user's fine-grained token (Actions: read, Metadata: read). The token stays in memory, with an optional sessionStorage toggle. No OAuth app and no login.
- **Auth:** none (no accounts).
- **Env vars:** none required. `.env.example` is kept empty with comments. If a relay is added: `RELAY_ALLOWED_ORIGIN`.

## 8. Testing strategy

- **Unit (Vitest):**
  - All of `packages/core`: parsers, identity, merge, score, cluster, export.
  - Snapshot tests: each `fixtures/<producer>/*.xml` has its expected `.json`.
  - Property-style tests for normalization.
  - The coverage gate on core is 90%.
- **CLI (Vitest):** run the commands against temp folders; GitHub calls are mocked.
- **Component (Vitest + Testing Library):** timeline, tables, dropzone.
- **E2E (Playwright):**
  - Sample data → flaky list.
  - Drop files → results.
  - Bundle import.
  - Export Markdown.
  - Reload keeps the data; delete all.
  - GitHub fetch against a mocked API.
- **Dogfooding:** our own CI uploads its JUnit output as an artifact, and the demo can fetch this very repo's history.

## 9. Deployment and cost

- **Web:** Vercel Hobby. Pushes to `main` deploy to production, and PRs get previews. Mostly static, with one optional function. **About $0/month.** An optional domain costs about $10–15/year.
- **CLI:** published to npm as `flaky-test-detective` at M2 (free).
- **Repo:** public under the MIT license (since 2026-12-03).
