# Gradle fixtures: Apache Kafka

- **Source:** https://github.com/apache/kafka, workflow `CI` (`.github/workflows/ci.yml`), branch `trunk`, push events, successful runs. Artifacts `junit-xml-17-flaky-nonew` and `junit-xml-25-flaky-nonew`: the tests Kafka tags `@Flaky` (KIP-1090). Downloaded 2026-11-25 with `gh run download`.
- **License:** Apache-2.0 project; reports trimmed (long logs cut), failures untouched.
- **Layout:** `kafka-flaky-jdk<N>/runNN-<runId>/<module>_<sub>__TEST-<class>.xml`. **run01 = newest, run12 = oldest.**
- **Known flakes** (Gradle retry: same `<testcase>` twice in one file, first with `<failure>` "Thread leak detected", then passed): `ConsumerBounceTest.testClassicClose [1] Type=Raft-Isolated, …` in jdk17 run02 and run12, and jdk25 run07.
- The `<failure message>` holds escaped entities (`&lt;terminated&gt;`); the parser must decode them.

| Run | Run ID | Commit | Started (UTC) |
|---|---|---|---|
| run01 | 45663980629 | `7551ee294145` | 2026-11-25T17:21:59Z |
| run02 | 45626333917 | `d41e7d6cf43f` | 2026-11-25T13:42:32Z |
| run03 | 45620775642 | `d48098b80ca7` | 2026-11-25T13:09:50Z |
| run04 | 45589756888 | `bdcab763b139` | 2026-11-25T09:53:51Z |
| run05 | 45550539325 | `8e51608e5c2b` | 2026-11-25T05:00:13Z |
| run06 | 45550240842 | `fbfb53bdf55c` | 2026-11-25T04:57:25Z |
| run07 | 45494264708 | `32fcb04b10fd` | 2026-11-24T21:45:22Z |
| run08 | 45466317146 | `7abc6af2b236` | 2026-11-24T19:04:29Z |
| run09 | 45410471106 | `cc3308bbde36` | 2026-11-24T14:06:46Z |
| run10 | 45386090932 | `3b4e1bfc15ec` | 2026-11-24T11:38:52Z |
| run11 | 45330215391 | `b3e2ec22ad06` | 2026-11-24T05:00:08Z |
| run12 | 45254867448 | `55e1bdd1a63f` | 2026-11-23T20:00:48Z |
