import { analyzeRuns, type MergeResult } from "@ftd/core";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { prepareSources } from "../src/lib/prepare-sources";
import {
  buildProjectFile,
  overlapNote,
  projectFileName,
  projectName,
  readProjectFiles,
  splitProjectFiles,
} from "../src/lib/project-file";

const xml = (n: number) =>
  `<testsuite name="s" tests="1"><testcase classname="s" name="t"${
    n % 2 === 0 ? '><failure message="boom">trace</failure></testcase>' : "/>"
  }</testsuite>`;

const merge = (): MergeResult =>
  analyzeRuns({
    runs: [1, 2, 3].map((n) => ({
      name: `run0${n}`,
      files: [{ name: `run0${n}/r.xml`, text: xml(n) }],
    })),
  }).merge;

describe("splitProjectFiles", () => {
  it("sends .json files to the project reader and keeps the rest", () => {
    const { projectFiles, others } = splitProjectFiles([
      { path: "a.xml" },
      { path: "b.ftd-project.json" },
      { path: "C.JSON" },
    ]);
    expect(projectFiles.map((f) => f.path)).toEqual(["b.ftd-project.json", "C.JSON"]);
    expect(others.map((f) => f.path)).toEqual(["a.xml"]);
  });
});

describe("readProjectFiles", () => {
  it("returns the merge of a good file", () => {
    const original = merge();
    const { merge: back, skipped } = readProjectFiles([
      { path: "p.ftd-project.json", text: buildProjectFile(original, false) },
    ]);
    expect(back).toEqual(original);
    expect(skipped).toEqual([]);
  });

  it("skips a bad file with a reason and still reads the good one", () => {
    const { merge: back, skipped } = readProjectFiles([
      { path: "broken.ftd-project.json", text: "{ not json" },
      { path: "other.json", text: '{"hello":1}' },
      { path: "good.ftd-project.json", text: buildProjectFile(merge(), false) },
    ]);
    expect(back.runs).toHaveLength(3);
    expect(skipped.map((s) => [s.file, s.reason])).toEqual([
      ["broken.ftd-project.json", "Not valid JSON"],
      ["other.json", "Not a Flaky Test Detective project file"],
    ]);
  });
});

describe("names", () => {
  it("says sample for sample data", () => {
    expect(projectName(true)).toMatch(/sample/i);
    expect(projectName(false)).not.toMatch(/sample/i);
    const now = new Date(2026, 0, 5);
    expect(projectFileName([], now, false)).toBe("flaky-project-2026-01-05.ftd-project.json");
    expect(projectFileName([], now, true)).toBe("flaky-project-sample-2026-01-05.ftd-project.json");
    expect(JSON.parse(buildProjectFile(merge(), true)).project.name).toMatch(/sample/i);
  });
});

describe("overlap and budget", () => {
  it("counts project-file runs that are already in the drop", () => {
    const original = merge();
    const known = new Set(original.runs.slice(0, 2).map((r) => r.id));
    const text = buildProjectFile(original, false);
    const { overlapRuns, merge: back } = readProjectFiles(
      [
        { path: "a.ftd-project.json", text },
        { path: "b.ftd-project.json", text },
      ],
      known,
    );
    expect(overlapRuns).toBe(2 + 3);
    expect(back.runs).toHaveLength(3);
    expect(overlapNote(1)).toBe("1 run was already present and skipped.");
    expect(overlapNote(5)).toBe("5 runs were already present and skipped.");
  });

  it("takes project-file text out of the shared import budget", () => {
    const bytes = zipSync({ "run01/a.xml": strToU8("<testsuites/>") });
    const data = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
    const budget = 200 * 1024 * 1024;
    const free = prepareSources({ files: [], zips: [{ name: "z.zip", data }] }, 0);
    expect(free.skipped).toEqual([]);
    const used = prepareSources({ files: [], zips: [{ name: "z.zip", data }] }, budget);
    expect(used.skipped.length).toBeGreaterThan(0);
  });
});
