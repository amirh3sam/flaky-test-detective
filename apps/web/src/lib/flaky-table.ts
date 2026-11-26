import type { AnalysisResult, Run, Status, Verdict } from "./core";

/** Verdicts the table shows by default (same set as the summary and the Markdown report). */
export const FLAKY_VERDICTS: readonly Verdict[] = ["flaky-same-commit", "flaky-retry", "flipped"];
/** Core order of strength, used for the filter checkboxes. */
export const ALL_VERDICTS: readonly Verdict[] = [
  "flaky-same-commit",
  "flaky-retry",
  "flipped",
  "consistently-failing",
  "stable",
  "insufficient",
];

export const PAGE_SIZES = [25, 50, 100, 250] as const;
export const DEFAULT_PAGE_SIZE = 50;
/** Test names are untrusted and can be huge: the table shows this many characters. */
export const MAX_SHOWN = 300;

export interface FlakyRow {
  /** Position in the core order (verdict strength, score, id), starting at 1. Stays put when sorting. */
  rank: number;
  testId: string;
  name: string;
  suite: string;
  file: string;
  verdict: Verdict;
  score: number;
  runs: number;
  fails: number;
  flips: number;
  retriesPassed: number;
  /** Final status in the newest run that has this test, if any. */
  last?: Status;
  /** The newest result passed only after a retry. */
  lastOnRetry: boolean;
  /** Lower-case text the search looks in. */
  haystack: string;
}

/** One row per test, in the order `scoreTests` gave (verdict strength, then score, then id). */
export function buildRows(result: Pick<AnalysisResult, "merge" | "stats">): FlakyRow[] {
  const tests = new Map(result.merge.tests.map((test) => [test.id, test]));
  const order = new Map(result.merge.runs.map((run, index) => [run.id, index]));
  const newest = new Map<string, { at: number; status: Status; retry: boolean }>();
  for (const r of result.merge.results) {
    const at = order.get(r.runId);
    if (at === undefined) continue;
    const seen = newest.get(r.testId);
    if (seen === undefined || at > seen.at) {
      newest.set(r.testId, { at, status: r.status, retry: r.passedOnRetry });
    }
  }
  return result.stats.map((stat, index) => {
    const test = tests.get(stat.testId);
    const name = test?.name ?? stat.testId;
    const suite = test?.suite ?? "";
    const file = test?.file ?? "";
    const last = newest.get(stat.testId);
    return {
      rank: index + 1,
      testId: stat.testId,
      name,
      suite,
      file,
      verdict: stat.verdict,
      score: stat.score,
      runs: stat.runs,
      fails: stat.fails,
      flips: stat.flips,
      retriesPassed: stat.retriesPassed,
      ...(last === undefined ? {} : { last: last.status }),
      lastOnRetry: last?.retry === true && last.status === "passed",
      haystack: `${name}\n${suite}\n${file}`.toLowerCase(),
    };
  });
}

export interface Filters {
  verdicts: ReadonlySet<Verdict>;
  query: string;
  /** "" = every suite. */
  suite: string;
}

export const defaultFilters = (): Filters => ({
  verdicts: new Set(FLAKY_VERDICTS),
  query: "",
  suite: "",
});

export function isDefaultFilters(filters: Filters): boolean {
  return (
    filters.query.trim() === "" &&
    filters.suite === "" &&
    filters.verdicts.size === FLAKY_VERDICTS.length &&
    FLAKY_VERDICTS.every((v) => filters.verdicts.has(v))
  );
}

export function filterRows(rows: readonly FlakyRow[], filters: Filters): FlakyRow[] {
  const query = filters.query.trim().toLowerCase();
  return rows.filter(
    (row) =>
      filters.verdicts.has(row.verdict) &&
      (filters.suite === "" || row.suite === filters.suite) &&
      (query === "" || row.haystack.includes(query)),
  );
}

export function countByVerdict(rows: readonly FlakyRow[]): Record<Verdict, number> {
  const counts = Object.fromEntries(ALL_VERDICTS.map((v) => [v, 0])) as Record<Verdict, number>;
  for (const row of rows) counts[row.verdict] += 1;
  return counts;
}

