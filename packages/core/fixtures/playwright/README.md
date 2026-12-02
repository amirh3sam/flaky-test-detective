# Playwright fixtures: sdet-playwright-ts-template

- **Source:** the owner's `sdet-playwright-ts-template` (UI tests against the-internet.herokuapp.com, API tests against reqres.in), run locally on 2026-11-25 in a scratch copy with `@playwright/test` 1.65.1, Chromium only, `--reporter=junit`.
- **Planted tests** (added only in the scratch copy, `tests/planted/flaky.spec.ts`):
  - `random failure ~30% of attempts`: `expect(Math.random()).toBeGreaterThan(0.3)`
  - `race against a tight timeout`: a button appears after 0–1.6 s; the assertion waits 1 s
  - `always fails (not flaky, consistently failing)`: `expect(2).toBe(3)`
- **template-retries/** (12 runs, `--retries=2`): Playwright's JUnit output shows only the final result. A test that failed and then passed on retry is a plain passing `<testcase>`; the only trace is attachment paths ending in `-retry1`/`-retry2` in `<system-out>` (`[[ATTACHMENT|…-chromium-retry1\trace.zip]]`).
- **template-no-retries/** (10 runs, `--retries=0`, run01 = oldest). Results per test, oldest → newest (`F` = failed):

| Test | Runs |
|---|---|
| random failure ~30% | `F......F.F` |
| race against a tight timeout | `.FF..F..FF` |
| always fails | `FFFFFFFFFF` |
| GET /users/2 and POST /users (reqres.in) | `........FF` (real HTTP 429 rate limit, same cause → one cluster) |
| 3 login UI tests | `..........` |

Note: file names here are `runNN.xml`; run timestamps are in each `<testsuite timestamp>`. Paths use Windows separators (`api\users.api.spec.ts`).

## Detecting retries (adapter rule)

The reporter writes `<testsuites id="" name="">` (both from env vars, empty by default), one flat `<testsuite name=<file> hostname=<project> timestamp=...>` per test file and `<testcase classname=<same file> name="describe › test">`. See [junit.ts](https://github.com/microsoft/playwright/blob/main/packages/playwright/src/reporters/junit.ts).

- Without the reporter option `includeRetries`, only the final result is kept. The adapter reads `[[ATTACHMENT|…-retryN/<file>]]` lines in a case's `<system-out>` (the folder name must end in `-retryN`, N = 1–999). retryCount = highest N.
- **Limitation:** retries leave an attachment only when `trace`, `screenshot`, `video` or the error context is saved for the retry (here the retry writes `trace.zip` and `error-context.md`). With `trace`/`screenshot`/`video` off, a retry-pass is a plain pass and cannot be detected from the JUnit file. Use the reporter's `includeRetries` option (written as `<flakyFailure>`, handled like Surefire) or the Playwright JSON report (read now, see [../playwright-json/](../playwright-json/README.md)).
- Result on these fixtures, passedOnRetry per run, oldest first: `template-retries` 1,1,0,1,0,0,0,2,1,1,1,1 (9, all the two planted flaky tests, always 1 retry); `always fails` has retryCount 2 and stays failed in every run; `template-no-retries` 0 in all 10 runs.
