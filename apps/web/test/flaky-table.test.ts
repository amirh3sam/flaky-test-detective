import { analyzeRuns } from "@ftd/core";
import { describe, expect, it } from "vitest";
import {
  buildRows,
  clip,
  commitText,
  countByVerdict,
  dateRangeText,
  defaultFilters,
  type FlakyRow,
  filterRows,
  isDefaultFilters,
  nextSort,
  paginate,
  sortRows,
  suitesOf,
  summarizeRuns,
} from "../src/lib/flaky-table";

type Outcome = "pass" | "fail" | "retry";

const xml = (cases: Record<string, Outcome>, suite: string, time: string) => {
  const body = Object.entries(cases)
    .map(([name, outcome]) => {
      const inner =
        outcome === "fail"
          ? '<failure message="boom"/>'
          : outcome === "retry"
            ? '<flakyFailure message="first try"/>'
            : "";
      return `<testcase classname="${suite}" name="${name}" time="1">${inner}</testcase>`;
    })
    .join("");
  return `<testsuite name="${suite}" timestamp="${time}">${body}</testsuite>`;
};

const run = (n: number, a: Record<string, Outcome>, b: Record<string, Outcome>) => ({
  name: `run${n}`,
  files: [
    { name: `run${n}/a.xml`, text: xml(a, "alpha.Suite", `2026-11-0${n}T10:00:00Z`) },
    { name: `run${n}/b.xml`, text: xml(b, "beta.Suite", `2026-11-0${n}T10:00:00Z`) },
  ],
});

const result = analyzeRuns({
  runs: [
    run(1, { flip: "pass", down: "fail", ok: "pass" }, { retry: "retry", zed: "pass" }),
    run(2, { flip: "fail", down: "fail", ok: "pass" }, { retry: "retry", zed: "pass" }),
    run(3, { flip: "pass", down: "fail", ok: "pass" }, { retry: "retry", zed: "fail" }),
    run(4, { flip: "pass", down: "fail", ok: "pass" }, { retry: "retry", zed: "fail" }),
  ],
});
const rows = buildRows(result);
const byName = (name: string) => rows.find((row) => row.name === name) as FlakyRow;

describe("buildRows", () => {
  it("keeps the core order and numbers the rows from 1", () => {
    expect(rows.map((r) => r.testId)).toEqual(result.stats.map((s) => s.testId));
    expect(rows.map((r) => r.rank)).toEqual(rows.map((_, i) => i + 1));
    expect(rows[0]?.verdict).toBe("flaky-retry");
  });

  it("carries counts, suite and the newest result", () => {
    const flip = byName("flip");
    expect(flip).toMatchObject({ verdict: "flipped", fails: 1, runs: 4, flips: 2, last: "passed" });
    expect(flip.suite).toBe("alpha.Suite");
    expect(byName("zed").last).toBe("failed");
    expect(byName("retry")).toMatchObject({ retriesPassed: 4, lastOnRetry: true });
  });
});

describe("filterRows", () => {
  it("shows the flaky verdicts by default, not stable or always-failing tests", () => {
    const shown = filterRows(rows, defaultFilters());
    expect(shown.map((r) => r.name).sort()).toEqual(["flip", "retry", "zed"]);
    expect(isDefaultFilters(defaultFilters())).toBe(true);
  });

  it("adds a verdict when it is ticked", () => {
    const filters = {
      ...defaultFilters(),
      verdicts: new Set(["consistently-failing" as const]),
    };
    expect(filterRows(rows, filters).map((r) => r.name)).toEqual(["down"]);
    expect(isDefaultFilters(filters)).toBe(false);
  });

  it("searches name and suite, ignoring case and outer spaces", () => {
    const all = { ...defaultFilters(), verdicts: new Set(countKeys()) };
    expect(filterRows(rows, { ...all, query: "  FLI " }).map((r) => r.name)).toEqual(["flip"]);
    expect(filterRows(rows, { ...all, query: "beta" })).toHaveLength(2);
    expect(filterRows(rows, { ...all, query: "no such test" })).toEqual([]);
  });

  it("treats the query as plain text, not a pattern", () => {
    expect(filterRows(rows, { ...defaultFilters(), query: ".*" })).toEqual([]);
  });

  it("filters by suite", () => {
    const shown = filterRows(rows, { ...defaultFilters(), suite: "beta.Suite" });
    expect(shown.map((r) => r.name).sort()).toEqual(["retry", "zed"]);
  });

  it("lists suites and verdict counts", () => {
    expect(suitesOf(rows)).toEqual(["alpha.Suite", "beta.Suite"]);
    const counts = countByVerdict(rows);
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(rows.length);
    expect(counts["consistently-failing"]).toBe(1);
  });
});

