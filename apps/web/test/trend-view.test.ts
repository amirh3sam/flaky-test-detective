import { describe, expect, it } from "vitest";
import {
  axisLabel,
  buildBars,
  buildLine,
  chartLabel,
  dateOf,
  describeSeries,
  niceAxis,
  PERCENT_AXIS,
  percentText,
  plotLeft,
  plotRight,
  seriesFacts,
  xAt,
  yAt,
} from "../src/lib/trend-view";

describe("niceAxis", () => {
  it("rounds the top up to 1, 2 or 5 times a power of ten, with at most 5 gridlines", () => {
    expect(niceAxis(0)).toEqual({ top: 1, ticks: [0, 1] });
    expect(niceAxis(1).ticks).toEqual([0, 1]);
    expect(niceAxis(3)).toEqual({ top: 3, ticks: [0, 1, 2, 3] });
    expect(niceAxis(7)).toEqual({ top: 8, ticks: [0, 2, 4, 6, 8] });
    expect(niceAxis(9)).toEqual({ top: 10, ticks: [0, 5, 10] });
    expect(niceAxis(40)).toEqual({ top: 40, ticks: [0, 10, 20, 30, 40] });
    expect(niceAxis(41)).toEqual({ top: 60, ticks: [0, 20, 40, 60] });
    for (const max of [0, 1, 2, 3, 5, 8, 13, 99, 1234, 60_000]) {
      const axis = niceAxis(max);
      expect(axis.top).toBeGreaterThanOrEqual(max);
      expect(axis.ticks.length).toBeLessThanOrEqual(6);
      expect(axis.ticks.every(Number.isInteger)).toBe(true);
      expect(axis.ticks[0]).toBe(0);
      expect(axis.ticks.at(-1)).toBe(axis.top);
    }
  });
});

describe("geometry", () => {
  it("puts the first run on the left edge, the last on the right, and 0 at the bottom", () => {
    expect(xAt(0, 5)).toBe(plotLeft);
    expect(xAt(4, 5)).toBe(plotRight);
    expect(yAt(100, PERCENT_AXIS)).toBeLessThan(yAt(0, PERCENT_AXIS));
    expect(yAt(150, PERCENT_AXIS)).toBe(yAt(100, PERCENT_AXIS));
  });

  it("buildLine breaks at a gap and keeps one dot per value", () => {
    const line = buildLine([100, 50, null, 80, 90], PERCENT_AXIS);
    expect(line.dots).toHaveLength(4);
    expect(line.paths).toHaveLength(2);
    expect(line.paths[0]).toMatch(/^M[\d.]+ [\d.]+ L[\d.]+ [\d.]+$/);
    expect(line.dots.map((d) => d.lone)).toEqual([false, false, false, false]);
    expect(buildLine([5, null, 7, null, 8, 9], niceAxis(9)).dots.map((d) => d.lone)).toEqual([
      true,
      true,
      false,
      false,
    ]);
    // A lone value between two gaps is a dot without a line.
    expect(buildLine([null, 5, null], niceAxis(5)).paths).toEqual([]);
    expect(buildLine([null, 5, null], niceAxis(5)).dots).toHaveLength(1);
    expect(buildLine([null, 5, null], niceAxis(5)).dots[0]?.lone).toBe(true);
  });

  it("a step line holds the value, then jumps (H then V)", () => {
    const line = buildLine([0, 0, 2, 2], niceAxis(2), true);
    expect(line.paths).toHaveLength(1);
    expect(line.paths[0]).toMatch(/^M[\d.]+ [\d.]+( H[\d.]+ V[\d.]+){3}$/);
  });

  it("buildBars draws nothing for 0, gives other values at least 1.5 height, and stays inside the plot", () => {
    const axis = niceAxis(1000);
    const bars = buildBars(
      [
        [0, 1, 1000],
        [2, 0, 500],
      ],
      axis,
    );
    expect(bars.map((b) => [b.run, b.series])).toEqual([
      [0, 1],
      [1, 0],
      [2, 0],
      [2, 1],
    ]);
    expect(Math.min(...bars.map((b) => b.height))).toBeGreaterThanOrEqual(1.5);
    for (const b of bars) {
      expect(b.x).toBeGreaterThanOrEqual(plotLeft);
      expect(b.x + b.width).toBeLessThanOrEqual(plotRight + 0.1);
    }
    const tall = bars.find((b) => b.run === 2 && b.series === 0);
    const half = bars.find((b) => b.run === 2 && b.series === 1);
    expect((half?.height ?? 0) * 2).toBeCloseTo(tall?.height ?? 0, 0);
    expect(buildBars([[]], axis)).toEqual([]);
  });
});

describe("text", () => {
  it("formats percentages and dates", () => {
    expect(percentText(1)).toBe("100%");
    expect(percentText(2 / 3)).toBe("66.7%");
    expect(percentText(0)).toBe("0%");
    expect(dateOf("2026-11-02T23:59:59.000Z")).toBe("2026-11-02");
    expect(dateOf(undefined)).toBeUndefined();
    expect(dateOf("not a date")).toBeUndefined();
  });

  it("cuts long run labels for the axis and never treats them as markup", () => {
    expect(axisLabel("run01")).toBe("run01");
    expect(axisLabel("a".repeat(40))).toBe(`${"a".repeat(13)}…`);
    expect(axisLabel("  two\n  words ")).toBe("two words");
    expect(axisLabel("<img src=x onerror=alert(1)>")).toBe("<img src=x on…");
  });

  it("describes a series by first, last, lowest and highest, skipping gaps", () => {
    expect(seriesFacts([null, 4, 2, null, 9])).toEqual({
      first: 4,
      last: 9,
      min: 2,
      max: 9,
      known: 3,
    });
    expect(seriesFacts([null])).toBeUndefined();
    expect(describeSeries([3, 1, 5, 2], String)).toBe("first 3, last 2, lowest 1, highest 5");
    expect(describeSeries([null, null], String)).toBe("no data");
  });

  it("chartLabel names the chart, the run count and every series", () => {
    const label = chartLabel("Flips and retry-passes per run", 4, [
      { name: "Flips", values: [0, 3, 1, 0], format: String },
      { name: "Retry-passes", values: [1, 1, 0, 2], format: String },
    ]);
    expect(label).toBe(
      "Flips and retry-passes per run, 4 runs. Flips: first 0, last 0, lowest 0, highest 3. Retry-passes: first 1, last 2, lowest 0, highest 2.",
    );
    expect(
      chartLabel("Pass rate per run", 1, [
        { name: "Pass rate", values: [100], format: (n) => `${n}%` },
      ]),
    ).toBe("Pass rate per run, 1 run. first 100%, last 100%, lowest 100%, highest 100%.");
  });
});
