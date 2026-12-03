# Flaky Test Detective

Find flaky tests from your CI test reports. Drop in reports from several CI runs. Get a ranked list of tests that flip between pass and fail, with the failures grouped by cause.

It runs fully in your browser. **Nothing is uploaded. No account. No server.**

Status: feature-complete MVP, launching soon. The hosted app is coming soon. For now, run it locally (see [Quick start](#quick-start)).

![Summary after loading the sample data](docs/images/home-summary.png)

## Why

A test that passes on retry hides in the green. A test that fails once in ten runs gets blamed on "the network". You need to look across many runs to see it. This tool does that with the reports you already have.

## What you get

- **Flaky tests, ranked.** A score from 0 to 100 built from flips, fail rate, retry-passes and recency. Each test gets a plain verdict, such as "flaky (same commit)", "flaky (passed on retry)" or "flipped across runs". "Same commit" is only said when the commit is known.
- **Failure clusters.** Failures grouped by a cleaned-up error and stack trace, with a kind: timeout, locator, network, assertion or other.
- **Slowest and most variable tests**, with a sparkline of the time per run.
- **Trends over time.** Pass rate per run, flips and retry-passes per run, and how many tests are flaky so far, as small charts with a data table each.
- **A pass/fail timeline for each test**, one marker per run. Retry-passes look different from plain passes.
- **Export.** A Markdown report and a quarantine list (text or JSON).
- **Many ways to get runs.** Drop files, folders or `.zip` archives. Fetch from GitHub Actions in the browser. Or build a bundle with the CLI.
- **Works offline** as an installable PWA. Your data stays in your browser (IndexedDB). You can export and import a project file.
- **Light and dark themes**, keyboard use and screen readers (checked against WCAG 2.2 AA).

![Flaky tests tab](docs/images/flaky-tab.png)

![Timeline of one flaky test across 12 runs](docs/images/test-detail.png)

![Failure clusters](docs/images/clusters-tab.png)

## How it works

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

The parsing, merging, scoring and clustering live in one pure TypeScript package, `@ftd/core`. It has no DOM and no Node APIs. The web app and the CLI share it. The UI stays thin.

The steps:

1. **Parse** each JUnit XML file. A producer adapter finds retries in the shape that producer uses.
2. **Identify** each test with a stable ID: `producer:location::title`. Parameters stay in the ID. A "family" groups the same test across parameters.
3. **Merge** the runs. One result per test per run, with the attempts inside it.
4. **Score** each test and give it a verdict. Verdict rules come before the score.
5. **Cluster** the failures by a normalized error signature.

Full details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Requirements: [docs/PRD.md](docs/PRD.md). Why things are the way they are: [docs/DECISIONS.md](docs/DECISIONS.md).

## Supported formats

JUnit XML. Many tools write it, but each one records retries differently. Each producer has its own adapter.

| Producer | How retries are detected |
| --- | --- |
| Maven Surefire / Failsafe | `flakyFailure`, `flakyError` and `rerunFailure` elements inside the test case |
| Gradle (JUnit 5, retry plugin) | The same test case appears twice in one run (first failed, then passed). Merged into one case |
| jest-junit | Jest has no retry data in the report. Duplicate titles in one file are kept apart, not merged |
| Vitest (`junit` reporter) | No retry data. Read with the generic rule (file + test name); the CI machine name (its `hostname`) is not part of the test ID |
| pytest (`--junitxml`) | pytest-rerunfailures writes each rerun as an extra empty `<testcase>`. The reruns are merged into one case |
| Playwright (JUnit reporter) | The report hides retries. A pass after a retry is found from the `-retryN` attachment paths. Retries without attachments stay invisible |
| Playwright (JSON reporter, `--reporter=json`) | Every try is in the report, so retries and their errors are always exact. Test IDs are the same as from the JUnit reporter, so both can be mixed. Drop the file, a folder or a `.zip` (for example a zipped GitHub Actions artifact) |
| Cucumber (JUnit formatter) | No retry data. Scenario outline rows (`#1.1`) become a family. `[TC-nnn]` tags are ignored for identity |
| Cucumber (JSON formatter, `--plugin json:` / `--format json:`) | No retry data (cucumber-js drops attempts it retried). Test IDs are the same as from the JUnit formatter, so both can be mixed. A `background` failure is counted in the scenario it precedes; undefined, pending and ambiguous steps count as failures. Drop the file, a folder or a `.zip`. A report whose first feature has a description over 2 KB before `elements` is not recognised |

Not supported yet: Playwright blob reports (merge them to JSON first).

## Quick start

**Hosted app:** coming soon.

**Run it locally.** You need Node 24.

```bash
npm install
npm run dev
```

Open http://localhost:3000. Click **Try sample data** to see a result in about a second. Or drop your own reports.

The samples are real: a Playwright demo project with two planted retry flakes, the same project without retries, and 12 real Apache Kafka CI runs with a real Gradle retry flake.

## CLI

Use the CLI to build one bundle from many runs, then drop the bundle into the app.

> Not yet published to npm. Run it from a clone:
> `npm run build -w packages/cli && node packages/cli/dist/index.js <command> …`
> Once published, `node packages/cli/dist/index.js` becomes `npx flaky-test-detective`.

**`collect`** packs reports from disk into a `.ftd.json` bundle:

```bash
npx flaky-test-detective collect 'reports/**/*.xml' -o bundle.ftd.json
```

Options: `--label`, `--commit`, `--branch`, `--started-at`, `--run-per dir|file|all`, `--max-size`. Metadata comes from the flags first. Then it comes from GitHub Actions, GitLab, Jenkins, CircleCI or Azure DevOps variables.

**`fetch`** downloads the artifacts of the newest runs from GitHub Actions:

```bash
GITHUB_TOKEN=... npx flaky-test-detective fetch owner/repo --runs 20 \
  [--workflow ci.yml] [--branch main] [--artifact junit] -o bundle.ftd.json
```

The token comes only from `GITHUB_TOKEN` or `GH_TOKEN`, never from a flag. It is sent only to `api.github.com`.

**Exit codes:** `0` ok, `1` no reports found, `2` bad usage or token, `3` I/O or network failure.

**In GitHub Actions**, collect your reports after the tests and keep the bundle as an artifact:

```yaml
- name: Run tests
  run: npm test

- name: Collect test reports
  if: ${{ !cancelled() }}
  run: npx flaky-test-detective collect 'test-results/**/*.xml' -o flaky-bundle.ftd.json

- uses: actions/upload-artifact@v7
  if: ${{ !cancelled() }}
  with:
    name: flaky-bundle
    path: flaky-bundle.ftd.json
    retention-days: 30
```

Download bundles from several runs and drop them into the app. Each bundle becomes a run with the commit and branch that `collect` read from the CI environment.

## The fixture suite

Parsers break on real reports, not on tidy ones. So the tests run against **295+ real report files** from public projects and the author's own test templates:

| Source | Producer | Runs |
| --- | --- | --- |
| Apache Kafka CI (JDK 17 and 25) | Gradle + JUnit 5 | 24 |
| Microsoft `vsts-extension-retrospectives` | jest-junit | 6 |
| SQLMesh (Windows) | pytest + xdist | 6 |
| Databricks `dbt-databricks` nightly | pytest + `--reruns 2` | 10 |
| `cucumber-java-framework` | Cucumber JVM + Selenium | 23 |
| The author's Playwright template, with and without retries, with planted flaky tests | Playwright | 22 |
| The author's BDD template | Maven Surefire + Cucumber | 1 |
| This project's own CI (dogfood) | Vitest + Playwright | 5 |

Plus hand-written Surefire retry samples, because no real Surefire report with retries was available.

Rules:

- Every parser change is tested against these files. Each report has an expected `.json` snapshot.
- Reports are cleaned by a script (personal paths, machine names, long output) and never edited by hand. Failures, names, times and structure are untouched.
- Licences: MIT or Apache-2.0 for the public sources. See [packages/core/fixtures/README.md](packages/core/fixtures/README.md) for each source and licence.

Real data found bugs that tidy samples would not have:

- **Playwright's JUnit report hides retries.** A test that failed and then passed looks like a plain pass. The only trace is `-retryN` in the attachment paths.
- **pytest-rerunfailures writes reruns as extra empty test cases,** not as nested elements. A rerun-then-pass looks like duplicate passes.
- **Gradle's retry plugin repeats the whole test case** in the same run. The first copy failed, the second passed. That is one flaky test, not two tests.
- **jest-junit has real duplicate titles** in one file (6 pairs per run) that are not retries. Merging them would hide tests.
- **Entities.** With XML entity processing off for safety, `&lt;` must still be decoded, or error text shows `&lt;terminated&gt;` (Allure 3 does this).

## Testing and quality

- **Unit tests (Vitest):** 1,388 in `@ftd/core`, the CLI and the web helpers (counted 2026-11-27). The core has a 90% coverage gate. A guard test checks that fixtures contain no personal names, home-folder paths, tokens or unexpected email addresses.
- **End-to-end tests (Playwright, real Chromium):** 156 across 21 spec files (149 in the main suite, plus timing, performance and 5 offline tests). They cover the main user journey, GitHub fetch against a mocked API, bundle and project-file import, export, persistence, narrow screens, the PWA offline, accessibility (light and dark, 1280 and 360 px), the CSP headers, and a performance budget.
- **Performance:** 30 runs of 2,000 tests (60,000 results) are analyzed in about 3 s. No main-thread task over 100 ms while importing.
- **Accessibility:** WCAG 2.2 AA audit, with a contrast test over every colour pair of both themes.
- **Linting and format:** Biome. **Types:** TypeScript strict.

```bash
npm test               # unit tests
npm run test:coverage  # with coverage
npm run test:perf      # core analysis timing
npm run build          # needed once before e2e
npm run test:e2e       # Playwright (first time: npx playwright install chromium, in apps/web)
npm run lint
npm run typecheck
```

CI (GitHub Actions) runs: install, lint, typecheck, unit tests, build, e2e. It uploads its own JUnit output as an artifact.

## Privacy and security

- **No uploads.** Reports are parsed in a Web Worker in your browser. Parsed data is stored in your browser's IndexedDB. "Delete all data" removes it.
- **Strict CSP on every route:** `default-src 'self'`, no `unsafe-inline` or `unsafe-eval` in production, `connect-src` only to `self`, `api.github.com` and GitHub's artifact storage host, `frame-ancestors 'none'`. Plus `no-referrer`, `nosniff` and more. E2E tests fail on any CSP violation and on any outside request.
- **GitHub token:** a fine-grained, read-only token (Actions: read, Metadata: read). It is kept in memory. An optional "Remember for this tab" uses sessionStorage. It is never written to IndexedDB, the project file, the bundle or any URL. The app talks to GitHub straight from your browser. There is no relay server.
- **Safe parsing:** XML entity and DTD processing is off. Files with a DOCTYPE or ENTITY are rejected. Size and nesting limits apply.
- **Zip safety:** max 5,000 entries, 50 MB per file, 200 MB total, sizes checked before inflating. Paths with `..`, absolute paths and drive letters, nested zips are skipped with a reason. Only `.xml` files and Playwright or Cucumber `.json` reports (decided from the first 2 KB) are read; other files are ignored.
- **Safe exports:** all report text in the Markdown export goes into code spans, so a hostile test name cannot inject HTML, links or table cells.
- **Offline cache:** the service worker caches app files only. It never stores report data, and it never touches GitHub requests.

## How it compares

Short version: other tools exist, and some are good. Flakiness.io and Trunk detect same-commit flips too, and flakemap is a local CLI. This tool does **not** claim better detection. What it offers is a different setup: it runs in the browser, nothing is installed or uploaded, it works on CI history you already have, and it shows timelines and failure clusters.

Allure's Flaky mark ignores retry-pass flakes, and it does not track retries across runs. On 24 real Kafka runs it flagged 0 of 3 retry flakes.

See the table on the app's start page, and [docs/COMPETITORS.md](docs/COMPETITORS.md) for what was tested, what was only read from docs, and what is unknown. Checked 2026-11-27.

## Status and roadmap

M0 (setup) and M1 (MVP) are done. M2 (launch) is in progress: landing page, PWA and this README are done. Still to do: publish the CLI to npm, make the repo public, a custom domain, and a write-up.

See [docs/ROADMAP.md](docs/ROADMAP.md) and the visual page [docs/roadmap.html](docs/roadmap.html).

## Contributing

The repo is private until launch. After that, issues and pull requests are welcome.

- Use a branch (`feat/…` or `fix/…`) and conventional commits.
- Every feature ships with tests. Parser changes need a real fixture. Never edit a fixture by hand.
- Run `npm run lint`, `npm run typecheck` and `npm test` before you push.
- Ask before adding a dependency.

Project rules for contributors and AI assistants are in [CLAUDE.md](CLAUDE.md).

## License

[MIT](LICENSE). Copyright (c) 2026 Amirhesam Badiei.

Fixture reports from third-party projects keep their own licences (MIT or Apache-2.0). See [packages/core/fixtures/README.md](packages/core/fixtures/README.md).
