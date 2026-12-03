# Fixtures

Real test reports used by the parser and analysis tests. Each producer folder has a README with sources.
**Sources and licences:** the fixtures are CI test output from [microsoft/vsts-extension-retrospectives](https://github.com/microsoft/vsts-extension-retrospectives/blob/main/LICENSE) (MIT), [SQLMesh/sqlmesh](https://github.com/SQLMesh/sqlmesh/blob/main/LICENSE) (Apache-2.0), [databricks/dbt-databricks](https://github.com/databricks/dbt-databricks/blob/main/LICENSE) (Apache-2.0) [apache/kafka](https://github.com/apache/kafka/blob/trunk/LICENSE) (Apache-2.0) and [niranjankagri/cucumber-java-framework](https://github.com/niranjankagri/cucumber-java-framework/blob/main/LICENSE) (MIT), unmodified apart from the cleaning script. The Playwright and Surefire sets (including the three 10-run Surefire sets with real reruns) and this project's own CI reports (`vitest-playwright/ftd-ci`, MIT at launch) are the owner's own.

Cleaned with a script that:
- replaced personal paths with `C:\work\…` or `C:\Users\user\…`
- kept only a safe allow-list of Surefire `<property>` entries
- trimmed long `<system-out>`/`<system-err>` blocks to 15 lines, with a marker
- set CI runner machine names (`hostname="..."`) to `runner`, and the Windows runner account `runneradmin` to `user` (the dogfood set keeps one distinct name per machine, `runner-1`, `runner-2`, ..., see its README)

Failures, test names, times and structure are untouched. Never edit a fixture by hand to make a test pass.

| Set | Producer | Runs | What it covers |
|---|---|---|---|
| `gradle/kafka-flaky-jdk17` | Gradle + JUnit 5 (Apache Kafka CI) | 12 | Real retry flakes (same test twice in one run), parameterized names, module folders |
| `gradle/kafka-flaky-jdk25` | same, JDK 25 | 12 | Same tests on a second environment; 1 retry flake |
| `cucumber/cucumber-java-framework` | Cucumber's own JUnit formatter (cucumber-jvm 8.0.4, Selenium) | 23 | One bare `<testsuite name="Cucumber">`, classname = feature, outline rows `#1.1`, a flake candidate, a 7-failure run and its re-run (same run id), a scenario rename |
| `cucumber-json/cucumber-java-framework` | Cucumber's JSON formatter (cucumber-jvm 8.0.4, Selenium), the same CI runs as the JUnit set | 24 | Features with `elements`, a `background` element before every scenario, `before`/`after` hooks, outline ids `feature;outline;;2`, screenshot embeddings (data trimmed), durations in nanoseconds; the failure of run20 is in the Background; runs 01 to 23 equal the JUnit set, run24 is newer |
| `playwright/template-retries` | Playwright 1.65 JUnit reporter, retries=2 | 12 | Retry-pass looks like a plain pass; only `-retryN` attachment paths show it |
| `playwright-json/template-retries` | Playwright 1.65 JSON reporter, retries=2 | 11 | Every try of every test (`results[]`): 8 retry-passes of the two planted tests with their errors; run11 also has the JUnit report of the same run (`run11.junit.xml.txt`: the `.txt` suffix keeps it out of the XML-only fixture tests) |
| `playwright/template-no-retries` | Playwright 1.65, retries=0 | 10 | Cross-run flips, consistently failing test, real HTTP 429 outage at the end |
| `surefire/bdd-cucumber` | Maven Surefire + Cucumber 7.20 JUnit Platform | 1 (2 report files) | Cucumber scenarios and outline rows ("Example #1.1"), ANSI colour codes in output |
| `surefire/bdd-cucumber-no-reruns` | Maven Surefire 3.5.1 + Cucumber 7.20 JUnit Platform, no reruns (sdet-bdd-framework-template + planted tests) | 10 | Planted random (4 fails) and race (6 fails) tests flip across runs, the always-failing one fails 10 of 10 |
| `surefire/bdd-cucumber-reruns` | Same project, `rerunFailingTestsCount=2` | 10 | Real `<flakyFailure>` (8) and `<rerunFailure>` (24): 5 race and 2 random retry-passes, 2 race failures after reruns |
| `surefire/myframework-reruns` | Maven Surefire 3.0.0-M5 + Cucumber 7.3 JUnit 4 runner, `rerunFailingTestsCount=2` (MyFrameWorkTemp + planted tests) | 10 (9 report files each) | One report file per feature, wrong `tests=`, an unnamed case (`EMPTY_NAME #1`), a retry-pass on the 2nd rerun, 4 real consistently failing stories |
| `jest-junit/vsts-retrospectives` | jest-junit (Microsoft vsts-extension-retrospectives) | 6 | 2727 cases per run; suite = test file path, classname = describe path; duplicate titles in one file (not retries); 1 fail-then-pass across runs |
| `pytest/sqlmesh-windows` | pytest `--junitxml` + xdist (SQLMesh, Windows) | 6 | Dotted-module classname, `[param]` names, collection-skipped modules (`classname=""`), 3 Windows setup errors that pass in other runs |
| `pytest/dbt-databricks-sql-endpoint` | pytest + pytest-rerunfailures `--reruns 2` (dbt-databricks nightly) | 10 | Reruns as repeated empty `<testcase>`, rerun-then-pass (looks like duplicate passes), 7 errors after 2 reruns in one run |
| `vitest-playwright/ftd-ci` | Vitest JUnit + Playwright JUnit (this project's CI, `main`) | 5 (2 report files each) | Dogfood: 1,277 to 1,388 unit cases per run plus a 1 to 5 case e2e file; Vitest's CI machine name changes between runs; nothing failed, so no flaky test is the correct result |
