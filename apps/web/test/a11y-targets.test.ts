import { describe, expect, it } from "vitest";
import { pitchFor } from "../src/lib/test-detail";

describe("timeline marker size (WCAG 2.5.8)", () => {
  it("never makes a marker column narrower than 24 px, however many runs", () => {
    for (const runs of [1, 16, 17, 40, 41, 500, 100_000])
      expect(pitchFor(runs), `${runs} runs`).toBeGreaterThanOrEqual(24);
  });
});
