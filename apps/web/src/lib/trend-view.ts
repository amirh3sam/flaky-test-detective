import type { TrendPoint } from "./core";

/** Chart box in SVG units. The three charts sit in a grid of about this width, so text keeps its size. */
export const CHART_W = 360;
export const CHART_H = 200;
export const PAD = { left: 42, right: 12, top: 12, bottom: 40 } as const;
const INNER_W = CHART_W - PAD.left - PAD.right;
const INNER_H = CHART_H - PAD.top - PAD.bottom;

/** Dots on a line are drawn up to this many runs; longer series show the line alone. */
export const MAX_DOTS = 30;
/** Above this many runs the bars overlap; the page says so and points to the data table. */
export const CROWDED_RUNS = 120;
/** Under this many runs the charts are drawn but cannot say much. */
export const MIN_USEFUL_RUNS = 3;

const round = (n: number) => Math.round(n * 10) / 10;

export interface Axis {
  /** Largest value on the y axis (the top gridline). */
  top: number;
  ticks: number[];
}

/** A y axis for counts: 0 up to a round number at or above `max`, whole-number gridlines, at most 5 (1, 2, 5 steps). */
export function niceAxis(max: number): Axis {
  const safe = Number.isFinite(max) && max > 0 ? max : 1;
  // Counts only: gridlines sit on whole numbers.
  const magnitude = Math.max(1, 10 ** Math.floor(Math.log10(safe / 4)));
  const step =
    [1, 2, 5, 10].map((m) => m * magnitude).find((s) => Math.ceil(safe / s) <= 4) ?? magnitude * 10;
  const top = Math.max(1, Math.ceil(safe / step) * step);
  const ticks: number[] = [];
  for (let value = 0; value <= top + step / 1000; value += step)
    ticks.push(round(value * 1000) / 1000);
  return { top, ticks };
}

/** 0 to 100 with gridlines at 0, 50 and 100. */
export const PERCENT_AXIS: Axis = { top: 100, ticks: [0, 50, 100] };

export const xAt = (index: number, count: number): number =>
  count <= 1 ? PAD.left + INNER_W / 2 : PAD.left + (index * INNER_W) / (count - 1);
export const yAt = (value: number, axis: Axis): number =>
  PAD.top + INNER_H * (1 - Math.min(Math.max(value, 0), axis.top) / axis.top);
export const baselineY = PAD.top + INNER_H;
export const plotLeft = PAD.left;
export const plotRight = CHART_W - PAD.right;

export interface Dot {
  x: number;
  y: number;
  /** A value with no neighbour on either side: no line reaches it, so it always gets a dot. */
  lone: boolean;
}

/** A missing value (`null`) breaks the line; it is a gap, never a zero. */
export function buildLine(
  values: readonly (number | null)[],
  axis: Axis,
  step = false,
): { paths: string[]; dots: Dot[] } {
  const dots: Dot[] = [];
  const paths: string[] = [];
  let run: Dot[] = [];
  const flush = () => {
    if (run.length === 1) (run[0] as Dot).lone = true;
    if (run.length >= 2) {
      paths.push(
        run
          // A step holds the old value until the next run, then jumps.
          .map((p, i) => (i === 0 ? `M${p.x} ${p.y}` : step ? `H${p.x} V${p.y}` : `L${p.x} ${p.y}`))
          .join(" "),
      );
    }
    run = [];
  };
  values.forEach((value, i) => {
    if (value === null) {
      flush();
      return;
    }
    const dot = { x: round(xAt(i, values.length)), y: round(yAt(value, axis)), lone: false };
    dots.push(dot);
    run.push(dot);
  });
  flush();
  return { paths, dots };
}

export interface Bar {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Which series (0-based) the bar belongs to. */
  series: number;
  run: number;
}

/** Grouped bars: one slot per run, one bar per series inside it. Zero draws nothing; any other value is at least 1.5 tall. */
export function buildBars(series: readonly (readonly number[])[], axis: Axis): Bar[] {
  const count = series[0]?.length ?? 0;
  if (count === 0) return [];
  const band = INNER_W / count;
  const group = band * 0.8;
  const width = group / series.length;
  const bars: Bar[] = [];
  for (let run = 0; run < count; run++) {
    series.forEach((values, s) => {
      const value = values[run] ?? 0;
      if (value <= 0) return;
      const height = Math.max(1.5, baselineY - yAt(value, axis));
      bars.push({
        x: round(PAD.left + run * band + band * 0.1 + s * width),
        y: round(baselineY - height),
        width: round(Math.max(0.5, width)),
        height: round(height),
        series: s,
        run,
      });
    });
  }
  return bars;
}

/** `2026-11-02` from an ISO time, or undefined (UTC, like the run line above the tabs). */
export function dateOf(startedAt: string | undefined): string | undefined {
  if (startedAt === undefined) return undefined;
  const time = Date.parse(startedAt);
  return Number.isFinite(time) ? new Date(time).toISOString().slice(0, 10) : undefined;
}

/** Run labels are untrusted and can be long: cut for the axis, the table shows them in full. */
export function axisLabel(label: string, max = 14): string {
  const text = label.replace(/\s+/g, " ").trim();
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/** 66.666 -> "66.7%", 100 -> "100%". Takes a share from 0 to 1. */
export function percentText(share: number): string {
  const value = Math.round(share * 1000) / 10;
  return `${value.toLocaleString("en-US", { maximumFractionDigits: 1 })}%`;
}

export const countText = (n: number): string => n.toLocaleString("en-US");

export interface SeriesFacts {
  first: number;
  last: number;
  min: number;
  max: number;
  /** How many runs have a value. */
  known: number;
}

export function seriesFacts(values: readonly (number | null)[]): SeriesFacts | undefined {
  const known = values.filter((v): v is number => v !== null);
  const first = known[0];
  const last = known[known.length - 1];
  if (first === undefined || last === undefined) return undefined;
  return {
    first,
    last,
    min: Math.min(...known),
    max: Math.max(...known),
    known: known.length,
  };
}

/** "first 96.2%, last 100%, lowest 90%, highest 100%" (or "no data"). Used for the label and the text under the title. */
export function describeSeries(
  values: readonly (number | null)[],
  format: (n: number) => string,
): string {
  const facts = seriesFacts(values);
  if (facts === undefined) return "no data";
  return `first ${format(facts.first)}, last ${format(facts.last)}, lowest ${format(facts.min)}, highest ${format(facts.max)}`;
}

export const passRates = (points: readonly TrendPoint[]): (number | null)[] =>
  points.map((p) => (p.passRate === undefined ? null : p.passRate * 100));

export function runWord(count: number): string {
  return `${countText(count)} ${count === 1 ? "run" : "runs"}`;
}

export interface LabeledSeries {
  name: string;
  values: readonly (number | null)[];
  format: (n: number) => string;
}

/** Spoken summary: the title, the run count, then first, last, lowest and highest of each series. */
export function chartLabel(title: string, runs: number, series: readonly LabeledSeries[]): string {
  const parts = series.map(
    (s) => `${series.length > 1 ? `${s.name}: ` : ""}${describeSeries(s.values, s.format)}`,
  );
  return `${title}, ${runWord(runs)}. ${parts.join(". ")}.`;
}
