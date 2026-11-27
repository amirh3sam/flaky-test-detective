"use client";
import Link from "next/link";
import {
  type KeyboardEvent,
  type MouseEvent,
  memo,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { KIND_LABELS } from "@/lib/clusters-view";
import { type AnalysisResult, formatDuration } from "@/lib/core";
import { clip } from "@/lib/flaky-table";
import { summarizeSeries } from "@/lib/slow-view";
import {
  AXIS_Y,
  attemptsSummary,
  backLink,
  buildTestDetail,
  clusterLink,
  type DetailCluster,
  type DetailFrom,
  type DetailRun,
  firstLine,
  LANE,
  OUTCOME_TEXT,
  OUTCOMES,
  type Outcome,
  type TestDetail,
  timelineLayout,
  timelineSummary,
} from "@/lib/test-detail";
import { KindBadge } from "./clusters-tab";
import { Sparkline } from "./slow-tab";
import { VerdictBadge } from "./verdict-badge";

const BACK_LABEL: Record<DetailFrom, string> = {
  flaky: "Back to Flaky tests",
  clusters: "Back to Clusters",
  slow: "Back to Slow & variable",
};
const link = "font-medium text-accent underline underline-offset-2";
const heading = "text-base font-semibold";
const format = (n: number) => n.toLocaleString("en-US");

const TONE: Record<Outcome, string> = {
  passed: "text-ok",
  "retry-passed": "text-warn",
  failed: "text-danger",
  error: "text-danger",
  skipped: "text-muted",
  "not-run": "text-muted",
};

/**
 * One shape per outcome, centred on 0,0 inside a 16 unit box: filled circle (passed), ringed circle
 * (passed on retry), cross (failed), filled square (error), dash (skipped), thin tick (not run).
 */
function OutcomeShape({ outcome }: { outcome: Outcome }) {
  switch (outcome) {
    case "passed":
      return <circle r="4.8" className="fill-ok" />;
    case "retry-passed":
      return (
        <>
          <circle r="6.4" fill="none" strokeWidth="2" className="stroke-warn" />
          <circle r="2.8" className="fill-ok" />
        </>
      );
    case "failed":
      return (
        <path
          d="M-4.4-4.4 4.4 4.4M4.4-4.4-4.4 4.4"
          fill="none"
          strokeWidth="2.6"
          strokeLinecap="round"
          className="stroke-danger"
        />
      );
    case "error":
      return <rect x="-4.5" y="-4.5" width="9" height="9" rx="1" className="fill-danger" />;
    case "skipped":
      return (
        <path
          d="M-5 0H5"
          fill="none"
          strokeWidth="2.6"
          strokeLinecap="round"
          className="stroke-muted"
        />
      );
    case "not-run":
      return <path d="M0-3V3" fill="none" strokeWidth="1.6" className="stroke-line-strong" />;
  }
}

function OutcomeIcon({ outcome }: { outcome: Outcome }) {
  return (
    <svg aria-hidden="true" viewBox="-8 -8 16 16" className="h-4 w-4 shrink-0">
      <OutcomeShape outcome={outcome} />
    </svg>
  );
}

function OutcomeLabel({ outcome }: { outcome: Outcome }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap ${TONE[outcome]}`}>
      <OutcomeIcon outcome={outcome} />
      {OUTCOME_TEXT[outcome]}
    </span>
  );
}

/** Scrolls to a run's table row and focuses it; the link still works as a plain `#` link without it. */
function jumpTo(event: MouseEvent<Element>, anchor: string) {
  const row = document.getElementById(anchor);
  if (row === null) return;
  event.preventDefault();
  row.scrollIntoView({ block: "center" });
  row.focus({ preventScroll: true });
}

function Timeline({ detail, skipTo }: { detail: TestDetail; skipTo: string }) {
  const { timeline } = detail;
  const svg = useRef<SVGSVGElement>(null);
  // Roving tabindex: one tab stop in the picture, arrows move between markers.
  const [current, setCurrent] = useState(0);
  const markerAt = (i: number) =>
    svg.current?.querySelectorAll<SVGAElement>("a[data-testid=marker]")[i];
  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    const last = timeline.length - 1;
    let target: number | undefined;
    if (event.key === "ArrowRight") target = Math.min(last, current + 1);
    else if (event.key === "ArrowLeft") target = Math.max(0, current - 1);
    else if (event.key === "Home") target = 0;
    else if (event.key === "End") target = last;
    if (target === undefined) return;
    event.preventDefault();
    setCurrent(target);
    markerAt(target)?.focus();
  };
  const skip = (event: MouseEvent<HTMLAnchorElement>) => {
    const heading = document.getElementById(skipTo);
    if (heading === null) return;
    event.preventDefault();
    heading.scrollIntoView({ block: "start" });
    heading.focus({ preventScroll: true });
  };
  const layout = useMemo(() => timelineLayout(timeline), [timeline]);
  const summary = useMemo(() => timelineSummary(detail), [detail]);
  const first = timeline[0];
  const last = timeline[timeline.length - 1];
  const top = LANE.top;
  const bottom = LANE.bottom;
  const labelOf = (run: DetailRun | undefined, word: string) =>
    run === undefined ? "" : `${word} · ${clip(run.label, 20)}`;

  return (
    <div className="space-y-3">
      <p className="text-sm" data-testid="timeline-summary">
        {summary}
      </p>
      <a
        href={`#${skipTo}`}
        onClick={skip}
        className="sr-only rounded bg-surface px-3 py-2 text-sm font-medium text-accent underline focus:not-sr-only"
      >
        Skip the timeline, go to the runs table
      </a>
      <div className="flex gap-1 rounded-xl border border-line bg-surface p-3">
        <svg
          aria-hidden="true"
          width="52"
          height={layout.height}
          viewBox={`0 0 52 ${layout.height}`}
          className="shrink-0"
        >
          <text x="50" y={top + 4} textAnchor="end" className="fill-muted font-mono text-xs">
            passed
          </text>
          <text x="50" y={bottom + 4} textAnchor="end" className="fill-muted font-mono text-xs">
            failed
          </text>
        </svg>
        <section
          aria-label="Timeline markers"
          className="relative min-w-0 flex-1 overflow-x-auto"
          data-testid="timeline-scroll"
        >
          {/* biome-ignore lint/a11y/useSemanticElements: a group of links inside one SVG picture, no fieldset equivalent */}
          <svg
            role="group"
            ref={svg}
            onKeyDown={onKeyDown}
            aria-label={`Run timeline with ${timeline.length} ${timeline.length === 1 ? "marker" : "markers"}. Left and Right arrows move between runs, Enter opens the run's row.`}
            width={layout.width}
            height={layout.height}
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            className="block"
            data-testid="timeline"
            data-runs={timeline.length}
          >
            {/* biome-ignore lint/a11y/noAriaHiddenOnFocusable: decorative lines and labels; the focusable links are siblings, not children */}
            <g aria-hidden="true">
              <line
                x1="0"
                x2={layout.width}
                y1={top}
                y2={top}
                strokeDasharray="2 5"
                className="stroke-line"
              />
              <line
                x1="0"
                x2={layout.width}
                y1={bottom}
                y2={bottom}
                strokeDasharray="2 5"
                className="stroke-line"
              />
              {layout.segments.map((s) => (
                <line
                  key={`${s.x1}-${s.x2}`}
                  x1={s.x1}
                  y1={s.y1}
                  x2={s.x2}
                  y2={s.y2}
                  strokeWidth={s.flip ? 3 : 1.5}
                  strokeLinecap="round"
                  className={s.flip ? "stroke-warn" : "stroke-line-strong"}
                  data-flip={s.flip ? "true" : undefined}
                />
              ))}
              {timeline.map((run, i) => {
                const point = layout.points[i];
                return run.flip && point ? (
                  <rect
                    key={run.runId}
                    x={point.x - 1.5}
                    y="6"
                    width="3"
                    height="10"
                    rx="1"
                    className="fill-warn"
                  />
                ) : null;
              })}
              {layout.ticks.map((tick) => (
                <g key={tick.label}>
                  <path d={`M${tick.x} 92V97`} className="stroke-line-strong" />
                  <text
                    x={tick.x}
                    y={AXIS_Y}
                    textAnchor="middle"
                    className="fill-muted font-mono text-xs"
                  >
                    {tick.label}
                  </text>
                </g>
              ))}
              <text x="2" y={AXIS_Y} className="fill-muted font-mono text-xs">
                {labelOf(first, "oldest")}
              </text>
              <text x="2" y={AXIS_Y + 14} className="fill-muted font-mono text-xs">
                {first?.date ?? ""}
              </text>
              {timeline.length > 1 && (
                <>
                  <text
                    x={layout.width - 2}
                    y={AXIS_Y}
                    textAnchor="end"
                    className="fill-muted font-mono text-xs"
                  >
                    {labelOf(last, "newest")}
                  </text>
                  <text
                    x={layout.width - 2}
                    y={AXIS_Y + 14}
                    textAnchor="end"
                    className="fill-muted font-mono text-xs"
                  >
                    {last?.date ?? ""}
                  </text>
                </>
              )}
            </g>
            {timeline.map((run, i) => {
              const point = layout.points[i];
              if (!point) return null;
              return (
                <a
                  key={run.runId}
                  href={`#${run.anchor}`}
                  aria-label={run.name}
                  tabIndex={i === current ? 0 : -1}
                  onFocus={() => setCurrent(i)}
                  onClick={(event) => jumpTo(event, run.anchor)}
                  className="group outline-none"
                  data-testid="marker"
                  data-outcome={run.outcome}
                  data-flip={run.flip ? "true" : undefined}
                >
                  <rect
                    x={point.x - layout.pitch / 2 + 2}
                    y="2"
                    width={layout.pitch - 4}
                    height="90"
                    rx="4"
                    strokeWidth="2.5"
                    className="fill-transparent stroke-transparent group-hover:fill-sunken group-focus-visible:stroke-accent"
                  />
                  <g transform={`translate(${point.x} ${point.y})`}>
                    <OutcomeShape outcome={run.outcome} />
                  </g>
                  {/* Full-column hit area: at 24 px pitch the markers still meet the 24 px target size. */}
                  <rect
                    x={point.x - layout.pitch / 2}
                    y="0"
                    width={layout.pitch}
                    height="92"
                    className="fill-transparent"
                  />
                </a>
              );
            })}
          </svg>
        </section>
      </div>
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm" data-testid="legend">
        {OUTCOMES.map((outcome) => (
          <li key={outcome} className="inline-flex items-center gap-1.5">
            <OutcomeIcon outcome={outcome} />
            {OUTCOME_TEXT[outcome]}
          </li>
        ))}
        <li className="inline-flex items-center gap-1.5">
          <svg aria-hidden="true" viewBox="0 0 16 16" className="h-4 w-4 shrink-0">
            <rect x="6.5" y="2" width="3" height="12" rx="1" className="fill-warn" />
          </svg>
          flip: pass and fail swapped since the run before
        </li>
      </ul>
    </div>
  );
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted">{label}</dt>
      <dd className="mt-1 font-mono text-sm tabular-nums">{children}</dd>
    </div>
  );
}

