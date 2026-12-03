import { describe, expect, it } from "vitest";
import { analyzeRuns, trendSeries } from "../src/index";
import { perfReports } from "./perf-data";

// NFR: 30 runs x 2,000 tests (60k results) analyzed in under 5 s. Run alone with `npm run test:perf`
// (measured: 3 to 3.7 s, see docs/DECISIONS.md "Performance (NFR)"). Not part of `npm test`: with every
// test file running in parallel the same analysis took 10.8 s, so a time limit there would be flaky.
describe("perf: 60k results", () => {
  const files = perfReports();
  const bytes = files.reduce((sum, file) => sum + file.xml.length, 0);

  it("generates the same data every time", () => {
    expect(perfReports({ runs: 2, testsPerRun: 50 })).toEqual(
      perfReports({ runs: 2, testsPerRun: 50 }),
    );
    expect(files).toHaveLength(30);
  });

  it("analyzeRuns on 30 x 2,000 results stays under 5 s", () => {
    const runs = files.map((file) => ({
      name: file.name,
      files: [{ name: file.name, text: file.xml }],
    }));
    const started = performance.now();
    const result = analyzeRuns({ runs });
    const ms = performance.now() - started;
    console.log(
      `[perf] analyzeRuns: ${result.merge.results.length} results, ${(bytes / 1048576).toFixed(1)} MB XML, ${ms.toFixed(0)} ms`,
    );
    expect(result.skipped).toEqual([]);
    expect(result.merge.runs).toHaveLength(30);
    expect(result.merge.tests).toHaveLength(2000);
    expect(result.merge.results).toHaveLength(60_000);
    const failed = result.merge.results.filter(
      (r) => r.status === "failed" || r.status === "error",
    ).length;
    expect(failed / 60_000).toBeGreaterThan(0.02);
    expect(failed / 60_000).toBeLessThan(0.05);
    expect(result.stats.some((s) => s.verdict === "flipped" || s.verdict.startsWith("flaky"))).toBe(
      true,
    );
    expect(result.clusters.length).toBeGreaterThan(0);
    // Shared CI runners are slower than a laptop; the check is local-only (`npm run test:perf`), the slack is for safety.
    expect(ms).toBeLessThan(process.env.CI ? 10_000 : 5000);
  });

  it("trendSeries on the same 60k results stays under 1 s (one pass, not one scoring per run)", () => {
    const runs = files.map((file) => ({
      name: file.name,
      files: [{ name: file.name, text: file.xml }],
    }));
    const { merge } = analyzeRuns({ runs });
    const started = performance.now();
    const points = trendSeries(merge);
    const ms = performance.now() - started;
    console.log(`[perf] trendSeries: ${points.length} runs, ${ms.toFixed(0)} ms`);
    expect(points).toHaveLength(30);
    expect(ms).toBeLessThan(process.env.CI ? 2000 : 1000);
  });
});
