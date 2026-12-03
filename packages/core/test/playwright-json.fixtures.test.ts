import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  adaptReport,
  analyzeRuns,
  extractZip,
  flattenCases,
  identifyReport,
  parseJunit,
  parsePlaywrightJson,
} from "../src/index";
import { FIXTURES, jsonFiles, pathParts, read } from "./helpers";

const SET = join(FIXTURES, "playwright-json", "template-retries");
const files = jsonFiles(SET).sort();
const name = (path: string) => pathParts(path).slice(1).join("/");
const RANDOM = "random failure ~30% of attempts";
const RACE = "race against a tight timeout";
const ALWAYS = "always fails (not flaky, consistently failing)";

const adapted = (path: string) =>
  adaptReport(parsePlaywrightJson(read(path), { fileName: name(path) }), "playwright");
const byTitle = (path: string) =>
  new Map(identifyReport(adapted(path)).map((c) => [c.identity.id.split("::")[1] ?? "", c]));

describe("playwright JSON fixtures: template-retries (11 runs, retries=2)", () => {
  it("has 11 files, every one parses to 8 tests in 3 suites of one project", () => {
    expect(files).toHaveLength(11);
    for (const path of files) {
      const report = parsePlaywrightJson(read(path));
      expect(report.suites.map((s) => [s.name, s.hostname])).toEqual([
        ["api\\users.api.spec.ts", "chromium"],
        ["planted\\flaky.spec.ts", "chromium"],
        ["ui\\login.spec.ts", "chromium"],
      ]);
      expect(flattenCases(report)).toHaveLength(8);
      expect(report.suites.every((s) => s.timestamp?.startsWith("2026-12-02T01:4"))).toBe(true);
    }
  });

  it("the planted flaky tests are retry-passes with the retry counts Playwright reported", () => {
    // [random, race] retries per run, run01..run11 (read off each report's results[] by hand)
    const expected = [
      [0, 0],
      [1, 0],
      [2, 0],
      [1, 0],
      [0, 0],
      [2, 1],
      [0, 2],
      [0, 0],
      [0, 0],
      [0, 2],
      [0, 1],
    ];
    files.forEach((path, i) => {
      const tests = byTitle(path);
      for (const [title, retries] of [
        [`chromium › Planted flaky @planted › ${RANDOM}`, expected[i]?.[0]],
        [`chromium › Planted flaky @planted › ${RACE}`, expected[i]?.[1]],
      ] as const) {
        const c = tests.get(title);
        expect(c, `${name(path)} ${title}`).toMatchObject({
          status: "passed",
          retryCount: retries,
          passedOnRetry: retries !== undefined && retries > 0,
        });
      }
    });
  });

  it("a retry-pass keeps the errors of its failed tries, without colour codes", () => {
    const c = byTitle(files[5] as string).get(`chromium › Planted flaky @planted › ${RACE}`);
    expect(c?.attempts.map((a) => [a.kind, a.status])).toEqual([
      ["rerun", "failed"],
      ["primary", "passed"],
    ]);
    const first = c?.attempts[0];
    expect(first?.message).toContain("Locator:  locator('#go')");
    expect(first?.message).toContain("Timeout:  1000ms");
    expect(first?.message).not.toContain("\u001b");
    expect(first?.stack).toContain("flaky.spec.ts");
    expect(first?.stack).not.toContain("\u001b");
  });

  it("the always-failing test fails all 3 tries in every run and stays failed", () => {
    for (const path of files) {
      const c = byTitle(path).get(`chromium › Planted flaky @planted › ${ALWAYS}`);
      expect(c).toMatchObject({ status: "failed", retryCount: 2, passedOnRetry: false });
      expect(c?.attempts.map((a) => a.status)).toEqual(["failed", "failed", "failed"]);
      expect(c?.failure?.message).toContain("planted permanent failure");
    }
  });

  it("test ids carry the project, the file in POSIX form and the describe path", () => {
    expect([...byTitle(files[0] as string).values()].map((c) => c.identity.id)).toEqual([
      "playwright:api/users.api.spec.ts::chromium › REST API Contract & Payload Verification @api @smoke › GET /users/2 returns status 200 and valid user object",
      "playwright:api/users.api.spec.ts::chromium › REST API Contract & Payload Verification @api @smoke › POST /users creates a new user record and returns status 201",
      `playwright:planted/flaky.spec.ts::chromium › Planted flaky @planted › ${RANDOM}`,
      `playwright:planted/flaky.spec.ts::chromium › Planted flaky @planted › ${RACE}`,
      `playwright:planted/flaky.spec.ts::chromium › Planted flaky @planted › ${ALWAYS}`,
      expect.stringContaining("playwright:ui/login.spec.ts::chromium › "),
      expect.stringContaining("playwright:ui/login.spec.ts::chromium › "),
      expect.stringContaining("playwright:ui/login.spec.ts::chromium › "),
    ]);
  });
});

