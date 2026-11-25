---
name: feature
description: Build a new feature end to end - branch, plan, owner OK, build, test, review, docs, commit, push. Use whenever the owner asks for a feature.
argument-hint: <what to build>
---

Build this feature: $ARGUMENTS

All subagents run with model: sonnet.

1. **Branch:** from an up-to-date `main`, create `feat/<short-kebab-name>`. If there are uncommitted changes, stop and ask.
2. **Plan:** give the request to the **planner** subagent. Show the owner the plan (short) and **wait for OK**. If the plan needs a new dependency, schema change or file deletion, say so clearly.
3. **Build:** give the approved plan to the **developer** subagent. Use **report-formats** for parser work and **ui-designer** for UI work.
4. **Test:** run the **tester** subagent. If tests fail, send the root cause back to the developer. **Max 3 fix rounds**; after that, stop and tell the owner what is failing.
5. **Review:** run the **reviewer** subagent (plus **privacy-security** if parsing, GitHub fetch, storage or headers changed). Fix every must-fix, then re-run the tests.
6. **Docs:** run the **doc-writer** subagent (CHANGELOG under Unreleased, README/CLAUDE.md if needed, roadmap ticks). Republish docs/roadmap.html if it changed.
7. **Commit:** run lint + tests one last time; they must pass. Commit as `feat: …` (conventional commit).
8. **Push:** `git push -u origin <branch>`. Tell the owner it is ready for `/ship`.

Report at the end in 5 lines: what was built, tests run (pass counts), review result, branch name.
