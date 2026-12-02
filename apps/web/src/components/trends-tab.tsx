"use client";
import Link from "next/link";
import { useMemo } from "react";
import { type AnalysisResult, trendSeries } from "@/lib/core";
import {
  CROWDED_RUNS,
  countText,
  dateOf,
  MIN_USEFUL_RUNS,
  niceAxis,
  PERCENT_AXIS,
  passRates,
  percentText,
  runWord,
} from "@/lib/trend-view";
import { type ChartSeries, type TableColumn, TrendChart } from "./trend-chart";

const percent100 = (n: number) => percentText(n / 100);

const PASS_COLUMNS: TableColumn[] = [
  { header: "Tests run", cell: (p) => countText(p.tests) },
  { header: "Failed", cell: (p) => countText(p.failed) },
  { header: "Pass rate", cell: (p) => (p.passRate === undefined ? "-" : percentText(p.passRate)) },
];
const FLIP_COLUMNS: TableColumn[] = [
  { header: "Flips", cell: (p) => countText(p.flips) },
  { header: "Retry-passes", cell: (p) => countText(p.retryPasses) },
];
const FLAKY_COLUMNS: TableColumn[] = [
  { header: "Flaky so far", cell: (p) => countText(p.flakySoFar) },
];

export function TrendsTab({ result }: { result: AnalysisResult }) {
  const points = useMemo(() => trendSeries(result.merge), [result.merge]);

  const passSeries = useMemo<ChartSeries[]>(
    () => [{ name: "Pass rate", values: passRates(points), format: percent100, tone: "accent" }],
    [points],
  );
  const flipSeries = useMemo<ChartSeries[]>(
    () => [
      { name: "Flips", values: points.map((p) => p.flips), format: countText, tone: "warn" },
      {
        name: "Retry-passes",
        values: points.map((p) => p.retryPasses),
        format: countText,
        tone: "accent",
        hollow: true,
      },
    ],
    [points],
  );
  const flakySeries = useMemo<ChartSeries[]>(
    () => [
      {
        name: "Flaky so far",
        values: points.map((p) => p.flakySoFar),
        format: countText,
        tone: "danger",
      },
    ],
    [points],
  );
  const flipAxis = useMemo(
    () => niceAxis(points.reduce((top, p) => Math.max(top, p.flips, p.retryPasses), 0)),
    [points],
  );
  const flakyAxis = useMemo(
    () => niceAxis(points.reduce((top, p) => Math.max(top, p.flakySoFar), 0)),
    [points],
  );

  if (points.length < 2) {
    return (
      <section className="rounded-xl border border-line bg-surface p-5" data-testid="trends-empty">
        <h3 className="text-lg font-semibold">Trends need at least 2 runs</h3>
        <p className="mt-1 max-w-prose text-sm">
          This project has {runWord(points.length)}. A trend is a change from one run to the next,
          so add reports from more CI runs (3 or more is better) on the start page.
        </p>
        <p className="mt-4">
          <Link
            href="/"
            className="inline-flex min-h-11 items-center rounded-md bg-accent px-4 text-sm font-semibold text-accent-ink hover:opacity-90"
          >
            Go to the start page
          </Link>
        </p>
      </section>
    );
  }

  const dates = points.flatMap((p) => dateOf(p.startedAt) ?? []);
  return (
    <div className="space-y-5" data-testid="trends-tab" data-runs={points.length}>
      <p className="max-w-prose text-sm text-muted" data-testid="trends-intro">
        How the project changed from run to run, oldest run on the left
        {dates.length > 0 ? ` (${dates[0]} to ${dates[dates.length - 1]})` : ""}. Runs are in the
        same order as on the Runs tab: by start time, then by name.
      </p>
      {points.length < MIN_USEFUL_RUNS && (
        <p
          className="rounded-lg border border-line-strong bg-warn-soft px-4 py-3 text-sm"
          data-testid="trends-few"
        >
          Only {runWord(points.length)}. A test needs 3 runs before a flip counts as flaky, so
          “flaky so far” stays low and the other charts are only a first look. Add more runs for a
          real trend.
        </p>
      )}
      {points.length > CROWDED_RUNS && (
        <p className="text-sm text-muted" data-testid="trends-crowded">
          {runWord(points.length)} are drawn, so the bars overlap. “Show data” lists every run.
        </p>
      )}
      <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
        <TrendChart
          id="pass-rate"
          title="Pass rate per run"
          note="The share of tests that passed in each run, from 0% to 100%. One low run is usually an outage or a broken build. Skipped tests are left out."
          points={points}
          series={passSeries}
          axis={PERCENT_AXIS}
          kind="line"
          tickFormat={(n) => `${n}%`}
          columns={PASS_COLUMNS}
        />
        <TrendChart
          id="flips"
          title="Flips and retry-passes per run"
          note="Flips: tests whose result changed since their own previous run. A failure that fixes itself counts twice, once going in and once coming out. Retry-passes: tests that failed first and passed on retry in that run. Low and steady is good."
          points={points}
          series={flipSeries}
          axis={flipAxis}
          kind="bars"
          tickFormat={countText}
          columns={FLIP_COLUMNS}
        />
        <TrendChart
          id="flaky-so-far"
          title="Flaky tests so far"
          note="How many tests would be flagged flaky if you looked only at the runs up to that point, with the same rules as the Flaky tab. It never falls, because a flagged test stays flagged. A steep step means new flakiness (or one bad run); a flat line means nothing new."
          points={points}
          series={flakySeries}
          axis={flakyAxis}
          kind="step"
          tickFormat={countText}
          columns={FLAKY_COLUMNS}
        />
      </div>
      <p className="max-w-prose text-sm text-muted" data-testid="trends-caveat">
        Honest limits: with fewer than 3 runs almost nothing can be judged, and the first runs of
        “flaky so far” read low because a test needs history before it can count. Tests that fail in
        every run lower the pass rate but are not flips: they are broken, not flaky.
      </p>
    </div>
  );
}
