---
name: end-day
description: End the work session - log progress, tick roadmap tasks, update CHANGELOG, run tests, commit and push. Never leaves work unpushed.
disable-model-invocation: true
---

End the day for Flaky Test Detective.

1. Add today's entry at the **top** of docs/PROGRESS.md (below the header): date, **Done**, **Next**, **Blockers**. Short bullets.
2. Use the **roadmap-agent** subagent (model: sonnet) to tick finished tasks in docs/ROADMAP.md and update the `M` data block in docs/roadmap.html. If it changed, republish the artifact (slug in CLAUDE.md).
3. Update CHANGELOG.md (Unreleased) with what shipped today. Update CLAUDE.md if commands or folder structure changed.
4. Run lint and all tests.
5. Commit and push:
   - Tests pass → conventional commit (`docs: end of day …` or the matching type), push the current branch.
   - Tests fail → commit as `wip: …` on the current **feature branch** (never on `main`; create a branch if needed), push, and tell the owner which tests fail.
6. Never leave work unpushed. Report in 5 lines: what was logged, tests result, commit and branch, tomorrow's first task.
