"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { Collected } from "@/lib/collect";
import {
  DEFAULT_RUNS,
  describeRateLimit,
  GithubError,
  type GithubRun,
  isValidWorkflow,
  MAX_RUNS,
  MIN_RUNS,
  parseRepo,
  parseRunCount,
  type RateLimit,
  type RepoRef,
  shortSha,
} from "@/lib/github";
import { createGithubClient, fetchRunArtifacts, NO_REPORTS } from "@/lib/github-client";
import { ErrorList, type SkipRow } from "./error-list";
import { Progress, type ProgressState } from "./progress";

/** The only place a token is ever stored, and only if the user ticks "Remember for this tab". */
export const TOKEN_STORAGE_KEY = "ftd.github-token";

const fieldClass =
  "mt-1 block min-h-11 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink";
const buttonClass =
  "inline-flex min-h-11 items-center justify-center rounded-md border border-line-strong bg-surface px-4 text-sm font-medium text-ink hover:bg-sunken disabled:cursor-not-allowed disabled:opacity-60";
const primaryClass =
  "inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 text-sm font-semibold text-accent-ink hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60";

/** Runs that never ran tests are not ticked at first. */
const SKIPPED_BY_DEFAULT: ReadonlySet<string> = new Set([
  "cancelled",
  "skipped",
  "startup_failure",
]);

type FieldKey = "repo" | "workflow" | "runs" | "token";

type Phase =
  | { kind: "form" }
  | { kind: "listing" }
  | { kind: "pick" }
  | { kind: "fetching"; progress: ProgressState };

