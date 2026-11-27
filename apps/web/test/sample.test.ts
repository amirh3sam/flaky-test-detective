import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { analyzeRuns } from "@ftd/core";
import { describe, expect, it } from "vitest";
import { makeZip } from "../scripts/make-zip.mjs";
import { buildManifest, isReport, SAMPLES, zipPath } from "../scripts/samples.mjs";
import { prepareSources } from "../src/lib/prepare-sources";
import { topFlaky } from "../src/lib/top-flaky";

const fixtures = join(__dirname, "..", "..", "..", "packages", "core", "fixtures");
const sampleById = (id: string) => {
  const sample = SAMPLES.find((s) => s.id === id);
  if (!sample) throw new Error(`no sample ${id}`);
  return sample;
};

function entriesOf(sample: (typeof SAMPLES)[number]) {
  const root = join(fixtures, ...sample.fixtureDir.split("/"));
  return readdirSync(root, { recursive: true })
    .map((p) => String(p).replaceAll("\\", "/"))
    .filter(isReport)
    .map((relative) => ({
      path: zipPath(sample.layout, relative),
      data: readFileSync(join(root, relative)),
    }));
}

function analyze(id: string) {
  const sample = sampleById(id);
  const zip = makeZip(entriesOf(sample));
  const data = zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer;
  const { runs, skipped } = prepareSources({ files: [], zips: [{ name: sample.zipName, data }] });
  expect(skipped).toEqual([]);
  const result = analyzeRuns({ runs });
  return { result, flaky: topFlaky(result, 50) };
}

describe("zipPath", () => {
  it("gives each single-file run its own run folder", () => {
    expect(zipPath("files-are-runs", "run07.xml")).toBe("run07/report.xml");
  });
  it("keeps run folders as they are", () => {
    expect(zipPath("run-folders", "run01-4566/a__TEST-b.xml")).toBe("run01-4566/a__TEST-b.xml");
  });
  it("only takes XML reports", () => {
    expect(["a.xml", "B.XML", "README.md", "run01/log.txt"].filter(isReport)).toEqual([
      "a.xml",
      "B.XML",
    ]);
  });
});

describe("makeZip", () => {
  it("is the same bytes whatever the order of the entries", () => {
    const a = { path: "run01/report.xml", data: new TextEncoder().encode("<a/>") };
    const b = { path: "run02/report.xml", data: new TextEncoder().encode("<b/>") };
    expect(makeZip([a, b])).toEqual(makeZip([b, a]));
  });
});

describe("buildManifest", () => {
  it("lists runs and files per sample", () => {
    const manifest = buildManifest(SAMPLES, {
      playwright: {
        zipBytes: 10,
        files: [
          { path: "run02/report.xml", bytes: 5 },
          { path: "run01/report.xml", bytes: 4 },
        ],
      },
      "playwright-no-retries": { zipBytes: 1, files: [{ path: "run01/report.xml", bytes: 1 }] },
      kafka: {
        zipBytes: 20,
        files: [
          { path: "run01-1/a.xml", bytes: 1 },
          { path: "run01-1/b.xml", bytes: 1 },
        ],
      },
      "ftd-ci": { zipBytes: 5, files: [{ path: "run01-9/unit-junit.xml", bytes: 1 }] },
    });
    expect(manifest.version).toBe(1);
    expect(manifest.samples[0]).toMatchObject({
      id: "playwright",
      zip: "playwright-demo.zip",
      runs: 2,
      files: 2,
      runFolders: ["run01", "run02"],
    });
    expect(manifest.samples[2]).toMatchObject({ id: "kafka", runs: 1, files: 2 });
  });
  it("refuses a sample that was not built", () => {
    expect(() => buildManifest(SAMPLES, {})).toThrow(/was not built/);
  });
});

describe("the bundled sets, through the normal import path", () => {
  it("playwright: 12 runs, 8 tests, the 2 planted retry flakes (and not the always-failing one)", () => {
    const { result, flaky } = analyze("playwright");
    expect(result.merge.runs).toHaveLength(12);
    expect(result.merge.tests).toHaveLength(8);
    expect(flaky.total).toBe(2);
    expect(flaky.top.map((t) => t.verdict)).toEqual(["flaky-retry", "flaky-retry"]);
    expect(flaky.top.map((t) => t.name).join("|")).not.toMatch(/always fails/);
  });
  it("playwright without retries: 10 runs, 8 tests, flips for the 2 planted tests", () => {
    const { result, flaky } = analyze("playwright-no-retries");
    expect(result.merge.runs).toHaveLength(10);
    expect(result.merge.tests).toHaveLength(8);
    // The 2 planted tests and the 2 reqres.in tests that hit the 429 outage; always-failing is not a flip.
    expect(flaky.total).toBe(4);
    expect(flaky.top.every((t) => t.verdict === "flipped")).toBe(true);
    expect(result.clusters).toHaveLength(4);
  });
  it("kafka: 12 runs, 18 tests, the one real retry flake", () => {
    const { result, flaky } = analyze("kafka");
    expect(result.merge.runs).toHaveLength(12);
    expect(result.merge.tests).toHaveLength(18);
    expect(flaky.total).toBe(1);
    expect(flaky.top[0]?.name).toMatch(/^testClassicClose/);
  });
  it("this project's own CI: 5 runs, 1394 tests, 2 dialects, and honestly no flaky test", () => {
    const { result, flaky } = analyze("ftd-ci");
    expect(result.merge.runs).toHaveLength(5);
    expect(result.merge.tests).toHaveLength(1394);
    expect(flaky.total).toBe(0);
    expect(result.clusters).toHaveLength(0);
    const producers = new Set(result.merge.tests.map((t) => t.id.split(":")[0]));
    expect([...producers].sort()).toEqual(["playwright", "unknown"]);
  });
  it("every sample says what is planted and where it comes from", () => {
    for (const sample of SAMPLES) {
      expect(sample.planted.length).toBeGreaterThan(0);
      expect(sample.source).not.toBe("");
      expect(sample.licence).not.toBe("");
    }
  });
});
