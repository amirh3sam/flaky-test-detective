"use client";

import { type DragEvent, useEffect, useId, useRef, useState } from "react";
import {
  type Collected,
  collectFromEntries,
  collectFromFiles,
  type EntryLike,
} from "@/lib/collect";

interface DropzoneProps {
  busy: boolean;
  /** Called with a promise because walking dropped folders takes a moment. */
  onCollect: (collecting: Promise<Collected>) => void;
}

const buttonClass =
  "inline-flex min-h-11 items-center justify-center rounded-md border border-line-strong bg-surface px-4 text-sm font-medium text-ink hover:bg-sunken disabled:cursor-not-allowed disabled:opacity-60";

// `webkitdirectory` is not in React's input types.
const folderAttributes = { webkitdirectory: "" } as Record<string, string>;

export function Dropzone({ busy, onCollect }: DropzoneProps) {
  const [over, setOver] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const hintId = useId();
  // Set once React has attached the handlers, so tests (and nothing else) can wait for it.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setOver(false);
    if (busy) return;
    // The browser empties the items after this handler returns, so grab entries synchronously.
    const entries = [...event.dataTransfer.items]
      .filter((item) => item.kind === "file")
      .map((item) => item.webkitGetAsEntry());
    const plain = [...event.dataTransfer.files];
    const usable = entries.length > 0 && entries.every((entry) => entry !== null);
    onCollect(
      usable
        ? collectFromEntries(entries as unknown as EntryLike[])
        : Promise.resolve(collectFromFiles(plain)),
    );
  }

  function onPick(input: HTMLInputElement) {
    const picked = [...(input.files ?? [])];
    // Clear it so choosing the same files again still fires a change.
    input.value = "";
    if (picked.length > 0) onCollect(Promise.resolve(collectFromFiles(picked)));
  }

  return (
    <section aria-labelledby="import-heading">
      <h2 id="import-heading" className="sr-only">
        Import reports
      </h2>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: drag and drop is an extra; the buttons below do the same with the keyboard */}
      <div
        onDragEnter={(event) => {
          event.preventDefault();
          if (!busy) setOver(true);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          if (!busy) event.dataTransfer.dropEffect = "copy";
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
        }}
        onDrop={onDrop}
        data-testid="dropzone"
        data-ready={ready ? "true" : undefined}
        className={`rounded-xl border-2 border-dashed p-6 text-center motion-safe:transition-colors sm:p-10 ${
          over ? "border-accent bg-accent-soft" : "border-line-strong bg-surface"
        }`}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 48 48"
          className="mx-auto h-12 w-12 text-accent"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M24 33V9m0 0L14 19m10-10 10 10" />
          <path d="M8 31v5a4 4 0 0 0 4 4h24a4 4 0 0 0 4-4v-5" />
        </svg>
        <p className="mt-3 text-lg font-semibold">
          {over ? "Drop to analyze" : "Drop JUnit reports here"}
        </p>
        <p id={hintId} className="mx-auto mt-1 max-w-xl text-sm text-muted">
          XML files, folders or <span className="font-mono">.zip</span> archives from several CI
          runs. Put each run in its own folder (<span className="font-mono">run01</span>,{" "}
          <span className="font-mono">run02</span>…), or use one file per run. A project file (
          <span className="font-mono">.ftd-project.json</span>) from an earlier export, or a bundle
          (<span className="font-mono">.ftd.json</span>) made by the CLI, works too.
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            className={buttonClass}
            disabled={busy}
            aria-describedby={hintId}
            onClick={() => files.current?.click()}
          >
            Choose files
          </button>
          <button
            type="button"
            className={buttonClass}
            disabled={busy}
            aria-describedby={hintId}
            onClick={() => folder.current?.click()}
          >
            Choose folder
          </button>
        </div>
        {/* Hidden from everyone: the buttons above open them. */}
        <input
          ref={files}
          type="file"
          multiple
          accept=".xml,.zip,.json,text/xml,application/xml,application/zip,application/json"
          className="hidden"
          tabIndex={-1}
          aria-label="Report files"
          data-testid="file-input"
          onChange={(event) => onPick(event.currentTarget)}
        />
        <input
          ref={folder}
          type="file"
          multiple
          className="hidden"
          tabIndex={-1}
          aria-label="Report folder"
          data-testid="folder-input"
          {...folderAttributes}
          onChange={(event) => onPick(event.currentTarget)}
        />
      </div>
      <p className="mt-3 flex items-center justify-center gap-2 text-sm text-muted">
        <svg
          aria-hidden="true"
          viewBox="0 0 20 20"
          className="h-4 w-4 shrink-0"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect x="4" y="9" width="12" height="8" rx="2" />
          <path d="M7 9V6a3 3 0 0 1 6 0v3" />
        </svg>
        Files stay in your browser. Nothing is uploaded.
      </p>
    </section>
  );
}
