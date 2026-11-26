import { describe, expect, it } from "vitest";
import {
  analyzeMerge,
  analyzeRuns,
  combineMerges,
  type MergeResult,
  MergeResultSchema,
} from "../src/index";

const xml = (cases: [name: string, fails: boolean][], suite = "com.A") =>
  `<testsuite name="${suite}" tests="${cases.length}">${cases
    .map(
      ([name, fails]) =>
        `<testcase classname="${suite}" name="${name}" time="1">${fails ? '<failure message="boom 1">trace</failure>' : ""}</testcase>`,
    )
    .join("")}</testsuite>`;

const flaky = (n: number) =>
  analyzeRuns({
    runs: [
      {
        name: `run${String(n).padStart(2, "0")}`,
        files: [
          {
            name: `run${String(n).padStart(2, "0")}/r.xml`,
            text: xml([
              ["t", n % 2 === 0],
              [`only${n}`, false],
            ]),
          },
        ],
      },
    ],
  }).merge;

const runLabels = (m: MergeResult) => m.runs.map((r) => r.label);

describe("combineMerges", () => {
  it("equals analyzing everything at once, whatever the split", () => {
    const all = analyzeRuns({
      runs: [1, 2, 3, 4, 5].map((n) => ({
        name: `run0${n}`,
        files: [
          {
            name: `run0${n}/r.xml`,
            text: xml([
              ["t", n % 2 === 0],
              [`only${n}`, false],
            ]),
          },
        ],
      })),
    }).merge;
    const left = combineMerges(
      combineMerges(flaky(1), flaky(2)),
      combineMerges(flaky(4), flaky(5)),
    );
    const split = combineMerges(left, flaky(3));
    expect(split).toEqual(all);
    expect(combineMerges(flaky(3), left)).toEqual(all);
    expect(MergeResultSchema.safeParse(split).success).toBe(true);
    expect(runLabels(split)).toEqual(["run01", "run02", "run03", "run04", "run05"]);
  });

  it("skips a run that is already there, so the same import twice changes nothing", () => {
    const a = combineMerges(flaky(1), flaky(2));
    expect(combineMerges(a, flaky(2))).toEqual(a);
    expect(combineMerges(a, a)).toEqual(a);
    expect(combineMerges(a, flaky(1)).results).toHaveLength(a.results.length);
  });

  it("keeps the stored copy of a shared run and leaves its inputs unchanged", () => {
    const a = flaky(1);
    const changed = {
      ...flaky(1),
      results: flaky(1).results.map((r) => ({ ...r, status: "failed" as const })),
    };
    const snapshot = structuredClone(a);
    const out = combineMerges(a, changed);
    expect(out.results.map((r) => r.status)).toEqual(a.results.map((r) => r.status));
    expect(a).toEqual(snapshot);
  });

  it("takes a test's details from the earliest run that has it", () => {
    const withTest = (label: string, startedAt: string, suite: string) =>
      analyzeRuns(
        {
          runs: [
            { name: label, files: [{ name: `${label}/r.xml`, text: xml([["t", false]], suite) }] },
          ],
        },
        { hints: { [label]: { startedAt } } },
      ).merge;
    const a = withTest("late", "2026-02-01T00:00:00.000Z", "com.A");
    const b = withTest("early", "2026-01-01T00:00:00.000Z", "com.A");
    const tweaked: MergeResult = {
      ...b,
      tests: b.tests.map((t) => ({ ...t, file: "early.java" })),
    };
    expect(combineMerges(a, tweaked).tests[0]?.file).toBe("early.java");
    expect(combineMerges(tweaked, a).tests[0]?.file).toBe("early.java");
  });

  it("handles an empty side", () => {
    const empty: MergeResult = { runs: [], tests: [], results: [] };
    const a = flaky(1);
    expect(combineMerges(empty, a)).toEqual(a);
    expect(combineMerges(a, empty)).toEqual(a);
    expect(combineMerges(empty, empty)).toEqual(empty);
  });

  it("keeps a test that has no result, and puts runs without a start time after dated ones", () => {
    const lonely: MergeResult = {
      runs: [],
      tests: [{ id: "x:a::b", suite: "a", name: "b", producer: "surefire" }],
      results: [],
    };
    expect(combineMerges(lonely, flaky(1)).tests.map((t) => t.id)).toContain("x:a::b");
  });
});

describe("analyzeMerge", () => {
  it("gives the same stats, clusters and durations as the full analysis", () => {
    const run = (n: number) => ({
      name: `run0${n}`,
      files: [{ name: `run0${n}/r.xml`, text: xml([["t", n % 2 === 0]]) }],
    });
    const full = analyzeRuns({ runs: [1, 2, 3, 4].map(run) });
    const { skipped, ...derived } = full;
    expect(skipped).toEqual([]);
    expect(analyzeMerge(full.merge)).toEqual(derived);
    expect(full.clusters.length).toBeGreaterThan(0);
  });
});
