import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { checkEntryPath, extractZip } from "../src/zip";

const xml = (name: string) => `<testsuite name="${name}"/>`;
const zip = (entries: Record<string, string>, level: 0 | 6 = 6) =>
  zipSync(
    Object.fromEntries(Object.entries(entries).map(([name, text]) => [name, strToU8(text)])),
    { level },
  );

describe("checkEntryPath", () => {
  it.each([
    ["../evil.xml", "contains .."],
    ["a/../../b.xml", "contains .."],
    ["a\\..\\b.xml", "contains .."],
    ["/etc/passwd.xml", "absolute"],
    ["\\\\server\\share\\a.xml", "absolute"],
    ["C:\\x.xml", "drive letter"],
    ["d:/x.xml", "drive letter"],
    ["a\0b.xml", "NUL"],
    ["./", "empty"],
  ])("refuses %j", (name, why) => {
    const checked = checkEntryPath(name);
    expect(checked.ok).toBe(false);
    if (!checked.ok) expect(checked.reason).toContain(why);
  });

  it("cleans a safe path", () => {
    expect(checkEntryPath("./run01//sub\\a.xml")).toEqual({ ok: true, path: "run01/sub/a.xml" });
  });

  it("allows dots inside a name", () => {
    expect(checkEntryPath("a..b/c.xml")).toEqual({ ok: true, path: "a..b/c.xml" });
  });
});

