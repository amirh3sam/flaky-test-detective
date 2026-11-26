"use client";

import { useEffect, useId, useRef, useState } from "react";

const secondary =
  "min-h-11 rounded-md border border-line-strong bg-surface px-4 text-sm font-medium hover:bg-sunken disabled:cursor-not-allowed disabled:opacity-60";

/** After this long a delete is probably waiting on another tab. */
const SLOW_DELETE_MS = 3000;

interface SavedDataProps {
  /** Runs kept in this browser. Ignored when `damaged` is set. */
  runs: number;
  /** Set when the saved data could not be read: the panel says so and still offers the delete. */
  damaged?: string;
  /** Deletes everything saved; rejects with a readable Error. */
  onDelete: () => Promise<void>;
}

/** "Saved in this browser" line and "Delete all data" with an in-page confirm step (no browser dialog). */
export function SavedData({ runs, damaged, onDelete }: SavedDataProps) {
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [slow, setSlow] = useState(false);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const headingId = useId();
  const keep = useRef<HTMLButtonElement>(null);
  const open = useRef<HTMLButtonElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const wasConfirming = useRef(false);

  // Keyboard users land on the safe choice; closing the step returns focus to where it began.
  useEffect(() => {
    if (confirming) keep.current?.focus();
    else if (wasConfirming.current) open.current?.focus();
    wasConfirming.current = confirming;
  }, [confirming]);

  // A failed delete moves focus to its message, so it is not missed.
  useEffect(() => {
    if (failure !== undefined) alert.current?.focus();
  }, [failure]);

  useEffect(() => {
    if (!deleting) {
      setSlow(false);
      return;
    }
    const timer = setTimeout(() => setSlow(true), SLOW_DELETE_MS);
    return () => clearTimeout(timer);
  }, [deleting]);

  async function confirmDelete() {
    setDeleting(true);
    setFailure(undefined);
    try {
      await onDelete();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Could not delete the saved data");
      setDeleting(false);
    }
  }

  return (
    <section
      aria-label="Saved data"
      className={`rounded-xl border px-4 py-3 ${
        damaged === undefined ? "border-line bg-surface" : "border-danger bg-danger-soft"
      }`}
      data-testid={damaged === undefined ? "saved-data" : "damaged-data"}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        {damaged === undefined ? (
          <p className="min-w-0 flex-1 text-sm">
            <span className="font-medium">Saved in this browser.</span>{" "}
            <span className="text-muted">
              {runs.toLocaleString("en-US")} {runs === 1 ? "run" : "runs"} kept on this device only,
              including failure messages and stack traces. Add more runs above any time.
            </span>
          </p>
        ) : (
          <p className="min-w-0 flex-1 break-words text-sm font-medium text-danger">{damaged}</p>
        )}
        {!confirming && (
          <button
            ref={open}
            type="button"
            className={secondary}
            onClick={() => setConfirming(true)}
          >
            Delete all data
          </button>
        )}
      </div>
      {confirming && (
        <section
          aria-labelledby={headingId}
          className="mt-3 rounded-lg border border-danger bg-danger-soft p-3"
          data-testid="confirm-delete"
        >
          <p id={headingId} className="text-sm font-semibold text-danger">
            Delete all saved data?
          </p>
          <p className="mt-1 text-sm">
            This removes every saved run from this browser. It cannot be undone. Your original
            report files are not touched.
          </p>
          {failure !== undefined && (
            <p
              ref={alert}
              tabIndex={-1}
              role="alert"
              className="mt-2 break-words text-sm font-medium text-danger"
            >
              {failure}
            </p>
          )}
          {slow && (
            <p role="status" className="mt-2 text-sm">
              Close other tabs of this app to finish deleting.
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-3">
            <button
              type="button"
              className="min-h-11 rounded-md border-2 border-danger bg-surface px-4 text-sm font-semibold text-danger hover:bg-danger-soft disabled:opacity-60"
              disabled={deleting}
              onClick={confirmDelete}
            >
              {deleting ? "Deleting…" : "Yes, delete everything"}
            </button>
            <button
              ref={keep}
              type="button"
              className={secondary}
              disabled={deleting}
              onClick={() => setConfirming(false)}
            >
              Keep my data
            </button>
          </div>
        </section>
      )}
    </section>
  );
}
