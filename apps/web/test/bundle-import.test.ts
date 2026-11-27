import { type Bundle, bundleText } from "@ftd/core";
import { describe, expect, it } from "vitest";
import { isBundleFile, readBundleFiles, splitBundleFiles } from "../src/lib/bundle-import";

const xml = (fail: boolean) =>
  `<testsuite name="s" tests="1"><testcase classname="s" name="t"${
    fail ? '><failure message="boom">trace</failure></testcase>' : "/>"
  }</testsuite>`;

const bundle: Bundle = {
  format: "ftd-bundle",
  version: 1,
  runs: [1, 2, 3].map((n) => ({
    meta: { label: `#${n}`, commit: `abcdef123456${n}`, ciRunUrl: `https://ci.example/${n}` },
    files: [{ name: `r/run0${n}/a.xml`, content: xml(n === 2) }],
  })),
};
const text = bundleText(bundle);

describe("isBundleFile / splitBundleFiles", () => {
  it("knows bundles by name or by the format mark, and leaves other json alone", () => {
    expect(isBundleFile({ path: "x.FTD.json", text: "{}" })).toBe(true);
    expect(isBundleFile({ path: "x.json", text })).toBe(true);
    expect(isBundleFile({ path: "x.json", text: '{"format":"ftd-project"}' })).toBe(false);
    expect(isBundleFile({ path: "x.ftd-project.json", text: "{}" })).toBe(false);
    const { bundleFiles, projectFiles } = splitBundleFiles([
      { path: "a.ftd.json", text },
      { path: "b.ftd-project.json", text: "{}" },
      { path: "c.json", text: "[]" },
    ]);
    expect(bundleFiles.map((f) => f.path)).toEqual(["a.ftd.json"]);
    expect(projectFiles.map((f) => f.path)).toEqual(["b.ftd-project.json", "c.json"]);
  });
});

describe("readBundleFiles", () => {
  it("turns runs into analyzer runs with hints keyed by run name", () => {
    const { runs, hints, skipped } = readBundleFiles([{ path: "b.ftd.json", text }]);
    expect(skipped).toEqual([]);
    expect(runs.map((r) => r.name)).toEqual(["b.ftd.json#1", "b.ftd.json#2", "b.ftd.json#3"]);
    expect(hints["b.ftd.json#2"]).toMatchObject({
      source: "bundle",
      label: "#2",
      commit: "abcdef1234562",
      ciRunUrl: "https://ci.example/2",
    });
  });

  it("skips a bad bundle with a reason and keeps the good one", () => {
    const { runs, skipped } = readBundleFiles([
      { path: "bad.ftd.json", text: '{"format":"ftd-bundle","version":1}' },
      { path: "foreign.ftd.json", text: '{"hello":1}' },
      { path: "broken.ftd.json", text: "{" },
      { path: "good.ftd.json", text },
    ]);
    expect(runs).toHaveLength(3);
    expect(skipped.map((s) => s.reason)).toEqual([
      "The bundle is damaged or incomplete",
      "Not a Flaky Test Detective bundle",
      "Not valid JSON",
    ]);
  });
});
