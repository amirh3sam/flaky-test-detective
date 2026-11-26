import type { AnalysisResult, ClusterKind } from "./core";
import { clip } from "./flaky-table";

export const CLUSTER_KINDS: readonly ClusterKind[] = [
  "timeout",
  "locator",
  "network",
  "assertion",
  "other",
];

export const KIND_LABELS: Record<ClusterKind, string> = {
  timeout: "timeout",
  locator: "locator",
  network: "network",
  assertion: "assertion",
  other: "other",
};

/** The example is cut to this many characters until "Show more" is used. */
export const EXAMPLE_PREVIEW = 300;
export const CLUSTERS_PER_PAGE = 25;
export const MEMBERS_PER_PAGE = 50;

export interface ClusterRow {
  /** Position in the core order (most failures first), starting at 1. */
  rank: number;
  signature: string;
  kind: ClusterKind;
  example: string;
  /** Failing results in the cluster. */
  failures: number;
  tests: number;
  runs: number;
  /** Failures that passed on a retry. */
  recovered: number;
  /** Lower-case text the search looks in: example, signature, test names, suites. */
  haystack: string;
  members: readonly { runId: string; testId: string; recovered: boolean }[];
}

/** One row per cluster, in the order core gave them. */
export function buildClusterRows(result: Pick<AnalysisResult, "merge" | "clusters">): ClusterRow[] {
  const tests = new Map(result.merge.tests.map((test) => [test.id, test]));
  return result.clusters.map((cluster, index) => {
    const names = cluster.testIds.map((id) => {
      const test = tests.get(id);
      return `${test?.name ?? id}\n${test?.suite ?? ""}`;
    });
    return {
      rank: index + 1,
      signature: cluster.signature,
      kind: cluster.kind,
      example: cluster.example,
      failures: cluster.resultCount,
      tests: cluster.testIds.length,
      runs: new Set(cluster.members.map((m) => m.runId)).size,
      recovered: cluster.members.filter((m) => m.recovered).length,
      haystack: `${cluster.example}\n${cluster.signature}\n${names.join("\n")}`.toLowerCase(),
      members: cluster.members,
    };
  });
}

export interface ClusterFilters {
  kinds: ReadonlySet<ClusterKind>;
  query: string;
}

export const defaultClusterFilters = (): ClusterFilters => ({
  kinds: new Set(CLUSTER_KINDS),
  query: "",
});

export const isDefaultClusterFilters = (filters: ClusterFilters): boolean =>
  filters.query.trim() === "" && CLUSTER_KINDS.every((kind) => filters.kinds.has(kind));

export function filterClusters(rows: readonly ClusterRow[], filters: ClusterFilters): ClusterRow[] {
  const query = filters.query.trim().toLowerCase();
  return rows.filter(
    (row) => filters.kinds.has(row.kind) && (query === "" || row.haystack.includes(query)),
  );
}

export function countByKind(rows: readonly ClusterRow[]): Record<ClusterKind, number> {
  const counts = Object.fromEntries(CLUSTER_KINDS.map((k) => [k, 0])) as Record<
    ClusterKind,
    number
  >;
  for (const row of rows) counts[row.kind] += 1;
  return counts;
}

export interface MemberRow {
  /** Unique inside one cluster (a retry-pass can fail twice in the same run). */
  key: string;
  testId: string;
  name: string;
  suite: string;
  runLabel: string;
  /** `YYYY-MM-DD` (UTC) or "" when the run has no usable date. */
  runDate: string;
  recovered: boolean;
}

/** Every member of a cluster with readable names, in run order, then test name, then test id. */
export function memberRows(
  row: Pick<ClusterRow, "members">,
  merge: Pick<AnalysisResult["merge"], "runs" | "tests">,
): MemberRow[] {
  const tests = new Map(merge.tests.map((test) => [test.id, test]));
  const runs = new Map(merge.runs.map((run, index) => [run.id, { run, index }]));
  const day = (iso: string | undefined) => {
    const time = iso === undefined ? Number.NaN : Date.parse(iso);
    return Number.isFinite(time) ? new Date(time).toISOString().slice(0, 10) : "";
  };
  return row.members
    .map((member, position) => {
      const test = tests.get(member.testId);
      const known = runs.get(member.runId);
      return {
        at: known?.index ?? Number.MAX_SAFE_INTEGER,
        row: {
          key: `${member.runId}|${member.testId}|${position}`,
          testId: member.testId,
          name: test?.name ?? member.testId,
          suite: test?.suite ?? "",
          runLabel: known?.run.label ?? member.runId,
          runDate: day(known?.run.startedAt),
          recovered: member.recovered,
        } satisfies MemberRow,
      };
    })
    .sort(
      (a, b) =>
        a.at - b.at ||
        a.row.name.localeCompare(b.row.name) ||
        a.row.testId.localeCompare(b.row.testId),
    )
    .map((item) => item.row);
}

/** First characters of the example while collapsed. `more` says whether "Show more" is needed. */
export function previewExample(
  example: string,
  expanded: boolean,
): { text: string; more: boolean } {
  const more = example.length > EXAMPLE_PREVIEW;
  return { text: expanded || !more ? example : clip(example, EXAMPLE_PREVIEW), more };
}

/** Link to the Flaky tab filtered to one test (name search, all verdicts). */
export function flakyLink(testName: string): string {
  const params = new URLSearchParams({ tab: "flaky", q: testName });
  return `/project?${params.toString()}`;
}
