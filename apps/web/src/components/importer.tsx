"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { type Analyzer, createAnalyzer } from "@/lib/analyzer";
import type { Collected } from "@/lib/collect";
import { deleteAll, loadSavedRecords, saveImport, storageSupported } from "@/lib/db";
import { NO_REPORTS } from "@/lib/github-client";
import { loadSample } from "@/lib/load-sample";
import { readFiles } from "@/lib/read-files";
import { setSessionResult, setSessionSample } from "@/lib/session-result";
import {
  panelMessage,
  StorageError,
  toStorageError,
  UNAVAILABLE_MESSAGE,
} from "@/lib/storage-plan";
import { topFlaky } from "@/lib/top-flaky";
import type { SourcesResult } from "@/worker/parse.worker";
import type { Sample } from "../../scripts/samples.mjs";
import { Dropzone } from "./dropzone";
import { ErrorList, type SkipRow } from "./error-list";
import { GithubFetch } from "./github-fetch";
import { Progress, type ProgressState } from "./progress";
import { SampleData } from "./sample-data";
import { SavedData } from "./saved-data";
import { Summary } from "./summary";

type View =
  | { kind: "idle"; notice?: string; focusNotice?: boolean }
  | { kind: "working"; progress: ProgressState }
  | { kind: "error"; message: string }
  | {
      kind: "done";
      result: SourcesResult;
      skipped: SkipRow[];
      ignored: number;
      notes: string[];
      /** True when the result is stored in this browser. */
      persisted: boolean;
      /** True while the new runs are being written in the background. */
      saving: boolean;
      /** Set when the result is a bundled sample: it is shown, never saved. */
      sample?: Sample;
    };

const PROGRESS_INTERVAL_MS = 60;

/** Closing the tab while a save runs loses the import (nothing half-written), so the browser asks first. */
const warnBeforeUnload = (event: BeforeUnloadEvent) => {
  event.preventDefault();
};

/** A storage problem has its own readable message; anything else (a damaged file) keeps its own. */
const problemText = (error: unknown): string =>
  error instanceof Error && !(error instanceof StorageError)
    ? error.message
    : toStorageError(error).message;

function statusText(view: View, saved: SourcesResult | undefined): string {
  switch (view.kind) {
    case "idle":
      if (view.notice) return view.notice;
      return saved ? `Loaded saved data: ${saved.merge.runs.length} runs.` : "";
    case "working":
      return view.progress.label;
    case "error":
      return "";
    case "done": {
      const { result, skipped } = view;
      const flaky = topFlaky(result).total;
      return `Analysis finished: ${result.merge.runs.length} runs, ${result.merge.tests.length} tests, ${flaky} flaky, ${skipped.length} files skipped.${view.saving ? " Saving to this browser…" : view.persisted ? " Saved in this browser." : ""}`;
    }
  }
}

function OpenReport({ runs }: { runs: number }) {
  if (runs === 0) return null;
  return (
    <p>
      <Link
        href="/project"
        className="inline-flex min-h-11 items-center rounded-md bg-accent px-5 text-sm font-semibold text-accent-ink hover:opacity-90"
        data-testid="open-report"
      >
        Open full report
      </Link>
    </p>
  );
}