function countKeys() {
  return Object.keys(countByVerdict(rows)) as (keyof ReturnType<typeof countByVerdict>)[];
}

describe("sortRows", () => {
  it("keeps the core order without a sort and does not touch the input", () => {
    const copy = [...rows];
    expect(sortRows(rows, undefined).map((r) => r.rank)).toEqual(copy.map((r) => r.rank));
    expect(rows).toEqual(copy);
  });

  it("sorts by name, score, fails and flips in both directions, ties by rank", () => {
    expect(sortRows(rows, { key: "name", dir: "asc" }).map((r) => r.name)).toEqual(
      [...rows.map((r) => r.name)].sort((a, b) => a.localeCompare(b)),
    );
    const byScore = sortRows(rows, { key: "score", dir: "desc" });
    expect(byScore.map((r) => r.score)).toEqual(rows.map((r) => r.score).sort((a, b) => b - a));
    const fails = sortRows(rows, { key: "fails", dir: "desc" });
    expect(fails[0]?.name).toBe("down");
    const flips = sortRows(rows, { key: "flips", dir: "asc" });
    expect(flips.at(-1)?.flips).toBe(Math.max(...rows.map((r) => r.flips)));
    const tied = sortRows(rows, { key: "flips", dir: "desc" }).filter((r) => r.flips === 0);
    expect(tied.map((r) => r.rank)).toEqual(tied.map((r) => r.rank).sort((a, b) => a - b));
  });

  it("cycles first direction, the other direction, then back to the core order", () => {
    const first = nextSort(undefined, "name");
    expect(first).toEqual({ key: "name", dir: "asc" });
    const second = nextSort(first, "name");
    expect(second).toEqual({ key: "name", dir: "desc" });
    expect(nextSort(second, "name")).toBeUndefined();
    expect(nextSort(undefined, "score")).toEqual({ key: "score", dir: "desc" });
    expect(nextSort({ key: "score", dir: "desc" }, "flips")).toEqual({ key: "flips", dir: "desc" });
  });
});

describe("paginate", () => {
  const items = Array.from({ length: 120 }, (_, i) => i);

  it("slices a page and reports the range", () => {
    const page = paginate(items, 2, 50);
    expect(page).toMatchObject({ page: 2, pages: 3, total: 120, from: 51, to: 100 });
    expect(page.items[0]).toBe(50);
    expect(paginate(items, 3, 50)).toMatchObject({ from: 101, to: 120 });
  });

  it("clamps a page that is out of range (a filter just shrank the list)", () => {
    expect(paginate(items, 99, 50).page).toBe(3);
    expect(paginate(items, 0, 50).page).toBe(1);
    expect(paginate(items, Number.NaN, 50).page).toBe(1);
  });

  it("handles an empty list and a bad size", () => {
    expect(paginate([], 1, 50)).toMatchObject({ pages: 1, from: 0, to: 0, items: [] });
    expect(paginate(items, 1, 0).items).toHaveLength(1);
  });
});

describe("run header text", () => {
  it("says commit unknown when no run has a commit", () => {
    const summary = summarizeRuns(result.merge.runs);
    expect(summary.runs).toBe(4);
    expect(summary.withCommit).toBe(0);
    expect(commitText(summary)).toBe("commit unknown");
    expect(dateRangeText(summary)).toBe("2026-11-01 to 2026-11-04");
  });

  it("counts known commits and handles missing dates", () => {
    const base = result.merge.runs[0] as (typeof result.merge.runs)[number];
    const some = [{ ...base, commit: "abc1234" }, { ...base }];
    expect(commitText(summarizeRuns(some))).toBe("commit known for 1 of 2 runs");
    expect(commitText(summarizeRuns([{ ...base, commit: "abc1234" }]))).toBe(
      "commit known for every run",
    );
    const { startedAt: _drop, ...undated } = base;
    expect(dateRangeText(summarizeRuns([undated]))).toBe("dates unknown");
    expect(dateRangeText(summarizeRuns([base]))).toBe("2026-11-01");
  });
});

describe("clip", () => {
  it("cuts long untrusted text and leaves short text alone", () => {
    expect(clip("abc", 5)).toBe("abc");
    expect(clip("a".repeat(400)).length).toBe(301);
  });
});