describe("extractZip", () => {
  it("prefixes every path with the zip name so two zips never merge", () => {
    const one = extractZip(zip({ "run1/a.xml": xml("a") }), "one.zip");
    const two = extractZip(zip({ "run1/a.xml": xml("b") }), "two.zip");
    expect(one.files.map((f) => f.path)).toEqual(["one.zip/run1/a.xml"]);
    expect(two.files.map((f) => f.path)).toEqual(["two.zip/run1/a.xml"]);
    expect(one.files[0]?.text).toBe(xml("a"));
  });

  it("skips traversal, absolute and drive-letter entries with a reason and keeps the rest", () => {
    const result = extractZip(
      zip({
        "../evil.xml": xml("x"),
        "/abs.xml": xml("x"),
        "C:\\win.xml": xml("x"),
        "ok/good.xml": xml("g"),
      }),
      "z.zip",
    );
    expect(result.files.map((f) => f.path)).toEqual(["z.zip/ok/good.xml"]);
    expect(result.skipped.map((s) => s.reason)).toEqual([
      "Skipped: unsafe path (contains ..)",
      "Skipped: unsafe path (absolute)",
      "Skipped: unsafe path (drive letter)",
    ]);
  });

  it("never opens a nested zip", () => {
    const inner = zip({ "a.xml": xml("a") });
    const outer = zipSync({ "inner.ZIP": inner, "b.xml": strToU8(xml("b")) });
    const result = extractZip(outer, "outer.zip");
    expect(result.files.map((f) => f.path)).toEqual(["outer.zip/b.xml"]);
    expect(result.skipped).toEqual([
      { file: "outer.zip/inner.ZIP", reason: "Skipped: nested zip files are not opened" },
    ]);
  });

  it("ignores non-xml entries and folders, and counts the files", () => {
    const result = extractZip(
      zip({ "a.xml": xml("a"), "log.txt": "x", "shot.png": "x", "dir/": "" }),
      "z.zip",
    );
    expect(result.files).toHaveLength(1);
    expect(result.ignored).toBe(2);
    expect(result.skipped).toEqual([]);
  });

  it("refuses the whole zip when it has too many entries", () => {
    const many = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`f${i}.xml`, xml("x")]));
    const result = extractZip(zip(many), "big.zip", { maxEntries: 5 });
    expect(result.files).toEqual([]);
    expect(result.skipped).toEqual([
      { file: "big.zip", reason: "Skipped: the zip has more than 5 entries" },
    ]);
  });

  it("allows exactly the entry cap", () => {
    const many = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`f${i}.xml`, xml("x")]));
    expect(extractZip(zip(many), "ok.zip", { maxEntries: 5 }).files).toHaveLength(5);
  });

  it("skips an entry over the per-entry cap before inflating it", () => {
    const result = extractZip(
      zip({ "big.xml": `<a>${"x".repeat(5000)}</a>`, "small.xml": xml("s") }),
      "z.zip",
      { maxEntryBytes: 1000 },
    );
    expect(result.files.map((f) => f.path)).toEqual(["z.zip/small.xml"]);
    expect(result.skipped[0]?.file).toBe("z.zip/big.xml");
    expect(result.skipped[0]?.reason).toMatch(/^Skipped: the file is larger than/);
  });

  it("checks the stored length of an uncompressed entry", () => {
    const result = extractZip(zip({ "big.xml": "y".repeat(5000) }, 0), "z.zip", {
      maxEntryBytes: 1000,
    });
    expect(result.files).toEqual([]);
    expect(result.skipped).toHaveLength(1);
  });

  it("stops taking files once the total budget is used", () => {
    const body = `<a>${"x".repeat(400)}</a>`;
    const result = extractZip(zip({ "1.xml": body, "2.xml": body, "3.xml": body }), "z.zip", {
      maxTotalBytes: 900,
    });
    expect(result.files).toHaveLength(2);
    expect(result.skipped.map((s) => s.file)).toEqual(["z.zip/3.xml"]);
    expect(result.bytes).toBe(2 * body.length);
  });

  it("cannot be tricked by a header that declares less than the real size", () => {
    const real = "x".repeat(100_000);
    const data = zip({ "lie.xml": `<a>${real}</a>` });
    // Central directory header: signature 0x02014b50, uncompressed size at offset 24.
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    for (let i = 0; i < data.length - 4; i++) {
      if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, 100, true);
    }
    const result = extractZip(data, "z.zip");
    for (const file of result.files) expect(file.text.length).toBeLessThanOrEqual(100);
    expect(result.bytes).toBeLessThanOrEqual(100);
  });

  it("refuses a long stream behind a tiny declared size without decoding it", () => {
    const data = zipSync({ "zeros.xml": new Uint8Array(100 * 1024 * 1024) }, { level: 1 });
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    for (let i = 0; i < data.length - 4; i++) {
      if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, 100, true);
    }
    const started = performance.now();
    const result = extractZip(data, "bomb.zip");
    expect(performance.now() - started).toBeLessThan(2000);
    expect(result.files).toEqual([]);
    expect(result.skipped).toEqual([
      { file: "bomb.zip/zeros.xml", reason: "Skipped: the size header looks wrong" },
    ]);
  }, 30_000);

  it("keeps odd entry names as plain keys", () => {
    const result = extractZip(
      zip({ "__proto__.xml": xml("p"), "constructor/a.xml": xml("c") }),
      "z.zip",
    );
    expect(result.files.map((f) => f.path).sort()).toEqual([
      "z.zip/__proto__.xml",
      "z.zip/constructor/a.xml",
    ]);
  });

  it("names the room that is left when the budget runs out", () => {
    const body = `<a>${"x".repeat(2000)}</a>`;
    const result = extractZip(zip({ "1.xml": body, "2.xml": body }), "z.zip", {
      maxTotalBytes: 3000,
    });
    expect(result.skipped[0]?.reason).toBe("Skipped: only 1 KB of the import size limit is left");
  });

  it("reports data that is not a zip instead of throwing", () => {
    const result = extractZip(strToU8("definitely not a zip"), "bad.zip");
    expect(result.files).toEqual([]);
    expect(result.skipped).toEqual([
      { file: "bad.zip", reason: "Skipped: not a valid zip file, or it is encrypted" },
    ]);
  });

  describe("JSON reports", () => {
    const playwright = (tag: string) => `{"config":{},"suites":[],"tag":"${tag}"}`;
    const cucumber = `[{"keyword":"Feature","elements":[{"keyword":"Scenario","steps":[]}]}]`;

    it("keeps Playwright and Cucumber reports and ignores other .json files", () => {
      const result = extractZip(
        zip({
          "run1/results.json": playwright("a"),
          "run2/cucumber.json": cucumber,
          "run2/package.json": '{"name":"x","version":"1.0.0"}',
          "run2/list.json": "[1,2,3]",
          "run2/a.xml": xml("a"),
          "run2/bundle.ftd.json": '{"format":"ftd-bundle","version":1,"runs":[]}',
          "run2/x.ftd-project.json": '{"format":"ftd-project","config":{}}',
        }),
        "z.zip",
      );
      expect(result.files.map((f) => f.path).sort()).toEqual([
        "z.zip/run1/results.json",
        "z.zip/run2/a.xml",
        "z.zip/run2/cucumber.json",
      ]);
      expect(result.files.find((f) => f.path.endsWith("results.json"))?.text).toBe(playwright("a"));
      expect(result.ignored).toBe(4);
      expect(result.skipped).toEqual([]);
    });

    it("applies traversal and nested-zip rules to JSON entries", () => {
      const result = extractZip(
        zip({
          "../evil.json": playwright("x"),
          "/abs.json": playwright("x"),
          "inner.zip": "PK",
          "ok/good.json": playwright("g"),
        }),
        "z.zip",
      );
      expect(result.files.map((f) => f.path)).toEqual(["z.zip/ok/good.json"]);
      expect(result.skipped.map((s) => s.reason)).toEqual([
        "Skipped: unsafe path (contains ..)",
        "Skipped: unsafe path (absolute)",
        "Skipped: nested zip files are not opened",
      ]);
    });

    it("refuses a JSON entry over the per-entry cap before inflating, even with a report head", () => {
      const huge = `${playwright("h").slice(0, -1)},"pad":"${"x".repeat(5000)}"}`;
      const result = extractZip(zip({ "big.json": huge, "small.json": playwright("s") }), "z.zip", {
        maxEntryBytes: 1000,
      });
      expect(result.files.map((f) => f.path)).toEqual(["z.zip/small.json"]);
      expect(result.skipped).toEqual([
        { file: "z.zip/big.json", reason: "Skipped: the file is larger than 1 KB" },
      ]);
    });

    it("holds the total budget across XML and JSON, XML first", () => {
      const pad = "x".repeat(400);
      const json = `{"config":{},"pad":"${pad}"}`;
      const result = extractZip(
        zip({ "a.json": json, "b.json": json, "c.xml": `<a>${pad}</a>` }),
        "z.zip",
        { maxTotalBytes: 900 },
      );
      expect(result.files.map((f) => f.path).sort()).toEqual(["z.zip/a.json", "z.zip/c.xml"]);
      expect(result.skipped.map((s) => s.file)).toEqual(["z.zip/b.json"]);
      expect(result.bytes).toBeLessThanOrEqual(900);
    });

    it("counts JSON that is not a report against the budget too", () => {
      const pad = "x".repeat(400);
      const result = extractZip(
        zip({
          "a.json": `{"pad":"${pad}"}`,
          "b.json": `{"pad":"${pad}"}`,
          "c.json": `{"config":{},"pad":"${pad}"}`,
        }),
        "z.zip",
        { maxTotalBytes: 900 },
      );
      expect(result.files).toEqual([]);
      expect(result.ignored).toBe(2);
      expect(result.skipped.map((s) => s.file)).toEqual(["z.zip/c.json"]);
    });

    it("does not read a JSON entry whose size header lies", () => {
      const data = zip({ "lie.json": `{"config":{},"pad":"${"x".repeat(100_000)}"}` });
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      for (let i = 0; i < data.length - 4; i++) {
        if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, 100, true);
      }
      const result = extractZip(data, "z.zip");
      for (const file of result.files) expect(file.text.length).toBeLessThanOrEqual(100);
      expect(result.bytes).toBeLessThanOrEqual(100);
    });
  });
});
