import { describe, expect, it } from "vitest";
import {
  analyzeRuns,
  type Bundle,
  BundleError,
  bundleText,
  bundleToRuns,
  cleanCiRunUrl,
  MAX_BUNDLE_FILES,
  MAX_BUNDLE_RUNS,
  parseBundleText,
} from "../src";

const XML = `<testsuite name="s" tests="1"><testcase classname="c" name="t"/></testsuite>`;
const bundle = (over: Partial<Bundle["runs"][number]["meta"]> = {}): Bundle => ({
  format: "ftd-bundle",
  version: 1,
  runs: [{ meta: over, files: [{ name: "r/run01/a.xml", content: XML }] }],
});
const fails = (text: string, message: RegExp, max?: number) =>
  expect(() => parseBundleText(text, max)).toThrow(message);

describe("parseBundleText", () => {
  it("round-trips and writes sorted keys", () => {
    const text = bundleText(bundle({ label: "#1", commit: "abcdef1234567" }));
    expect(parseBundleText(text)).toEqual(bundle({ label: "#1", commit: "abcdef1234567" }));
    expect(text.indexOf('"format"')).toBeLessThan(text.indexOf('"runs"'));
    expect(text.indexOf('"commit"')).toBeLessThan(text.indexOf('"label"'));
  });

  it("refuses bad input with plain messages", () => {
    fails("{nope", /Not valid JSON/);
    fails("[]", /Not a Flaky Test Detective bundle/);
    fails(
      JSON.stringify({ format: "ftd-project", version: 1 }),
      /Not a Flaky Test Detective bundle/,
    );
    fails(JSON.stringify({ format: "ftd-bundle", version: 2, runs: [] }), /newer tool/);
    fails(JSON.stringify({ format: "ftd-bundle", version: 0, runs: [] }), /Unknown bundle version/);
    fails(JSON.stringify({ format: "ftd-bundle", version: 1 }), /damaged/);
    fails(JSON.stringify({ ...bundle(), runs: [{ meta: {}, files: [] }] }), /damaged/);
    fails(JSON.stringify({ ...bundle(), runs: [{ meta: {}, files: [{ name: "a" }] }] }), /damaged/);
    fails(bundleText(bundle()), /over 0 MB|over \d+ MB/, 10);
  });

  it("enforces run and file counts before the schema", () => {
    const runs = Array.from({ length: MAX_BUNDLE_RUNS + 1 }, () => ({}));
    fails(JSON.stringify({ format: "ftd-bundle", version: 1, runs }), /more than 2,000 runs/);
    const files = Array.from({ length: MAX_BUNDLE_FILES + 1 }, () => ({}));
    fails(
      JSON.stringify({ format: "ftd-bundle", version: 1, runs: [{ files }] }),
      /more than 20,000 files/,
    );
  });

  it("strips unknown keys and does not pollute prototypes", () => {
    const text = `{"format":"ftd-bundle","version":1,"__proto__":{"x":1},"runs":[{"meta":{"__proto__":{"y":1}},"files":[{"name":"a","content":"c"}]}]}`;
    const parsed = parseBundleText(text);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
    expect(Object.keys(parsed.runs[0]?.meta ?? {})).toEqual([]);
  });
});

describe("cleanCiRunUrl", () => {
  it.each([
    ["https://github.com/o/r/actions/runs/1", "https://github.com/o/r/actions/runs/1"],
    ["https://ci.example:8080/job/x/1/?a=b#c", "https://ci.example:8080/job/x/1/"],
    ["https://ci.example", "https://ci.example"],
    ["http://ci.example/1", undefined],
    ["javascript:alert(1)", undefined],
    ["https://user:pw@ci.example/1", undefined],
    ["https://evil.example@x/1", undefined],
    ["https://ci.example/a b", undefined],
    [undefined, undefined],
  ])("%s", (raw, expected) => expect(cleanCiRunUrl(raw)).toBe(expected));
});

describe("bundleToRuns", () => {
  it("makes runs with checked hints, source bundle", () => {
    const { runs, hints } = bundleToRuns(
      {
        ...bundle(),
        runs: [
          {
            meta: {
              label: "#7",
              commit: "ABCDEF1234567",
              branch: "main",
              startedAt: "2026-11-26T10:00:00Z",
              ciRunUrl: "http://bad.example/1",
            },
            files: [{ name: "win\\a.xml", content: XML }],
          },
          { meta: { commit: "zzz", startedAt: "never" }, files: [{ name: "b.xml", content: XML }] },
        ],
      },
      "x.ftd.json",
    );
    expect(runs.map((r) => r.name)).toEqual(["x.ftd.json#1", "x.ftd.json#2"]);
    expect(runs[0]?.files[0]?.name).toBe("win/a.xml");
    expect(hints["x.ftd.json#1"]).toEqual({
      source: "bundle",
      label: "#7",
      commit: "abcdef1234567",
      branch: "main",
      startedAt: "2026-11-26T10:00:00.000Z",
    });
    expect(hints["x.ftd.json#2"]).toEqual({ source: "bundle" });
  });

  it("feeds analyzeRuns: runs get the bundle's metadata", () => {
    const input = bundleToRuns(bundle({ label: "#9", commit: "abcdef1234567" }), "b.ftd.json");
    const result = analyzeRuns({ runs: input.runs }, { hints: input.hints });
    expect(result.merge.runs).toMatchObject([
      { label: "#9", commit: "abcdef1234567", source: "bundle" },
    ]);
  });
});

describe("BundleError", () => {
  it("has a name", () => expect(new BundleError("x").name).toBe("BundleError"));
});
