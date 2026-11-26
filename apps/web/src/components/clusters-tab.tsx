"use client";
import Link from "next/link";
import { useId, useMemo, useState } from "react";
import {
  buildClusterRows,
  CLUSTER_KINDS,
  CLUSTERS_PER_PAGE,
  type ClusterFilters,
  type ClusterRow,
  countByKind,
  defaultClusterFilters,
  filterClusters,
  isDefaultClusterFilters,
  KIND_LABELS,
  MEMBERS_PER_PAGE,
  type MemberRow,
  memberRows,
  previewExample,
} from "@/lib/clusters-view";
import type { AnalysisResult, ClusterKind } from "@/lib/core";
import { clip, paginate } from "@/lib/flaky-table";
import { detailLink, keyMatches } from "@/lib/test-detail";

const control =
  "min-h-11 rounded-md border border-line-strong bg-surface px-3 text-sm placeholder:text-muted";
const button =
  "min-h-11 rounded-md border border-line-strong bg-surface px-4 text-sm font-medium hover:bg-sunken aria-disabled:cursor-not-allowed aria-disabled:opacity-60";
const label = "text-xs font-medium uppercase tracking-wide text-muted";
const format = (n: number) => n.toLocaleString("en-US");

function KindShape({ kind }: { kind: ClusterKind }) {
  switch (kind) {
    case "timeout":
      return (
        <>
          <circle cx="8" cy="8.5" r="5.5" />
          <path d="M8 5.5v3.2l2 1.3M6 1.5h4" />
        </>
      );
    case "locator":
      return (
        <>
          <circle cx="8" cy="8" r="3.5" />
          <path d="M8 1v3m0 8v3M1 8h3m8 0h3" />
        </>
      );
    case "network":
      return (
        <path d="M2 11a4 4 0 0 1 1.5-7.6A4.5 4.5 0 0 1 12 4.5 3.3 3.3 0 0 1 12.5 11H2Zm3 3 6-6" />
      );
    case "assertion":
      return <path d="M3 5.5h10M3 10.5h10M10.5 3 5.5 13" />;
    case "other":
      return <path d="M3 8h.01M8 8h.01M13 8h.01" strokeWidth="3" />;
  }
}

/** Square-cornered chip with its own shape per kind, so it never reads as a verdict pill. */
export function KindBadge({ kind }: { kind: ClusterKind }) {
  return (
    <span
      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-line-strong bg-sunken px-2 py-1 font-mono text-xs font-medium text-ink"
      data-kind={kind}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        className="h-4 w-4 shrink-0 text-accent"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <KindShape kind={kind} />
      </svg>
      {KIND_LABELS[kind]}
    </span>
  );
}

function Stat({ value, text }: { value: number; text: string }) {
  return (
    <span className="whitespace-nowrap">
      <span className="font-mono font-semibold tabular-nums">{format(value)}</span>{" "}
      <span className="text-muted">{text}</span>
    </span>
  );
}

function Pager({
  page,
  pages,
  onPage,
  name,
}: {
  page: number;
  pages: number;
  onPage: (page: number) => void;
  name: string;
}) {
  if (pages <= 1) return null;
  return (
    <nav aria-label={name} className="flex flex-wrap items-center justify-center gap-3">
      <button
        type="button"
        className={button}
        aria-disabled={page === 1}
        onClick={() => page > 1 && onPage(page - 1)}
      >
        Previous page
      </button>
      <span className="text-sm tabular-nums">
        Page {page} of {pages}
      </span>
      <button
        type="button"
        className={button}
        aria-disabled={page === pages}
        onClick={() => page < pages && onPage(page + 1)}
      >
        Next page
      </button>
    </nav>
  );
}

