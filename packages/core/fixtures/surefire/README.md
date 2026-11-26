# Surefire fixtures: sdet-bdd-framework-template

- **Source:** the owner's `sdet-bdd-framework-template` (Selenium + Cucumber 7.20.1 on the JUnit Platform, Maven Surefire), from `target/surefire-reports/` of a local run on 2026-11-06.
- **Cleaned:** only safe `<property>` entries kept (Java/OS versions, `browser`); personal paths replaced.
- **Files:** 1 run, 2 report files (`CukesRunner` and the re-run `FailedTestRunner`). The `com.amir.bdd` package name is the owner's public template and is kept on purpose.
- **Covers:** Cucumber scenario names as `<testcase name>` with the feature as `classname`; scenario outline rows as `Example #1.1`, `Example #1.2` (classname `Examples`); ANSI colour codes escaped in output (`&amp;#27;[0m`); a re-run runner (`FailedTestRunner`) in the same report folder. The test data includes public demo passwords from the-internet.herokuapp.com; they are not secrets.
