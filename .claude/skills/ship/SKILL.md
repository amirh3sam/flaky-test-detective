---
name: ship
description: Open a PR from the current branch to main, wait for CI, squash-merge when green, delete the branch and pull main.
disable-model-invocation: true
---

Ship the current branch to `main`.

1. Check: the current branch is not `main`, the working tree is clean, and the branch is pushed. If not, stop and say what's missing.
2. Open a PR with `gh pr create --base main --fill` (title = conventional commit summary; body = what changed, how it was tested, FR tags). If a PR already exists, use it.
3. Wait for CI: `gh pr checks --watch`.
   - If CI fails, show the failing job and the error lines. Stop: don't merge. Suggest `/bugfix` or a fix on this branch.
4. When all checks are green: `gh pr merge --squash --delete-branch`.
5. `git switch main` and `git pull`.
6. Report in 3 lines: PR URL, merge commit, CI result.
