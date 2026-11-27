import { MAX_SKIP_TEXT, singleLine } from "@/lib/core";

export interface SkipRow {
  file: string;
  reason: string;
}

/** Rows drawn at most; a huge failed import must not build thousands of nodes. */
export const MAX_ROWS = 200;
const OPEN_BELOW = 6;

function Rows({ rows }: { rows: SkipRow[] }) {
  const shown = rows.slice(0, MAX_ROWS);
  return (
    <>
      <ul className="divide-y divide-line">
        {shown.map((row, index) => (
          // The same name can appear twice (two zips, one entry name), so the index is in the key.
          // biome-ignore lint/suspicious/noArrayIndexKey: rows never reorder
          <li key={`${index}:${row.file}`} className="flex gap-3 px-4 py-2.5 text-sm">
            <svg
              aria-hidden="true"
              viewBox="0 0 20 20"
              className="mt-0.5 h-4 w-4 shrink-0 text-warn"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M10 3 2 17h16L10 3Z" />
              <path d="M10 8v4m0 2.5v.01" />
            </svg>
            <div className="min-w-0">
              <code className="block break-all font-mono text-[13px]">
                {singleLine(row.file, MAX_SKIP_TEXT)}
              </code>
              <span className="text-muted">{singleLine(row.reason, MAX_SKIP_TEXT)}</span>
            </div>
          </li>
        ))}
      </ul>
      {rows.length > MAX_ROWS && (
        <p className="border-t border-line px-4 py-2.5 text-sm text-muted">
          Showing the first {MAX_ROWS} of {rows.length.toLocaleString("en-US")}.
        </p>
      )}
    </>
  );
}

/** Every skipped file with its reason. Text only: names and reasons never reach innerHTML. */
export function ErrorList({ rows }: { rows: SkipRow[] }) {
  if (rows.length === 0) return null;
  const heading = `${rows.length.toLocaleString("en-US")} ${rows.length === 1 ? "file" : "files"} skipped`;
  return (
    <section aria-labelledby="skipped-heading" data-testid="skipped">
      <h2 id="skipped-heading" className="text-base font-semibold">
        {heading}
      </h2>
      {rows.length < OPEN_BELOW ? (
        <div className="mt-2 overflow-hidden rounded-xl border border-line bg-surface">
          <Rows rows={rows} />
        </div>
      ) : (
        <details className="mt-2 overflow-hidden rounded-xl border border-line bg-surface">
          <summary className="min-h-11 cursor-pointer px-4 py-3 text-sm font-medium hover:bg-sunken">
            Show the list
          </summary>
          <div className="border-t border-line">
            <Rows rows={rows} />
          </div>
        </details>
      )}
    </section>
  );
}
