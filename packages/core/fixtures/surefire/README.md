# Surefire fixtures: sdet-bdd-framework-template

- **Source:** the owner's `sdet-bdd-framework-template` (Selenium + Cucumber 7.20.1 on the JUnit Platform, Maven Surefire), from `target/surefire-reports/` of a local run on 2026-11-06.
- **Cleaned:** only safe `<property>` entries kept (Java/OS versions, `browser`); personal paths replaced.
- **Files:** 1 run, 2 report files (`CukesRunner` and the re-run `FailedTestRunner`). The `com.amir.bdd` package name is the owner's public template and is kept on purpose.
- **Covers:** Cucumber scenario names as `<testcase name>` with the feature as `classname`; scenario outline rows as `Example #1.1`, `Example #1.2` (classname `Examples`); ANSI colour codes escaped in output (`&amp;#27;[0m`); a re-run runner (`FailedTestRunner`) in the same report folder. The test data includes public demo passwords from the-internet.herokuapp.com; they are not secrets.

# Multi-run Surefire sets (real reruns)

Three sets of 10 runs each, made on 2026-12-03 with Maven 3.9.16 and Java 17.0.11 (Windows 11, Chrome 158 headless). They are the only real Surefire reports with `<flakyFailure>` and `<rerunFailure>` in the fixtures (the hand-written samples in `test/samples/surefire-retry/` stay as extra coverage). Run folders are numbered in the order the runs were made (`run01` = first, oldest first like the Playwright sets). The reports carry no timestamp, so the order comes from the folder name.

- **Source:** the owner's own repositories (no licence file in either; the reports are the owner's own output), run in scratch copies. The originals were never touched. Two Cucumber projects with two different Surefire/Cucumber stacks, so two different report shapes.
- **Planted tests** (added only in the scratch copies, same three as the Playwright set, in a `planted.feature`):
  - `Random failure about 30 percent of attempts`: `Math.random()` must be above 0.3
  - `Race against a tight timeout`: sleeps a random 0 to 1.6 s, then asserts it was at most 1000 ms
  - `Always fails (not flaky, consistently failing)`: `assertEquals(3, 2)`
- **Cleaning:** the same script rules as the other sets. Only these `<property>` entries are kept: `java.specification.version`, `os.name`, `java.runtime.version`, `file.encoding`, `java.vm.name`, `java.version`, `os.arch`, `java.vendor`, `browser`, `surefire.rerunFailingTestsCount`. `C:\Users\amirh` becomes `C:\Users\user`, the scratch project folder `C:\work\<project>`, the Selenium `host: '...'` is `runner`, and `system-out`/`system-err` are cut to 15 lines with a marker. Failures, names, times and structure are untouched.
- **Network:** the tests call public demo sites (the-internet.herokuapp.com, swapi.dev, thronesapi.com, pokeapi.co, hyrtutorials.com). Selenium Manager fetched the driver. No credentials or secrets were used (the database, token and environment-variable stories were left out, see below).

## bdd-cucumber-no-reruns / bdd-cucumber-reruns

- **Project:** `sdet-bdd-framework-template` (Selenium 4.26.0, Cucumber 7.20.1 on the JUnit Platform, JUnit 5.11.3, Surefire 3.5.1). Command: `mvn -B -q test -Dbrowser=chrome-headless` (the `-no-reruns` set) and the same with `-Dsurefire.rerunFailingTestsCount=2` (the `-reruns` set). The only changes in the scratch copy: the planted feature and its steps.
- **Shape:** one file per run, `TEST-com.amir.bdd.runners.CukesRunner.xml`, 6 cases: `classname` = the feature name (`User Authentication (Login Functionality)`, `Planted flaky behaviour`), `name` = the scenario, the outline rows are `Example #1.1`/`Example #1.2` with `classname="Examples"`. Parentheses in a feature name are kept.
- Results per test, run01 to run10 (`.` pass, `F` failed, `F2` failed and both reruns failed, `pN` failed N time(s) then passed, a `flakyFailure`):

| Test | no-reruns | reruns |
|---|---|---|
| 3 login scenarios (real) | `..........` | `..........` |
| random failure ~30% | `.F....F.FF` | `.p1 p2 .......` (runs 2 and 3) |
| race against a tight timeout | `.FF.F.F.FF` | `F2 p1 . p1 p1 . p1 . F2 p1` |
| always fails | `FFFFFFFFFF` | `F2` in all 10 (1 `<failure>` + 2 `<rerunFailure>`) |

(Exact per-run symbols are checked in `test/surefire-java.fixtures.test.ts`.) In the `-reruns` set there are 8 `<flakyFailure>` elements (5 race, 3 random; random in run03 passed on the second rerun) and 24 `<rerunFailure>` elements.

## myframework-reruns

- **Project:** `MyFrameWorkTemp` (Selenium 4.18.1, REST Assured 5.2.1, Cucumber 7.3.2 through `cucumber-junit` = the JUnit 4 runner, Surefire 3.0.0-M5, `parallel=methods`, 4 threads). Command: `mvn -B -q test -Dsurefire.rerunFailingTestsCount=2` (config browser is `chrome-headless`).
- **Scratch changes:** the runner's tag expression was widened to `@US02 or @api_1 or @apache or @ui or @pokemon or @planted`, `@pokemon` was added to one feature, the headless driver got `--headless=new` and `--window-size=1920,1080`, and the planted feature and steps were added.
- **Left out on purpose:** `US03` (a remote MySQL database with a password in `config.properties`), `US06` (a hard-coded bearer token) and `US09` (prints the environment variables `username`/`password`).
- **Shape (differs from the first project):** Surefire writes **one report file per feature** (`TEST-<feature name>.xml`, 9 files and 11 cases per run); the suite name and `classname` are the feature name, the test `name` is the scenario. The `tests=` attribute counts 1 even when the file holds 3 cases (the planted feature), so counts must come from the `<testcase>` elements. A feature with no title becomes `TEST-EMPTY_NAME #1.xml` with `classname="EMPTY_NAME #1"` and an empty test `name` (a passing case).
- Results per test, run01 to run10 (`F2` = failed with 2 `<rerunFailure>`; the 7 `<flakyFailure>` and 84 `<rerun...>` elements in the set are counted in the guard test):

| Test | Runs |
|---|---|
| random failure ~30% | `...p1 p1 p1...` (runs 4, 5, 6) |
| race against a tight timeout | `p1 . p1 . F2 . p2 . . F2` (run07 passed on the second rerun: 2 `<flakyFailure>`) |
| always fails | `F2` in all 10 |
| `return and validate all the character` (thronesapi.com) | `F2` in all 10: the step compares an `Integer` with an `Optional` (`expected:<200> but was:<Optional[200]>`), a real bug in the template |
| `Headless Testing`, `locate the Xpath practice page` (hyrtutorials.com UI) | `<error>` plus 2 `<rerunError>` in all 10: `NoSuchElementException` / `element not interactable` (the site no longer matches the page objects) |
| the Excel read and write stories, the swapi.dev and pokeapi.co stories, the empty-name feature | pass in all 10 |
