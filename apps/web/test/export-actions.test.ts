import { readFileSync } from "node:fs";
import { join } from "node:path";
import { analyzeRuns } from "@ftd/core";
import { describe, expect, it } from "vitest";
import {
  buildQuarantine,
  buildReport,
  cleanTitle,
  copiedMessage,
  downloadedMessage,
  exportFilename,
  fileDate,
  normalizeTopN,
  quarantineCount,
  quarantineVerdicts,
} from "../src/lib/export-actions";

const dir = join(
  __dirname,
  "..",
  "..",
  "..",
  "packages",
  "core",
  "fixtures",
  "playwright",
  "template-retries",
);
const result = analyzeRuns({
  runs: [1, 2, 3, 4, 5].map((n) => ({
    name: `run0${n}`,
    files: [{ name: "r.xml", text: readFileSync(join(dir, `run0${n}.xml`), "utf8") }],
  })),
});

describe("file names", () => {
  const now = new Date(2026, 10, 26, 23, 59);
  it("uses the date of the newest run (UTC)", () => {
    const runs = [{ startedAt: "2026-11-03T10:00:00Z" }, { startedAt: "2026-11-07T23:30:00Z" }, {}];
    expect(fileDate(runs, now)).toBe("2026-11-07");
    expect(exportFilename("report", runs, now)).toBe("flaky-report-2026-11-07.md");
    expect(exportFilename("quarantine-text", runs, now)).toBe("flaky-quarantine-2026-11-07.txt");
    expect(exportFilename("quarantine-json", runs, now)).toBe("flaky-quarantine-2026-11-07.json");
  });
  it("falls back to today (local) when no run has a valid date", () => {
    expect(fileDate([], now)).toBe("2026-11-26");
    expect(fileDate([{ startedAt: "not a date" }, {}], now)).toBe("2026-11-26");
    expect(fileDate([{ startedAt: "+275760-09-13T00:00:00Z" }], now)).toBe("2026-11-26");
    expect(fileDate([{ startedAt: "+012345-01-01T00:00:00Z" }], now)).toBe("2026-11-26");
  });
});

describe("options", () => {
  it("cleans the title and keeps only the three top-N choices", () => {
    expect(cleanTitle("  \n  ")).toBeUndefined();
    expect(cleanTitle("  Nightly\n  build  ")).toBe("Nightly build");
    expect([...(cleanTitle("x".repeat(500)) ?? "")]).toHaveLength(100);
    expect(normalizeTopN(20)).toBe(20);
    expect(normalizeTopN(7)).toBe(10);
    expect(normalizeTopN(Number.NaN)).toBe(10);
  });
  it("adds consistently failing only on request", () => {
    expect(quarantineVerdicts(false)).not.toContain("consistently-failing");
    expect(quarantineVerdicts(true)).toContain("consistently-failing");
  });
  it("words the status lines", () => {
    expect(copiedMessage(1234)).toBe("Copied 1,234 characters");
    expect(copiedMessage(1)).toBe("Copied 1 character");
    expect(downloadedMessage("a.md")).toBe("Downloaded a.md");
  });
});

describe("core calls", () => {
  it("builds the report with title and top N", () => {
    const md = buildReport(result, { title: "My <b>report</b>", topN: 10 });
    expect(md.startsWith("# ")).toBe(true);
    expect(md.split(/\r?\n/)[0]).toBe("# My &lt;b&gt;report&lt;/b&gt;");
    expect(md).toContain("flaky (passed on retry)");
    expect(buildReport(result, { title: "", topN: 10 })).toBe(
      buildReport(result, { title: " ", topN: 99 }),
    );
  });
  it("builds the quarantine list with and without consistently failing", () => {
    const plain = buildQuarantine(result, false);
    const all = buildQuarantine(result, true);
    expect(plain.text.trim().split("\n")).toHaveLength(2);
    expect(JSON.parse(plain.json).format).toBe("ftd-quarantine");
    expect(quarantineCount(result, false)).toBe(2);
    expect(quarantineCount(result, true)).toBeGreaterThan(2);
    expect(all.text.trim().split("\n")).toHaveLength(quarantineCount(result, true));
  });
});
