"use client";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { copyText, downloadText } from "@/lib/browser-export";
import type { AnalysisResult } from "@/lib/core";
import {
  buildQuarantine,
  buildReport,
  copiedMessage,
  downloadedMessage,
  type ExportKind,
  exportFilename,
  MAX_TITLE,
  MIME,
  normalizeTopN,
  quarantineCount,
  TOP_N_OPTIONS,
} from "@/lib/export-actions";
import { buildProjectFile, PROJECT_FILE_MIME, projectFileName } from "@/lib/project-file";

const control =
  "min-h-11 rounded-md border border-line-strong bg-surface px-3 text-sm placeholder:text-muted";
const button =
  "min-h-11 rounded-md border border-line-strong bg-surface px-4 text-sm font-medium hover:bg-sunken aria-disabled:cursor-not-allowed aria-disabled:opacity-60";
const primary =
  "min-h-11 rounded-md bg-accent px-4 text-sm font-semibold text-accent-ink hover:opacity-90";
const label = "text-xs font-medium uppercase tracking-wide text-muted";

interface Manual {
  title: string;
  text: string;
}

/**
 * FR-9: copy or download the Markdown report and the quarantine list. Text is built on click
 * (core is pure and fast: about 10 ms for 2,900 tests, see DECISIONS), so it stays on the main thread.
 */
