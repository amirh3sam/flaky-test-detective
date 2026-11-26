"use client";
import Link from "next/link";
import { memo, useId, useMemo, useState } from "react";
import { type AnalysisResult, type DurationRow, formatDuration, suites } from "@/lib/core";
import { clip } from "@/lib/flaky-table";
import {
  buildSparkline,
  cvLabel,
  DEFAULT_LIST_SIZE,
  DEFAULT_MIN_MEDIAN_MS,
  DEFAULT_MIN_SAMPLES,
  formatCv,
  LIST_SIZES,
  MAX_DOTS,
  slowLists,
  sparklineLabel,
} from "@/lib/slow-view";
import { detailLink } from "@/lib/test-detail";

const control =
  "min-h-11 rounded-md border border-line-strong bg-surface px-3 text-sm placeholder:text-muted";
const label = "text-xs font-medium uppercase tracking-wide text-muted";
const format = (n: number) => n.toLocaleString("en-US");

/** Plain SVG, no chart library and no style attributes. Gaps are real gaps, not zeros. */
export const Sparkline = memo(function Sparkline({
  series,
}: {
  series: readonly (number | null)[];
}) {
  const spark = useMemo(() => buildSparkline(series), [series]);
  const text = useMemo(() => sparklineLabel(series), [series]);
  const dots = series.length <= MAX_DOTS;
  return (
    <svg
      role="img"
      aria-label={text}
      viewBox={`0 0 ${spark.width} ${spark.height}`}
      width={spark.width}
      height={spark.height}
      className="block shrink-0 text-accent"
      data-runs={series.length}
      data-testid="sparkline"
    >
      <title>{text}</title>
      <line
        x1={spark.left}
        x2={spark.right}
        y1={spark.baseline}
        y2={spark.baseline}
        className="stroke-line"
        strokeWidth="1"
      />
      {spark.lines.map((d) => (
        <path
          key={d}
          d={d}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      ))}
      {dots &&
        spark.points.map((p, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: points have no id; the list never reorders
          <circle key={index} cx={p.x} cy={p.y} r="2" fill="currentColor" />
        ))}
    </svg>
  );
});

