"use client";
import { type ReactNode, useId, useMemo, useState } from "react";
import type { TrendPoint } from "@/lib/core";
import {
  type Axis,
  axisLabel,
  baselineY,
  buildBars,
  buildLine,
  CHART_H,
  CHART_W,
  chartLabel,
  dateOf,
  describeSeries,
  type LabeledSeries,
  MAX_DOTS,
  plotLeft,
  plotRight,
  runWord,
  xAt,
  yAt,
} from "@/lib/trend-view";

export type Tone = "accent" | "warn" | "danger";

export interface ChartSeries extends LabeledSeries {
  tone: Tone;
  /** Bars only: an outline instead of a fill, so two series differ by shape and not only by colour. */
  hollow?: boolean;
}

export interface TableColumn {
  header: string;
  cell: (point: TrendPoint) => string;
}

const TEXT = {
  accent: "text-accent",
  warn: "text-warn",
  danger: "text-danger",
} as const satisfies Record<Tone, string>;
const FILL = {
  accent: "fill-accent",
  warn: "fill-warn",
  danger: "fill-danger",
} as const satisfies Record<Tone, string>;
const STROKE = {
  accent: "stroke-accent",
  warn: "stroke-warn",
  danger: "stroke-danger",
} as const satisfies Record<Tone, string>;

function Swatch({ series }: { series: ChartSeries }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 14 14" width="14" height="14" className="shrink-0">
      <rect
        x="1.5"
        y="1.5"
        width="11"
        height="11"
        strokeWidth="1.5"
        className={
          series.hollow
            ? `fill-surface ${STROKE[series.tone]}`
            : `${FILL[series.tone]} ${STROKE[series.tone]}`
        }
      />
    </svg>
  );
}

function Plot({
  points,
  series,
  axis,
  kind,
  tickFormat,
}: {
  points: readonly TrendPoint[];
  series: readonly ChartSeries[];
  axis: Axis;
  kind: "line" | "step" | "bars";
  tickFormat: (n: number) => string;
}) {
  const count = points.length;
  const first = points[0];
  const last = points[count - 1];
  const geometry = useMemo(() => {
    if (kind === "bars") {
      return {
        bars: buildBars(
          series.map((s) => s.values.map((v) => v ?? 0)),
          axis,
        ),
        lines: [],
      };
    }
    return {
      bars: [],
      lines: series.map((s) => buildLine(s.values, axis, kind === "step")),
    };
  }, [series, axis, kind]);
  const dots = count <= MAX_DOTS;
  const edge = (point: TrendPoint | undefined) => ({
    label: axisLabel(point?.label ?? ""),
    date: dateOf(point?.startedAt),
  });
  const left = edge(first);
  const right = edge(last);

  return (
    <>
      {axis.ticks.map((tick) => {
        const y = yAt(tick, axis);
        return (
          <g key={tick}>
            <line
              x1={plotLeft}
              x2={plotRight}
              y1={y}
              y2={y}
              strokeWidth="1"
              className={tick === 0 ? "stroke-line-strong" : "stroke-line"}
            />
            <text
              x={plotLeft - 6}
              y={y}
              dy="0.32em"
              textAnchor="end"
              fontSize="12"
              className="fill-muted font-mono"
            >
              {tickFormat(tick)}
            </text>
          </g>
        );
      })}
      {geometry.bars.map((bar) => {
        const s = series[bar.series] as ChartSeries;
        return (
          <rect
            key={`${bar.run}-${bar.series}`}
            x={bar.x}
            y={bar.y}
            width={bar.width}
            height={bar.height}
            strokeWidth={s.hollow ? 1.5 : 0}
            className={s.hollow ? `fill-surface ${STROKE[s.tone]}` : FILL[s.tone]}
          />
        );
      })}
      {geometry.lines.map((line, index) => {
        const s = series[index] as ChartSeries;
        return (
          <g key={s.name} className={TEXT[s.tone]}>
            {line.paths.map((d) => (
              <path
                key={d}
                d={d}
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ))}
            {line.dots
              .filter((dot) => dots || dot.lone)
              .map((dot) => (
                <circle key={dot.x} cx={dot.x} cy={dot.y} r="3" fill="currentColor" />
              ))}
          </g>
        );
      })}
      <text
        x={plotLeft}
        y={baselineY + 16}
        textAnchor="start"
        fontSize="12"
        className="fill-ink font-mono"
      >
        {left.label}
      </text>
      <text
        x={plotRight}
        y={baselineY + 16}
        textAnchor="end"
        fontSize="12"
        className="fill-ink font-mono"
      >
        {right.label}
      </text>
      {left.date !== undefined && (
        <text
          x={plotLeft}
          y={baselineY + 31}
          textAnchor="start"
          fontSize="11"
          className="fill-muted font-mono"
        >
          {left.date}
        </text>
      )}
      {right.date !== undefined && (
        <text
          x={plotRight}
          y={baselineY + 31}
          textAnchor="end"
          fontSize="11"
          className="fill-muted font-mono"
        >
          {right.date}
        </text>
      )}
      {/* Hold the x positions so the end labels line up with the first and last run. */}
      <line
        x1={xAt(0, count)}
        x2={xAt(0, count)}
        y1={baselineY}
        y2={baselineY + 4}
        strokeWidth="1"
        className="stroke-line-strong"
      />
      <line
        x1={xAt(count - 1, count)}
        x2={xAt(count - 1, count)}
        y1={baselineY}
        y2={baselineY + 4}
        strokeWidth="1"
        className="stroke-line-strong"
      />
    </>
  );
}

