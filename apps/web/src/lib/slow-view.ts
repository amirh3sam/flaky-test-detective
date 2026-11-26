import {
  DEFAULT_MIN_MEDIAN_MS,
  DEFAULT_MIN_SAMPLES,
  type DurationRow,
  formatDuration,
  mostVariableTests,
  slowestTests,
  suites,
} from "./core";

export const LIST_SIZES = [20, 50] as const;
export const DEFAULT_LIST_SIZE = 20;
export { DEFAULT_MIN_MEDIAN_MS, DEFAULT_MIN_SAMPLES };

/** Plain-words reading of the coefficient of variation (standard deviation / mean). */
export const CV_STEADY = 0.2;
export const CV_VARIABLE = 0.5;

export function cvLabel(cv: number | undefined): string {
  if (cv === undefined || !Number.isFinite(cv)) return "not enough data";
  if (cv < CV_STEADY) return "steady";
  if (cv < CV_VARIABLE) return "variable";
  return "very variable";
}

export const formatCv = (cv: number | undefined): string =>
  cv === undefined || !Number.isFinite(cv) ? "-" : cv.toFixed(2);

export interface SeriesSummary {
  /** Runs that have a usable duration. */
  samples: number;
  /** Runs without one (test missing, skipped or no time). */
  missing: number;
  min?: number;
  median?: number;
  max?: number;
}

export function summarizeSeries(series: readonly (number | null)[]): SeriesSummary {
  const values = series.filter((v): v is number => v !== null).sort((a, b) => a - b);
  const result: SeriesSummary = { samples: values.length, missing: series.length - values.length };
  if (values.length === 0) return result;
  const mid = Math.floor(values.length / 2);
  return {
    ...result,
    min: values[0] as number,
    max: values[values.length - 1] as number,
    median:
      values.length % 2 === 1
        ? (values[mid] as number)
        : ((values[mid - 1] as number) + (values[mid] as number)) / 2,
  };
}

/** Spoken summary for `aria-label` and `<title>`. */
export function sparklineLabel(series: readonly (number | null)[]): string {
  const s = summarizeSeries(series);
  if (series.length === 0) return "No runs";
  if (s.samples === 0 || s.min === undefined || s.median === undefined || s.max === undefined) {
    return `No durations in ${series.length} runs`;
  }
  const missing = s.missing > 0 ? `, ${s.missing} without a time` : "";
  return `Duration over ${series.length} runs: min ${formatDuration(s.min)}, median ${formatDuration(s.median)}, max ${formatDuration(s.max)}${missing}`;
}

export interface Sparkline {
  width: number;
  height: number;
  /** y of the baseline (the zero line). */
  baseline: number;
  /** x of its two ends. */
  left: number;
  right: number;
  /** One path per stretch of two or more neighbouring runs; a missing run breaks the line. */
  lines: string[];
  /** Every run with a duration. Always set, also for single points between gaps. */
  points: { x: number; y: number }[];
}

/** Dots are drawn only up to this many runs; longer series show the line alone. */
export const MAX_DOTS = 30;

const round = (n: number) => Math.round(n * 10) / 10;

/**
 * Pure geometry for a sparkline. The y axis runs from 0 to the largest duration, so a steady test
 * is a flat line and a spiky one is not exaggerated. `null` values are gaps, not zeros.
 */
export function buildSparkline(
  series: readonly (number | null)[],
  width = 120,
  height = 28,
  pad = 3,
): Sparkline {
  const values = series.filter((v): v is number => v !== null);
  const max = values.reduce((biggest, v) => Math.max(biggest, v), 0);
  const usableW = width - 2 * pad;
  const usableH = height - 2 * pad;
  const x = (i: number) =>
    series.length <= 1 ? width / 2 : pad + (i * usableW) / (series.length - 1);
  const y = (v: number) => (max === 0 ? height - pad : height - pad - (v / max) * usableH);

  const points: { x: number; y: number }[] = [];
  const lines: string[] = [];
  let run: { x: number; y: number }[] = [];
  const flush = () => {
    if (run.length >= 2) {
      lines.push(run.map((p, i) => `${i === 0 ? "M" : "L"}${p.x} ${p.y}`).join(" "));
    }
    run = [];
  };
  series.forEach((value, i) => {
    if (value === null) {
      flush();
      return;
    }
    const point = { x: round(x(i)), y: round(y(value)) };
    points.push(point);
    run.push(point);
  });
  flush();
  return { width, height, baseline: height - pad, left: pad, right: width - pad, lines, points };
}

export interface SlowLists {
  suites: string[];
  slowest: DurationRow[];
  variable: DurationRow[];
}

/** Both lists for one suite filter (`""` = every suite), from core's own list functions. */
export function slowLists(rows: DurationRow[], suite: string, limit: number): SlowLists {
  const options = { limit, ...(suite === "" ? {} : { suite }) };
  return {
    suites: suites(rows),
    slowest: slowestTests(rows, options),
    variable: mostVariableTests(rows, options),
  };
}
