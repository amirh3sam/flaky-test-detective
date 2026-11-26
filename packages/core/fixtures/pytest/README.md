# pytest fixtures: SQLMesh (Windows) and dbt-databricks (reruns)

Both sets come from pytest's built-in `--junitxml`: `<testsuites name="pytest tests"><testsuite name="pytest" ... hostname timestamp>`. The files have no `<properties>` and do not record the pytest version.

## sqlmesh-windows

- **Source:** https://github.com/SQLMesh/sqlmesh (Apache-2.0), workflow `pr.yaml`, Windows job, `make fast-test` = `pytest -n auto -m "fast and not cicdonly and not isolated" --junitxml=test-results/junit-fast-test.xml` (pytest-xdist, no reruns). Artifact `test-results-windows`, file `junit-fast-test.xml`. Downloaded 2026-11-25.
- **Layout:** `sqlmesh-windows/runNN-<runId>/junit-fast-test.xml`. **run01 = newest.** All six are pushes to `main`, so the commits are consecutive.

| Run | Run ID | Commit | Started (UTC) | Cases | Failures/errors |
|---|---|---|---|---|---|
| run01 | 45463931410 | `28d53c248600` | 2026-11-24 18:55 | 2934 | 0 |
| run02 | 45457237713 | `654f77ae26b7` | 2026-11-24 18:17 | 2928 | 2 errors |
| run03 | 45442624979 | `bcafff23fc33` | 2026-11-24 16:57 | 2927 | 0 |
| run04 | 45124333215 | `c4d7513e976c` | 2026-11-23 06:32 | 2924 | 0 |
| run05 | 45123870269 | `8ccee70c5f48` | 2026-11-23 06:28 | 2924 | 1 error |
| run06 | 45119307545 | `3ef1e0a4f93f` | 2026-11-23 05:44 | 2922 | 0 |

- **Flips:** Windows-only infrastructure errors. run02: `tests.integrations.jupyter.test_magics` `test_dag` and `test_create_test`. run05: `test_format`. Each is `<error message="failed on setup with ...robocopy command ... failed with exit code: 9">` (a setup error, not a test failure), and the same tests pass in the neighbouring runs.
- **Dialect:**
  - `classname` is the **dotted module path** (`tests.core.engine_adapter.test_duckdb`); plain functions have no class level. `name` is the function, with parameters in brackets (`test_x[long-space]`, `[postgres]`).
  - Modules skipped at collection have `classname=""`, `name` = the dotted module, and `<skipped message="collection skipped">` with no `type`. Skips raised by `pytest.skip` have `type="pytest.skip"`.
  - A setup error is `<error message="failed on setup with ...">` inside the test's own `<testcase>`.
  - `<testsuite tests>` counts every `<testcase>`, skipped ones included. `errors` and `failures` match the elements.
  - `hostname` was a runner machine name; the cleaner sets it to `runner`. `timestamp` has microseconds and `+00:00`. Case order is xdist completion order, not source order.
  - Paths: `D:\a\sqlmesh\sqlmesh\...` and `C:\Users\runneradmin\...` (cleaned to `C:\Users\user\...`).

## dbt-databricks-sql-endpoint

- **Source:** https://github.com/databricks/dbt-databricks (Apache-2.0), workflow `Integration Tests` (`integration.yml`), nightly `schedule` runs on `main`. Tests run with `--reruns 2 --reruns-delay 120 --junitxml=logs/junit-shard-N.xml` (pytest-rerunfailures). Artifact `sql-endpoint-test-logs-nightly-shard-1`. Only `junit-shard-1.xml` was taken; the artifact also holds dbt logs, which were not copied. Downloaded 2026-11-25.
- **Layout:** `dbt-databricks-sql-endpoint/runNN-<runId>/junit-shard-1.xml`. **run01 = newest.** Each run is shard 1 of the same nightly job.

| Run | Run ID | Commit | Date (UTC) | `<testcase>` | `tests=` | Reruns seen |
|---|---|---|---|---|---|---|
| run01 | 44619915452 | `f1dd323ffaca` | 2026-11-19 | 240 | 239 | 1 test, 1 rerun |
| run02 | 44402626178 | `bd15aefbd5d3` | 2026-11-18 | 239 | 239 | none |
| run03 | 44181056843 | `1320382d1e9a` | 2026-11-17 | 253 | 239 | 7 tests, 2 reruns each, all ended in `<error>` |
| run04 | 43961281194 | `091aeea5c252` | 2026-11-16 | 240 | 239 | 1 test, 1 rerun |
| run05 | 43764314276 | `091aeea5c252` | 2026-11-15 | 242 | 239 | 2 tests: 1 rerun, 2 reruns |
| run06 | 43643371250 | `091aeea5c252` | 2026-11-14 | 239 | 239 | none |
| run07 | 43511696397 | `091aeea5c252` | 2026-11-13 | 239 | 239 | none |
| run08 | 42906158363 | `31edf7fc001c` | 2026-11-10 | 241 | 239 | 2 tests, 1 rerun each |
| run09 | 42703602045 | `31edf7fc001c` | 2026-11-09 | 239 | 239 | none |
| run10 | 42525761037 | `31edf7fc001c` | 2026-11-08 | 241 | 239 | 1 test, 2 reruns |

- **How pytest-rerunfailures shows up (observed in these files):**
  - Each rerun attempt is **another `<testcase>` with the same `classname` and `name` and its own `time`**, in attempt order. An attempt that was rerun is an **empty** element (`<testcase ... time="16.206" />`): no `<failure>`, no `<skipped>`, nothing says "rerun".
  - The last attempt carries the result. Run03: `empty, empty, <error>` for 7 tests (`TestReplacedRelationVisibleToPostHook`, `test_post_hook_sees_replaced_relation[...]` and others). The error is a setup error `AADSTS900023 ... tenant identifier 'none'` (a CI misconfiguration). The same tests are a single `<testcase>` in the other runs.
  - A test that passed after a rerun is `empty, empty` (or `empty, empty, empty`): every copy looks like a pass. Examples: `TestSpecifyingHttpPath::test_singular_tests` (run05 and run10, 3 copies), `TestMaterializedViewFailOnChanges::test_full_refresh_occurs_with_changes` (run04, run05), `TestSimpleSeedWithBOM::test_simple_seed` (run08), `TestSpecifyingHttpPath::test_python_model_data` (run01). The only trace is the repeated identity. **The copies are not adjacent** (xdist): in 13 of 14 groups other tests sit between them, so an adapter must group by id within the suite. Accepted risk: two genuinely distinct passing tests with identical classname+name in one suite would be merged as a false retry (pytest normally suffixes duplicate parametrize ids). The `tests=` attribute counts one per test, so it is lower than the number of `<testcase>`.
- **Dialect:** `classname` is the dotted module **plus class** (`tests.functional.adapter.relations.test_changing_relation_type.TestReplacedRelationVisibleToPostHook`); `name` is the method, with ids in brackets. Skips are `<skipped type="pytest.skip" message="...">path:line: reason</skipped>` (30 per run). `hostname` was a runner name; the cleaner sets it to `runner`.
- **Not copied:** the dbt logs, the other shards and the other target profiles (large, and they may hold workspace details).
