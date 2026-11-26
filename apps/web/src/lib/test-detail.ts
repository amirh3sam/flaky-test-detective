import {
  type AnalysisResult,
  type ClusterKind,
  formatDuration,
  type Status,
  stripAnsi,
  type Verdict,
} from "./core";
import { clip } from "./flaky-table";

/** Where a test link came from, so "Back" returns to that tab. */
export type DetailFrom = "flaky" | "clusters" | "slow";
const FROM_TABS: readonly DetailFrom[] = ["flaky", "clusters", "slow"];

export const parseFrom = (value: string | null): DetailFrom =>
  FROM_TABS.find((tab) => tab === value) ?? "flaky";

/** Longest URL we write; a longer test id is replaced by a short hash key. */
export const MAX_URL = 2000;

/** Short stable key (cyrb53 hash, base 36) for text that is too long for a URL. Starts with "~". */
export function shortKey(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `~${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)}`;
}

/** A URL value names this text when it is the text itself or its short key. */
export const keyMatches = (text: string, key: string): boolean =>
  text === key || shortKey(text) === key;

/** `/project?test=<id>&from=<tab>`. The id is untrusted text: encoded, and hashed when very long. */
export function detailLink(testId: string, from: DetailFrom, cluster?: string | null): string {
  const build = (test: string) => {
    const params = new URLSearchParams({ test, from });
    if (cluster) params.set("cluster", cluster);
    return `/project?${params.toString()}`;
  };
  const full = build(testId);
  return full.length <= MAX_URL ? full : build(shortKey(testId));
}

/** The tab the detail view was opened from (the Flaky tab is the plain `/project`). */
export function backLink(from: DetailFrom, cluster?: string | null): string {
  if (from === "flaky") return "/project";
  const params = new URLSearchParams({ tab: from });
  if (from === "clusters" && cluster) params.set("cluster", cluster);
  return `/project?${params.toString()}`;
}

/** Link to the Clusters tab showing only one cluster, opened. Signatures can be long: always a short key. */
export function clusterLink(signature: string): string {
  return `/project?${new URLSearchParams({ tab: "clusters", cluster: shortKey(signature) }).toString()}`;
}

export type Outcome = "passed" | "retry-passed" | "failed" | "error" | "skipped" | "not-run";

export const OUTCOMES: readonly Outcome[] = [
  "passed",
  "retry-passed",
  "failed",
  "error",
  "skipped",
  "not-run",
];

export const OUTCOME_TEXT: Record<Outcome, string> = {
  passed: "passed",
  "retry-passed": "passed on retry",
  failed: "failed",
  error: "error",
  skipped: "skipped",
  "not-run": "not run",
};

/** Messages and stacks are untrusted and can be huge: the view keeps this many characters. */
export const MAX_TEXT = 20_000;
/** The message column shows this many characters of the first line until "Show more". */
export const FIRST_LINE_MAX = 200;

export interface DetailRun {
  /** Position in the merge's run order (oldest first). */
  index: number;
  runId: string;
  /** DOM id of this run's table row; the timeline marker links to it. */
  anchor: string;
  label: string;
  /** `YYYY-MM-DD` (UTC) or "". */
  date: string;
  /** `YYYY-MM-DD HH:mm` (UTC) or "". */
  time: string;
  commit?: string;
  outcome: Outcome;
  durationMs?: number;
  /** Final status of every try, in order. Empty when the test did not run. */
  attempts: Status[];
  /** ANSI stripped, cut at `MAX_TEXT`. "" when there is none. */
  message: string;
  stack: string;
  /** Pass/fail changed since the previous run that really ran the test (skips are ignored, like core). */
  flip: boolean;
  /** Clusters of this run's failures; the first is the one the message above comes from. */
  clusters: { signature: string; kind: ClusterKind }[];
  /** Spoken name of the timeline marker. */
  name: string;
}

