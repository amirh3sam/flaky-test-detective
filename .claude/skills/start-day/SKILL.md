---
name: start-day
description: Start the work session - read progress and roadmap, check git and CI, summarize where we are and suggest today's top 3 tasks.
disable-model-invocation: true
---

Start the day for Flaky Test Detective.

1. Read docs/PROGRESS.md (latest entry) and docs/ROADMAP.md.
2. Run `git status`, `git branch --show-current` and `git log --oneline -10`. Skip what doesn't exist yet.
3. If `gh` is set up and a remote exists, run `gh run list --limit 5`. Skip if not.
4. Ask the roadmap-agent subagent (model: sonnet) for the top 3 next tasks if the roadmap is long; otherwise pick them yourself.
5. Tell the owner where we are in **8 lines max**: last done, current branch and uncommitted work, CI state, blockers.
6. Suggest today's top 3 tasks (each with its FR tag and a one-line reason). Then **wait for the owner's pick**. Don't start any work.
