import type { DurationRow, MergeResult, TestStats } from "../model/types";
import { median, variation } from "../score/stats";

export const DEFAULT_LIMIT = 20;
/** A CV from fewer durations than this is noise (FR-5 uses 3 runs for a verdict too). */
export const DEFAULT_MIN_SAMPLES = 3;
/**
 * Below this median a test is too fast to rank by CV: 1 ms vs 3 ms is a CV of 0.5 but only timer
 * jitter, and many producers round `time` to whole milliseconds or worse.
 */
export const DEFAULT_MIN_MEDIAN_MS = 100;

export interface ListOptions {
  limit?: number;
  /** Keep only tests of this suite (TestCase.suite, an exact match). */
  suite?: string;
}

export interface VariableOptions extends ListOptions {
  minSamples?: number;
  minMedianMs?: number;
}

/**
 * One row per test that has at least one duration. `series` has one slot per run, in run order,
 * `null` where the test has no result, was skipped or has no duration. Uses `Result.durationMs`
 * (for merged retries that is the final attempt's time, as the producer reports it).
 * Pass `stats` to reuse the median and CV already computed by `scoreTests`.
 */
export function durationStats(merge: MergeResult, stats: TestStats[] = []): DurationRow[] {
  const slotOf = new Map(merge.runs.map((run, i) => [run.id, i]));
  const statsById = new Map(stats.map((s) => [s.testId, s]));
  const seriesById = new Map<string, (number | null)[]>();
  for (const result of merge.results) {
    const slot = slotOf.get(result.runId);
    if (slot === undefined || result.status === "skipped" || result.durationMs === undefined) {
      continue;
    }
    let series = seriesById.get(result.testId);
    if (series === undefined) {
      series = merge.runs.map(() => null);
      seriesById.set(result.testId, series);
    }
    series[slot] = result.durationMs;
  }
  const rows: DurationRow[] = [];
  for (const test of merge.tests) {
    const series = seriesById.get(test.id);
    if (series === undefined) continue;
    const durations = series.filter((d): d is number => d !== null);
    const known = statsById.get(test.id);
    const cv = known === undefined ? variation(durations) : known.cv;
    rows.push({
      testId: test.id,
      suite: test.suite,
      name: test.name,
      medianMs: known?.medianMs ?? median(durations),
      ...(cv === undefined ? {} : { cv }),
      samples: durations.length,
      series,
    });
  }
  return rows;
}

const byId = (a: DurationRow, b: DurationRow) => (a.testId < b.testId ? -1 : 1);

function inSuite(rows: DurationRow[], suite: string | undefined): DurationRow[] {
  return suite === undefined ? [...rows] : rows.filter((r) => r.suite === suite);
}

/** Slowest first by median, ties by id. */
export function slowestTests(rows: DurationRow[], options: ListOptions = {}): DurationRow[] {
  return inSuite(rows, options.suite)
    .sort((a, b) => b.medianMs - a.medianMs || byId(a, b))
    .slice(0, options.limit ?? DEFAULT_LIMIT);
}

/** Most variable first by CV, ties by id. Skips tests with too few samples or a tiny median. */
export function mostVariableTests(
  rows: DurationRow[],
  options: VariableOptions = {},
): DurationRow[] {
  const minSamples = options.minSamples ?? DEFAULT_MIN_SAMPLES;
  const minMedianMs = options.minMedianMs ?? DEFAULT_MIN_MEDIAN_MS;
  return inSuite(rows, options.suite)
    .filter((r) => r.cv !== undefined && r.samples >= minSamples && r.medianMs >= minMedianMs)
    .sort((a, b) => (b.cv as number) - (a.cv as number) || byId(a, b))
    .slice(0, options.limit ?? DEFAULT_LIMIT);
}

/** Distinct non-empty suites, sorted, for the filter. */
export function suites(rows: DurationRow[]): string[] {
  return [...new Set(rows.map((r) => r.suite).filter((s) => s !== ""))].sort();
}
