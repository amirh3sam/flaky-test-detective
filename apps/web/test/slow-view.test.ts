import { analyzeRuns } from "@ftd/core";
import { describe, expect, it } from "vitest";
import {
  buildSparkline,
  cvLabel,
  formatCv,
  MAX_DOTS,
  slowLists,
  sparklineLabel,
  summarizeSeries,
} from "../src/lib/slow-view";

describe("cvLabel and formatCv", () => {
  it("reads the thresholds in plain words", () => {
    expect(cvLabel(0)).toBe("steady");
    expect(cvLabel(0.19)).toBe("steady");
    expect(cvLabel(0.2)).toBe("variable");
    expect(cvLabel(0.49)).toBe("variable");
    expect(cvLabel(0.5)).toBe("very variable");
    expect(cvLabel(3)).toBe("very variable");
    expect(cvLabel(undefined)).toBe("not enough data");
    expect(formatCv(0.6449)).toBe("0.64");
    expect(formatCv(undefined)).toBe("-");
  });
});

describe("summarizeSeries and sparklineLabel", () => {
  it("summarizes min, median and max and counts gaps", () => {
    expect(summarizeSeries([100, null, 300, 200])).toEqual({
      samples: 3,
      missing: 1,
      min: 100,
      median: 200,
      max: 300,
    });
    expect(summarizeSeries([null, null])).toEqual({ samples: 0, missing: 2 });
    expect(summarizeSeries([10, 30]).median).toBe(20);
  });

  it("writes a spoken label", () => {
    expect(sparklineLabel([1000, null, 3000])).toBe(
      "Duration over 3 runs: min 1 s, median 2 s, max 3 s, 1 without a time",
    );
    expect(sparklineLabel([null, null])).toBe("No durations in 2 runs");
    expect(sparklineLabel([])).toBe("No runs");
    expect(sparklineLabel([2500])).toBe("Duration over 1 runs: min 2.5 s, median 2.5 s, max 2.5 s");
  });
});

describe("buildSparkline", () => {
  it("draws one line through neighbouring runs and a dot per run", () => {
    const spark = buildSparkline([10, 20, 40], 100, 20, 0);
    expect(spark.points).toEqual([
      { x: 0, y: 15 },
      { x: 50, y: 10 },
      { x: 100, y: 0 },
    ]);
    expect(spark.lines).toEqual(["M0 15 L50 10 L100 0"]);
  });

  it("breaks the line at a gap instead of drawing a zero", () => {
    const spark = buildSparkline([10, 10, null, 10, null, 10, 10], 120, 28, 3);
    expect(spark.points).toHaveLength(5);
    // Two stretches of neighbouring runs, each a path of its own; no point sits on the baseline.
    expect(spark.lines).toHaveLength(2);
    expect(spark.lines[0]?.match(/[ML]/g)).toHaveLength(2);
    expect(spark.lines[1]?.match(/[ML]/g)).toHaveLength(2);
    // Run 4 (index 3) is alone between two gaps: a dot, but in no line.
    const lone = spark.points[2];
    expect(lone).toBeDefined();
    const coords = `${lone?.x} ${lone?.y}`;
    expect(spark.lines.some((line) => line.includes(coords))).toBe(false);
    expect(spark.points.every((p) => p.y < spark.baseline)).toBe(true);
  });

  it("draws equal values as a flat line and zeros on the baseline", () => {
    const flat = buildSparkline([50, 50, 50, 50], 120, 28, 3);
    expect(new Set(flat.points.map((p) => p.y)).size).toBe(1);
    expect(flat.points[0]?.y).toBe(3);
    const zeros = buildSparkline([0, 0, 0], 120, 28, 3);
    expect(zeros.points.every((p) => p.y === zeros.baseline)).toBe(true);
    expect(zeros.baseline).toBe(25);
    expect([zeros.left, zeros.right]).toEqual([3, 117]);
  });

  it("handles a long series: one line through every run", () => {
    const series = Array.from({ length: 100 }, (_, i) => (i % 7) + 1);
    const spark = buildSparkline(series);
    expect(spark.points).toHaveLength(100);
    expect(spark.lines).toHaveLength(1);
    expect(spark.lines[0]?.match(/[ML]/g)).toHaveLength(100);
    expect(MAX_DOTS).toBe(30);
    expect(series.length).toBeGreaterThan(MAX_DOTS);
  });

  it("keeps the points inside the box and handles edge cases", () => {
    for (const series of [[5], [null], [], [0, 0, 0], [1, null, null, 9]]) {
      const spark = buildSparkline(series, 120, 28, 3);
      for (const p of spark.points) {
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.x).toBeLessThanOrEqual(120);
        expect(p.y).toBeGreaterThanOrEqual(0);
        expect(p.y).toBeLessThanOrEqual(28);
      }
    }
    expect(buildSparkline([null, null]).points).toEqual([]);
    expect(buildSparkline([5]).lines).toEqual([]);
    expect(buildSparkline([5]).points).toEqual([{ x: 60, y: 3 }]);
  });
});

const xml = (cases: Record<string, number>, suite: string) =>
  `<testsuite name="${suite}">${Object.entries(cases)
    .map(([n, t]) => `<testcase classname="${suite}" name="${n}" time="${t}"/>`)
    .join("")}</testsuite>`;

const result = analyzeRuns({
  runs: [1, 2, 3].map((n) => ({
    name: `run${n}`,
    files: [
      {
        name: `run${n}/a.xml`,
        text: xml({ slow: 30 + n, wobbly: n === 2 ? 5 : 1, quick: 0.01 }, "alpha"),
      },
      { name: `run${n}/b.xml`, text: xml({ other: 2 }, "beta") },
    ],
  })),
});

describe("slowLists", () => {
  it("returns core's lists, filtered by suite and limited", () => {
    const all = slowLists(result.durations, "", 20);
    expect(all.suites).toEqual(["alpha", "beta"]);
    expect(all.slowest[0]?.name).toBe("slow");
    expect(all.variable[0]?.name).toBe("wobbly");
    // The 10 ms test is under the 100 ms guard, so it never ranks as variable.
    expect(all.variable.map((r) => r.name)).not.toContain("quick");

    const beta = slowLists(result.durations, "beta", 20);
    expect(beta.slowest.map((r) => r.name)).toEqual(["other"]);
    expect(slowLists(result.durations, "", 1).slowest).toHaveLength(1);
  });
});
