---
name: backup
description: Quick save - check nothing secret or huge is staged, commit (wip: if unfinished) and push the current branch.
disable-model-invocation: true
argument-hint: [optional commit message]
---

Quick backup of the current branch. Message (optional): $ARGUMENTS

1. If on `main` with unfinished work, stop and suggest creating a `feat/…` or `fix/…` branch first.
2. `git add -A`, then check the staged files (`git diff --staged --stat`):
   - No `.env` files (except `.env.example`), `.claude/settings.local.json`, keys, tokens or credentials. Scan the staged diff for things like `ghp_`, `github_pat_`, `-----BEGIN`, `api_key`, `password=`.
   - No file over 5 MB.
     If anything is found, unstage it and tell the owner.
3. Commit. Use the given message, or write a conventional one. Prefix `wip:` if the work is unfinished or tests don't pass.
4. `git push -u origin <current-branch>`.
5. Report: commit hash, branch, files count.
