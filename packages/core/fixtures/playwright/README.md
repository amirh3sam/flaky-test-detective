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
