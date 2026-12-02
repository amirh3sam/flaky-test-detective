import { describe, expect, it } from "vitest";
import { readFiles } from "../src/lib/read-files";

const src = (path: string, body = "<a/>") => ({
  path,
  file: new File([body], path.split("/").pop() ?? path),
});

describe("readFiles", () => {
  it("reads text files in selection order and zips as buffers", async () => {
    const seen: [number, number][] = [];
    const got = await readFiles(
      [src("a.xml", "A"), src("ci/runs.zip", "PK"), src("ci/b.xml", "B")],
      {},
      (done, total) => seen.push([done, total]),
    );
    expect(got.files).toEqual([
      { path: "a.xml", text: "A" },
      { path: "ci/b.xml", text: "B" },
    ]);
    expect(got.zips.map((z) => z.name)).toEqual(["ci/runs.zip"]);
    expect(got.zips[0]?.data.byteLength).toBe(2);
    expect(seen[0]).toEqual([0, 3]);
    expect(seen.at(-1)).toEqual([3, 3]);
  });

  it("refuses files past the count and size caps with a reason, before reading them", async () => {
    const sized = await readFiles(
      [src("1.xml", "aaaa"), src("2.xml", "bbbb"), src("3.xml", "cc")],
      {
        maxTotalBytes: 5,
      },
    );
    expect(sized.files.map((f) => f.path)).toEqual(["1.xml"]);
    expect(sized.rejected.map((r) => r.file)).toEqual(["2.xml", "3.xml"]);
    expect(sized.rejected[0]?.reason).toMatch(/^Skipped: the import is over/);

    const counted = await readFiles([src("1.xml"), src("2.xml"), src("3.xml")], { maxFiles: 2 });
    expect(counted.rejected).toEqual([
      { file: "3.xml", reason: "Skipped: more than 2 files in one import" },
    ]);
  });

  it("stops reading when asked to", async () => {
    const files = Array.from({ length: 20 }, (_, i) => src(`${i}.xml`));
    let batches = 0;
    const got = await readFiles(
      files,
      {},
      () => {
        batches += 1;
      },
      () => batches >= 3,
    );
    expect(got.files.length).toBeLessThan(20);
    expect(got.files.length).toBeGreaterThan(0);
  });

  it("rejects a file the browser cannot read", async () => {
    const bad = src("x.xml");
    bad.file.text = () => Promise.reject(new Error("gone"));
    const got = await readFiles([bad]);
    expect(got.rejected).toEqual([
      { file: "x.xml", reason: "Skipped: the browser could not read it" },
    ]);
  });

  it("6,000 unrelated folder .json files do not use the caps, the one .xml is read", async () => {
    const junk = Array.from({ length: 6000 }, (_, i) =>
      src(`repo/pkg${i}/package.json`, '{"name":"x"}'),
    );
    const got = await readFiles([...junk, src("repo/run01/a.xml", "<a/>")]);
    expect(got.files.map((f) => f.path)).toEqual(["repo/run01/a.xml"]);
    expect(got.rejected).toEqual([]);
    expect(got.ignored).toBe(6000);
  });

  it("keeps folder .json files that are ours: bundle, project file, Playwright report", async () => {
    const got = await readFiles([
      src("ci/a.ftd.json", "{}"),
      src("ci/b.ftd-project.json", "{}"),
      src("ci/renamed.json", '{"format": "ftd-project","version":1}'),
      src(
        "ci/results.json",
        `{
  "config": {}, "suites": []}`,
      ),
      src("ci/other.json", '{"config2": 1}'),
      src("loose.json", '{"anything":1}'),
    ]);
    expect(got.files.map((f) => f.path)).toEqual([
      "ci/a.ftd.json",
      "ci/b.ftd-project.json",
      "ci/renamed.json",
      "ci/results.json",
      "loose.json",
    ]);
    expect(got.ignored).toBe(1);
  });

  it("keeps a folder .json that is a Cucumber report and drops other arrays", async () => {
    const cucumber = `[
  {
    "uri": "classpath:features/a.feature",
    "keyword": "Feature",
    "elements": [{ "keyword": "Scenario", "type": "scenario", "name": "x", "steps": [] }]
  }
]`;
    const got = await readFiles([
      src("ci/cucumber.json", cucumber),
      src("ci/eslint.json", '[{"filePath":"a.js","messages":[]}]'),
    ]);
    expect(got.files.map((f) => f.path)).toEqual(["ci/cucumber.json"]);
    expect(got.ignored).toBe(1);
  });
});