export interface DetailCluster {
  signature: string;
  kind: ClusterKind;
  example: string;
  /** Failing results of this test in the cluster. */
  failures: number;
  /** Runs this test failed in with this error. */
  runs: number;
  /** Failures of every test in the cluster. */
  totalFailures: number;
  tests: number;
}

export interface OutcomeCounts {
  passed: number;
  retryPassed: number;
  failed: number;
  error: number;
  skipped: number;
  notRun: number;
}

export interface TestDetail {
  testId: string;
  name: string;
  suite: string;
  file: string;
  family?: string;
  verdict: Verdict;
  score: number;
  runs: number;
  fails: number;
  flips: number;
  retriesPassed: number;
  medianMs?: number;
  timeline: DetailRun[];
  clusters: DetailCluster[];
  counts: OutcomeCounts;
}

const isFailing = (outcome: Outcome) => outcome === "failed" || outcome === "error";
const isRan = (outcome: Outcome) => outcome !== "skipped" && outcome !== "not-run";

const pad = (n: number) => String(n).padStart(2, "0");

function parseDate(iso: string | undefined): { date: string; time: string } {
  const at = iso === undefined ? Number.NaN : Date.parse(iso);
  if (!Number.isFinite(at)) return { date: "", time: "" };
  const d = new Date(at);
  const date = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  return { date, time: `${date} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` };
}

/** "failed → passed" for a retry, "1 try" for a single attempt, "" when the test did not run. */
export function attemptsSummary(attempts: readonly Status[]): string {
  if (attempts.length === 0) return "";
  if (attempts.length === 1) return "1 try";
  return attempts.join(" → ");
}

/** The spoken name of a marker, e.g. "run05, 2026-11-07: failed, 1.2 s, flipped". */
export function markerName(
  run: Pick<DetailRun, "label" | "date" | "outcome" | "durationMs" | "flip">,
): string {
  const when = run.date === "" ? "" : `, ${run.date}`;
  const time = run.durationMs === undefined ? "" : `, ${formatDuration(run.durationMs)}`;
  const flip = run.flip ? ", flipped" : "";
  return `${clip(run.label, 60)}${when}: ${OUTCOME_TEXT[run.outcome]}${time}${flip}`;
}

const cut = (text: string | undefined): string =>
  text === undefined ? "" : stripAnsi(text.slice(0, MAX_TEXT)).trim();

const LINE_BREAK = /\r?\n/;

/** First line for the table, cut; `more` says whether "Show more" has anything to show. */
export function firstLine(message: string, stack: string): { text: string; more: boolean } {
  const text = clip(message.trim().split(LINE_BREAK, 1)[0] ?? "", FIRST_LINE_MAX);
  return { text, more: text !== message.trim() || stack !== "" };
}

type ClusterOf = AnalysisResult["clusters"][number];
interface TestClusters {
  clusters: ClusterOf[];
  /** Per run: the clusters this test's failures from that run are in. */
  byRun: Map<string, ClusterOf[]>;
}
const indexCache = new WeakMap<readonly ClusterOf[], Map<string, TestClusters>>();

/** testId -> its clusters and per-run clusters, built once per cluster list (no scan per test). */
function clusterIndex(clusters: readonly ClusterOf[]): Map<string, TestClusters> {
  const cached = indexCache.get(clusters);
  if (cached !== undefined) return cached;
  const built = new Map<string, TestClusters>();
  for (const cluster of clusters) {
    for (const member of cluster.members) {
      let entry = built.get(member.testId);
      if (entry === undefined) {
        entry = { clusters: [], byRun: new Map() };
        built.set(member.testId, entry);
      }
      if (entry.clusters.at(-1) !== cluster) entry.clusters.push(cluster);
      const list = entry.byRun.get(member.runId);
      if (list === undefined) entry.byRun.set(member.runId, [cluster]);
      else if (!list.includes(cluster)) list.push(cluster);
    }
  }
  indexCache.set(clusters, built);
  return built;
}

