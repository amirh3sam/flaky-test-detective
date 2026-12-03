# Surefire retry samples

Hand-written to the Surefire XSD (https://maven.apache.org/surefire/maven-surefire-plugin/xsd/surefire-test-report-3.0.xsd), NOT a real report.

Real rerun reports are in `fixtures/surefire/*-reruns/`; these stay for the shapes those do not have (`flakyError`, `rerunError`, Failsafe). They live here, not under `fixtures/`, so the real-file guard tests stay untouched.

- `TEST-com.example.FlakyFailureTest.xml`: `flakyFailure` (passes on retry).
- `TEST-com.example.FlakyErrorTest.xml`: `flakyError` (passes on retry).
- `TEST-com.example.RerunFailureTest.xml`: `rerunFailure` and `rerunError` (still failing after reruns).
- `TEST-com.example.CheckoutIT.xml`: a Failsafe integration-test report (same format) with a `flakyFailure`.