const cell = "px-2 py-1.5";

function DataTable({
  points,
  columns,
  caption,
}: {
  points: readonly TrendPoint[];
  columns: readonly TableColumn[];
  caption: string;
}) {
  const scrollLabel = `${caption}, scrolls when long`;
  return (
    <section
      aria-label={scrollLabel}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be keyboard reachable
      tabIndex={0}
      className="mt-2 max-h-72 overflow-auto rounded-lg border border-line bg-surface"
    >
      <table className="w-full border-collapse text-xs">
        <caption className="sr-only">{caption}</caption>
        <thead className="sticky top-0 bg-sunken text-muted">
          <tr>
            <th scope="col" className={`${cell} text-left font-medium`}>
              Run
            </th>
            <th scope="col" className={`${cell} text-left font-medium`}>
              Date
            </th>
            {columns.map((c) => (
              <th key={c.header} scope="col" className={`${cell} text-right font-medium`}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {points.map((p) => (
            <tr key={p.runId}>
              <th
                scope="row"
                className={`${cell} max-w-0 break-all text-left font-mono font-normal`}
              >
                {p.label}
              </th>
              <td className={`${cell} whitespace-nowrap font-mono tabular-nums`}>
                {dateOf(p.startedAt) ?? <span className="text-muted">unknown</span>}
              </td>
              {columns.map((c) => (
                <td
                  key={c.header}
                  className={`${cell} whitespace-nowrap text-right font-mono tabular-nums`}
                >
                  {c.cell(p)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** One small chart: title, how to read it, plain SVG with a spoken summary, and the same numbers as a table. */
export function TrendChart({
  id,
  title,
  note,
  points,
  series,
  axis,
  kind,
  tickFormat,
  columns,
}: {
  id: string;
  title: string;
  note: ReactNode;
  points: readonly TrendPoint[];
  series: readonly ChartSeries[];
  axis: Axis;
  kind: "line" | "step" | "bars";
  tickFormat: (n: number) => string;
  columns: readonly TableColumn[];
}) {
  const headingId = useId();
  const [open, setOpen] = useState(false);
  const label = useMemo(
    () => chartLabel(title, points.length, series),
    [title, points.length, series],
  );

  return (
    <figure
      aria-labelledby={headingId}
      className="min-w-0 space-y-2 rounded-xl border border-line bg-surface p-4"
      data-testid="trend-chart"
      data-chart={id}
    >
      <figcaption className="space-y-1">
        <h3 id={headingId} className="text-base font-semibold">
          {title}
        </h3>
        <p className="text-sm text-muted">{note}</p>
        {series.length > 1 && (
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm" data-testid="trend-legend">
            {series.map((s) => (
              <li key={s.name} className="inline-flex items-center gap-1.5">
                <Swatch series={s} />
                {s.name}
              </li>
            ))}
          </ul>
        )}
      </figcaption>
      <ul
        aria-hidden="true"
        className="space-y-0.5 font-mono text-xs text-muted"
        data-testid="trend-summary"
      >
        {series.map((s) => (
          <li key={s.name}>
            {series.length > 1 && <span className="text-ink">{s.name}: </span>}
            {describeSeries(s.values, s.format)}
          </li>
        ))}
      </ul>
      <svg
        role="img"
        aria-label={label}
        viewBox={`0 0 ${CHART_W} ${CHART_H}`}
        className="block h-auto w-full"
        data-runs={points.length}
        data-testid="trend-svg"
      >
        <title>{label}</title>
        <Plot points={points} series={series} axis={axis} kind={kind} tickFormat={tickFormat} />
      </svg>
      <details onToggle={(event) => setOpen(event.currentTarget.open)} data-testid="trend-data">
        <summary className="inline-flex min-h-11 cursor-pointer items-center rounded-md px-2 text-sm font-medium text-accent underline underline-offset-2">
          Show data ({runWord(points.length)})
        </summary>
        {open && (
          <DataTable points={points} columns={columns} caption={`${title}, one row per run`} />
        )}
      </details>
    </figure>
  );
}