/**
 * Everything the detail view shows for one test, or `undefined` for an unknown id. One entry per
 * run in the merge's run order (oldest first); a run without the test is a "not run" gap.
 */
export function buildTestDetail(
  result: Pick<AnalysisResult, "merge" | "stats" | "clusters">,
  testId: string,
): TestDetail | undefined {
  // The URL carries the id, or its short key when the id is very long.
  const test =
    result.merge.tests.find((t) => t.id === testId) ??
    (testId.startsWith("~")
      ? result.merge.tests.find((t) => shortKey(t.id) === testId)
      : undefined);
  if (test === undefined) return undefined;
  const id = test.id;
  const stat = result.stats.find((s) => s.testId === id);

  const byRun = new Map<string, (typeof result.merge.results)[number]>();
  for (const r of result.merge.results) {
    if (r.testId === id && !byRun.has(r.runId)) byRun.set(r.runId, r);
  }
  const ofTest = clusterIndex(result.clusters).get(id);
  const mine = ofTest?.clusters ?? [];

  const counts: OutcomeCounts = {
    passed: 0,
    retryPassed: 0,
    failed: 0,
    error: 0,
    skipped: 0,
    notRun: 0,
  };
  let previous: Outcome | undefined;
  const timeline = result.merge.runs.map((run, index): DetailRun => {
    const found = byRun.get(run.id);
    const outcome: Outcome =
      found === undefined
        ? "not-run"
        : found.status === "passed"
          ? found.passedOnRetry
            ? "retry-passed"
            : "passed"
          : found.status;
    const flip =
      isRan(outcome) && previous !== undefined && isFailing(outcome) !== isFailing(previous);
    if (isRan(outcome)) previous = outcome;
    if (outcome === "retry-passed") counts.retryPassed += 1;
    else if (outcome === "not-run") counts.notRun += 1;
    else counts[outcome] += 1;

    // Same pick as core's clusters. A failed result: the first failed try with a stack, else with
    // a message. A retry-pass: its first failed try that has any text (core's first observation).
    const failedTries = found?.attempts.filter(
      (a) => a.status === "failed" || a.status === "error",
    );
    const failing =
      outcome === "retry-passed"
        ? failedTries?.find((a) => a.message || a.stack)
        : (failedTries?.find((a) => a.stack) ?? failedTries?.find((a) => a.message));
    const message = cut(found?.message || failing?.message);
    const stack = cut(failing?.stack);
    const inRun = ofTest?.byRun.get(run.id) ?? [];
    // The cluster of the message comes first (core stores it as the result's signature).
    const primary = found?.signature;
    const runClusters = [
      ...inRun.filter((c) => c.signature === primary),
      ...inRun.filter((c) => c.signature !== primary),
    ].map((c) => ({ signature: c.signature, kind: c.kind }));
    const { date, time } = parseDate(run.startedAt);
    const entry = {
      index,
      runId: run.id,
      anchor: `run-row-${index}`,
      label: run.label,
      date,
      time,
      ...(run.commit === undefined ? {} : { commit: run.commit }),
      outcome,
      ...(found?.durationMs === undefined ? {} : { durationMs: found.durationMs }),
      attempts: found === undefined ? [] : found.attempts.map((a) => a.status),
      message,
      stack,
      flip,
      clusters: runClusters,
    };
    return { ...entry, name: markerName(entry) };
  });

  const clusters = mine.map((cluster): DetailCluster => {
    const members = cluster.members.filter((m) => m.testId === id);
    return {
      signature: cluster.signature,
      kind: cluster.kind,
      example: cluster.example,
      failures: members.length,
      runs: new Set(members.map((m) => m.runId)).size,
      totalFailures: cluster.resultCount,
      tests: cluster.testIds.length,
    };
  });

  return {
    testId: id,
    name: test.name,
    suite: test.suite,
    file: test.file ?? "",
    ...(test.family === undefined ? {} : { family: test.family }),
    verdict: stat?.verdict ?? "insufficient",
    score: stat?.score ?? 0,
    runs: stat?.runs ?? 0,
    fails: stat?.fails ?? 0,
    flips: stat?.flips ?? 0,
    retriesPassed: stat?.retriesPassed ?? 0,
    ...(stat?.medianMs === undefined ? {} : { medianMs: stat.medianMs }),
    timeline,
    clusters,
    counts,
  };
}

