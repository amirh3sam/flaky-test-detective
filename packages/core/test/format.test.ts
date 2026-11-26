import { describe, expect, it } from "vitest";
import { formatDuration } from "../src/index";

describe("formatDuration", () => {
  it("uses ms, s, min and h with one decimal and no trailing zero", () => {
    expect(formatDuration(0)).toBe("0 ms");
    expect(formatDuration(42.4)).toBe("42 ms");
    expect(formatDuration(850.4)).toBe("850 ms");
    expect(formatDuration(1000)).toBe("1 s");
    expect(formatDuration(2500)).toBe("2.5 s");
    expect(formatDuration(12_340)).toBe("12.3 s");
    expect(formatDuration(60_000)).toBe("1 min");
    expect(formatDuration(125_000)).toBe("2.1 min");
    expect(formatDuration(558_000)).toBe("9.3 min");
    expect(formatDuration(5_400_000)).toBe("1.5 h");
  });

  it("rounds first, then picks the unit, so no value reads as 1000 ms, 60 s or 60 min", () => {
    expect(formatDuration(999.4)).toBe("999 ms");
    expect(formatDuration(999.6)).toBe("1 s");
    expect(formatDuration(59_940)).toBe("59.9 s");
    expect(formatDuration(59_990)).toBe("1 min");
    expect(formatDuration(3_599_950)).toBe("1 h");
  });

  it("does not print nonsense for bad input", () => {
    expect(formatDuration(Number.NaN)).toBe("unknown");
    expect(formatDuration(-5)).toBe("unknown");
    expect(formatDuration(Number.POSITIVE_INFINITY)).toBe("unknown");
  });
});