function readStoredToken(): string {
  try {
    return window.sessionStorage.getItem(TOKEN_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

function storeToken(token: string | undefined): void {
  try {
    if (token === undefined || token === "") window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    else window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
  } catch {
    // sessionStorage can be blocked; the token then stays in memory only.
  }
}

const runDate = (run: GithubRun) => (run.startedAt ?? "").slice(0, 10) || "no date";

export function GithubFetch({
  busy,
  onCollect,
}: {
  busy: boolean;
  onCollect: (collected: Collected) => void;
}) {
  const ids = useId();
  const [repoText, setRepoText] = useState("");
  const [workflow, setWorkflow] = useState("");
  const [branch, setBranch] = useState("");
  const [countText, setCountText] = useState(String(DEFAULT_RUNS));
  const [nameFilter, setNameFilter] = useState("");
  const [token, setToken] = useState("");
  const [remember, setRemember] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: "form" });
  const [runs, setRuns] = useState<GithubRun[]>([]);
  const [chosen, setChosen] = useState<ReadonlySet<number>>(new Set());
  const [problem, setProblem] = useState<string | undefined>(undefined);
  /** The field a form error is about: marked invalid, linked to the message and focused. */
  const [badField, setBadField] = useState<FieldKey | undefined>(undefined);
  const [failures, setFailures] = useState<SkipRow[]>([]);
  const [rate, setRate] = useState<RateLimit | undefined>(undefined);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [ready, setReady] = useState(false);
  const repoRef = useRef<RepoRef | undefined>(undefined);
  const abort = useRef<AbortController | undefined>(undefined);
  const tokenRef = useRef("");
  tokenRef.current = token;

  // Read after hydration so server and client HTML match.
  useEffect(() => {
    const stored = readStoredToken();
    if (stored !== "") {
      setToken(stored);
      setRemember(true);
    }
    setReady(true);
    return () => abort.current?.abort();
  }, []);

  const [client] = useState(() =>
    createGithubClient(
      () => tokenRef.current,
      (limit) => setRate(limit),
    ),
  );

  const changeToken = (value: string) => {
    setToken(value);
    if (remember) storeToken(value);
  };
  const changeRemember = (on: boolean) => {
    setRemember(on);
    storeToken(on ? token : undefined);
  };
  const forget = () => {
    abort.current?.abort();
    setToken("");
    setRemember(false);
    storeToken(undefined);
    setRate(undefined);
    setRuns([]);
    setChosen(new Set());
    setFailures([]);
    setProblem(undefined);
    setNotice("Token forgotten. It is no longer in memory or in this tab's storage.");
    setPhase({ kind: "form" });
  };

  async function listRuns(event: React.FormEvent) {
    event.preventDefault();
    setNotice(undefined);
    setFailures([]);
    setBadField(undefined);
    const reject = (field: FieldKey, message: string) => {
      setProblem(message);
      setBadField(field);
      document.getElementById(`${ids}-${field}`)?.focus();
    };
    const repo = parseRepo(repoText);
    const count = parseRunCount(countText);
    if (repo === undefined) {
      reject("repo", "Enter the repository as owner/repo, for example acme/web-app.");
      return;
    }
    if (workflow.trim() !== "" && !isValidWorkflow(workflow)) {
      reject("workflow", "The workflow is a file name such as ci.yml, or a number.");
      return;
    }
    if (count === undefined) {
      reject("runs", `Runs must be a whole number from ${MIN_RUNS} to ${MAX_RUNS}.`);
      return;
    }
    if (token.trim() === "") {
      reject("token", "Paste a GitHub token. It stays in this browser.");
      return;
    }
    setProblem(undefined);
    setBadField(undefined);
    repoRef.current = repo;
    const controller = new AbortController();
    abort.current = controller;
    setPhase({ kind: "listing" });
    try {
      const found = await client.listRuns({ ...repo, workflow, branch, count }, controller.signal);
      if (controller.signal.aborted) return;
      setRuns(found);
      setChosen(
        new Set(
          found.filter((run) => !SKIPPED_BY_DEFAULT.has(run.conclusion ?? "")).map((run) => run.id),
        ),
      );
      if (found.length === 0) setProblem("No finished runs match these filters.");
      setPhase({ kind: found.length === 0 ? "form" : "pick" });
    } catch (error) {
      if (controller.signal.aborted) return;
      setProblem(error instanceof GithubError ? error.message : "The runs could not be listed.");
      setPhase({ kind: "form" });
    }
  }

  async function importSelected() {
    const repo = repoRef.current;
    if (repo === undefined) return;
    const selected = runs.filter((run) => chosen.has(run.id));
    if (selected.length === 0) return;
    const controller = new AbortController();
    abort.current = controller;
    setFailures([]);
    setNotice(undefined);
    setProblem(undefined);
    setPhase({
      kind: "fetching",
      progress: { label: "Starting", done: 0, total: selected.length },
    });
    try {
      const fetched = await fetchRunArtifacts(client, repo, selected, {
        nameFilter,
        signal: controller.signal,
        onProgress: (p) => {
          if (!controller.signal.aborted) setPhase({ kind: "fetching", progress: p });
        },
      });
      if (controller.signal.aborted) return;
      setPhase({ kind: "pick" });
      if (fetched.files.length === 0) {
        setFailures(fetched.unreadable);
        setNotice(NO_REPORTS);
        return;
      }
      fetched.notes.push(
        `Fetched ${fetched.downloadedRuns} of ${selected.length} ${selected.length === 1 ? "run" : "runs"} from GitHub.`,
      );
      onCollect(fetched);
    } catch {
      if (controller.signal.aborted) return;
      setPhase({ kind: "pick" });
      setProblem("The fetch stopped unexpectedly. Nothing was imported.");
    }
  }

  function cancel() {
    abort.current?.abort();
    setPhase({ kind: phase.kind === "listing" ? "form" : "pick" });
    setNotice("Cancelled. Nothing was added.");
  }

  const toggle = (id: number) =>
    setChosen((before) => {
      const next = new Set(before);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  /** Marks a field invalid and ties it to the error message (WCAG 3.3.1). */
  const invalid = (field: FieldKey, extra?: string) => {
    const bad = badField === field && problem !== undefined;
    const describedBy = [extra, bad ? `${ids}-problem` : undefined].filter(Boolean).join(" ");
    return {
      "aria-invalid": bad || undefined,
      "aria-describedby": describedBy === "" ? undefined : describedBy,
    };
  };

  const formBusy = busy || phase.kind === "listing" || phase.kind === "fetching";

  return (
    <details className="mt-6 rounded-xl border border-line bg-surface" data-testid="github-fetch">
      <summary className="min-h-11 cursor-pointer px-4 py-2.5 text-sm font-semibold">
        Fetch from GitHub Actions
      </summary>
      <div
        className="space-y-4 border-t border-line p-4"
        data-ready={ready ? "true" : undefined}
        data-testid="github-body"
      >
        <p className="text-sm text-muted">
          Your token and reports go straight from your browser to GitHub. Nothing passes through our
          servers.
        </p>

        <form onSubmit={listRuns} className="space-y-3" noValidate>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-medium" htmlFor={`${ids}-repo`}>
              Repository
              <input
                id={`${ids}-repo`}
                className={fieldClass}
                {...invalid("repo")}
                value={repoText}
                placeholder="owner/repo"
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => setRepoText(e.target.value)}
                data-testid="gh-repo"
              />
            </label>
            <label className="block text-sm font-medium" htmlFor={`${ids}-runs`}>
              Runs to list ({MIN_RUNS} to {MAX_RUNS})
              <input
                id={`${ids}-runs`}
                className={fieldClass}
                {...invalid("runs")}
                inputMode="numeric"
                value={countText}
                onChange={(e) => setCountText(e.target.value)}
                data-testid="gh-count"
              />
            </label>
            <label className="block text-sm font-medium" htmlFor={`${ids}-workflow`}>
              Workflow (optional)
              <input
                id={`${ids}-workflow`}
                className={fieldClass}
                {...invalid("workflow")}
                value={workflow}
                placeholder="ci.yml"
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => setWorkflow(e.target.value)}
                data-testid="gh-workflow"
              />
            </label>
            <label className="block text-sm font-medium" htmlFor={`${ids}-branch`}>
              Branch (optional)
              <input
                id={`${ids}-branch`}
                className={fieldClass}
                value={branch}
                placeholder="main"
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => setBranch(e.target.value)}
                data-testid="gh-branch"
              />
            </label>
          </div>
          <label className="block text-sm font-medium" htmlFor={`${ids}-artifact`}>
            Artifact name contains (optional)
            <input
              id={`${ids}-artifact`}
              className={fieldClass}
              value={nameFilter}
              placeholder="all artifacts"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setNameFilter(e.target.value)}
              data-testid="gh-artifact"
            />
            <span className="mt-1 block text-xs font-normal text-muted">
              Empty downloads every artifact of each run; only the .xml files inside are read, the
              rest is left out.
            </span>
          </label>
          <label className="block text-sm font-medium" htmlFor={`${ids}-token`}>
            GitHub token
            <input
              id={`${ids}-token`}
              type="password"
              name="github-token"
              className={fieldClass}
              value={token}
              autoComplete="off"
              spellCheck={false}
              {...invalid("token", `${ids}-token-help`)}
              onChange={(e) => changeToken(e.target.value)}
              data-testid="gh-token"
            />
          </label>
          <p id={`${ids}-token-help`} className="text-xs text-muted">
            Use a fine-grained, read-only token with Actions: read (Metadata: read is added
            automatically). How to create one:{" "}
            <a
              href="https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens#creating-a-fine-grained-personal-access-token"
              rel="noreferrer noopener"
              target="_blank"
              className="text-accent underline underline-offset-2"
            >
              GitHub's token guide
            </a>
            .
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => changeRemember(e.target.checked)}
                data-testid="gh-remember"
              />
              Remember for this tab
            </label>
            <button
              type="button"
              className={buttonClass}
              onClick={forget}
              data-testid="gh-forget"
              disabled={token === "" && !remember}
            >
              Forget token
            </button>
          </div>
          <p className="text-xs text-muted">
            The token is kept in memory only. "Remember for this tab" keeps it in sessionStorage
            until the tab closes; it is never saved with your reports or exports.
          </p>
          <button type="submit" className={primaryClass} disabled={formBusy} data-testid="gh-list">
            {phase.kind === "listing" ? "Listing runs…" : "List runs"}
          </button>
        </form>

        {problem !== undefined && (
          <p
            id={`${ids}-problem`}
            role="alert"
            className="rounded-lg border border-danger bg-danger-soft px-4 py-3 text-sm"
            data-testid="gh-problem"
          >
            {problem}
          </p>
        )}
        {notice !== undefined && (
          <p
            role="status"
            className="rounded-lg bg-warn-soft px-4 py-3 text-sm text-warn"
            data-testid="gh-notice"
          >
            {notice}
          </p>
        )}

        {(phase.kind === "pick" || phase.kind === "fetching") && (
          <fieldset
            className="min-w-0"
            disabled={phase.kind === "fetching"}
            aria-busy={phase.kind === "fetching"}
            data-testid="gh-runs"
          >
            <legend className="text-sm font-semibold">
              {runs.length} finished {runs.length === 1 ? "run" : "runs"}, newest first
            </legend>
            <ul className="mt-2 divide-y divide-line overflow-hidden rounded-lg border border-line">
              {runs.map((run) => (
                <li key={run.id}>
                  <label className="flex min-h-11 items-start gap-3 px-3 py-2 text-sm">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={chosen.has(run.id)}
                      onChange={() => toggle(run.id)}
                      data-testid={`gh-run-${run.id}`}
                    />
                    <span className="min-w-0">
                      <span className="block break-words font-medium">
                        #{run.runNumber} {run.title}
                      </span>
                      <span className="block break-words text-muted">
                        {run.branch ?? "no branch"} · <code>{shortSha(run.commit)}</code> ·{" "}
                        {runDate(run)} · {run.conclusion ?? "finished"}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex flex-wrap gap-3">
              <button
                type="button"
                className={primaryClass}
                disabled={formBusy || chosen.size === 0}
                onClick={importSelected}
                data-testid="gh-import"
              >
                Import selected ({chosen.size})
              </button>
            </div>
          </fieldset>
        )}

        {phase.kind === "listing" && (
          <button
            type="button"
            className={buttonClass}
            onClick={cancel}
            data-testid="gh-cancel-list"
          >
            Cancel
          </button>
        )}

        {phase.kind === "fetching" && (
          <div className="space-y-3">
            <Progress {...phase.progress} />
            <button type="button" className={buttonClass} onClick={cancel} data-testid="gh-cancel">
              Cancel
            </button>
          </div>
        )}

        {rate !== undefined && (
          <p className="text-xs text-muted" data-testid="gh-rate">
            {describeRateLimit(rate)}
          </p>
        )}
        <ErrorList rows={failures} />
      </div>
    </details>
  );
}