export function Importer() {
  const analyzer = useRef<Analyzer | undefined>(undefined);
  const latest = useRef(0);
  /** What "Try again" does after an error. */
  const retry = useRef<{ collected?: Collected; sample?: Sample } | undefined>(undefined);
  const [view, setView] = useState<View>({ kind: "idle" });
  const kindRef = useRef<View["kind"]>("idle");
  /** The analysis of what is saved in this browser; shown whenever no newer result is. */
  const [saved, setSaved] = useState<SourcesResult | undefined>(undefined);
  /** Counts every change of `saved`, so a slow refresh never overwrites a newer value. */
  const savedVersion = useRef(0);
  const putSaved = useCallback((result: SourcesResult | undefined) => {
    savedVersion.current += 1;
    setSaved(result);
  }, []);
  /** Background saves still running (also those of an import that a newer one has replaced). */
  const pendingSaves = useRef(0);
  /** Set when a save fails after a newer import took over the page; shown until the next import. */
  const [lostSave, setLostSave] = useState<string | undefined>(undefined);
  /** Settles when the first read of saved data is over (never rejects), so an import waits for it. */
  const loading = useRef<Promise<void>>(Promise.resolve());
  const savingWorks = useRef(storageSupported());
  /** Set when saved data cannot be read; the panel offers "Delete all data". */
  const [damaged, setDamaged] = useState<string | undefined>(undefined);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const focusKey = view.kind === "idle" && view.focusNotice ? view.notice : undefined;
  // Focus a notice once, when it appears (not on every render).
  useEffect(() => {
    if (focusKey !== undefined) noticeRef.current?.focus();
  }, [focusKey]);

  useEffect(() => {
    const instance = createAnalyzer();
    analyzer.current = instance;
    // Set by cleanup (also StrictMode's first, discarded run): a stale load writes nothing.
    let stale = false;
    loading.current = (async () => {
      try {
        const stored = await loadSavedRecords();
        // An import that started meanwhile shows its own result (it combines with saved data itself).
        if (stale || stored === undefined || latest.current !== 0) return;
        const result = await instance.analyzeRecords(stored);
        if (!stale && latest.current === 0) {
          putSaved(result);
          setSessionResult(result);
          setSessionSample(undefined);
        }
      } catch (error) {
        if (stale || latest.current !== 0) return;
        if (error instanceof StorageError && error.problem === "unavailable") {
          savingWorks.current = false;
          setView({ kind: "idle", notice: error.message });
        } else {
          setDamaged(panelMessage(error));
        }
      }
    })();
    return () => {
      stale = true;
      analyzer.current = undefined;
      instance.dispose();
    };
  }, [putSaved]);

  /**
   * One job counter covers scan, read and analyze. Every await checks `current()` before it acts,
   * so a Cancel or a newer import makes the older one go quiet: no results, no error panel. A
   * new import while one is running replaces it (its worker call is stopped).
   */
  const start = useCallback(
    async (collecting: Promise<Collected>, sample?: Sample) => {
      const instance = analyzer.current;
      if (!instance) return;
      const job = ++latest.current;
      const current = () => job === latest.current;
      instance.dispose();
      // A failed drop must never replay an earlier sample.
      if (!sample) retry.current = undefined;
      setLostSave(undefined);

      let last = 0;
      // Progress messages can arrive after the result; they must not bring the bar back.
      let finished = false;
      const report = (progress: ProgressState, force = false) => {
        const now = performance.now();
        if (!force && now - last < PROGRESS_INTERVAL_MS) return;
        last = now;
        if (current() && !finished) setView({ kind: "working", progress });
      };

      setView({
        kind: "working",
        progress: { label: sample ? "Loading sample data" : "Scanning files and folders" },
      });
      try {
        const collected = await collecting;
        if (!current()) return;
        if (!sample) retry.current = { collected };
        if (collected.files.length === 0) {
          setView({
            kind: "idle",
            notice:
              collected.ignored > 0
                ? "No .xml, .json or .zip files found. Other file types are ignored inside folders."
                : "No files found in that selection.",
          });
          return;
        }

        report({ label: "Reading files" }, true);
        const read = await readFiles(
          collected.files,
          {},
          (done, total) => report({ label: "Reading files", done, total }),
          () => !current(),
        );
        if (!current()) return;
        performance.mark("ftd:read");
        report({ label: "Analyzing reports" }, true);
        const result = await instance.analyzeSources(
          {
            files: read.files,
            zips: read.zips,
            ...(collected.hints === undefined ? {} : { hints: collected.hints }),
          },
          (p) =>
            report({ label: "Analyzing reports", done: p.done, total: p.total }, p.done >= p.total),
        );
        if (!current()) return;
        performance.mark("ftd:analyzed");
        await loading.current;
        if (!current()) return;

        const notes = [...collected.notes, ...(result.notes ?? [])];
        if (collected.hints !== undefined && result.merge.runs.length === 0) notes.push(NO_REPORTS);
        let shown: SourcesResult = result;
        let persisted = false;
        let saveJob: Promise<unknown> | undefined;
        if (sample) {
          // Samples are shown, never saved, so they cannot mix into the user's project.
        } else if (savingWorks.current) {
          try {
            const stored = await loadSavedRecords();
            if (stored !== undefined) {
              const added = await instance.addToRecords(stored, result.merge);
              if (!current()) return;
              if (added.duplicateRuns > 0) {
                notes.push(
                  added.duplicateRuns === result.merge.runs.length
                    ? "These runs are already saved, so nothing was added."
                    : `${added.duplicateRuns} ${added.duplicateRuns === 1 ? "run was" : "runs were"} already saved and skipped.`,
                );
              }
              // Saved runs and this import together; the new runs are written after the summary is on screen.
              shown = { ...result, ...added.analysis, skipped: result.skipped };
              persisted = result.merge.runs.length === 0;
            }
            // One all-or-nothing transaction in the background. Anything that touches saved data waits for it (db.ts).
            if (result.merge.runs.length > 0) saveJob = saveImport(result.merge);
          } catch (error) {
            if (!current()) return;
            if (error instanceof StorageError && error.problem === "unavailable") {
              savingWorks.current = false;
              notes.push(problemText(error));
            } else {
              setDamaged(panelMessage(error));
              notes.push("The new runs are shown but were not saved.");
            }
          }
        } else {
          notes.push(UNAVAILABLE_MESSAGE);
        }
        if (!current()) return;
        finished = true;
        if (persisted) putSaved(shown);
        setSessionResult(shown.merge.runs.length > 0 ? shown : undefined);
        setSessionSample(sample?.label);
        const summaryShown = shown;
        setView({
          kind: "done",
          result: shown,
          persisted,
          saving: saveJob !== undefined,
          ...(sample ? { sample } : {}),
          ignored: collected.ignored + read.ignored + result.ignored,
          notes,
          skipped: [
            ...collected.unreadable,
            ...read.rejected,
            ...result.skipped.map(({ file, reason }) => ({ file, reason })),
          ],
        });
        // Attached even when a newer import has taken over, so a failed save is never unhandled.
        if (saveJob !== undefined) {
          pendingSaves.current += 1;
          if (pendingSaves.current === 1) window.addEventListener("beforeunload", warnBeforeUnload);
        }
        const settled = () => {
          pendingSaves.current -= 1;
          if (pendingSaves.current === 0) {
            window.removeEventListener("beforeunload", warnBeforeUnload);
          }
        };
        void saveJob?.then(
          async () => {
            settled();
            performance.mark("ftd:saved");
            if (current()) {
              putSaved(summaryShown);
              setView((now) =>
                now.kind === "done" ? { ...now, saving: false, persisted: true } : now,
              );
              return;
            }
            // A newer import or a Cancel took over the page, but these runs are saved now:
            // bring the start page's saved summary up to date.
            const version = savedVersion.current;
            try {
              const records = await loadSavedRecords();
              if (records === undefined || analyzer.current !== instance) return;
              const fresh = await instance.analyzeRecords(records);
              if (savedVersion.current !== version) return;
              putSaved(fresh);
              if (kindRef.current === "idle") setSessionResult(fresh);
            } catch {
              // The next read of saved data reports any real problem.
            }
          },
          (error: unknown) => {
            settled();
            if (error instanceof StorageError && error.problem === "unavailable") {
              savingWorks.current = false;
            }
            if (!current()) {
              setLostSave(problemText(error));
              return;
            }
            setView((now) =>
              now.kind === "done"
                ? { ...now, saving: false, notes: [...now.notes, problemText(error)] }
                : now,
            );
          },
        );
      } catch (error) {
        if (!current()) return;
        setView({
          kind: "error",
          message: error instanceof Error ? error.message : "Could not read the dropped items",
        });
      }
    },
    [putSaved],
  );

  const runSample = useCallback(
    (sample: Sample) => {
      retry.current = { sample };
      void start(loadSample(sample.zipName), sample);
    },
    [start],
  );

  const tryAgain = () => {
    const last = retry.current;
    if (last?.sample) runSample(last.sample);
    else if (last?.collected) void start(Promise.resolve(last.collected));
  };

  /** Leaves the sample: back to the saved project (if any) or the empty start page. */
  const closeSample = () => {
    setSessionResult(saved);
    setSessionSample(undefined);
    setView({ kind: "idle", notice: "Sample closed. It was never saved.", focusNotice: true });
  };

  const cancel = () => {
    latest.current += 1;
    analyzer.current?.dispose();
    setView({
      kind: "idle",
      notice: saved ? "Cancelled. Nothing was added." : "Cancelled. Nothing was kept.",
    });
  };

  const deleteSaved = async () => {
    latest.current += 1;
    analyzer.current?.dispose();
    await deleteAll();
    setSessionResult(undefined);
    setSessionSample(undefined);
    putSaved(undefined);
    setLostSave(undefined);
    setDamaged(undefined);
    setView({
      kind: "idle",
      notice: "All saved data was deleted from this browser.",
      focusNotice: true,
    });
  };

  const busy = view.kind === "working";
  kindRef.current = view.kind;

  return (
    <div className="space-y-6">
      <Dropzone
        busy={busy}
        onCollect={(collecting) => {
          // A new import replaces a sample that is still on screen.
          void start(collecting);
        }}
      />
      <SampleData busy={busy} onLoad={runSample} />
      <GithubFetch busy={busy} onCollect={(collected) => void start(Promise.resolve(collected))} />

      {/* Always in the page so assistive tech reliably announces changes. */}
      <p role="status" aria-live="polite" className="sr-only" data-testid="status">
        {statusText(view, saved)}
      </p>

      {lostSave !== undefined && (
        <p
          role="alert"
          className="rounded-lg bg-warn-soft px-4 py-3 text-sm text-warn"
          data-testid="save-failed"
        >
          An earlier import was not saved. {lostSave}
        </p>
      )}

      {damaged !== undefined && <SavedData runs={0} damaged={damaged} onDelete={deleteSaved} />}

      {view.kind === "idle" && view.notice && (
        <p
          tabIndex={-1}
          ref={noticeRef}
          className="rounded-lg border border-line bg-warn-soft px-4 py-3 text-sm text-warn"
          data-testid="notice"
        >
          {view.notice}
        </p>
      )}

      {view.kind === "idle" && saved && (
        <>
          <Summary result={saved} />
          <OpenReport runs={saved.merge.runs.length} />
          <SavedData runs={saved.merge.runs.length} onDelete={deleteSaved} />
        </>
      )}

      {view.kind === "working" && (
        <div className="space-y-3">
          <Progress {...view.progress} />
          <button
            type="button"
            className="min-h-11 rounded-md border border-line-strong bg-surface px-4 text-sm font-medium hover:bg-sunken"
            onClick={cancel}
          >
            Cancel
          </button>
        </div>
      )}

      {view.kind === "error" && (
        <div
          role="alert"
          className="rounded-xl border border-danger bg-danger-soft p-4"
          data-testid="error"
        >
          <p className="flex items-start gap-2 font-semibold text-danger">
            <svg
              aria-hidden="true"
              viewBox="0 0 20 20"
              className="mt-1 h-4 w-4 shrink-0"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <circle cx="10" cy="10" r="8" />
              <path d="m7 7 6 6m0-6-6 6" />
            </svg>
            The analysis stopped
          </p>
          <p className="mt-1 break-words text-sm">{view.message}</p>
          <p className="mt-1 text-sm text-muted">Your files were not changed or uploaded.</p>
          <button
            type="button"
            className="mt-3 min-h-11 rounded-md bg-accent px-4 text-sm font-semibold text-accent-ink hover:opacity-90"
            onClick={tryAgain}
          >
            Try again
          </button>
        </div>
      )}

      {view.kind === "done" && (
        <>
          {view.sample && (
            <div
              className="rounded-lg border border-line-strong bg-sunken px-4 py-3 text-sm"
              data-testid="sample-banner"
            >
              <p className="flex items-start gap-2 font-medium">
                <svg
                  aria-hidden="true"
                  viewBox="0 0 20 20"
                  className="mt-0.5 h-4 w-4 shrink-0"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M7 3h6M8 3v5l-4 8a1 1 0 0 0 1 1.5h10a1 1 0 0 0 1-1.5l-4-8V3" />
                </svg>
                {view.sample.label}
              </p>
              <p className="mt-1 text-muted">
                Sample data is not saved, and your own saved runs are not part of it.
                {saved ? " They are still here when you close the sample." : ""}
              </p>
              <button
                type="button"
                className="mt-2 min-h-11 rounded-md border border-line-strong bg-surface px-4 text-sm font-medium hover:bg-sunken"
                data-testid="close-sample"
                onClick={closeSample}
              >
                Close sample
              </button>
            </div>
          )}
          <Summary result={view.result} />
          <OpenReport runs={view.result.merge.runs.length} />
          {view.saving && (
            <p className="text-sm text-muted" data-testid="saving">
              Saving to this browser…
            </p>
          )}
          {view.persisted && (
            <SavedData runs={view.result.merge.runs.length} onDelete={deleteSaved} />
          )}
          {view.ignored > 0 && (
            <p className="text-sm text-muted">
              {view.ignored.toLocaleString("en-US")} other{" "}
              {view.ignored === 1 ? "file was" : "files were"} ignored (folders are read for .xml,
              .json and .zip files, zips for .xml files and Playwright or Cucumber .json reports).
            </p>
          )}
          {view.notes.map((note) => (
            <p key={note} className="rounded-lg bg-warn-soft px-4 py-3 text-sm text-warn">
              {note}
            </p>
          ))}
          <ErrorList rows={view.skipped} />
        </>
      )}
    </div>
  );
}