describe("playwright JSON and JUnit from one real run (run11)", () => {
  const json = files.at(-1) as string;
  const junit = parseJunit(read(json.replace(/\.json$/, ".junit.xml.txt")));
  const fromJunit = identifyReport(adaptReport(junit));
  const fromJson = identifyReport(adapted(json));

  it("the JUnit report is detected as playwright, so its ids are comparable", () => {
    expect(fromJunit.every((c) => c.identity.producer === "playwright")).toBe(true);
  });

  it("gives the same ids, families, status, retries and duration for every test", () => {
    const summary = (list: typeof fromJson) =>
      list.map((c) => ({
        id: c.identity.id,
        family: c.identity.family,
        suite: c.identity.suite,
        name: c.identity.name,
        status: c.status,
        retryCount: c.retryCount,
        passedOnRetry: c.passedOnRetry,
        durationMs: c.durationMs,
      }));
    expect(summary(fromJson)).toEqual(summary(fromJunit));
    expect(fromJson.some((c) => c.passedOnRetry)).toBe(true);
  });

  it("one run made of both files does not double count: one result per test, still flaky", () => {
    const out = analyzeRuns({
      runs: [
        {
          name: "run11",
          files: [
            { name: "run11/run11.json", text: read(json) },
            {
              name: "run11/run11.junit.xml",
              text: read(json.replace(/\.json$/, ".junit.xml.txt")),
            },
          ],
        },
      ],
    });
    expect(out.skipped).toEqual([]);
    expect(out.merge.runs).toHaveLength(1);
    expect(out.merge.tests).toHaveLength(8);
    expect(out.merge.results).toHaveLength(8);
    expect(out.merge.results.filter((r) => r.passedOnRetry)).toHaveLength(1);
  });
});

describe("playwright JSON fixtures through analyzeRuns", () => {
  const out = analyzeRuns({
    runs: files.map((path) => ({
      name: name(path).replace(/\.json$/, ""),
      files: [{ name: name(path), text: read(path) }],
    })),
  });

  it("merges 11 runs of 8 tests in time order", () => {
    expect(out.skipped).toEqual([]);
    expect(out.merge.runs).toHaveLength(11);
    expect(out.merge.tests).toHaveLength(8);
    expect(out.merge.results).toHaveLength(88);
    expect(out.merge.runs.map((r) => r.label)).toEqual(
      Array.from({ length: 11 }, (_, i) => `run${String(i + 1).padStart(2, "0")}`),
    );
    for (const run of out.merge.runs) {
      expect(run.producer).toBe("playwright");
      expect(run.startedAt).toMatch(/^2026-12-02T01:4\d:/);
      expect(run.commit).toBeUndefined();
    }
  });

  it("flags the two planted flaky tests as flaky-retry and the permanent failure as consistently failing", () => {
    const verdict = (title: string) => out.stats.find((s) => s.testId.endsWith(title))?.verdict;
    expect(verdict(RANDOM)).toBe("flaky-retry");
    expect(verdict(RACE)).toBe("flaky-retry");
    expect(verdict(ALWAYS)).toBe("consistently-failing");
    expect(out.stats.filter((s) => s.verdict === "flaky-retry")).toHaveLength(2);
    const random = out.stats.find((s) => s.testId.endsWith(RANDOM));
    const race = out.stats.find((s) => s.testId.endsWith(RACE));
    expect(random).toMatchObject({ runs: 11, retriesPassed: 4 });
    expect(race).toMatchObject({ runs: 11, retriesPassed: 4 });
  });

  it("clusters the planted failure and the timeout separately", () => {
    expect(out.clusters.length).toBeGreaterThanOrEqual(2);
    expect(out.clusters.some((c) => c.example.includes("planted permanent failure"))).toBe(true);
  });
});

describe("playwright JSON fixtures inside a zip", () => {
  it("gives the same analysis as the loose files", () => {
    const asRuns = (list: { path: string; text: string }[]) =>
      list.map((file) => ({ name: file.path, files: [{ name: file.path, text: file.text }] }));
    const loose = files.map((path) => ({ path: name(path), text: read(path) }));
    const zipped = extractZip(
      zipSync(Object.fromEntries(loose.map((f) => [f.path, strToU8(f.text)]))),
      "artifact.zip",
    );
    expect(zipped.skipped).toEqual([]);
    expect(zipped.files).toHaveLength(11);
    const stripPrefix = zipped.files.map((f) => ({
      path: f.path.replace(/^artifact\.zip\//, ""),
      text: f.text,
    }));
    const a = analyzeRuns({ runs: asRuns(loose) });
    const b = analyzeRuns({ runs: asRuns(stripPrefix) });
    expect(b.skipped).toEqual([]);
    expect(b.stats).toEqual(a.stats);
  });
});
