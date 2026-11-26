import { combineMerges, type MergeResult, type Run } from "./core";

/** Labels and branches come from file names and CI, so they are cut for display. */
export const MAX_LABEL = 100;
export const MAX_BRANCH = 200;
export const SHORT_SHA = 7;
/** More runs than this are paged, so a project of 2,000 runs stays light. */
export const RUNS_PAGE_SIZE = 100;

export interface RunRow {
  id: string;
  /** Position in run order, starting at 1. */
  position: number;
  label: string;
  /** ISO instant (UTC), when the run has a date. */
  startedAt?: string;
  /** Full lower-case SHA, when known. Never guessed (FR-4). */
  commit?: string;
  branch?: string;
  producer?: string;
  source: Run["source"];
  /** Results in the run (skipped ones included). */
  tests: number;
  /** Final status failed or error. */
  failed: number;
  /** Final status passed, after at least one failed attempt. */
  passedOnRetry: number;
}

/** One row per run in the merge's run order, with its counts from a single pass over the results. */
export function buildRunRows(merge: Pick<MergeResult, "runs" | "results">): RunRow[] {
  const counts = new Map<string, { tests: number; failed: number; retry: number }>();
  for (const result of merge.results) {
    const entry = counts.get(result.runId) ?? { tests: 0, failed: 0, retry: 0 };
    entry.tests += 1;
    if (result.status === "failed" || result.status === "error") entry.failed += 1;
    if (result.status === "passed" && result.passedOnRetry) entry.retry += 1;
    counts.set(result.runId, entry);
  }
  return merge.runs.map((run, index) => {
    const count = counts.get(run.id);
    return {
      id: run.id,
      position: index + 1,
      label: run.label,
      ...(run.startedAt === undefined ? {} : { startedAt: run.startedAt }),
      ...(run.commit === undefined ? {} : { commit: run.commit }),
      ...(run.branch === undefined ? {} : { branch: run.branch }),
      ...(run.producer === undefined ? {} : { producer: run.producer }),
      source: run.source,
      tests: count?.tests ?? 0,
      failed: count?.failed ?? 0,
      passedOnRetry: count?.retry ?? 0,
    };
  });
}

/** `2026-11-25 23:23 UTC`, or undefined when there is no usable date. */
export function startedText(startedAt: string | undefined): string | undefined {
  if (startedAt === undefined) return undefined;
  const time = Date.parse(startedAt);
  if (!Number.isFinite(time)) return undefined;
  return `${new Date(time).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

export const shortCommit = (commit: string): string => commit.slice(0, SHORT_SHA);

export const SOURCE_TEXT: Record<Run["source"], string> = {
  file: "File",
  bundle: "CLI bundle",
  github: "GitHub Actions",
};

/** What the user can change. An empty commit or branch means "not known". */
export interface RunEditInput {
  label: string;
  commit: string;
  branch: string;
}

/** A checked edit: absent `commit` or `branch` means cleared. */
export interface RunEdit {
  label: string;
  commit?: string;
  branch?: string;
}

export type RunEditErrors = Partial<Record<keyof RunEditInput, string>>;

/**
 * A commit the user types is explicit, so the rule is plain: 7 to 40 hex digits, or 64 (a SHA-256
 * repository). Core's `looksLikeSha` is stricter on purpose, because it guesses from file names;
 * it would reject a real `1234567` or `deadbeef` that a person typed. Stored in lower case, so the
 * same commit written two ways is one commit for "flaky (same commit)".
 */
const COMMIT_PATTERN = /^(?:[0-9a-f]{7,40}|[0-9a-f]{64})$/;

export const COMMIT_ERROR = "Use 7 to 40 hex digits (0-9, a-f), or leave it empty if unknown.";

/** Trims, checks and normalizes. Never throws. */
export function validateRunEdit(
  input: RunEditInput,
): { ok: true; edit: RunEdit } | { ok: false; errors: RunEditErrors } {
  const errors: RunEditErrors = {};
  const label = input.label.trim();
  const commit = input.commit.trim().toLowerCase();
  const branch = input.branch.trim();
  if (label === "") errors.label = "Enter a label.";
  else if (label.length > MAX_LABEL) errors.label = `Use at most ${MAX_LABEL} characters.`;
  if (commit !== "" && !COMMIT_PATTERN.test(commit)) errors.commit = COMMIT_ERROR;
  if (branch.length > MAX_BRANCH) errors.branch = `Use at most ${MAX_BRANCH} characters.`;
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    edit: {
      label,
      ...(commit === "" ? {} : { commit }),
      ...(branch === "" ? {} : { branch }),
    },
  };
}

/**
 * The run with the edit applied. The id is kept on purpose: it was a hash of the original
 * metadata, and results and the project record point at it, so an edit must never re-key anything.
 * A cleared commit or branch is removed, not stored as an empty string.
 */
export function editedRun(run: Run, edit: RunEdit): Run {
  const { commit: _commit, branch: _branch, ...rest } = run;
  return {
    ...rest,
    label: edit.label,
    ...(edit.commit === undefined ? {} : { commit: edit.commit }),
    ...(edit.branch === undefined ? {} : { branch: edit.branch }),
  };
}

/**
 * A new merge with one run edited (the input is not touched; unchanged records are shared).
 * Runs, results and tests are put back in the canonical order, since a new label can move a run
 * (runs without a date are ordered by label) and the scores depend on run order.
 */
export function applyRunEdit(merge: MergeResult, runId: string, edit: RunEdit): MergeResult {
  if (!merge.runs.some((run) => run.id === runId)) return merge;
  return combineMerges(
    { runs: [], tests: [], results: [] },
    {
      runs: merge.runs.map((run) => (run.id === runId ? editedRun(run, edit) : run)),
      tests: merge.tests,
      results: merge.results,
    },
  );
}

/** The slice of rows on one page (1-based, clamped). */
export function runsPage<T>(rows: readonly T[], page: number, size = RUNS_PAGE_SIZE) {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(Math.max(1, Math.floor(page) || 1), pages);
  const start = (current - 1) * size;
  return { items: rows.slice(start, start + size), page: current, pages, start };
}
