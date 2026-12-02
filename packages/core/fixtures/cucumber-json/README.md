# Cucumber JSON fixtures: cucumber-java-framework

Output of **Cucumber's own JSON formatter** (cucumber-jvm 8.0.4 `json:` plugin) from the same CI runs as [`../cucumber/cucumber-java-framework`](../cucumber/README.md), which holds the JUnit formatter's report (`cucumber.xml`) of them. The workflow writes both next to each other.

- **Source:** https://github.com/niranjankagri/cucumber-java-framework (MIT), workflow `tests.yml` (`mvn clean test`, Selenium + Cucumber), artifact `cucumber-reports`, file `cucumber-reports/cucumber.json`. Downloaded 2026-12-01 with `gh api .../actions/artifacts/{id}/zip`; the zips were treated as untrusted data and only the one `cucumber.json` was extracted (never run or opened by a tool).
- **Layout:** `cucumber-java-framework/runNN-<workflowRunId>.json`. **run01 = oldest.** `runNN` is the same number as in the JUnit set: runs 01 to 23 are the same CI runs (the id after the dash is the same), **run24** (`46725253199`, 2026-12-01) is newer and has no JUnit copy. The artifact `12402854710` of run 39725678752 has a 0-byte report and is left out, like in the JUnit set.
- **Cleaned:** nothing but the screenshots. The failed scenarios of run05 (1) and run20 (7) each embed a PNG of the failed page in the `after` hook (`embeddings[].data`, 10 to 190 KB of base64); that string was set to `""` (`mime_type` and `name` stay) and the file re-serialised, which is the only change. All other files are byte for byte what the formatter wrote. There are no paths, hostnames or emails. The OrangeHRM demo site and its login (`Admin` / `admin123`, shown on the public demo's own login page) appear in step text; they are not secrets.

## Shape

```json
[{"uri":"classpath:features/login.feature","id":"login","keyword":"Feature","name":"Login","elements":[
 {"type":"background","keyword":"Background","name":"","steps":[{"keyword":"Given ","name":"the admin is logged in","result":{"duration":4685577764,"status":"passed"}}]},
 {"id":"login;login-is-rejected-when-<reason>;;2","type":"scenario","keyword":"Scenario Outline","name":"Login is rejected when the password is wrong","start_timestamp":"2026-10-10T09:14:59.351Z",
  "steps":[...],"before":[{"match":{...},"output":["Browser: chrome (headless)"],"result":{...}}],"after":[...],"tags":[{"name":"@login"}]}]}]
```

An array of features. Each `elements` entry is a `background` (its steps, repeated before every scenario) or a `scenario` with `steps`, `before` and `after` hooks. A scenario outline row is its own element: `name` is the **row's** name (placeholders filled in), `id` is `feature;outline-slug;examples-slug;row` (the first example row is 2), `keyword` stays `Scenario Outline`. `result.duration` is in **nanoseconds**; a failed step has `error_message` (the full stack trace, same text as the JUnit `<failure>` body). The scenario's own `steps` after a failed background step are `skipped`: the failure is in the background element.

## Covers

- 24 runs, 8 scenarios each (2 are outline rows `;;2` and `;;3`).
- **run05**: 1 failure (`Search users by username and status`, wrong user in the results), the same real cross-run flake candidate as in the JUnit set.
- **run20**: 7 of 8 scenarios fail in the **Background** (login page not displayed, outage); the scenarios' own steps are only `skipped`. **run21** is the re-run of the same workflow run (same run id `42948283504`), all 8 pass.
- Titles got a `[TC-nnn]` prefix between run12 and run13, and run13 and later also tag `@TC-nnn` (an identity case: the id must not change).
- Not in this data: retries (cucumber-js drops attempts that will be retried; cucumber-jvm has no retry), rules, `Examples` tables with a name, other languages. cucumber-js output was not available as a real sample.

## Reading rule (parser)

See DECISIONS "Cucumber JSON parser" and `packages/core/src/parse/cucumber-json.ts`. The ids equal the JUnit set's ids for runs 01 to 23, checked in `test/cucumber-json.fixtures.test.ts`.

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
