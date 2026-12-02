import { describe, expect, it } from "vitest";
import {
  collectFromEntries,
  collectFromFiles,
  type EntryLike,
  mergeCollected,
  wanted,
} from "../src/lib/collect";

const file = (name: string, body = "<a/>") => new File([body], name);

function fileEntry(name: string, body?: string): EntryLike {
  return {
    isFile: true,
    isDirectory: false,
    name,
    file: (ok: (f: File) => void) => ok(file(name, body)),
  } as EntryLike;
}

/** Hands out `batchSize` children per readEntries call, like a browser does (about 100). */
function dirEntry(name: string, children: EntryLike[], batchSize = 2): EntryLike {
  return {
    isFile: false,
    isDirectory: true,
    name,
    createReader: () => {
      let at = 0;
      return {
        readEntries: (ok: (e: EntryLike[]) => void) => {
          ok(children.slice(at, at + batchSize));
          at += batchSize;
        },
      };
    },
  } as EntryLike;
}

describe("wanted", () => {
  it("keeps a loose file of any type and only xml, zip or json inside folders", () => {
    expect(wanted("notes.txt")).toBe(true);
    expect(wanted("ci/run01/a.XML")).toBe(true);
    expect(wanted("ci/runs.zip")).toBe(true);
    expect(wanted("ci/run01/shot.png")).toBe(false);
    expect(wanted("ci/backup.ftd-project.json")).toBe(true);
    expect(wanted("ci/b.ftd.json")).toBe(true);
    expect(wanted("ci/results.json")).toBe(true);
    expect(wanted("ci/Report.JSON")).toBe(true);
    expect(wanted("ci/results.json.bak")).toBe(false);
  });
});

describe("collectFromFiles", () => {
  it("uses webkitRelativePath when a folder was chosen", () => {
    const withPath = file("a.xml");
    Object.defineProperty(withPath, "webkitRelativePath", { value: "ci\\run01\\a.xml" });
    const log = file("b.log");
    Object.defineProperty(log, "webkitRelativePath", { value: "ci/run01/b.log" });
    const got = collectFromFiles([withPath, log, file("loose.txt")]);
    expect(got.files.map((f) => f.path)).toEqual(["ci/run01/a.xml", "loose.txt"]);
    expect(got.ignored).toBe(1);
  });
});

describe("node_modules and .git", () => {
  it("collectFromFiles skips files below them without counting", () => {
    const inModules = file("a.xml");
    Object.defineProperty(inModules, "webkitRelativePath", { value: "app/node_modules/x/a.xml" });
    const inGit = file("b.xml");
    Object.defineProperty(inGit, "webkitRelativePath", { value: "app/.git/b.xml" });
    const got = collectFromFiles([inModules, inGit, file("c.xml")]);
    expect(got.files.map((f) => f.path)).toEqual(["c.xml"]);
    expect(got.ignored).toBe(0);
  });

  it("collectFromEntries does not walk into them", async () => {
    const tree = dirEntry("app", [
      dirEntry("node_modules", [fileEntry("a.xml")]),
      dirEntry(".git", [fileEntry("b.xml")]),
      dirEntry("run01", [fileEntry("c.xml")]),
    ]);
    const got = await collectFromEntries([tree]);
    expect(got.files.map((f) => f.path)).toEqual(["app/run01/c.xml"]);
    expect(got.ignored).toBe(0);
  });
});

describe("collectFromEntries", () => {
  it("walks folders, keeps relative paths and reads every batch", async () => {
    const tree = dirEntry("ci", [
      dirEntry("run01", [fileEntry("a.xml"), fileEntry("b.xml"), fileEntry("c.xml")]),
      dirEntry("run02", [
        fileEntry("a.xml"),
        fileEntry("shot.png"),
        dirEntry("deep", [fileEntry("d.xml")]),
      ]),
      fileEntry("README.md"),
    ]);
    const got = await collectFromEntries([tree, fileEntry("loose.xml")]);
    expect(got.files.map((f) => f.path).sort()).toEqual([
      "ci/run01/a.xml",
      "ci/run01/b.xml",
      "ci/run01/c.xml",
      "ci/run02/a.xml",
      "ci/run02/deep/d.xml",
      "loose.xml",
    ]);
    expect(got.ignored).toBe(2);
    expect(got.unreadable).toEqual([]);
  });

  it("stops after the visit cap with a note", async () => {
    const many = Array.from({ length: 20 }, (_, i) => fileEntry(`f${i}.xml`));
    const got = await collectFromEntries([dirEntry("d", many, 100)], { maxVisited: 5 });
    expect(got.files.length).toBeLessThan(20);
    expect(got.notes).toHaveLength(1);
    expect(got.notes[0]).toMatch(/Stopped scanning/);
  });

  it("reports an entry the browser cannot read and carries on", async () => {
    const broken = {
      isFile: true,
      isDirectory: false,
      name: "x.xml",
      file: (_ok: unknown, fail: (e: unknown) => void) => fail(new Error("denied")),
    } as EntryLike;
    const got = await collectFromEntries([dirEntry("d", [broken, fileEntry("ok.xml")])]);
    expect(got.files.map((f) => f.path)).toEqual(["d/ok.xml"]);
    expect(got.unreadable).toEqual([
      { file: "d/x.xml", reason: "Skipped: the browser could not read it" },
    ]);
  });

  it("refuses folders nested past the depth limit", async () => {
    let tree: EntryLike = fileEntry("deep.xml");
    for (let i = 0; i < 40; i++) tree = dirEntry(`d${i}`, [tree], 100);
    const got = await collectFromEntries([tree]);
    expect(got.files).toEqual([]);
    expect(got.unreadable[0]?.reason).toBe("Skipped: folders nested too deeply");
  });
});

describe("mergeCollected", () => {
  it("adds everything together", () => {
    const a = collectFromFiles([file("a.xml")]);
    const b = { files: [], ignored: 3, notes: ["n"], unreadable: [{ file: "x", reason: "r" }] };
    const merged = mergeCollected([a, b]);
    expect(merged.files).toHaveLength(1);
    expect(merged.ignored).toBe(3);
    expect(merged.notes).toEqual(["n"]);
    expect(merged.unreadable).toHaveLength(1);
  });
});
