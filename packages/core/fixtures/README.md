# Fixtures

Real test reports used by the parser and analysis tests. Each producer folder has a README with sources.
Cleaned with a script that:
- replaced personal paths with `C:\work\…` or `C:\Users\user\…`
- kept only a safe allow-list of Surefire `<property>` entries
- trimmed long `<system-out>`/`<system-err>` blocks to 15 lines, with a marker

Failures, test names, times and structure are untouched. Never edit a fixture by hand to make a test pass.

| Set | Producer | Runs | What it covers |
|---|---|---|---|
| `gradle/kafka-flaky-jdk17` | Gradle + JUnit 5 (Apache Kafka CI) | 12 | Real retry flakes (same test twice in one run), parameterized names, module folders |
| `gradle/kafka-flaky-jdk25` | same, JDK 25 | 12 | Same tests on a second environment; 1 retry flake |
| `playwright/template-retries` | Playwright 1.65 JUnit reporter, retries=2 | 12 | Retry-pass looks like a plain pass; only `-retryN` attachment paths show it |
| `playwright/template-no-retries` | Playwright 1.65, retries=0 | 10 | Cross-run flips, consistently failing test, real HTTP 429 outage at the end |
| `surefire/bdd-cucumber` | Maven Surefire + Cucumber 7.20 JUnit Platform | 1 (2 report files) | Cucumber scenarios and outline rows ("Example #1.1"), ANSI colour codes in output |
