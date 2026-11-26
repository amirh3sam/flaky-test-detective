# Cucumber fixtures: cucumber-java-framework

Output of **Cucumber's own JUnit formatter** (cucumber-jvm 8.0.4 `junit` plugin, built on [cucumber/junit-xml-formatter](https://github.com/cucumber/junit-xml-formatter)). This is a different dialect from `surefire/bdd-cucumber`, which is Surefire writing the report for Cucumber on the JUnit Platform.

- **Source:** https://github.com/niranjankagri/cucumber-java-framework (MIT), workflow `tests.yml` (`mvn clean test`, Selenium + Cucumber), artifact `cucumber-reports`, file `cucumber-reports/cucumber.xml`. Downloaded 2026-11-25 with `gh api .../actions/artifacts/{id}/zip`; the zips were treated as untrusted data and only the one XML file was extracted.
- **Layout:** `cucumber-java-framework/runNN-<workflowRunId>/cucumber.xml`. **run01 = oldest** (ordered by the suite `timestamp`).
- **Cleaned** with the shared script (`--trim-output`). In practice nothing needed changing: there are no paths, hostnames or properties in these files. The OrangeHRM demo site and its login (`Admin` / `admin123`, printed on the public demo's own login page) appear in step text; they are not secrets.
- **Left out:** one artifact of run 39725678752 (`12402854710`) holds a 0-byte `cucumber.xml` (the build produced no report), so it is not a fixture.

## Shape

```xml
<testsuite name="Cucumber" time="52.528" tests="8" skipped="0" failures="0" errors="0" timestamp="2026-11-25T05:26:04.975408496Z">
<testcase classname="Login" name="[TC-102] Login is rejected when &lt;reason&gt; - #1.1: [TC-102] Login is rejected when the password is wrong" time="4.57">
<system-out><![CDATA[ Given ....passed ]]></system-out>
```

One bare `<testsuite name="Cucumber">` for the whole run (no `<testsuites>`, no `hostname`, no `<properties>`). `classname` = feature name, `name` = scenario name. An outline row is `<outline name> - #1.1: <pickle name>` (the first example table, row 1). `system-out` lists every step with its result. Fractional-second `timestamp` with 9 digits. Failures are `<failure type="org.opentest4j.AssertionFailedError" message=...>`.

## Covers

- 23 runs, 8 scenarios each (2 are outline rows `#1.1`, `#1.2`).
- **run05**: 1 failure (`Search users by username and status`, a wrong user in the results). The same scenario passes in the 21 other runs except run20 (outage), so it is a real cross-run flake candidate.
- **run20**: 7 of 8 scenarios fail (OrangeHRM demo login page not displayed). **run21** is the re-run of the same workflow run (same run id `42948283504`) and all 8 pass: two reports for one run id.
- Scenario titles got a test-case id prefix between run12 and run13: runs 01-12 have `Successful logout`, runs 13-23 `[TC-104] Successful logout`. The test ID changes while the test is the same (an identity case for FR-3).
- Scenario outline rows keep the unexpanded `<reason>` placeholder in the name.

## Licence

The reports are redistributed under the source repository's MIT licence:

```
MIT License

Copyright (c) 2026 Niranjan Kumar Agri

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