/** Pixels per run: roomy for a dozen runs, 24 (the smallest comfortable target) past 40, so 200 runs stay about 5,000 px. */
export const pitchFor = (runs: number): number => (runs <= 16 ? 56 : runs <= 40 ? 36 : 24);
/** Even a 2-run test gets this much width, so the end labels never touch. */
export const MIN_WIDTH = 360;

export const LANE = { top: 34, mid: 58, bottom: 82 } as const;
export const CHART_HEIGHT = 124;
export const AXIS_Y = 108;

export interface Layout {
  width: number;
  height: number;
  pitch: number;
  /** Per run, in order: centre x and lane y of its marker. */
  points: { x: number; y: number }[];
  /** Between two neighbouring runs that both really ran. `flip` marks a pass/fail change. */
  segments: { x1: number; y1: number; x2: number; y2: number; flip: boolean }[];
  /** Run numbers (1-based) printed on the axis between the end labels. */
  ticks: { x: number; label: string }[];
}

/** Lane of a marker: passes on top, failures at the bottom, skips and gaps in the middle. */
export function laneOf(outcome: Outcome): number {
  if (outcome === "passed" || outcome === "retry-passed") return LANE.top;
  if (isFailing(outcome)) return LANE.bottom;
  return LANE.mid;
}

/** Pure geometry for the timeline SVG, in plain pixels (no CSS needed). */
export function timelineLayout(runs: readonly Pick<DetailRun, "outcome">[]): Layout {
  const pitch = pitchFor(runs.length);
  const width = Math.max(MIN_WIDTH, runs.length * pitch);
  const points = runs.map((run, i) => ({ x: i * pitch + pitch / 2, y: laneOf(run.outcome) }));
  const segments: Layout["segments"] = [];
  for (let i = 1; i < runs.length; i++) {
    const a = runs[i - 1];
    const b = runs[i];
    const from = points[i - 1];
    const to = points[i];
    if (!a || !b || !from || !to || !isRan(a.outcome) || !isRan(b.outcome)) continue;
    segments.push({
      x1: from.x,
      y1: from.y,
      x2: to.x,
      y2: to.y,
      flip: isFailing(a.outcome) !== isFailing(b.outcome),
    });
  }
  // A number every 10 runs, but not close to the end labels.
  const ticks: Layout["ticks"] = [];
  for (let n = 10; n < runs.length - 4; n += 10) {
    ticks.push({ x: (n - 1) * pitch + pitch / 2, label: String(n) });
  }
  return { width, height: CHART_HEIGHT, pitch, points, segments, ticks };
}

/** Text next to the chart for screen readers and as the fallback of the picture. */
export function timelineSummary(detail: Pick<TestDetail, "timeline" | "counts" | "flips">): string {
  const { counts, timeline } = detail;
  const parts = [
    `${counts.passed} passed`,
    `${counts.retryPassed} passed on retry`,
    `${counts.failed + counts.error} failed`,
  ];
  if (counts.skipped > 0) parts.push(`${counts.skipped} skipped`);
  if (counts.notRun > 0) parts.push(`${counts.notRun} not run`);
  const flips = detail.flips === 1 ? "1 flip" : `${detail.flips} flips`;
  return `Timeline of ${timeline.length} ${timeline.length === 1 ? "run" : "runs"}, oldest first: ${parts.join(", ")}, ${flips}.`;
}