export function ExportPanel({
  result,
  sample = false,
}: {
  result: AnalysisResult;
  /** True for bundled sample data; the project file then says "sample" in its name. */
  sample?: boolean;
}) {
  const ids = useId();
  const [title, setTitle] = useState("");
  const [topN, setTopN] = useState<number>(10);
  const [includeFailing, setIncludeFailing] = useState(false);
  const [status, setStatus] = useState("");
  const [manual, setManual] = useState<Manual | undefined>(undefined);
  const manualRef = useRef<HTMLTextAreaElement>(null);
  // The button that opened the manual-copy box, so Close can give focus back to it.
  const opener = useRef<HTMLElement | null>(null);
  const last = useRef({ text: "", times: 0 });

  const count = useMemo(() => quarantineCount(result, includeFailing), [result, includeFailing]);
  const nothing = count === 0;

  // The same message twice in a row would not be read again, so repeats get a count: "(2)".
  const announce = (message: string) => {
    last.current =
      last.current.text === message
        ? { text: message, times: last.current.times + 1 }
        : { text: message, times: 1 };
    setStatus(last.current.times > 1 ? `${message} (${last.current.times})` : message);
  };

  // The box mounts after the state change: move focus into it so Ctrl+C works at once.
  useEffect(() => {
    if (manual === undefined) return;
    manualRef.current?.focus();
    manualRef.current?.select();
  }, [manual]);

  const closeManual = () => {
    setManual(undefined);
    opener.current?.focus();
    opener.current = null;
  };

  const copy = async (heading: string, text: string) => {
    if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body)
      opener.current = document.activeElement;
    if (await copyText(text)) {
      setManual(undefined);
      announce(copiedMessage(text.length));
      return;
    }
    setManual({ title: heading, text });
    announce(
      "Copying was blocked by the browser. The text is shown below: select it and copy it yourself.",
    );
  };

  const download = (kind: ExportKind, text: string) => {
    const name = exportFilename(kind, result.merge.runs, new Date());
    downloadText(name, text, MIME[kind]);
    announce(downloadedMessage(name));
  };

  const report = () => buildReport(result, { title, topN });

  const downloadProject = () => {
    const name = projectFileName(result.merge.runs, new Date(), sample);
    downloadText(name, buildProjectFile(result.merge, sample), PROJECT_FILE_MIME);
    announce(downloadedMessage(name));
  };

  return (
    <section
      aria-labelledby={`${ids}-h`}
      className="rounded-xl border border-line bg-surface p-4"
      data-testid="export-panel"
    >
      <h2 id={`${ids}-h`} className="text-base font-semibold">
        Export
      </h2>
      <p className="mt-0.5 text-sm text-muted">
        Everything is made in this browser. Nothing is uploaded.
      </p>

      <div className="mt-3 grid gap-5 lg:grid-cols-2">
        <fieldset className="min-w-0 space-y-3">
          <legend className="text-sm font-semibold">Markdown report</legend>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex min-w-48 flex-1 flex-col gap-1">
              <span className={label}>Title (optional)</span>
              <input
                type="text"
                className={control}
                value={title}
                maxLength={MAX_TITLE}
                placeholder="Flaky test report"
                autoComplete="off"
                onChange={(event) => setTitle(event.target.value)}
                data-testid="export-title"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className={label}>Top tests per table</span>
              <select
                className={control}
                value={topN}
                onChange={(event) => setTopN(normalizeTopN(Number(event.target.value)))}
                data-testid="export-topn"
              >
                {TOP_N_OPTIONS.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={primary}
              onClick={() => copy("Markdown report", report())}
              data-testid="copy-markdown"
            >
              Copy Markdown report
            </button>
            <button
              type="button"
              className={button}
              onClick={() => download("report", report())}
              data-testid="download-md"
            >
              Download .md
            </button>
          </div>
        </fieldset>

        <fieldset className="min-w-0 space-y-3">
          <legend className="text-sm font-semibold">Quarantine list</legend>
          <p className="text-sm" id={`${ids}-qd`} data-testid="quarantine-note">
            Flaky tests only: same commit, passed on retry, or flipped across runs.{" "}
            {includeFailing
              ? "Consistently failing tests are included too."
              : "Consistently failing tests are left out (they are broken, not flaky)."}{" "}
            <strong data-testid="quarantine-count">
              {count.toLocaleString("en-US")} {count === 1 ? "test" : "tests"}
            </strong>
            .
          </p>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-5 accent-accent"
              checked={includeFailing}
              onChange={(event) => setIncludeFailing(event.target.checked)}
              data-testid="include-failing"
            />
            Include consistently failing
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={primary}
              aria-disabled={nothing}
              aria-describedby={`${ids}-qd`}
              onClick={() =>
                !nothing && copy("Test IDs", buildQuarantine(result, includeFailing).text)
              }
              data-testid="copy-ids"
            >
              Copy test IDs
            </button>
            <button
              type="button"
              className={button}
              aria-disabled={nothing}
              aria-describedby={`${ids}-qd`}
              onClick={() =>
                !nothing &&
                download("quarantine-text", buildQuarantine(result, includeFailing).text)
              }
              data-testid="download-txt"
            >
              Download .txt
            </button>
            <button
              type="button"
              className={button}
              aria-disabled={nothing}
              aria-describedby={`${ids}-qd`}
              onClick={() =>
                !nothing &&
                download("quarantine-json", buildQuarantine(result, includeFailing).json)
              }
              data-testid="download-json"
            >
              Download .json
            </button>
          </div>
        </fieldset>

        <fieldset className="min-w-0 space-y-3 lg:col-span-2">
          <legend className="text-sm font-semibold">Project file</legend>
          <p className="text-sm">
            Every run, test and result as one file, to keep a backup or move your data to another
            browser. Drop it on the home page to import it. It holds parsed results only: no raw
            reports and no tokens.
          </p>
          <button
            type="button"
            className={button}
            onClick={downloadProject}
            data-testid="download-project"
          >
            Download project file
          </button>
        </fieldset>
      </div>

      <p
        role="status"
        aria-live="polite"
        className="mt-3 min-h-5 text-sm"
        data-testid="export-status"
      >
        {status}
      </p>

      {manual !== undefined && (
        <div className="mt-2 space-y-2" data-testid="manual-copy">
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">{manual.title}: copy by hand</span>
            <textarea
              ref={manualRef}
              readOnly
              rows={8}
              spellCheck={false}
              value={manual.text}
              className="w-full rounded-md border border-line-strong bg-sunken p-3 font-mono text-xs"
              data-testid="manual-copy-text"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={button}
              onClick={() => manualRef.current?.select()}
              data-testid="manual-select-all"
            >
              Select all
            </button>
            <button type="button" className={button} onClick={closeManual}>
              Close
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
