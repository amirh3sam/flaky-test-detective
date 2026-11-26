import {
  type AnalysisResult,
  DEFAULT_QUARANTINE_VERDICTS,
  markdownReport,
  quarantineList,
  type Run,
  type Verdict,
} from "./core";

export const TOP_N_OPTIONS = [10, 20, 50] as const;
export const DEFAULT_TOP_N = 10;
export const MAX_TITLE = 100;

export type ExportKind = "report" | "quarantine-text" | "quarantine-json";

const EXTENSION: Record<ExportKind, string> = {
  report: "md",
  "quarantine-text": "txt",
  "quarantine-json": "json",
};
const STEM: Record<ExportKind, string> = {
  report: "flaky-report",
  "quarantine-text": "flaky-quarantine",
  "quarantine-json": "flaky-quarantine",
};
export const MIME: Record<ExportKind, string> = {
  report: "text/markdown;charset=utf-8",
  "quarantine-text": "text/plain;charset=utf-8",
  "quarantine-json": "application/json;charset=utf-8",
};

const pad = (n: number) => String(n).padStart(2, "0");

/** Calendar date in UTC of the newest run that has a valid `startedAt`; else today (local) from `now`. */
export function fileDate(runs: readonly Pick<Run, "startedAt">[], now: Date): string {
  let newest = Number.NEGATIVE_INFINITY;
  for (const run of runs) {
    const time = run.startedAt === undefined ? Number.NaN : Date.parse(run.startedAt);
    if (Number.isFinite(time) && time > newest) newest = time;
  }
  if (Number.isFinite(newest)) {
    // toISOString throws above year 275760 and writes +/- year signs beyond 9999: accept plain dates only.
    try {
      const day = new Date(newest).toISOString().slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(day)) return day;
    } catch {
      // fall through to today
    }
  }
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function exportFilename(
  kind: ExportKind,
  runs: readonly Pick<Run, "startedAt">[],
  now: Date,
): string {
  return `${STEM[kind]}-${fileDate(runs, now)}.${EXTENSION[kind]}`;
}

/** Plain-text title: trimmed, one line, cut to MAX_TITLE. Empty means "use core's default". Core escapes it. */
export function cleanTitle(raw: string): string | undefined {
  const text = [...raw.replace(/\s+/g, " ").trim()].slice(0, MAX_TITLE).join("").trim();
  return text === "" ? undefined : text;
}

export function normalizeTopN(value: number): number {
  return (TOP_N_OPTIONS as readonly number[]).includes(value) ? value : DEFAULT_TOP_N;
}

export interface ReportOptions {
  title: string;
  topN: number;
}

export function buildReport(result: AnalysisResult, options: ReportOptions): string {
  const title = cleanTitle(options.title);
  return markdownReport(
    {
      merge: result.merge,
      stats: result.stats,
      clusters: result.clusters,
      durations: result.durations,
    },
    { topN: normalizeTopN(options.topN), ...(title === undefined ? {} : { title }) },
  );
}

export function quarantineVerdicts(includeFailing: boolean): Verdict[] {
  return includeFailing
    ? [...DEFAULT_QUARANTINE_VERDICTS, "consistently-failing"]
    : [...DEFAULT_QUARANTINE_VERDICTS];
}

export function buildQuarantine(result: AnalysisResult, includeFailing: boolean) {
  return quarantineList(result.stats, {
    verdicts: quarantineVerdicts(includeFailing),
    tests: result.merge.tests,
  });
}

/** How many tests the list holds, for the button labels. */
export function quarantineCount(result: AnalysisResult, includeFailing: boolean): number {
  const verdicts = new Set(quarantineVerdicts(includeFailing));
  return result.stats.filter((s) => verdicts.has(s.verdict)).length;
}

const format = (n: number) => n.toLocaleString("en-US");

export const copiedMessage = (characters: number) =>
  `Copied ${format(characters)} ${characters === 1 ? "character" : "characters"}`;
export const downloadedMessage = (filename: string) => `Downloaded ${filename}`;
