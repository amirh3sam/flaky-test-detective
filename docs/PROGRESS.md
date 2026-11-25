# Progress log

Newest on top.

## 2026-11-25
- **Done:**
  - Owner approved the docs ("go"). Phase 3: 11 subagents, 8 workflow commands, 4 community skills (owner picked 1 3 4 6).
  - Scaffolded the monorepo; lint, typecheck, unit (3), build, e2e (1) and dev server all checked locally.
  - CI workflow written. Private GitHub repo created and pushed (Phase 4).
- **Next:** restart Claude Code, `/start-day`, then M0: competitor check (FR-15).
- **Blockers:** none. Note: TS 7 misses Next's generated global types (see DECISIONS).

## 2026-11-20

- **Done:**
  - Ran the idea council: BUILD, BUT (6/10); the owner chose "go anyway".
  - Phase 1 init: git, CLAUDE.md, docs.
  - Phase 2 answers: GitHub fetch + CLI both in v1, defaults for the rest.
  - Wrote PRD, ARCHITECTURE, ROADMAP, DECISIONS, roadmap.html.
  - Subagents set to Sonnet (also saved globally and in `../StartupPrompt-TEMPLATE.txt`).
- **Next:** owner approves the docs → Phase 3 (agents, skills, commands, scaffold) → Phase 4 (GitHub backup).
- **Blockers:** none. Open risk: GitHub artifact CORS (M0 spike).
