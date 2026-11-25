---
name: bugfix
description: Fix a bug test-first - branch, reproduce, failing test, root cause, fix, full suite green, commit, push. Use whenever the owner reports a bug or asks for a fix.
argument-hint: <bug description>
---

Fix this bug: $ARGUMENTS

All subagents run with model: sonnet.

1. **Branch:** from an up-to-date `main`, create `fix/<short-kebab-name>`. If there are uncommitted changes, stop and ask.
2. **Reproduce:** find the smallest input that shows the bug (for parser bugs, a trimmed real report; use the **report-formats** subagent).
3. **Failing test first:** write a test that fails because of the bug. Run it and show that it fails for the right reason.
4. **Root cause:** explain in 1–3 lines why it happens. Don't patch symptoms.
5. **Fix:** smallest change that fixes the root cause.
6. **Full suite green:** run lint, typecheck and all tests. Never weaken other tests to get green.
7. **Review:** quick **reviewer** subagent pass on the diff; fix must-fixes.
8. **Commit:** `fix: …`, add a line under CHANGELOG "Unreleased → Fixed".
9. **Push:** `git push -u origin <branch>`. Tell the owner it is ready for `/ship`.
