# Changelog

All notable changes to this project are documented here.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versioning: [SemVer](https://semver.org/).

## [Unreleased]

### Added

- Duration stats (FR-7) in `@ftd/core` (`durationStats`, `slowestTests`, `mostVariableTests`, `suites`, `DurationRow`): per-test median, variation (CV) and a per-run duration series for sparklines; top 20 slowest by median and most variable by CV, filterable by suite. The variable list skips tests with fewer than 3 samples or a median under 100 ms, so 3 ms timer noise cannot top it. Checked on the real Kafka, dbt, sqlmesh and Playwright runs.
- Failure clusters (FR-6) in `@ftd/core` (`errorSignature`, `errorKind`, `clusterFailures`, `withSignatures`, `Cluster`): failures are grouped by a normalized error signature (first line plus top 3 non-framework frames; ids, numbers, dates, ports and temp paths replaced). Each cluster has a kind (timeout, locator, network, assertion, other), its tests and runs, and an example. Failed attempts of retry-passes are clustered too. Linear time on hostile input. Checked on the real Kafka, Playwright (429 outage), dbt, sqlmesh, Cucumber and jest runs.
- Flaky score and verdicts (FR-5) in `@ftd/core` (`scoreTests`, `TestStats`): 0-100 score from flips, fail rate, retry-passes and recency, with verdicts `flaky-same-commit` (known commit only), `flaky-retry`, `flipped`, `consistently-failing`, `stable` and `insufficient`; weights are tunable. Lists sort by verdict strength first; flips with unknown commits stay "flipped". Also median duration and variation per test. Checked with hand cases and the real Kafka, Playwright, Cucumber and dbt runs.
- Merge runs and run metadata (FR-3, FR-4) in `@ftd/core` (`mergeRuns`, `runMetaFromFiles`, `Run`/`TestCase`/`Result` schemas): one TestCase per test id and one Result per run; label, start time, commit and branch from hints, report properties, folder/file names or suite timestamps. A commit stays unknown unless the data says so (the SHA rule rejects CI run ids and words like `deadbeef`). Checked on the real Kafka, Cucumber, Playwright and dbt runs.
- Test identity and parameter families (FR-3) in `@ftd/core` (`testIdentity`, `identifyReport`, `TestIdentitySchema`): stable `producer:location::title` IDs per producer, families for JUnit/pytest parameters, Cucumber outline rows and Playwright projects, `[TC-nnn]` tags ignored for identity, repeated jest titles kept apart as `#2`. `adaptReport` now records the producer. Checked on all 285 real fixtures.
- Playwright and Cucumber adapters in `@ftd/core` (`src/parse/producers/`): Playwright retry-passes are found from `-retryN` attachment paths (9 `passedOnRetry` in the 12 real retry runs, 0 in the 10 no-retry runs; retries without attachments stay invisible, documented). Cucumber's own JUnit formatter is detected and never merged. New real fixture set: Cucumber JUnit formatter (cucumber-java-framework, 23 runs).
- jest-junit and pytest adapters in `@ftd/core`: detection by the default root names, pytest-rerunfailures reruns merged into one case (`passedOnRetry`, `retryCount`), jest duplicates kept. New real fixtures: jest-junit (Microsoft vsts-extension-retrospectives), pytest (SQLMesh on Windows, dbt-databricks with `--reruns 2`). `ParsedReport` gets an optional `name`.
- `detectProducer` and `adaptReport` in `@ftd/core`: Surefire/Failsafe flaky retries and Gradle retry duplicates become one case with `passedOnRetry`. Finds exactly the 3 real Kafka flakes; hand-written Surefire retry samples in `test/samples/`.
- `@ftd/core` JUnit XML parser (`parseJunit`, `flattenCases`) with zod schemas: nested suites, Surefire flaky/rerun attempts, XML entity decoding with entity processing off, DOCTYPE/ENTITY rejected, size and nesting limits. Tested on all 240 real fixtures.
- M0 spike result: GitHub Actions artifacts download straight from the browser; the planned relay is dropped (DECISIONS, PRD FR-11, ARCHITECTURE).
- Real report fixtures in `packages/core/fixtures/` (Kafka Gradle retry flakes, Playwright template with planted flaky tests, Surefire + Cucumber), with source notes and a guard test.
- `docs/COMPETITORS.md`: M0 competitor check (Allure 3 on 24 real Kafka runs, Flakiness.io local); gate passed narrowly.
- Monorepo scaffold: `apps/web` (Next.js 16.4, Tailwind 4), `packages/core`, `packages/cli`; Biome, Vitest, Playwright, smoke tests; CI workflow.
- Claude Code team: 11 subagents, 8 workflow commands, 4 community skills.
- Project setup: git repo, `.gitignore`, `CLAUDE.md`, `README.md`, `docs/` with the decision log (idea-council verdict).
