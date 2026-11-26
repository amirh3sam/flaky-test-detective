import { mostVariableTests, slowestTests } from "../durations";
import type {
  Cluster,
  DurationRow,
  MergeResult,
  TestCase,
  TestStats,
  Verdict,
} from "../model/types";
import { code, MAX_MESSAGE, MAX_NAME, plain } from "./escape";

export const VERDICT_LABELS: Record<Verdict, string> = {
  "flaky-same-commit": "flaky (same commit)",
  "flaky-retry": "flaky (passed on retry)",
  flipped: "flipped across runs",
  "consistently-failing": "consistently failing",
  stable: "stable",
  insufficient: "insufficient data",
};

const FLAKY: Verdict[] = ["flaky-same-commit", "flaky-retry", "flipped"];
const STRENGTH: Partial<Record<Verdict, number>> = {
  "flaky-same-commit": 0,
  "flaky-retry": 1,
  flipped: 2,
};

export const FOOTER = "Generated locally by Flaky Test Detective — no data was uploaded.";

export interface MarkdownInput {
  merge: MergeResult;
  stats: TestStats[];
  clusters: Cluster[];
  durations: DurationRow[];
}

export interface MarkdownOptions {
  title?: string;
  /** Rows per table. Default 10. */
  topN?: number;
  /** Shown as given (escaped). Core has no clock, so the caller passes it. */
  generatedAt?: string;
}

const NONE = "_None._";

function table(header: string[], rows: string[][]): string[] {
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  return [line(header), line(header.map(() => "---")), ...rows.map(line)];
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(2)} s`;
  return `${(ms / 60_000).toFixed(1)} min`;
}

function dateRange(merge: MergeResult): string | undefined {
  const times = merge.runs
    .map((run) => (run.startedAt === undefined ? Number.NaN : Date.parse(run.startedAt)))
    .filter((t) => Number.isFinite(t));
  if (times.length === 0) return undefined;
  const day = (t: number) => new Date(t).toISOString().slice(0, 10);
  const first = day(Math.min(...times));
  const last = day(Math.max(...times));
  return first === last ? first : `${first} to ${last}`;
}

const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * GitHub-flavored Markdown report (FR-9). Every string that comes from a report goes through
 * `code()` (an inline code span), so a hostile test name or message cannot inject HTML, links,
 * images, mentions or table cells. Pure and deterministic.
 */
export function markdownReport(input: MarkdownInput, options: MarkdownOptions = {}): string {
  const topN = Math.max(1, Math.floor(options.topN ?? 10));
  const { merge, stats, clusters, durations } = input;
  const tests = new Map<string, TestCase>(merge.tests.map((t) => [t.id, t]));
  const nameOf = (id: string) => code(tests.get(id)?.name ?? id, MAX_NAME);

  const counts = new Map<Verdict, number>();
  for (const s of stats) counts.set(s.verdict, (counts.get(s.verdict) ?? 0) + 1);
  const flakyCount = FLAKY.reduce((sum, v) => sum + (counts.get(v) ?? 0), 0);
  const withCommit = merge.runs.filter((run) => run.commit !== undefined).length;
  const range = dateRange(merge);

  const out: string[] = [`# ${plain(options.title ?? "Flaky test report", MAX_NAME)}`, ""];
  out.push("## Summary", "");
  out.push(`- **Runs:** ${merge.runs.length}`);
  out.push(`- **Date range:** ${range ?? "unknown"}`);
  out.push(`- **Tests:** ${merge.tests.length}`);
  out.push(
    withCommit === 0
      ? "- **Commits:** commit unknown (no run has a commit SHA, so nothing is claimed as same commit)"
      : `- **Commits:** known for ${withCommit} of ${merge.runs.length} runs${
          withCommit < merge.runs.length ? " (commit unknown for the rest)" : ""
        }`,
  );
  const breakdown = FLAKY.filter((v) => (counts.get(v) ?? 0) > 0).map(
    (v) => `${counts.get(v)} ${VERDICT_LABELS[v]}`,
  );
  out.push(
    `- **Flaky tests:** ${flakyCount}${breakdown.length > 0 ? ` (${breakdown.join(", ")})` : ""}`,
  );
  out.push(`- **Consistently failing:** ${counts.get("consistently-failing") ?? 0}`);
  if (options.generatedAt !== undefined) {
    out.push(`- **Generated:** ${plain(options.generatedAt, 64)}`);
  }

  const flaky = stats
    .filter((s) => FLAKY.includes(s.verdict))
    .sort(
      (a, b) =>
        (STRENGTH[a.verdict] ?? 9) - (STRENGTH[b.verdict] ?? 9) ||
        b.score - a.score ||
        order(a.testId, b.testId),
    );
  out.push("", "## Top flaky tests", "");
  if (flaky.length === 0) out.push(NONE);
  else {
    out.push(
      ...table(
        ["#", "Test", "Verdict", "Score", "Fails/runs", "Flips", "Retries passed"],
        flaky
          .slice(0, topN)
          .map((s, i) => [
            String(i + 1),
            nameOf(s.testId),
            VERDICT_LABELS[s.verdict],
            String(s.score),
            `${s.fails}/${s.runs}`,
            String(s.flips),
            String(s.retriesPassed),
          ]),
      ),
    );
    if (flaky.length > topN) out.push("", `Showing ${topN} of ${flaky.length} flaky tests.`);
  }

  const sortedClusters = [...clusters].sort(
    (a, b) => b.resultCount - a.resultCount || order(a.signature, b.signature),
  );
  out.push("", "## Failure clusters", "");
  if (sortedClusters.length === 0) out.push(NONE);
  else {
    out.push(
      ...table(
        ["#", "Kind", "Failures", "Tests", "Example"],
        sortedClusters
          .slice(0, topN)
          .map((c, i) => [
            String(i + 1),
            c.kind,
            String(c.resultCount),
            String(c.testIds.length),
            code(c.example, MAX_MESSAGE),
          ]),
      ),
    );
    if (sortedClusters.length > topN) {
      out.push("", `Showing ${topN} of ${sortedClusters.length} clusters.`);
    }
  }

  const slow = slowestTests(durations, { limit: topN });
  out.push("", "## Slowest tests", "");
  if (slow.length === 0) out.push(NONE);
  else {
    out.push(
      ...table(
        ["#", "Test", "Median", "Runs"],
        slow.map((r, i) => [
          String(i + 1),
          code(r.name, MAX_NAME),
          formatDuration(r.medianMs),
          String(r.samples),
        ]),
      ),
    );
  }

  const variable = mostVariableTests(durations, { limit: topN });
  out.push("", "## Most variable tests", "");
  if (variable.length === 0) out.push(NONE);
  else {
    out.push(
      ...table(
        ["#", "Test", "Median", "CV", "Runs"],
        variable.map((r, i) => [
          String(i + 1),
          code(r.name, MAX_NAME),
          formatDuration(r.medianMs),
          (r.cv as number).toFixed(2),
          String(r.samples),
        ]),
      ),
    );
  }

  out.push("", "---", "", `_${FOOTER}_`, "");
  return out.join("\n");
}
