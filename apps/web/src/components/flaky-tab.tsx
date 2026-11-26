"use client";
import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { AnalysisResult, Status, Verdict } from "@/lib/core";
import {
  ALL_VERDICTS,
  buildRows,
  clip,
  countByVerdict,
  DEFAULT_PAGE_SIZE,
  defaultFilters,
  type Filters,
  type FlakyRow,
  filterRows,
  isDefaultFilters,
  nextSort,
  PAGE_SIZES,
  paginate,
  type Sort,
  type SortKey,
  sortRows,
  suitesOf,
} from "@/lib/flaky-table";
import { detailLink } from "@/lib/test-detail";
import { VerdictBadge } from "./verdict-badge";

const ANNOUNCE_DELAY_MS = 400;
const control =
  "min-h-11 rounded-md border border-line-strong bg-surface px-3 text-sm placeholder:text-muted";
const button =
  "min-h-11 rounded-md border border-line-strong bg-surface px-4 text-sm font-medium hover:bg-sunken";
const label = "text-xs font-medium uppercase tracking-wide text-muted";

const LAST: Record<Status, { text: string; tone: string }> = {
  passed: { text: "passed", tone: "text-ok" },
  failed: { text: "failed", tone: "text-danger" },
  error: { text: "error", tone: "text-danger" },
  skipped: { text: "skipped", tone: "text-muted" },
};

function LastIcon({ status }: { status: Status }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      className="h-4 w-4 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {status === "passed" && <path d="m3 8.5 3.2 3L13 4.5" />}
      {status === "failed" && <path d="m4 4 8 8m0-8-8 8" />}
      {status === "error" && (
        <>
          <path d="M8 2.5 14 8l-6 5.5L2 8l6-5.5Z" />
          <path d="M8 6v2.6m0 1.8v.01" />
        </>
      )}
      {status === "skipped" && <path d="M4 8h8" />}
    </svg>
  );
}

function LastResult({ row }: { row: FlakyRow }) {
  if (row.last === undefined) return <span className="text-muted">none</span>;
  const { text, tone } = LAST[row.last];
  return (
    <span className={`inline-flex items-center gap-1.5 ${tone}`}>
      <LastIcon status={row.last} />
      {text}
      {row.lastOnRetry && <span className="text-muted">(on retry)</span>}
    </span>
  );
}

function SortArrow({ dir }: { dir: "asc" | "desc" | undefined }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 10 14"
      className="h-3.5 w-2.5 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {dir === undefined ? (
        <path d="M5 1 2 5h6L5 1ZM5 13 2 9h6l-3 4Z" opacity=".45" />
      ) : dir === "asc" ? (
        <path d="M5 12V2M2 5l3-3 3 3" />
      ) : (
        <path d="M5 2v10M2 9l3 3 3-3" />
      )}
    </svg>
  );
}

function SortHeader({
  text,
  sortKey,
  sort,
  onSort,
  align = "right",
}: {
  text: string;
  sortKey: SortKey;
  sort: Sort | undefined;
  onSort: (key: SortKey) => void;
  align?: "left" | "right";
}) {
  const active = sort?.key === sortKey ? sort.dir : undefined;
  return (
    <th
      scope="col"
      aria-sort={active === undefined ? "none" : active === "asc" ? "ascending" : "descending"}
      className={`whitespace-nowrap px-2 py-1 font-medium ${align === "right" ? "text-right" : "text-left"}`}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`inline-flex min-h-11 items-center gap-1.5 rounded px-1 uppercase hover:text-accent ${
          align === "right" ? "flex-row-reverse" : ""
        }`}
        data-testid={`sort-${sortKey}`}
      >
        {text}
        <SortArrow dir={active} />
      </button>
    </th>
  );
}

function ScoreBar({ score }: { score: number }) {
  return (
    <span className="inline-flex items-center justify-end gap-1.5">
      <span
        aria-hidden="true"
        className="h-2 w-10 shrink-0 overflow-hidden rounded-full bg-sunken ring-1 ring-inset ring-line"
      >
        <span
          className="block h-full rounded-full bg-accent"
          style={{ width: `${Math.min(100, Math.max(0, score))}%` }}
        />
      </span>
      <span className="w-[4.25rem] text-right font-mono tabular-nums">
        {score}
        <span className="text-muted">/100</span>
      </span>
    </span>
  );
}

