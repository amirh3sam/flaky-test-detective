# Vitest + Playwright fixtures: this project's own CI (dogfood)

- **Source:** the CI workflow (`.github/workflows/ci.yml`) of [amirh3sam/flaky-test-detective](https://github.com/amirh3sam/flaky-test-detective), artifact `junit-reports`. The repository is private until launch (M2) and MIT licensed after that. These are the owner's own reports. Fetched on 2026-11-27 with this project's own CLI: `flaky-test-detective fetch amirh3sam/flaky-test-detective --workflow ci.yml --runs 20 --artifact junit-reports --branch main`.
- **Files per run:** `unit-junit.xml` (Vitest's `junit` reporter, `<testsuites name="vitest tests">`, one suite per test file, about 1,300 cases) and `e2e-junit.xml` (Playwright's `junit` reporter, retries 0).
- **Runs kept:** the newest 5 of the 20 fetched (the size cap for a set is about 1.5 MB; one unit report is about 290 KB). `run01` is the newest, like the other sets. All are `main`:

| Run folder | CI run | Commit | Started (UTC) | Unit cases | E2E cases |
|---|---|---|---|---|---|
| `run01-45944100026` | #120 | 48cbc23 | 2026-11-27 05:09 | 1388 | 5 (`pwa.spec.ts`) |
| `run02-45942649967` | #117 | 6bde4b3 | 2026-11-27 04:54 | 1388 | 5 (`pwa.spec.ts`) |
| `run03-45942033046` | #114 | 79f09e7 | 2026-11-27 04:48 | 1388 | 5 (`pwa.spec.ts`) |
| `run04-45938263431` | #111 | 71c14f8 | 2026-11-27 04:09 | 1374 | 1 (`perf.spec.ts`) |
| `run05-45935950877` | #108 | 75587fe | 2026-11-27 03:44 | 1277 | 1 (`perf.spec.ts`) |

The XML has no commit or branch (Vitest and Playwright do not write them); the table comes from the bundle metadata the CLI wrote.

## Cleaning

Same idea as the other sets, plus two rules for this data (script kept outside the repo):

- CI machine names in `hostname="..."` (`ip-10-...`, `runnervm...`) are replaced by `runner-1`, `runner-2`, `runner-3`, one name per distinct machine. They are **not** all set to one name, because the real hostname differs between runs and that is exactly what the Vitest identity rule has to ignore (see below). Playwright project names (`pwa`, `perf`) are kept.
- Our privacy-guard unit tests (`fixtures.test.ts`, `bundle.test.ts`) have test names that contain secret-shaped text on purpose (`ghp_...`, `AKIA...`, `/Users/someone/...`, an email, `user:pw@host`). The guard test for the fixtures would flag them, so those names were changed to harmless look-alikes (`gh-token-abc123`, `AKIA-ABCDEFGHIJKLMNOP`, `/Users/user/project`, `someone@example.com`, `C:\\home-dir\\project`). Only those 9 test names changed, in every run the same way.
- No `<system-out>`/`<system-err>` exists in these reports, so nothing was trimmed. Failures, other names, times and structure are untouched. Nothing failed in these runs.

## What it shows

- **Honest result: no flaky test.** In 5 runs nothing failed, so the detector finds 0 flaky tests and 0 clusters; 1,392 of the 1,394 tests are `stable` and 2 have `insufficient` data. The same is true for all 50 newest CI runs of the repository with a `junit-reports` artifact (all branches, fetched the same day): not one `<failure>` or `<error>` in any `junit-reports` artifact. The worker-crash e2e that was fixed earlier is not in this data (no report of the 50 runs has a failure). So this set is the "healthy project" demo, not a flaky one.
- **Two dialects in one run folder** (Vitest and Playwright). Playwright is detected as `playwright`; Vitest has no producer of its own yet and is `unknown` (its generic file + test name identity is the right one).
- **Identity across machines:** the Vitest hostname changes between runs (`runner-1`, `runner-2`, `runner-3`). Vitest's suites have totals, `hostname`, `timestamp` and classname = file, which is the Playwright shape, where the hostname is the project name and is part of the test ID. Before a rule for the `vitest tests` root name these files were read as Playwright and the IDs would have changed with every CI machine; now they are `unknown`. See DECISIONS "Dogfood".
- **A growing suite:** unit cases go 1277 -> 1374 -> 1388 as tests were added; the tests keep their IDs.
- **CI quirk (fixed after this data was taken):** `e2e-junit.xml` holds only the last of the four `playwright test --project=...` calls in `npm run test:e2e` (they all wrote the same file), so the e2e file has 1 to 5 cases and a different spec per run. CI now writes `e2e-<project>-junit.xml` per project, so later runs have four e2e files.
