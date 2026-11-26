import { analyzeRuns } from "@ftd/core";
import { describe, expect, it } from "vitest";
import { topFlaky } from "../src/lib/top-flaky";

const run = (name: string, cases: Record<string, boolean>) => ({
  name,
  files: [
    {
      name: `${name}.xml`,
      text: `<testsuite name="s">${Object.entries(cases)
        .map(
          ([title, ok]) =>
            `<testcase classname="s" name="${title}">${ok ? "" : '<failure message="x"/>'}</testcase>`,
        )
        .join("")}</testsuite>`,
    },
  ],
});

describe("topFlaky", () => {
  const result = analyzeRuns({
    runs: [
      run("r1", { flip: true, steady: true, down: false }),
      run("r2", { flip: false, steady: true, down: false }),
      run("r3", { flip: true, steady: true, down: false }),
    ],
  });

  it("lists only flaky verdicts with names, and counts them all", () => {
    const { total, top } = topFlaky(result);
    expect(total).toBe(1);
    expect(top).toHaveLength(1);
    expect(top[0]?.name).toBe("flip");
    expect(top[0]?.verdict).toBe("flipped");
  });

  it("caps the list but not the total", () => {
    expect(topFlaky(result, 0)).toMatchObject({ total: 1, top: [] });
  });
});