function Members({ rows, focus }: { rows: MemberRow[]; focus: string | null }) {
  const [page, setPage] = useState(1);
  const view = paginate(rows, page, MEMBERS_PER_PAGE);
  return (
    <div className="mt-3 space-y-3">
      <p className="text-sm text-muted" data-testid="members-status">
        Showing {format(view.from)} to {format(view.to)} of {format(view.total)} failures.
      </p>
      <section
        aria-label="Failing tests and runs, table scrolls sideways on small screens"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be keyboard reachable
        tabIndex={0}
        className="relative overflow-x-auto rounded-lg border border-line"
      >
        <table className="w-full border-collapse text-sm" data-testid="members-table">
          <caption className="sr-only">Every failing test and run in this cluster</caption>
          <thead className="border-b border-line-strong bg-sunken text-xs uppercase tracking-wide text-muted">
            <tr>
              <th scope="col" className="px-2 py-2 text-left font-medium">
                Test
              </th>
              <th scope="col" className="whitespace-nowrap px-2 py-2 text-left font-medium">
                Run
              </th>
              <th scope="col" className="whitespace-nowrap px-2 py-2 text-left font-medium">
                Date
              </th>
              <th scope="col" className="whitespace-nowrap px-2 py-2 text-left font-medium">
                Recovered on retry
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {view.items.map((member) => (
              <tr key={member.key} className="align-top">
                <th scope="row" className="w-full min-w-64 max-w-0 px-2 py-2 text-left font-normal">
                  <Link
                    href={detailLink(member.testId, "clusters", focus)}
                    data-test-link={member.testId}
                    prefetch={false}
                    className="break-words font-mono text-sm font-medium text-accent underline underline-offset-2"
                  >
                    {clip(member.name)}
                  </Link>
                  {member.suite !== "" && (
                    <span className="block break-all font-mono text-xs text-muted">
                      {clip(member.suite)}
                    </span>
                  )}
                </th>
                <td className="whitespace-nowrap px-2 py-2 font-mono text-xs">
                  {clip(member.runLabel, 60)}
                </td>
                <td className="whitespace-nowrap px-2 py-2 font-mono text-xs">
                  {member.runDate === "" ? (
                    <span className="text-muted">unknown</span>
                  ) : (
                    member.runDate
                  )}
                </td>
                <td className="whitespace-nowrap px-2 py-2">
                  {member.recovered ? (
                    <span className="inline-flex items-center gap-1.5 text-ok">
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 16 16"
                        className="h-4 w-4"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="m3 8.5 3.2 3L13 4.5" />
                      </svg>
                      yes
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-danger">
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 16 16"
                        className="h-4 w-4"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                      >
                        <path d="m4 4 8 8m0-8-8 8" />
                      </svg>
                      no
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <Pager page={view.page} pages={view.pages} onPage={setPage} name="Failures pages" />
    </div>
  );
}

function ClusterCard({
  row,
  merge,
  focus,
}: {
  row: ClusterRow;
  merge: AnalysisResult["merge"];
  /** The focused cluster key (a link from a test), or null: opens the card and goes into back links. */
  focus: string | null;
}) {
  const [open, setOpen] = useState(focus !== null);
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  const exampleId = useId();
  const example = previewExample(row.example, expanded);
  const members = useMemo(() => (open ? memberRows(row, merge) : []), [open, row, merge]);

  return (
    <li className="rounded-xl border border-line bg-surface p-4" data-testid="cluster">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        <KindBadge kind={row.kind} />
        <Stat value={row.failures} text={row.failures === 1 ? "failure" : "failures"} />
        <Stat value={row.tests} text={row.tests === 1 ? "test" : "tests"} />
        <Stat value={row.runs} text={row.runs === 1 ? "run" : "runs"} />
        <Stat value={row.recovered} text="passed on retry" />
      </div>

      <div
        id={exampleId}
        className="mt-3 max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-sunken px-3 py-2 font-mono text-xs"
        data-testid="example"
      >
        {example.text === "" ? <span className="text-muted">(no message)</span> : example.text}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4">
        {example.more && (
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={exampleId}
            onClick={() => setExpanded(!expanded)}
            className="min-h-11 rounded px-1 text-sm font-medium text-accent underline underline-offset-2"
          >
            {expanded ? "Show less of the message" : "Show more of the message"}
          </button>
        )}
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen(!open)}
          className="min-h-11 rounded px-1 text-sm font-medium text-accent underline underline-offset-2"
          data-testid="toggle-members"
        >
          {open
            ? "Hide tests and runs"
            : `Show ${format(row.failures)} ${row.failures === 1 ? "failure" : "failures"} (tests and runs)`}
        </button>
      </div>
      <div id={panelId} hidden={!open}>
        {open && <Members rows={members} focus={focus} />}
      </div>
    </li>
  );
}

export function ClustersTab({
  result,
  focusSignature = null,
}: {
  result: AnalysisResult;
  /** Set by a link from a test (`?cluster=`): shows only that cluster, opened. */
  focusSignature?: string | null;
}) {
  const rows = useMemo(() => buildClusterRows(result), [result]);
  const counts = useMemo(() => countByKind(rows), [rows]);
  const [filters, setFilters] = useState<ClusterFilters>(defaultClusterFilters);
  const [page, setPage] = useState(1);
  const [only, setOnly] = useState(focusSignature);
  const [seenFocus, setSeenFocus] = useState(focusSignature);
  if (focusSignature !== seenFocus) {
    // A new link from another view: adjust state while rendering, not in an effect.
    setSeenFocus(focusSignature);
    // Coming back from a test without the parameter keeps the focused cluster.
    if (focusSignature !== null) setOnly(focusSignature);
    setPage(1);
  }
  const searchId = useId();

  const matching = useMemo(
    () =>
      filterClusters(rows, only === null ? filters : defaultClusterFilters()).filter(
        (row) => only === null || keyMatches(row.signature, only),
      ),
    [rows, filters, only],
  );
  const view = paginate(matching, page, CLUSTERS_PER_PAGE);
  const defaults = isDefaultClusterFilters(filters);
  const failures = matching.reduce((sum, row) => sum + row.failures, 0);

  const change = (next: Partial<ClusterFilters>) => {
    setFilters((current) => ({ ...current, ...next }));
    setPage(1);
  };
  const reset = () => {
    setFilters(defaultClusterFilters());
    setPage(1);
  };
  const toggle = (kind: ClusterKind) => {
    const kinds = new Set(filters.kinds);
    if (kinds.has(kind)) kinds.delete(kind);
    else kinds.add(kind);
    change({ kinds });
  };

  if (rows.length === 0) {
    return (
      <p
        className="rounded-xl border border-line bg-surface p-4 text-sm font-medium"
        data-testid="clusters-empty"
      >
        No failures in these runs.
      </p>
    );
  }

  return (
    <div className="space-y-4" data-testid="clusters-tab">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <div className="flex min-w-56 flex-1 flex-col gap-1">
          <label htmlFor={searchId} className={label}>
            Search failures
          </label>
          <input
            id={searchId}
            type="search"
            value={filters.query}
            onChange={(event) => change({ query: event.target.value })}
            placeholder="Error message, test name or suite"
            autoComplete="off"
            spellCheck={false}
            className={`${control} font-mono`}
          />
        </div>
        {!defaults && (
          <button type="button" className={button} onClick={reset}>
            Reset filters
          </button>
        )}
      </div>

      <fieldset className="min-w-0">
        <legend className={label}>Kinds</legend>
        <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1">
          {CLUSTER_KINDS.map((kind) => (
            <label key={kind} className="inline-flex min-h-11 cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={filters.kinds.has(kind)}
                onChange={() => toggle(kind)}
                className="h-5 w-5 shrink-0 accent-accent"
              />
              <KindBadge kind={kind} />
              <span className="font-mono text-xs tabular-nums text-muted">
                <span className="sr-only">: </span>
                {format(counts[kind])}
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {only !== null && (
        <p className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface p-3 text-sm">
          <span data-testid="cluster-focus">Showing one cluster, opened from a test.</span>
          <button type="button" className={button} onClick={() => setOnly(null)}>
            Show all clusters
          </button>
        </p>
      )}
      <p role="status" aria-live="polite" className="text-sm" data-testid="clusters-status">
        {view.total === 0
          ? "No clusters shown."
          : `${format(view.total)} ${view.total === 1 ? "cluster" : "clusters"}, ${format(failures)} ${failures === 1 ? "failure" : "failures"}. Most failures first.`}
      </p>

      {view.total === 0 ? (
        <div
          className="rounded-xl border border-line bg-surface p-4 text-sm"
          data-testid="clusters-no-match"
        >
          <p className="font-medium">No clusters match these filters.</p>
          <p className="mt-1 text-muted">Try a shorter search or more kinds.</p>
          {!defaults && (
            <button type="button" className={`mt-3 ${button}`} onClick={reset}>
              Reset filters
            </button>
          )}
        </div>
      ) : (
        <ol className="space-y-3">
          {view.items.map((row) => (
            <ClusterCard
              key={`${row.signature}|${only === null ? "" : "focus"}`}
              row={row}
              merge={result.merge}
              focus={only}
            />
          ))}
        </ol>
      )}
      <Pager page={view.page} pages={view.pages} onPage={setPage} name="Cluster pages" />
    </div>
  );
}
