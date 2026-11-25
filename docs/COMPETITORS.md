# Competitor check — Flakiness.io and Allure (M0, FR-15)

Status: **done, 2026-11-25. Gate: PASSED (narrowly).** Allure tested hands-on. Flakiness.io tested locally only; owner chose to skip the account-based cross-run test.
Gate (Judge's condition): find **3 things they miss**, or stop and rethink.

## Test data
- **Source:** Apache Kafka, workflow `CI` on `trunk` (push, successful runs), artifact `junit-xml-17-flaky-nonew` and `junit-xml-25-flaky-nonew`. These hold the tests Kafka itself tags `@Flaky` (KIP-1090).
- **Size:** 12 runs × 2 JDKs = 24 run reports, 9 XML files and ~18 test cases each. Producer: Gradle + JUnit 5, with the Gradle retry plugin.
- **Run numbering:** run 1 = newest (2026-11-25), run 12 = oldest (2026-11-23); the full ID is given for each.
- **Real flakes in the data:** 3. Each time, the same parameterized test (`ConsumerBounceTest.testClassicClose [1] Type=Raft-Isolated, …`) appears twice in one run: first `failure` ("Thread leak detected …"), then pass. Runs: JDK17 run 2 (`45626333917`), JDK17 run 12 (`45254867448`), JDK25 run 7 (`45494264708`).
- Downloaded with `gh run download <id> -R apache/kafka -n junit-xml-17-flaky-nonew`. Not committed (data stays outside the repo).

## Allure Report 3 (`allure` 3.33.0, npm)
How tested: `allure generate` once per run, oldest first, with `historyPath: ./history.jsonl` + `appendHistory: true`.

| Check | Result |
|---|---|
| Reads plain JUnit XML | ✅ yes, no plugin or conversion needed |
| Gradle retry (same test twice in one run) | ✅ grouped as one test with 1 retry; final status passed |
| Marks the retry-pass as flaky | ❌ `flaky: false` in every run. **0 of 3 real flakes flagged** across 12 runs |
| History across runs | ✅ but you must generate run by run, in order, carrying `history.jsonl` yourself. Retries are not stored in history, so the history shows 18/18 passed in every run |
| Error text | ⚠️ XML entities left encoded: `Thread leak detected: &lt;terminated&gt;` |
| Failure grouping | ⚠️ "Categories" exist but need hand-written regex rules (not tested here) |

Why the flakes are missed: Allure's flaky rule needs ≥2 status changes in the last 10 *history* results **and** a latest result of failed/broken. Retry-pass flakes never reach history, and a test that ends passed is never marked.

## Flakiness.io (`@flakiness/junit-xml`, local only)
How tested: `flakiness-junit-xml --disable-upload --commit-id <sha> <run-folder>` on run 2.

| Check | Result |
|---|---|
| Reads JUnit from any producer | ✅ file or folder |
| Gradle retry | ✅ one test with 2 attempts (failed, passed) |
| Error text | ✅ entities decoded correctly |
| Cross-run flaky detection (flip rate, fail rate, "flaked") | 🔒 only after **upload to flakiness.io with an account** (free plan exists; self-hosting on all plans). Not tested yet |
| Local viewing | `flakiness show` opens the report in their hosted viewer (report.flakiness.io). Not checked whether data leaves the browser |
| Error clustering, duration variance | ❓ not found in docs; needs checking in the app |

## Gaps so far (candidates for "3 things they miss")
1. **Allure can't see retry-pass flakes.** On real Kafka data it flagged 0 of 3. That's the most common flake signal in CI (Surefire/Gradle/Playwright retries). ✅ verified
2. **Cross-run flaky detection without uploading anything.** Allure is local but misses flakes (1). Flakiness.io finds them but only server-side, behind an account. Teams that can't send test data to a third party have no zero-setup local option. ⚠️ strong, but Flakiness.io is free and self-hostable, so this is a privacy/convenience gap, not a hard one
3. **Analysing history you already have.** Both tools build history going forward from when you wire them into CI. Loading 12 past runs into Allure took a hand-written script (generate in order, carry the history file). ⚠️ verified for Allure; for Flakiness.io, old runs can be uploaded one by one with `--commit-id`, so it's manual, not impossible
4. **Automatic failure grouping by root cause.** Allure needs manual regex categories. Flakiness.io: unknown. ❓ to verify

## Gate verdict: PASSED, narrowly (owner decision 2026-11-25: judge on what we have)
Gaps 1–3 count; gap 4 does not (unverified).
- **Gap 1 is hard and verified:** a local, retry-aware flaky detector finds what Allure misses on real data.
- **Gaps 2 and 3 are real but soft:** Flakiness.io is free and self-hostable, so it's "no account, no upload, no CI change" versus "some setup", not "possible" versus "impossible".
- The Judge's DON'T BUILD trigger ("Flakiness.io's free viewer already merges several JUnit runs and groups failures with almost no setup") was **not met** as far as we could check: its local viewer shows one report, and cross-run analysis needs an upload.

**What this means for the product:**
- **Lead with:** retry-aware flake detection, fully local, on CI history you already have (GitHub fetch / CLI bundle). Kafka-style retry flakes go in the sample data and the demo.
- **Don't claim:** better detection than Flakiness.io. We haven't compared it. Compare honestly on setup, privacy and retries only.
- **Risk stays open:** if Flakiness.io adds a local cross-run mode, gaps 2–3 shrink. Re-check before launch (M2).

## Not done (owner skipped)
- Flakiness.io cross-run test with an account and uploaded runs (flake flagging, error grouping, durations).
- Whether `flakiness show` sends report data to their server.
- A second producer (pytest or Playwright JUnit); covered later by the fixtures task.
- Trunk's free tier and the CLIs that FR-15's comparison covers (e.g. flakewall, flakemap, FlakyGuard from the idea-council notes): not tested yet. Roadmap task under M2.

## Lesson for our parser
With DTD/entity processing turned off (safety), we must still decode the five built-in XML entities (`&lt; &gt; &amp; &quot; &apos;`) and numeric references, or we'll show `&lt;` like Allure. Add a test for it.
