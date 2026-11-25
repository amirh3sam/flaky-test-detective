---
name: qa
description: Quality check of the current branch and uncommitted changes - runs tests and a code review, reports only, changes nothing. Use whenever the owner asks for a check.
---

Run a QA check on the current branch, including uncommitted changes. **Report only; change nothing.**

All subagents run with model: sonnet. Run these two in parallel:

- **tester** subagent: run lint, typecheck, unit and e2e tests. Tell it explicitly: do not edit or create any files; report results and root causes only.
- **reviewer** subagent: review `git diff main...HEAD` plus uncommitted changes.

Also run **privacy-security** if the diff touches parsing, zip handling, GitHub fetch, the relay, storage or headers.

Report:

- **Tests:** pass/fail counts per suite, each failure with its root cause.
- **Must-fix:** from the reviews.
- **Nice-to-have:** short.
- **Verdict:** ready to ship / not ready.
