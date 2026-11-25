---
name: fixture
description: Add a real test report as a parser fixture - clean it, store it under packages/core/fixtures/<producer>/, write the expected snapshot and a source note. Use when adding or fixing parser support for a producer.
argument-hint: <producer> <path-to-report>
---

Add a fixture: $ARGUMENTS (producer, then the path to a real report file or folder).

Use the **report-formats** subagent (model: sonnet) for steps 2–4.

1. Check the producer is one we support: surefire, gradle, jest, pytest, playwright, cucumber (or a new one: then ask the owner first).
2. Copy the report to `packages/core/fixtures/<producer>/<short-descriptive-name>.xml`. Trim it to the parts that matter, but keep its real structure.
3. Clean it: remove secrets, tokens, emails, internal hostnames, usernames in paths (replace with `/home/user/...`), and anything private. Show the owner what was removed.
4. Add or update `packages/core/fixtures/<producer>/README.md` with one line per fixture: source (repo or tool + version), what it covers (retries, nested suites, parameters…).
5. Run the snapshot test for that producer. If it creates a new snapshot, check it against the XML by hand before accepting it. Never accept a snapshot you haven't checked.
6. Report: fixture path, what it covers, test result.