const collator = new Intl.Collator(undefined, { numeric: false });

/** Distinct non-empty suites, sorted. */
export function suitesOf(rows: readonly FlakyRow[]): string[] {
  return [...new Set(rows.map((row) => row.suite).filter((suite) => suite !== ""))].sort((a, b) =>
    collator.compare(a, b),
  );
}

export type SortKey = "score" | "fails" | "flips" | "name";
export type SortDir = "asc" | "desc";
/** `undefined` keeps the core order. */
export interface Sort {
  key: SortKey;
  dir: SortDir;
}

/** First click on a column: numbers high first, names A to Z. */
export const firstDirection = (key: SortKey): SortDir => (key === "name" ? "asc" : "desc");

/** Click cycle per column: first direction, the other direction, back to the core order. */
export function nextSort(current: Sort | undefined, key: SortKey): Sort | undefined {
  if (current?.key !== key) return { key, dir: firstDirection(key) };
  if (current.dir === firstDirection(key))
    return { key, dir: current.dir === "asc" ? "desc" : "asc" };
  return undefined;
}

/** Stable: ties keep the core order (rank). Never changes the input. */
export function sortRows(rows: readonly FlakyRow[], sort: Sort | undefined): FlakyRow[] {
  if (sort === undefined) return [...rows];
  const sign = sort.dir === "asc" ? 1 : -1;
  const { key } = sort;
  const compare =
    key === "name"
      ? (a: FlakyRow, b: FlakyRow) => collator.compare(a.name, b.name)
      : (a: FlakyRow, b: FlakyRow) => a[key] - b[key];
  return [...rows].sort((a, b) => sign * compare(a, b) || a.rank - b.rank);
}

export interface Page<T> {
  items: T[];
  /** 1-based, clamped into range. */
  page: number;
  pages: number;
  total: number;
  /** 1-based position of the first and last item shown (0 when empty). */
  from: number;
  to: number;
}

export function paginate<T>(items: readonly T[], page: number, size: number): Page<T> {
  const safeSize = Math.max(1, Math.floor(size));
  const pages = Math.max(1, Math.ceil(items.length / safeSize));
  const current = Math.min(Math.max(1, Math.floor(page) || 1), pages);
  const start = (current - 1) * safeSize;
  const shown = items.slice(start, start + safeSize);
  return {
    items: shown,
    page: current,
    pages,
    total: items.length,
    from: shown.length === 0 ? 0 : start + 1,
    to: start + shown.length,
  };
}

/** Cuts untrusted text for display. */
export function clip(text: string, max = MAX_SHOWN): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}

export interface RunsSummary {
  runs: number;
  /** `YYYY-MM-DD` (UTC) of the oldest and newest run that has a date. */
  from?: string;
  to?: string;
  withCommit: number;
}

export function summarizeRuns(runs: readonly Run[]): RunsSummary {
  const days = runs
    .map((run) => (run.startedAt === undefined ? Number.NaN : Date.parse(run.startedAt)))
    .filter((time) => Number.isFinite(time))
    .sort((a, b) => a - b);
  const day = (time: number) => new Date(time).toISOString().slice(0, 10);
  const first = days[0];
  const last = days[days.length - 1];
  return {
    runs: runs.length,
    ...(first === undefined || last === undefined ? {} : { from: day(first), to: day(last) }),
    withCommit: runs.filter((run) => run.commit !== undefined).length,
  };
}

export function dateRangeText(summary: RunsSummary): string {
  if (summary.from === undefined || summary.to === undefined) return "dates unknown";
  return summary.from === summary.to ? summary.from : `${summary.from} to ${summary.to}`;
}

/** Honest commit wording (FR-4): "commit unknown" unless a run really has one. */
export function commitText(summary: RunsSummary): string {
  if (summary.withCommit === 0) return "commit unknown";
  if (summary.withCommit === summary.runs) return "commit known for every run";
  return `commit known for ${summary.withCommit} of ${summary.runs} runs`;
}