function DurationTable({
  rows,
  name,
  testId,
}: {
  rows: DurationRow[];
  name: string;
  testId: string;
}) {
  return (
    <section
      aria-label={`${name}, table scrolls sideways on small screens`}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be keyboard reachable
      tabIndex={0}
      className="relative overflow-x-auto rounded-xl border border-line bg-surface"
    >
      <table className="w-full min-w-[44rem] border-collapse text-sm" data-testid={testId}>
        <caption className="sr-only">{name}</caption>
        <thead className="border-b border-line-strong bg-sunken text-xs uppercase tracking-wide text-muted">
          <tr>
            <th scope="col" className="px-2 py-2 text-right font-medium">
              <span aria-hidden="true">#</span>
              <span className="sr-only">Rank</span>
            </th>
            <th scope="col" className="px-2 py-2 text-left font-medium">
              Test
            </th>
            <th scope="col" className="whitespace-nowrap px-2 py-2 text-right font-medium">
              Median
            </th>
            <th scope="col" className="whitespace-nowrap px-2 py-2 text-left font-medium">
              Variation (CV)
            </th>
            <th scope="col" className="whitespace-nowrap px-2 py-2 text-right font-medium">
              Samples
            </th>
            <th scope="col" className="whitespace-nowrap px-2 py-2 text-left font-medium">
              Per run
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((row, index) => (
            <tr key={row.testId} className="align-middle">
              <td className="px-2 py-2 text-right font-mono tabular-nums text-muted">
                {index + 1}
              </td>
              <th scope="row" className="w-full min-w-64 max-w-0 px-2 py-2 text-left font-normal">
                <Link
                  href={detailLink(row.testId, "slow")}
                  data-test-link={row.testId}
                  prefetch={false}
                  className="break-words font-mono text-sm font-medium text-accent underline underline-offset-2"
                >
                  {clip(row.name)}
                </Link>
                {row.suite !== "" && (
                  <span className="block break-all font-mono text-xs text-muted">
                    {clip(row.suite)}
                  </span>
                )}
              </th>
              <td className="whitespace-nowrap px-2 py-2 text-right font-mono tabular-nums">
                {formatDuration(row.medianMs)}
              </td>
              <td className="whitespace-nowrap px-2 py-2">
                <span className="font-mono tabular-nums">{formatCv(row.cv)}</span>{" "}
                <span className="text-xs text-muted">{cvLabel(row.cv)}</span>
              </td>
              <td className="px-2 py-2 text-right font-mono tabular-nums">{row.samples}</td>
              <td className="px-2 py-2">
                <Sparkline series={row.series} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function SlowTab({ result }: { result: AnalysisResult }) {
  const [chosen, setSuite] = useState("");
  const [limit, setLimit] = useState<number>(DEFAULT_LIST_SIZE);
  const suiteId = useId();
  const limitId = useId();
  const slowId = useId();
  const variableId = useId();

  const suiteNames = useMemo(() => suites(result.durations), [result.durations]);
  // A chosen suite that is not in the data (new runs, deleted data) falls back to all suites.
  const suite = suiteNames.includes(chosen) ? chosen : "";

  const lists = useMemo(
    () => slowLists(result.durations, suite, limit),
    [result.durations, suite, limit],
  );

  if (result.durations.length === 0) {
    return (
      <p
        className="rounded-xl border border-line bg-surface p-4 text-sm font-medium"
        data-testid="slow-empty"
      >
        No test durations in these runs. The reports have no time for their tests.
      </p>
    );
  }

  return (
    <div className="space-y-6" data-testid="slow-tab">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <div className="flex min-w-40 max-w-full flex-col gap-1">
          <label htmlFor={suiteId} className={label}>
            Suite
          </label>
          <select
            id={suiteId}
            value={suite}
            onChange={(event) => setSuite(event.target.value)}
            className={`${control} max-w-md font-mono`}
          >
            <option value="">All suites ({format(lists.suites.length)})</option>
            {lists.suites.map((name) => (
              <option key={name} value={name}>
                {clip(name, 80)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={limitId} className={label}>
            Show
          </label>
          <select
            id={limitId}
            value={limit}
            onChange={(event) => setLimit(Number(event.target.value))}
            className={control}
          >
            {LIST_SIZES.map((size) => (
              <option key={size} value={size}>
                Top {size}
              </option>
            ))}
          </select>
        </div>
        {suite !== "" && (
          <button
            type="button"
            className="min-h-11 rounded-md border border-line-strong bg-surface px-4 text-sm font-medium hover:bg-sunken"
            onClick={() => setSuite("")}
          >
            Reset filters
          </button>
        )}
      </div>

      <section aria-labelledby={slowId} className="space-y-2">
        <h3 id={slowId} className="text-base font-semibold">
          Slowest tests (median)
        </h3>
        <p className="text-sm text-muted">
          Median time over the runs that have a duration, longest first.
        </p>
        {lists.slowest.length === 0 ? (
          <p
            className="rounded-xl border border-line bg-surface p-4 text-sm"
            data-testid="slow-none"
          >
            No tests with a duration in this suite.
          </p>
        ) : (
          <DurationTable
            rows={lists.slowest}
            name="Slowest tests by median"
            testId="slowest-table"
          />
        )}
      </section>

      <section aria-labelledby={variableId} className="space-y-2">
        <h3 id={variableId} className="text-base font-semibold">
          Most variable tests (CV)
        </h3>
        <p className="text-sm text-muted" data-testid="variable-note">
          CV is the standard deviation divided by the mean: under 0.2 reads as steady, 0.2 to 0.5 as
          variable, 0.5 and up as very variable. Tests under {DEFAULT_MIN_MEDIAN_MS} ms or with
          fewer than {DEFAULT_MIN_SAMPLES} runs are left out, because their timings are mostly
          noise.
        </p>
        {lists.variable.length === 0 ? (
          <p
            className="rounded-xl border border-line bg-surface p-4 text-sm"
            data-testid="variable-none"
          >
            No test qualifies{suite === "" ? "" : " in this suite"}: it needs at least{" "}
            {DEFAULT_MIN_SAMPLES} timed runs and a median of {DEFAULT_MIN_MEDIAN_MS} ms or more.
          </p>
        ) : (
          <DurationTable
            rows={lists.variable}
            name="Most variable tests by coefficient of variation"
            testId="variable-table"
          />
        )}
      </section>
    </div>
  );
}
