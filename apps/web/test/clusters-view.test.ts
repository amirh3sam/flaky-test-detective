import { analyzeRuns } from "@ftd/core";
import { describe, expect, it } from "vitest";
import {
  buildClusterRows,
  countByKind,
  defaultClusterFilters,
  filterClusters,
  flakyLink,
  isDefaultClusterFilters,
  memberRows,
  previewExample,
} from "../src/lib/clusters-view";

const xml = (cases: Record<string, string | null>, time: string) =>
  `<testsuite name="s" timestamp="${time}">${Object.entries(cases)
    .map(
      ([name, message]) =>
        `<testcase classname="s" name="${name}">${message === null ? "" : `<failure message="${message}"/>`}</testcase>`,
    )
    .join("")}</testsuite>`;

const run = (n: number, cases: Record<string, string | null>) => ({
  name: `run${n}`,
  files: [{ name: `run${n}/r.xml`, text: xml(cases, `2026-11-0${n}T10:00:00Z`) }],
});

const result = analyzeRuns({
  runs: [
    run(1, { a: "Timeout 5000ms exceeded", b: "HTTP 503 service unavailable", c: null }),
    run(2, { a: "Timeout 5000ms exceeded", b: null, c: "AssertionError: expected 1 to be 2" }),
    run(3, { a: "Timeout 9000ms exceeded", b: "HTTP 503 service unavailable", c: null }),
  ],
});
const rows = buildClusterRows(result);

describe("buildClusterRows", () => {
  it("keeps the core order and counts failures, tests and runs", () => {
    expect(rows.map((r) => r.rank)).toEqual(rows.map((_, i) => i + 1));
    expect(rows.map((r) => r.failures)).toEqual(result.clusters.map((c) => c.resultCount));
    const timeout = rows.find((r) => r.kind === "timeout");
    expect(timeout).toMatchObject({ failures: 3, tests: 1, runs: 3, recovered: 0 });
    const total = rows.reduce((sum, r) => sum + r.failures, 0);
    expect(total).toBe(6);
  });

  it("counts clusters per kind", () => {
    const counts = countByKind(rows);
    expect(counts.timeout).toBe(1);
    expect(counts.network).toBe(1);
    expect(counts.assertion).toBe(1);
    expect(counts.locator + counts.other).toBe(0);
  });
});

describe("filterClusters", () => {
  it("shows every kind by default", () => {
    expect(isDefaultClusterFilters(defaultClusterFilters())).toBe(true);
    expect(filterClusters(rows, defaultClusterFilters())).toHaveLength(rows.length);
  });

  it("filters by kind", () => {
    const filters = { ...defaultClusterFilters(), kinds: new Set(["network" as const]) };
    expect(filterClusters(rows, filters).map((r) => r.kind)).toEqual(["network"]);
    expect(isDefaultClusterFilters(filters)).toBe(false);
    expect(filterClusters(rows, { ...filters, kinds: new Set() })).toEqual([]);
  });

  it("searches the example and the test names, ignoring case, as plain text", () => {
    const base = defaultClusterFilters();
    expect(filterClusters(rows, { ...base, query: " SERVICE unavailable " })).toHaveLength(1);
    expect(filterClusters(rows, { ...base, query: "expected 1" })[0]?.kind).toBe("assertion");
    expect(filterClusters(rows, { ...base, query: "no such text" })).toEqual([]);
    expect(filterClusters(rows, { ...base, query: ".*" })).toEqual([]);
  });
});

describe("memberRows", () => {
  it("lists every member with run label and date, in run order", () => {
    const timeout = rows.find((r) => r.kind === "timeout");
    const members = memberRows(timeout ?? { members: [] }, result.merge);
    expect(members).toHaveLength(3);
    expect(members.map((m) => m.runDate)).toEqual(["2026-11-01", "2026-11-02", "2026-11-03"]);
    expect(members.every((m) => m.name === "a" && m.suite === "s" && !m.recovered)).toBe(true);
    expect(new Set(members.map((m) => m.key)).size).toBe(3);
    expect(members[0]?.runLabel).toBe(result.merge.runs[0]?.label);
  });

  it("falls back to the ids when a run or test is unknown", () => {
    const [member] = memberRows(
      { members: [{ runId: "gone", testId: "t-1", recovered: true }] },
      { runs: [], tests: [] },
    );
    expect(member).toMatchObject({ name: "t-1", runLabel: "gone", runDate: "", recovered: true });
  });
});

describe("previewExample and flakyLink", () => {
  it("cuts a long example until it is expanded", () => {
    const long = "x".repeat(500);
    expect(previewExample(long, false)).toEqual({ text: `${"x".repeat(300)}…`, more: true });
    expect(previewExample(long, true)).toEqual({ text: long, more: true });
    expect(previewExample("short", false)).toEqual({ text: "short", more: false });
  });

  it("builds a Flaky tab link with the name safely encoded", () => {
    const href = flakyLink("a & b?=#<x>");
    expect(href.startsWith("/project?tab=flaky&q=")).toBe(true);
    expect(new URL(href, "http://x").searchParams.get("q")).toBe("a & b?=#<x>");
  });
});
