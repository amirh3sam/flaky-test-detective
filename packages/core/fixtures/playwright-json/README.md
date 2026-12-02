# Playwright JSON fixtures: sdet-playwright-ts-template

- **Source:** the owner's `sdet-playwright-ts-template` with the same planted flaky tests as [`../playwright/README.md`](../playwright/README.md) (`tests/planted/flaky.spec.ts`), run locally on 2026-12-01/02 in a scratch copy with `@playwright/test` 1.65.1, Chromium only, `--retries=2`, `trace: 'on-first-retry'`, `--reporter=json` (`PLAYWRIGHT_JSON_OUTPUT_NAME=runNN.json`).
- **Format:** [json.ts](https://github.com/microsoft/playwright/blob/main/packages/playwright/src/reporters/json.ts), types in [testReporter.d.ts](https://github.com/microsoft/playwright/blob/main/packages/playwright/types/testReporter.d.ts). Every try of a test is in `results[]`, unlike the JUnit report.
- **Cleaning:** only the scratch folder path in `config` and in error stacks was replaced by `C:\Users\user\pw-template` (and `C:/Users/user/pw-template`). Everything else, including the ANSI colour codes in error messages and the run times, is as Playwright wrote it. The config still lists the template's three projects (chromium, firefox, webkit); only chromium was run, so there are no other projects in `suites`.
- **template-retries/** (11 runs, run01 = oldest, 8 tests each). Retries per run of the tests that did not pass first time (`always fails` fails all 3 tries in every run, so it is left out of the table):

| Test | Retries before the pass, runs 01 to 11 |
|---|---|
| random failure ~30% | `-,1,2,1,-,2,-,-,-,-,-` |
| race against a tight timeout | `-,-,-,-,-,1,2,-,-,2,1` |
| always fails (not flaky, consistently failing) | failed in all 11 runs, 2 retries each |

  The other 5 tests (2 API tests against reqres.in, 3 login UI tests) passed on the first try in every run.
- **run11** was written by two reporters at once (`--reporter=json,junit`): `run11.json` and its JUnit report `run11.junit.xml.txt` (the `.txt` suffix keeps it out of the XML-only fixture tests and counts). The JUnit file has `-retry1`/`-retry2` attachment paths for the retries. The two files give identical test ids, families, statuses, retry counts and durations.

## Reading rule (adapter)

See DECISIONS "Playwright JSON parser" and `packages/core/src/parse/playwright-json.ts`. In short: one suite per file and project (`hostname` = project), case name = describe titles and title joined with ` › `, earlier failed results = `rerun` attempts, last result = primary, status from `test.outcome()`.