export function FlakyTab({
  result,
  focusQuery = null,
}: {
  result: AnalysisResult;
  /** Set by a link from another tab (`?q=`): searches for it across every verdict. */
  focusQuery?: string | null;
}) {
  const rows = useMemo(() => buildRows(result), [result]);
  const suites = useMemo(() => suitesOf(rows), [rows]);
  const counts = useMemo(() => countByVerdict(rows), [rows]);

  const [filters, setFilters] = useState<Filters>(() =>
    focusQuery === null
      ? defaultFilters()
      : { ...defaultFilters(), verdicts: new Set(ALL_VERDICTS), query: focusQuery },
  );
  const [sort, setSort] = useState<Sort | undefined>(undefined);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [seenFocus, setSeenFocus] = useState(focusQuery);
  if (focusQuery !== seenFocus) {
    // A new link from another tab: adjust state while rendering, not in an effect.
    setSeenFocus(focusQuery);
    if (focusQuery !== null) {
      setFilters({ verdicts: new Set(ALL_VERDICTS), query: focusQuery, suite: "" });
      setPage(1);
    }
  }
  const region = useRef<HTMLElement>(null);
  const searchId = useId();
  const suiteId = useId();
  const sizeId = useId();

  const matching = useMemo(() => filterRows(rows, filters), [rows, filters]);
  const sorted = useMemo(() => sortRows(matching, sort), [matching, sort]);
  const view = paginate(sorted, page, pageSize);
  const defaults = isDefaultFilters(filters);

  const change = (next: Partial<Filters>) => {
    setFilters((current) => ({ ...current, ...next }));
    setPage(1);
  };
  const reset = () => {
    setFilters(defaultFilters());
    setPage(1);
  };
  const toggle = (verdict: Verdict) => {
    const verdicts = new Set(filters.verdicts);
    if (verdicts.has(verdict)) verdicts.delete(verdict);
    else verdicts.add(verdict);
    change({ verdicts });
  };
  const sortBy = (key: SortKey) => {
    setSort(nextSort(sort, key));
    setPage(1);
  };
  const goTo = (target: number) => {
    setPage(target);
    // Keep the top of the table in view after paging from the bottom.
    if ((region.current?.getBoundingClientRect().top ?? 0) < 0) {
      region.current?.scrollIntoView({ block: "start" });
    }
  };

  const sortText =
    sort === undefined
      ? "Sorted by verdict strength, then score"
      : `Sorted by ${sort.key === "name" ? "test name" : sort.key}, ${sort.dir === "asc" ? "ascending" : "descending"}`;
  const format = (n: number) => n.toLocaleString("en-US");
  const summaryText =
    view.total === 0
      ? "No tests shown."
      : `Showing ${format(view.from)} to ${format(view.to)} of ${format(view.total)} tests.`;

  // Announce after typing pauses, not on every keystroke.
  const [announced, setAnnounced] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setAnnounced(`${summaryText} ${sortText}.`), ANNOUNCE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [summaryText, sortText]);

  return (
    <div className="space-y-4" data-testid="flaky-tab">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <div className="flex min-w-56 flex-1 flex-col gap-1">
          <label htmlFor={searchId} className={label}>
            Search tests
          </label>
          <input
            id={searchId}
            type="search"
            value={filters.query}
            onChange={(event) => change({ query: event.target.value })}
            placeholder="Test name, suite or file"
            autoComplete="off"
            spellCheck={false}
            className={`${control} font-mono`}
          />
        </div>
        <div className="flex min-w-40 max-w-full flex-col gap-1">
          <label htmlFor={suiteId} className={label}>
            Suite
          </label>
          <select
            id={suiteId}
            value={filters.suite}
            onChange={(event) => change({ suite: event.target.value })}
            className={`${control} max-w-xs font-mono`}
          >
            <option value="">All suites ({format(suites.length)})</option>
            {suites.map((suite) => (
              <option key={suite} value={suite}>
                {clip(suite, 80)}
              </option>
            ))}
          </select>
        </div>
        {!defaults && (
          <button type="button" className={button} onClick={reset}>
            Reset filters
          </button>
        )}
      </div>

      <fieldset className="min-w-0">
        <legend className={label}>Verdicts</legend>
        <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1">
          {ALL_VERDICTS.map((verdict) => (
            <label key={verdict} className="inline-flex min-h-11 cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={filters.verdicts.has(verdict)}
                onChange={() => toggle(verdict)}
                className="h-5 w-5 shrink-0 accent-accent"
              />
              <VerdictBadge verdict={verdict} />
              <span className="font-mono text-xs tabular-nums text-muted">
                <span className="sr-only">: </span>
                {format(counts[verdict])}
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm" data-testid="table-status">
          {summaryText} <span className="text-muted">{sortText}.</span>
        </p>
        <p role="status" aria-live="polite" className="sr-only" data-testid="table-announce">
          {announced}
        </p>
        <div className="flex items-center gap-2 text-sm">
          <label htmlFor={sizeId} className="text-muted">
            Rows per page
          </label>
          <select
            id={sizeId}
            value={pageSize}
            onChange={(event) => {
              setPageSize(Number(event.target.value));
              setPage(1);
            }}
            className={control}
          >
            {PAGE_SIZES.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </div>
      </div>

      {view.total === 0 ? (
        <EmptyState
          hasTests={rows.length > 0}
          defaults={defaults}
          runs={result.merge.runs.length}
          onReset={reset}
        />
      ) : (
        <section
          ref={region}
          aria-label="Tests table, scrolls sideways on small screens"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be keyboard reachable
          tabIndex={0}
          className="relative overflow-x-auto rounded-xl border border-line bg-surface"
        >
          <table className="w-full min-w-[50rem] border-collapse text-sm" data-testid="flaky-table">
            <caption className="sr-only">
              Tests with their verdict, flakiness score, failures, flips and last result
            </caption>
            <thead className="border-b border-line-strong bg-sunken text-xs uppercase tracking-wide text-muted">
              <tr>
                <th scope="col" className="whitespace-nowrap px-2 py-1 text-right font-medium">
                  <span aria-hidden="true">#</span>
                  <span className="sr-only">Rank</span>
                </th>
                <SortHeader text="Test" sortKey="name" sort={sort} onSort={sortBy} align="left" />
                <th scope="col" className="whitespace-nowrap px-2 py-1 text-left font-medium">
                  Verdict
                </th>
                <SortHeader text="Score" sortKey="score" sort={sort} onSort={sortBy} />
                <SortHeader text="Fails / runs" sortKey="fails" sort={sort} onSort={sortBy} />
                <SortHeader text="Flips" sortKey="flips" sort={sort} onSort={sortBy} />
                <th scope="col" className="whitespace-nowrap px-2 py-1 text-right font-medium">
                  Retries passed
                </th>
                <th scope="col" className="whitespace-nowrap px-2 py-1 text-left font-medium">
                  Last result
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {view.items.map((row) => (
                <tr key={row.testId} className="align-top hover:bg-sunken/60">
                  <td className="px-2 py-2.5 text-right font-mono tabular-nums text-muted">
                    {row.rank}
                  </td>
                  <th
                    scope="row"
                    className="w-full min-w-64 max-w-0 px-2 py-2.5 text-left font-normal"
                  >
                    <span className="block break-words font-mono text-sm font-medium">
                      <Link
                        href={detailLink(row.testId, "flaky")}
                        data-test-link={row.testId}
                        prefetch={false}
                        className="text-accent underline underline-offset-2"
                      >
                        {clip(row.name)}
                      </Link>
                    </span>
                    {(row.suite !== "" || row.file !== "") && (
                      <span className="block break-all font-mono text-xs text-muted">
                        {clip(row.suite !== "" ? row.suite : row.file)}
                      </span>
                    )}
                  </th>
                  <td className="px-2 py-2.5">
                    <VerdictBadge verdict={row.verdict} />
                  </td>
                  <td className="px-2 py-2.5 text-right">
                    <ScoreBar score={row.score} />
                  </td>
                  <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                    <span aria-hidden="true">
                      {row.fails}/{row.runs}
                    </span>
                    <span className="sr-only">
                      {row.fails} failed of {row.runs} runs
                    </span>
                  </td>
                  <td className="px-2 py-2.5 text-right font-mono tabular-nums">{row.flips}</td>
                  <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                    {row.retriesPassed}
                  </td>
                  <td className="px-2 py-2.5">
                    <LastResult row={row} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {view.pages > 1 && (
        <nav aria-label="Pages" className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            className={`${button} aria-disabled:cursor-not-allowed aria-disabled:opacity-60`}
            aria-disabled={view.page === 1}
            onClick={() => view.page > 1 && goTo(view.page - 1)}
          >
            Previous page
          </button>
          <span className="text-sm tabular-nums" data-testid="page-position">
            Page {view.page} of {view.pages}
          </span>
          <button
            type="button"
            className={`${button} aria-disabled:cursor-not-allowed aria-disabled:opacity-60`}
            aria-disabled={view.page === view.pages}
            onClick={() => view.page < view.pages && goTo(view.page + 1)}
          >
            Next page
          </button>
        </nav>
      )}
    </div>
  );
}

function EmptyState({
  hasTests,
  defaults,
  runs,
  onReset,
}: {
  hasTests: boolean;
  defaults: boolean;
  runs: number;
  onReset: () => void;
}) {
  if (!hasTests) {
    return (
      <p className="rounded-xl border border-line bg-surface p-4 text-sm" data-testid="empty">
        No test results were found in these runs.
      </p>
    );
  }
  return (
    <div className="rounded-xl border border-line bg-surface p-4 text-sm" data-testid="empty">
      <p className="font-medium">
        {defaults
          ? `No flaky tests found in these ${runs.toLocaleString("en-US")} ${runs === 1 ? "run" : "runs"}.`
          : "No tests match these filters."}
      </p>
      <p className="mt-1 text-muted">
        {defaults
          ? "Tests that fail every time are not flaky. Tick “consistently failing” to see them."
          : "Try a shorter search, another suite, or more verdicts."}
      </p>
      {!defaults && (
        <button type="button" className={`mt-3 ${button}`} onClick={onReset}>
          Reset filters
        </button>
      )}
    </div>
  );
}
