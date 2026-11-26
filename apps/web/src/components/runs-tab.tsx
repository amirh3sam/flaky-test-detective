"use client";
import {
  type FormEvent,
  type KeyboardEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { AnalysisResult, MergeResult } from "@/lib/core";
import { loadSaved, updateRun } from "@/lib/db";
import { clip } from "@/lib/flaky-table";
import {
  applyRunEdit,
  buildRunRows,
  MAX_BRANCH,
  MAX_LABEL,
  RUNS_PAGE_SIZE,
  type RunEdit,
  type RunEditErrors,
  type RunRow,
  runsPage,
  SOURCE_TEXT,
  shortCommit,
  startedText,
  validateRunEdit,
} from "@/lib/runs-view";
import { StorageError, toStorageError } from "@/lib/storage-plan";

const button =
  "min-h-11 rounded-md border border-line-strong bg-surface px-4 text-sm font-medium hover:bg-sunken";
const primary =
  "min-h-11 rounded-md bg-accent px-4 text-sm font-semibold text-accent-ink hover:opacity-90";
const field =
  "min-h-11 w-full rounded-md border border-line-strong bg-surface px-3 font-mono text-sm aria-[invalid=true]:border-danger aria-[invalid=true]:border-2";
const labelClass = "text-xs font-medium uppercase tracking-wide text-muted";
const head = "whitespace-nowrap px-2 py-1 font-medium";

const SAMPLE_NOTICE = "Changed in this view only — sample data is never saved.";
const NOT_SAVED = "Your edit is applied on this page only and is lost when you close it.";

/** Why an edit could not be written, in words a person can act on. Never includes report data. */
function notSavedReason(error: unknown): string {
  if (error instanceof StorageError && error.problem === "unavailable") {
    return `This browser does not allow saving here. ${NOT_SAVED}`;
  }
  return `${toStorageError(error).message} ${NOT_SAVED}`;
}

const sameCommitCount = (result: Pick<AnalysisResult, "stats">) =>
  result.stats.filter((stat) => stat.verdict === "flaky-same-commit").length;

export function RunsTab({
  result,
  analyze,
  onResult,
  sample = false,
}: {
  result: AnalysisResult;
  /** Bundled sample data: edits stay in memory and never touch saved data. */
  sample?: boolean;
  /** Recomputes scores, clusters and durations in the worker. */
  analyze: (merge: MergeResult) => Promise<Omit<AnalysisResult, "skipped">>;
  onResult: (next: AnalysisResult) => void;
}) {
  const rows = useMemo(() => buildRunRows(result.merge), [result.merge]);
  const [page, setPage] = useState(1);
  const view = runsPage(rows, page);
  const [editing, setEditing] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  /** Set once an edit could not be saved; stays until one is. */
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const [returnTo, setReturnTo] = useState<string | undefined>(undefined);

  // After Save or Cancel the Edit button gets focus back. A new label can move the run to another page first.
  useEffect(() => {
    if (returnTo === undefined) return;
    const index = rows.findIndex((row) => row.id === returnTo);
    if (index === -1) {
      setReturnTo(undefined);
      return;
    }
    const target = Math.floor(index / RUNS_PAGE_SIZE) + 1;
    if (target !== view.page) {
      setPage(target);
      return;
    }
    buttons.current.get(returnTo)?.focus();
    setReturnTo(undefined);
  }, [returnTo, rows, view.page]);

  const close = (runId: string) => {
    setEditing(undefined);
    setReturnTo(runId);
  };

  /** Returns a message when the edit could not be applied, so the form can show it. */
  const save = async (runId: string, edit: RunEdit): Promise<string | undefined> => {
    setBusy(true);
    try {
      let persisted = false;
      let problem: string | undefined;
      try {
        if (sample) {
          problem = SAMPLE_NOTICE;
        } else {
          persisted = await updateRun(runId, edit);
        }
        if (!persisted && !sample) {
          problem = `These runs are not saved in this browser. ${NOT_SAVED}`;
        }
      } catch (error) {
        problem = notSavedReason(error);
      }
      // What is stored is the truth after a save; otherwise the edit goes on the in-memory result.
      let merge: MergeResult | undefined;
      if (persisted) {
        try {
          merge = await loadSaved();
          if (merge === undefined) {
            problem = `The saved runs are gone (deleted in another tab?). ${NOT_SAVED}`;
          }
        } catch (error) {
          problem = notSavedReason(error);
        }
      }
      const analysis = await analyze(merge ?? applyRunEdit(result.merge, runId, edit));
      const next: AnalysisResult = { ...analysis, skipped: result.skipped };
      onResult(next);
      setNotice(problem);
      const label = clip(edit.label, 60);
      setStatus(
        `${problem === undefined ? "Saved" : "Changed, not saved,"} run “${label}”. Tests that are “flaky (same commit)”: ${sameCommitCount(next)} (was ${sameCommitCount(result)}).`,
      );
      close(runId);
      return undefined;
    } catch (error) {
      return error instanceof Error
        ? `The edit could not be applied: ${error.message}`
        : "The edit could not be applied.";
    } finally {
      setBusy(false);
    }
  };

  if (rows.length === 0) {
    return (
      <p className="rounded-xl border border-line bg-surface p-4 text-sm" data-testid="runs-tab">
        There are no runs to show.
      </p>
    );
  }

  const known = rows.filter((row) => row.commit !== undefined).length;
  return (
    <div className="space-y-4" data-testid="runs-tab">
      <div className="max-w-prose space-y-1 text-sm">
        <p>
          {rows.length.toLocaleString("en-US")} {rows.length === 1 ? "run" : "runs"}, oldest first.{" "}
          {known === 0
            ? "No run has a commit, so no test is called “flaky (same commit)”."
            : `${known.toLocaleString("en-US")} of ${rows.length.toLocaleString("en-US")} have a commit.`}
        </p>
        <p className="text-muted">
          Correct a label, commit or branch with Edit. When a test passed and failed in runs with
          the same commit, it becomes “flaky (same commit)”.
        </p>
      </div>

      <p
        role="status"
        aria-live="polite"
        className={status === "" ? "sr-only" : "text-sm font-medium"}
        data-testid="runs-status"
      >
        {status}
      </p>
      {notice !== undefined && (
        <p
          className={`rounded-lg px-4 py-3 text-sm ${notice === SAMPLE_NOTICE ? "border border-line-strong bg-sunken" : "bg-warn-soft text-warn"}`}
          data-testid="runs-notice"
        >
          {notice}
        </p>
      )}

      <section
        aria-label="Runs table, scrolls sideways on small screens"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be keyboard reachable
        tabIndex={0}
        className="relative overflow-x-auto rounded-xl border border-line bg-surface"
      >
        <table className="w-full min-w-[56rem] border-collapse text-sm" data-testid="runs-table">
          <caption className="sr-only">
            Runs in run order with their date, commit, branch, producer and result counts
          </caption>
          <thead className="border-b border-line-strong bg-sunken text-xs uppercase tracking-wide text-muted">
            <tr>
              <th scope="col" className={`${head} text-right`}>
                <span aria-hidden="true">#</span>
                <span className="sr-only">Position</span>
              </th>
              <th scope="col" className={`${head} text-left`}>
                Run
              </th>
              <th scope="col" className={`${head} text-left`}>
                Started
              </th>
              <th scope="col" className={`${head} text-left`}>
                Commit
              </th>
              <th scope="col" className={`${head} text-left`}>
                Branch
              </th>
              <th scope="col" className={`${head} text-left`}>
                Producer
              </th>
              <th scope="col" className={`${head} text-right`}>
                Tests
              </th>
              <th scope="col" className={`${head} text-right`}>
                Failed
              </th>
              <th scope="col" className={`${head} whitespace-normal text-right`}>
                Passed on retry
              </th>
              <th scope="col" className={`${head} text-left`}>
                Source
              </th>
              <th scope="col" className={head}>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {view.items.flatMap((row) => {
              const open = editing === row.id;
              const cells = (
                <tr key={row.id} className="align-top hover:bg-sunken/60" data-run-id={row.id}>
                  <td className="px-2 py-2.5 text-right font-mono tabular-nums text-muted">
                    {row.position}
                  </td>
                  <th
                    scope="row"
                    className="w-full min-w-64 max-w-0 px-2 py-2.5 text-left font-normal"
                  >
                    <span className="block break-words font-mono text-sm font-medium">
                      {clip(row.label, 160)}
                    </span>
                  </th>
                  <td className="whitespace-nowrap px-2 py-2.5 font-mono text-xs tabular-nums">
                    {startedText(row.startedAt) ?? <span className="text-muted">unknown</span>}
                  </td>
                  <td className="px-2 py-2.5 font-mono text-xs">
                    {row.commit === undefined ? (
                      <span className="text-muted">unknown</span>
                    ) : (
                      <span title={row.commit} data-commit={row.commit}>
                        {shortCommit(row.commit)}
                      </span>
                    )}
                  </td>
                  <td className="max-w-40 break-all px-2 py-2.5 font-mono text-xs">
                    {row.branch === undefined ? (
                      <span className="text-muted">unknown</span>
                    ) : (
                      clip(row.branch, 80)
                    )}
                  </td>
                  <td className="whitespace-nowrap px-2 py-2.5 text-xs">
                    {row.producer ?? <span className="text-muted">unknown</span>}
                  </td>
                  <td className="px-2 py-2.5 text-right font-mono tabular-nums">{row.tests}</td>
                  <td className="px-2 py-2.5 text-right font-mono tabular-nums">{row.failed}</td>
                  <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                    {row.passedOnRetry}
                  </td>
                  <td className="px-2 py-2.5 text-xs">{SOURCE_TEXT[row.source]}</td>
                  <td className="px-2 py-1 text-right">
                    <button
                      type="button"
                      ref={(node) => {
                        if (node === null) buttons.current.delete(row.id);
                        else buttons.current.set(row.id, node);
                      }}
                      className={button}
                      disabled={busy}
                      aria-expanded={open}
                      aria-label={`Edit run ${clip(row.label, 60)}`}
                      onClick={() => setEditing(row.id)}
                    >
                      Edit
                    </button>
                  </td>
                </tr>
              );
              if (!open) return [cells];
              return [
                cells,
                <tr key={`${row.id}:edit`} className="bg-sunken">
                  <td colSpan={11} className="px-3 py-3">
                    <RunEditor
                      row={row}
                      busy={busy}
                      onSave={(edit) => save(row.id, edit)}
                      onCancel={() => close(row.id)}
                      onFailed={(message) => setStatus(message)}
                    />
                  </td>
                </tr>,
              ];
            })}
          </tbody>
        </table>
      </section>

      {view.pages > 1 && (
        <nav aria-label="Run pages" className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            className={`${button} aria-disabled:cursor-not-allowed aria-disabled:opacity-60`}
            aria-disabled={view.page === 1}
            onClick={() => view.page > 1 && setPage(view.page - 1)}
          >
            Previous page
          </button>
          <span className="text-sm tabular-nums" data-testid="runs-page-position">
            Page {view.page} of {view.pages}
          </span>
          <button
            type="button"
            className={`${button} aria-disabled:cursor-not-allowed aria-disabled:opacity-60`}
            aria-disabled={view.page === view.pages}
            onClick={() => view.page < view.pages && setPage(view.page + 1)}
          >
            Next page
          </button>
        </nav>
      )}
    </div>
  );
}

function RunEditor({
  row,
  busy,
  onSave,
  onCancel,
  onFailed,
}: {
  row: RunRow;
  busy: boolean;
  onSave: (edit: RunEdit) => Promise<string | undefined>;
  onCancel: () => void;
  onFailed: (message: string) => void;
}) {
  const [values, setValues] = useState({
    label: row.label,
    commit: row.commit ?? "",
    branch: row.branch ?? "",
  });
  const [errors, setErrors] = useState<RunEditErrors>({});
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const labelInput = useRef<HTMLInputElement>(null);
  const commitInput = useRef<HTMLInputElement>(null);
  const branchInput = useRef<HTMLInputElement>(null);
  const inputs = { label: labelInput, commit: commitInput, branch: branchInput };
  const id = useId();

  // The form opens with the label focused.
  useEffect(() => {
    labelInput.current?.focus();
  }, []);

  const change = (key: keyof typeof values, value: string) => {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const checked = validateRunEdit(values);
    if (!checked.ok) {
      setErrors(checked.errors);
      setFailure(undefined);
      const order = ["label", "commit", "branch"] as const;
      const first = order.find((key) => checked.errors[key] !== undefined);
      if (first !== undefined) inputs[first].current?.focus();
      onFailed(
        `Not saved. ${order
          .filter((key) => checked.errors[key] !== undefined)
          .map((key) => `${key[0]?.toUpperCase()}${key.slice(1)}: ${checked.errors[key]}`)
          .join(" ")}`,
      );
      return;
    }
    setErrors({});
    const message = await onSave(checked.edit);
    if (message !== undefined) {
      setFailure(message);
      onFailed(`Not saved. ${message}`);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (!busy) onCancel();
    }
  };

  const describedBy = (key: keyof typeof values) =>
    [`${id}-${key}-hint`, errors[key] === undefined ? undefined : `${id}-${key}-error`]
      .filter(Boolean)
      .join(" ");

  return (
    <form
      onSubmit={submit}
      onKeyDown={onKeyDown}
      noValidate
      aria-label={`Edit run ${clip(row.label, 60)}`}
      className="space-y-3"
      data-testid="run-editor"
    >
      <div className="grid gap-x-4 gap-y-3 md:grid-cols-[2fr_1.4fr_1.4fr]">
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-label`} className={labelClass}>
            Label (required)
          </label>
          <input
            id={`${id}-label`}
            ref={inputs.label}
            value={values.label}
            onChange={(event) => change("label", event.target.value)}
            aria-invalid={errors.label !== undefined}
            aria-describedby={describedBy("label")}
            autoComplete="off"
            spellCheck={false}
            className={field}
          />
          <p id={`${id}-label-hint`} className="text-xs text-muted">
            Up to {MAX_LABEL} characters.
          </p>
          {errors.label !== undefined && (
            <p id={`${id}-label-error`} className="text-sm font-medium text-danger">
              <ErrorIcon />
              {errors.label}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-commit`} className={labelClass}>
            Commit (optional)
          </label>
          <input
            id={`${id}-commit`}
            ref={inputs.commit}
            value={values.commit}
            onChange={(event) => change("commit", event.target.value)}
            aria-invalid={errors.commit !== undefined}
            aria-describedby={describedBy("commit")}
            autoComplete="off"
            spellCheck={false}
            placeholder="unknown"
            className={field}
          />
          <p id={`${id}-commit-hint`} className="text-xs text-muted">
            7 to 40 hex digits. Empty means unknown.
          </p>
          {errors.commit !== undefined && (
            <p id={`${id}-commit-error`} className="text-sm font-medium text-danger">
              <ErrorIcon />
              {errors.commit}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-branch`} className={labelClass}>
            Branch (optional)
          </label>
          <input
            id={`${id}-branch`}
            ref={inputs.branch}
            value={values.branch}
            onChange={(event) => change("branch", event.target.value)}
            aria-invalid={errors.branch !== undefined}
            aria-describedby={describedBy("branch")}
            autoComplete="off"
            spellCheck={false}
            placeholder="unknown"
            className={field}
          />
          <p id={`${id}-branch-hint`} className="text-xs text-muted">
            Up to {MAX_BRANCH} characters.
          </p>
          {errors.branch !== undefined && (
            <p id={`${id}-branch-error`} className="text-sm font-medium text-danger">
              <ErrorIcon />
              {errors.branch}
            </p>
          )}
        </div>
      </div>
      {failure !== undefined && (
        <p className="break-words text-sm font-medium text-danger" data-testid="run-editor-failure">
          <ErrorIcon />
          {failure}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className={primary} aria-disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </button>
        <button
          type="button"
          className={button}
          aria-disabled={busy}
          onClick={() => !busy && onCancel()}
        >
          Cancel
        </button>
        <span className="text-xs text-muted">Esc cancels. The run keeps its internal id.</span>
      </div>
    </form>
  );
}

/** Shape next to the red text, so the error is not colour only. */
function ErrorIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      className="mr-1 inline h-4 w-4 align-[-3px]"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    >
      <circle cx="10" cy="10" r="8" />
      <path d="m7 7 6 6m0-6-6 6" />
    </svg>
  );
}
