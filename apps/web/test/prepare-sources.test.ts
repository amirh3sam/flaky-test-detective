import { analyzeRuns } from "@ftd/core";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { prepareSources } from "../src/lib/prepare-sources";

const report = (title: string, failed = false) =>
  `<testsuites><testsuite name="s" tests="1"><testcase classname="s" name="${title}">${
    failed ? '<failure message="boom">trace</failure>' : ""
  }</testcase></testsuite></testsuites>`;

const toBuffer = (entries: Record<string, string>): ArrayBuffer => {
  const bytes = zipSync(
    Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, strToU8(v)])),
  );
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
};

describe("prepareSources", () => {
  it("groups zip entries into runs by their run folders", () => {
    const { runs, skipped } = prepareSources({
      files: [],
      zips: [
        {
          name: "ci.zip",
          data: toBuffer({ "run01/a.xml": report("t"), "run02/a.xml": report("t", true) }),
        },
      ],
    });
    expect(runs.map((r) => r.name)).toEqual(["ci.zip/run01", "ci.zip/run02"]);
    expect(skipped).toEqual([]);
    expect(analyzeRuns({ runs }).merge.runs).toHaveLength(2);
  });

  it("keeps two zips with the same folder names apart", () => {
    const { runs } = prepareSources({
      files: [],
      zips: [
        { name: "a.zip", data: toBuffer({ "run1/x.xml": report("t") }) },
        { name: "b.zip", data: toBuffer({ "run1/x.xml": report("t") }) },
      ],
    });
    expect(runs.map((r) => r.name)).toEqual(["a.zip/run1", "b.zip/run1"]);
  });

  it("a zip named like a run folder groups its flat files into one run", () => {
    const { runs } = prepareSources({
      files: [],
      zips: [{ name: "run03.zip", data: toBuffer({ "a.xml": report("a"), "b.xml": report("b") }) }],
    });
    expect(runs).toHaveLength(1);
    expect(runs[0]?.files).toHaveLength(2);
  });

  it("returns zip problems as skipped files with the zip as run, and counts ignored entries", () => {
    const { skipped, ignored, runs } = prepareSources({
      files: [{ path: "loose.xml", text: report("l") }],
      zips: [
        { name: "bad.zip", data: toBuffer({ "../x.xml": report("x"), "notes.txt": "hi" }) },
        { name: "junk.zip", data: strToU8("nope").buffer as ArrayBuffer },
      ],
    });
    expect(runs.map((r) => r.name)).toEqual(["loose.xml"]);
    expect(ignored).toBe(1);
    expect(skipped).toEqual([
      { file: "bad.zip/../x.xml", run: "bad.zip", reason: "Skipped: unsafe path (contains ..)" },
      {
        file: "junk.zip",
        run: "junk.zip",
        reason: "Skipped: not a valid zip file, or it is encrypted",
      },
    ]);
  });
});