const RunRow = memo(function RunRow({ run }: { run: DetailRun }) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const line = firstLine(run.message, run.stack);
  const failing = run.outcome === "failed" || run.outcome === "error";
  const hasText = run.message !== "" || run.stack !== "";

  return (
    <tr
      id={run.anchor}
      tabIndex={-1}
      className="align-top focus:bg-accent-soft"
      data-testid="run-row"
      data-outcome={run.outcome}
    >
      <th
        scope="row"
        className="whitespace-nowrap px-2 py-2 text-left font-mono text-xs font-normal"
      >
        {clip(run.label, 60)}
        {run.flip && <span className="ml-1.5 rounded bg-warn-soft px-1 text-warn">flip</span>}
      </th>
      <td className="whitespace-nowrap px-2 py-2 font-mono text-xs">
        {run.time === "" ? <span className="text-muted">unknown</span> : run.time}
      </td>
      <td className="whitespace-nowrap px-2 py-2 font-mono text-xs">
        {run.commit === undefined ? (
          <span className="text-muted">unknown</span>
        ) : (
          clip(run.commit, 10)
        )}
      </td>
      <td className="px-2 py-2">
        <OutcomeLabel outcome={run.outcome} />
      </td>
      <td className="whitespace-nowrap px-2 py-2 text-right font-mono text-xs tabular-nums">
        {run.durationMs === undefined ? (
          <span className="text-muted">no time</span>
        ) : (
          formatDuration(run.durationMs)
        )}
      </td>
      <td className="whitespace-nowrap px-2 py-2 text-xs">
        {run.attempts.length === 0 ? (
          <span className="text-muted">none</span>
        ) : (
          <span className={run.attempts.length > 1 ? "font-medium" : "text-muted"}>
            {attemptsSummary(run.attempts)}
          </span>
        )}
      </td>
      <td className="w-full min-w-64 max-w-0 px-2 py-2">
        {hasText ? (
          <>
            <div id={bodyId} className="break-words font-mono text-xs" data-testid="message">
              {open ? (
                <div className="max-h-96 space-y-2 overflow-auto rounded-lg bg-sunken px-3 py-2">
                  {run.message !== "" && (
                    <div>
                      <p className="font-sans text-xs font-medium uppercase tracking-wide text-muted">
                        Message
                      </p>
                      <pre className="whitespace-pre-wrap break-words">{run.message}</pre>
                    </div>
                  )}
                  {run.stack !== "" && (
                    <div>
                      <p className="font-sans text-xs font-medium uppercase tracking-wide text-muted">
                        Stack trace
                      </p>
                      <pre className="whitespace-pre-wrap break-words">{run.stack}</pre>
                    </div>
                  )}
                </div>
              ) : (
                <>
                  {run.outcome === "retry-passed" && (
                    <span className="font-sans text-muted">Earlier try failed: </span>
                  )}
                  {line.text === "" ? <span className="text-muted">(no message)</span> : line.text}
                </>
              )}
            </div>
            {line.more && (
              <button
                type="button"
                aria-expanded={open}
                aria-controls={bodyId}
                onClick={() => setOpen(!open)}
                className="min-h-11 rounded px-1 text-sm font-medium text-accent underline underline-offset-2"
              >
                {open ? "Show less" : "Show more"}
                <span className="sr-only"> of the message for {clip(run.label, 60)}</span>
              </button>
            )}
          </>
        ) : (
          <span className="text-xs text-muted">{failing ? "(no message)" : "none"}</span>
        )}
      </td>
      <td className="px-2 py-2">
        {run.clusters.length === 0 ? (
          <span className="text-xs text-muted">none</span>
        ) : (
          <ul className="flex flex-col items-start gap-2">
            {run.clusters.map((cluster) => (
              <li key={cluster.signature} className="flex flex-col items-start gap-1">
                <KindBadge kind={cluster.kind} />
                <Link
                  href={clusterLink(cluster.signature)}
                  prefetch={false}
                  className={`${link} inline-flex min-h-6 items-center whitespace-nowrap text-xs`}
                >
                  Open cluster
                  <span className="sr-only">
                    {" "}
                    ({cluster.kind}) for {clip(run.label, 60)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </td>
    </tr>
  );
});

function ClusterItem({ cluster }: { cluster: DetailCluster }) {
  return (
    <li className="rounded-xl border border-line bg-surface p-4" data-testid="detail-cluster">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        <KindBadge kind={cluster.kind} />
        <span>
          <span className="font-mono font-semibold tabular-nums">{format(cluster.failures)}</span>{" "}
          <span className="text-muted">
            {cluster.failures === 1 ? "failure" : "failures"} of this test in {format(cluster.runs)}{" "}
            {cluster.runs === 1 ? "run" : "runs"}
          </span>
        </span>
        <span className="text-muted">
          {format(cluster.totalFailures)} in all, across {format(cluster.tests)}{" "}
          {cluster.tests === 1 ? "test" : "tests"}
        </span>
        <Link
          href={clusterLink(cluster.signature)}
          prefetch={false}
          className={`${link} inline-flex min-h-11 items-center`}
        >
          Open this {KIND_LABELS[cluster.kind]} cluster
        </Link>
      </div>
      <p className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-sunken px-3 py-2 font-mono text-xs">
        {cluster.example === "" ? (
          <span className="text-muted">(no message)</span>
        ) : (
          clip(cluster.example, 400)
        )}
      </p>
    </li>
  );
}

export function TestDetailView({
  result,
  testId,
  from,
  cluster = null,
}: {
  result: AnalysisResult;
  testId: string;
  from: DetailFrom;
  /** The focused cluster of the Clusters tab it came from, kept for Back. */
  cluster?: string | null;
}) {
  const detail = useMemo(() => buildTestDetail(result, testId), [result, testId]);
  const title = useRef<HTMLHeadingElement>(null);
  const runsId = useId();
  const clustersId = useId();
  const durationsId = useId();
  const timelineId = useId();
  // Suite and file are often the same text: show it once.
  const where = detail
    ? [detail.suite, detail.file].filter((part, i, all) => part !== "" && all.indexOf(part) === i)
    : [];
  const series = useMemo(
    () => detail?.timeline.map((run) => run.durationMs ?? null) ?? [],
    [detail],
  );
  const spread = useMemo(() => summarizeSeries(series), [series]);

  // A new test starts at the top, with the heading read out.
  // biome-ignore lint/correctness/useExhaustiveDependencies: testId is the trigger, the effect does not read it
  useEffect(() => {
    window.scrollTo(0, 0);
    title.current?.focus();
  }, [testId]);

  const back = (
    <p>
      <Link
        href={backLink(from, cluster)}
        prefetch={false}
        className={`${link} inline-flex min-h-11 items-center`}
        data-testid="detail-back"
      >
        {BACK_LABEL[from]}
      </Link>
    </p>
  );

  if (detail === undefined) {
    return (
      <section className="space-y-2" data-testid="test-not-found">
        {back}
        <div className="rounded-xl border border-line bg-surface p-5">
          <h2 ref={title} tabIndex={-1} className="text-lg font-semibold">
            Test not found
          </h2>
          <p className="mt-1 max-w-prose break-words text-sm">
            There is no test with this id in the loaded runs. The link may be old, or the runs were
            deleted or replaced.
          </p>
          <p className="mt-2 break-all font-mono text-xs text-muted">{clip(testId, 300)}</p>
        </div>
      </section>
    );
  }

  return (
    <article className="space-y-6" data-testid="test-detail">
      <div className="space-y-3">
        {back}
        <div>
          <h2
            ref={title}
            tabIndex={-1}
            className="break-words font-mono text-xl font-semibold"
            data-testid="detail-name"
          >
            {clip(detail.name)}
          </h2>
          {where.length > 0 && (
            <p className="mt-1 break-all font-mono text-sm text-muted">
              {where.map((part) => clip(part)).join(" · ")}
            </p>
          )}
          <p className="mt-1 break-all font-mono text-xs text-muted">
            ID {clip(detail.testId, 300)}
          </p>
        </div>
        <dl
          className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-xl border border-line bg-surface p-4 sm:grid-cols-4 lg:grid-cols-7"
          data-testid="detail-stats"
        >
          <div className="min-w-0">
            <dt className="text-xs font-medium uppercase tracking-wide text-muted">Verdict</dt>
            <dd className="mt-1">
              <VerdictBadge verdict={detail.verdict} />
            </dd>
          </div>
          <Stat label="Score">
            {detail.score}
            <span className="text-muted">/100</span>
          </Stat>
          <Stat label="Fails / runs">
            {detail.fails}/{detail.runs}
          </Stat>
          <Stat label="Flips">{detail.flips}</Stat>
          <Stat label="Retries passed">{detail.retriesPassed}</Stat>
          <Stat label="Median time">
            {detail.medianMs === undefined ? (
              <span className="text-muted">no time</span>
            ) : (
              formatDuration(detail.medianMs)
            )}
          </Stat>
          {detail.family !== undefined && (
            <div className="col-span-2 min-w-0 sm:col-span-4 lg:col-span-7">
              <dt className="text-xs font-medium uppercase tracking-wide text-muted">Family</dt>
              <dd className="mt-1 break-all font-mono text-xs">{clip(detail.family)}</dd>
            </div>
          )}
        </dl>
      </div>

      <section aria-labelledby={timelineId} className="space-y-2">
        <h3 id={timelineId} className={heading}>
          Timeline
        </h3>
        <p className="text-sm text-muted">
          One marker per run, oldest first. Passes sit on the top line, failures on the bottom line,
          so a flip is a slanted orange segment. Each marker jumps to its run in the table below.
        </p>
        <Timeline detail={detail} skipTo={runsId} />
      </section>

      <section aria-labelledby={durationsId} className="space-y-2">
        <h3 id={durationsId} className={heading}>
          Duration per run
        </h3>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-line bg-surface px-4 py-2">
          <Sparkline series={series} />
          <p className="text-sm text-muted" data-testid="duration-text">
            {spread.median === undefined || spread.min === undefined || spread.max === undefined
              ? "No durations in these runs."
              : `min ${formatDuration(spread.min)} · median ${formatDuration(spread.median)} · max ${formatDuration(spread.max)}${spread.missing > 0 ? ` · ${spread.missing} without a time` : ""}`}
          </p>
        </div>
      </section>

      <section aria-labelledby={clustersId} className="space-y-2">
        <h3 id={clustersId} className={heading}>
          Failure clusters
        </h3>
        {detail.clusters.length === 0 ? (
          <p
            className="rounded-xl border border-line bg-surface p-4 text-sm"
            data-testid="detail-no-clusters"
          >
            This test has no failures, so it is in no cluster.
          </p>
        ) : (
          <ul className="space-y-3">
            {detail.clusters.map((cluster) => (
              <ClusterItem key={cluster.signature} cluster={cluster} />
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby={runsId} className="space-y-2">
        <h3 id={runsId} tabIndex={-1} className={heading}>
          Runs
        </h3>
        <section
          aria-label="Runs table, scrolls sideways on small screens"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be keyboard reachable
          tabIndex={0}
          className="relative overflow-x-auto rounded-xl border border-line bg-surface"
        >
          <table className="w-full min-w-[60rem] border-collapse text-sm" data-testid="runs-table">
            <caption className="sr-only">
              Every run for this test, oldest first, with its outcome, time, tries, message and
              cluster
            </caption>
            <thead className="border-b border-line-strong bg-sunken text-xs uppercase tracking-wide text-muted">
              <tr>
                <th scope="col" className="px-2 py-2 text-left font-medium">
                  Run
                </th>
                <th scope="col" className="whitespace-nowrap px-2 py-2 text-left font-medium">
                  Date (UTC)
                </th>
                <th scope="col" className="px-2 py-2 text-left font-medium">
                  Commit
                </th>
                <th scope="col" className="px-2 py-2 text-left font-medium">
                  Outcome
                </th>
                <th scope="col" className="px-2 py-2 text-right font-medium">
                  Time
                </th>
                <th scope="col" className="px-2 py-2 text-left font-medium">
                  Tries
                </th>
                <th scope="col" className="px-2 py-2 text-left font-medium">
                  Message
                </th>
                <th scope="col" className="px-2 py-2 text-left font-medium">
                  Cluster
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {detail.timeline.map((run) => (
                <RunRow key={run.runId} run={run} />
              ))}
            </tbody>
          </table>
        </section>
      </section>
    </article>
  );
}
