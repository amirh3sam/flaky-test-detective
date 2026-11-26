"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { type Analyzer, createAnalyzer } from "@/lib/analyzer";
import type { Collected } from "@/lib/collect";
import { readFiles } from "@/lib/read-files";
import { topFlaky } from "@/lib/top-flaky";
import type { SourcesResult } from "@/worker/parse.worker";
import { Dropzone } from "./dropzone";
import { ErrorList, type SkipRow } from "./error-list";
import { Progress, type ProgressState } from "./progress";
import { Summary } from "./summary";

type View =
  | { kind: "idle"; notice?: string }
  | { kind: "working"; progress: ProgressState }
  | { kind: "error"; message: string }
  | { kind: "done"; result: SourcesResult; skipped: SkipRow[]; ignored: number; notes: string[] };

const PROGRESS_INTERVAL_MS = 60;

function statusText(view: View): string {
  switch (view.kind) {
    case "idle":
      return view.notice ?? "";
    case "working":
      return view.progress.label;
    case "error":
      return "";
    case "done": {
      const { result, skipped } = view;
      const flaky = topFlaky(result).total;
      return `Analysis finished: ${result.merge.runs.length} runs, ${result.merge.tests.length} tests, ${flaky} flaky, ${skipped.length} files skipped.`;
    }
  }
}

export function Importer() {
  const analyzer = useRef<Analyzer | undefined>(undefined);
  const latest = useRef(0);
  const lastInput = useRef<Collected | undefined>(undefined);
  const [view, setView] = useState<View>({ kind: "idle" });

  useEffect(() => {
    const instance = createAnalyzer();
    analyzer.current = instance;
    return () => instance.dispose();
  }, []);

  /**
   * One job counter covers scan, read and analyze. Every await checks `current()` before it acts,
   * so a Cancel or a newer import makes the older one go quiet: no results, no error panel. A
   * new import while one is running replaces it (its worker call is stopped).
   */
  const start = useCallback(async (collecting: Promise<Collected>) => {
    const instance = analyzer.current;
    if (!instance) return;
    const job = ++latest.current;
    const current = () => job === latest.current;
    instance.dispose();

    let last = 0;
    // Progress messages can arrive after the result; they must not bring the bar back.
    let finished = false;
    const report = (progress: ProgressState, force = false) => {
      const now = performance.now();
      if (!force && now - last < PROGRESS_INTERVAL_MS) return;
      last = now;
      if (current() && !finished) setView({ kind: "working", progress });
    };

    setView({ kind: "working", progress: { label: "Scanning files and folders" } });
    try {
      const collected = await collecting;
      if (!current()) return;
      lastInput.current = collected;
      if (collected.files.length === 0) {
        setView({
          kind: "idle",
          notice:
            collected.ignored > 0
              ? "No .xml or .zip files found. Other file types are ignored inside folders."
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
      report({ label: "Analyzing reports" }, true);
      const result = await instance.analyzeSources({ files: read.files, zips: read.zips }, (p) =>
        report({ label: "Analyzing reports", done: p.done, total: p.total }, p.done >= p.total),
      );
      if (!current()) return;
      finished = true;
      setView({
        kind: "done",
        result,
        ignored: collected.ignored + result.ignored,
        notes: collected.notes,
        skipped: [
          ...collected.unreadable,
          ...read.rejected,
          ...result.skipped.map(({ file, reason }) => ({ file, reason })),
        ],
      });
    } catch (error) {
      if (!current()) return;
      setView({
        kind: "error",
        message: error instanceof Error ? error.message : "Could not read the dropped items",
      });
    }
  }, []);

  const cancel = () => {
    latest.current += 1;
    analyzer.current?.dispose();
    setView({ kind: "idle", notice: "Cancelled. Nothing was kept." });
  };

  const busy = view.kind === "working";

  return (
    <div className="space-y-6">
      <Dropzone busy={busy} onCollect={start} />

      {/* Always in the page so assistive tech reliably announces changes. */}
      <p role="status" aria-live="polite" className="sr-only" data-testid="status">
        {statusText(view)}
      </p>

      {view.kind === "idle" && view.notice && (
        <p className="rounded-lg border border-line bg-warn-soft px-4 py-3 text-sm text-warn">
          {view.notice}
        </p>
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
            onClick={() => lastInput.current && start(Promise.resolve(lastInput.current))}
          >
            Try again
          </button>
        </div>
      )}

      {view.kind === "done" && (
        <>
          <Summary result={view.result} />
          {view.ignored > 0 && (
            <p className="text-sm text-muted">
              {view.ignored.toLocaleString("en-US")} other{" "}
              {view.ignored === 1 ? "file was" : "files were"} ignored (only .xml and .zip are read
              inside folders and zips).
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
