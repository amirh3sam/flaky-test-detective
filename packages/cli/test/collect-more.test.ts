import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, win32 } from "node:path";
import { type Bundle, parseBundleText } from "@ftd/core";
import { CommanderError } from "commander";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { relativeNames } from "../src/collect";
import { type CliIo, createProgram } from "../src/program";

const JUNIT = `<testsuite name="s" tests="1"><testcase classname="c" name="t"/></testsuite>`;
const SHA = "0123456789abcdef0123456789abcdef01234567";
const HEAD = "fedcba9876543210fedcba9876543210fedcba98";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ftd-cli2-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function write(path: string, text: string) {
  mkdirSync(join(dir, path, ".."), { recursive: true });
  writeFileSync(join(dir, path), text);
}

async function run(
  args: string[],
  env: Record<string, string> = {},
  extra: CliIo["collect"] = {},
): Promise<{ code: number; stderr: string; bundle?: Bundle; text?: string }> {
  let stderr = "";
  const program = createProgram({
    env,
    cwd: dir,
    collect: extra,
    stdout: () => {},
    stderr: (text) => {
      stderr += text;
    },
  });
  let code = 0;
  try {
    await program.parseAsync(["collect", ...args], { from: "user" });
  } catch (error) {
    if (!(error instanceof CommanderError)) throw error;
    code = error.exitCode;
  }
  try {
    const text = readFileSync(join(dir, "bundle.ftd.json"), "utf8");
    rmSync(join(dir, "bundle.ftd.json"));
    return { code, stderr, bundle: parseBundleText(text), text };
  } catch {
    return { code, stderr };
  }
}

describe("collect: size of the JSON", () => {
  it("counts escaped text: quote-heavy XML hits a cap that raw bytes would not", async () => {
    const quoted = `<testsuite name="s" tests="1"><testcase classname="c" name="t"/><!-- ${'"\n'.repeat(3000)} --></testsuite>`;
    write("r/a.xml", quoted);
    write("r/b.xml", quoted);
    // One file is about 6 KB raw but about 12 KB escaped, so two do not fit in 20 KB.
    const { bundle, stderr, code } = await run(
      ["r/*.xml", "--run-per", "all"],
      {},
      {
        maxBundleChars: 20_000,
      },
    );
    expect(code).toBe(0);
    expect(bundle?.runs[0]?.files).toHaveLength(1);
    expect(stderr).toContain("Skipped r/b.xml");
    expect(stderr).toContain("1 skipped");
  });

  it("the written bundle always fits the cap", async () => {
    for (let i = 0; i < 6; i++) write(`r/f${i}.xml`, JUNIT + " ".repeat(2000));
    const { bundle, text } = await run(
      ["r/*.xml", "--run-per", "all"],
      {},
      { maxBundleChars: 9000 },
    );
    expect(text?.length).toBeLessThanOrEqual(9000);
    expect(bundle?.runs[0]?.files.length).toBeGreaterThan(0);
    expect(bundle?.runs[0]?.files.length).toBeLessThan(6);
  });
});

describe("collect: I/O errors", () => {
  it("an unwritable output gives exit 3 with a code and no path", async () => {
    write("r/a.xml", JUNIT);
    write("blocker", "i am a file");
    const { code, stderr } = await run(["r/a.xml", "-o", "blocker/out.json"]);
    expect(code).toBe(3);
    expect(stderr).toMatch(/error: [A-Z]+ could not write the output file/);
    expect(stderr).not.toContain(dir);
  });

  it("an unreadable file is skipped with a warning; the others are kept", async () => {
    write("r/a.xml", JUNIT);
    write("r/b.xml", JUNIT);
    const { code, bundle, stderr } = await run(
      ["r/*.xml", "--run-per", "all"],
      {},
      {
        readText: async (path) => {
          if (path.endsWith("b.xml")) {
            throw Object.assign(new Error(`denied ${path}`), { code: "EACCES" });
          }
          return JUNIT;
        },
      },
    );
    expect(code).toBe(0);
    expect(bundle?.runs[0]?.files.map((f) => f.name)).toEqual(["r/a.xml"]);
    expect(stderr).toContain("Skipped r/b.xml: could not be read (EACCES)");
    expect(stderr).not.toContain(dir);
  });
});

describe("collect: names never carry absolute paths", () => {
  const external = /^external\/[0-9a-f]{8}\/[^/]+\.xml$/;
  it("a filesystem root as common folder (posix)", () => {
    const names = relativeNames(["/a/x.xml", "/b/y.xml"], "/home/user/work", posix);
    for (const name of names.values()) expect(name).toMatch(external);
    expect(new Set(names.values()).size).toBe(2);
  });
  it("other drives (windows)", () => {
    const names = relativeNames(["D:\\a\\x.xml", "E:\\b\\x.xml"], "C:\\Users\\me\\work", win32);
    for (const name of names.values()) expect(name).toMatch(external);
    expect(new Set(names.values()).size).toBe(2);
  });
  it("a common folder on another drive is used as the base", () => {
    const names = relativeNames(["D:\\a\\run01\\x.xml", "D:\\a\\run02\\x.xml"], "C:\\work", win32);
    expect([...names.values()]).toEqual(["run01/x.xml", "run02/x.xml"]);
  });
  it("a file inside the working folder keeps its relative path", () => {
    expect([...relativeNames(["/w/r/a.xml"], "/w", posix).values()]).toEqual(["r/a.xml"]);
  });
});

describe("collect: pattern handling", () => {
  it("leaves node_modules out unless the pattern names it", async () => {
    write("r/a.xml", JUNIT);
    write("node_modules/p/b.xml", JUNIT);
    const all = await run(["**/*.xml", "--run-per", "all"]);
    expect(all.bundle?.runs[0]?.files.map((f) => f.name)).toEqual(["r/a.xml"]);
    const named = await run(["node_modules/**/*.xml", "--run-per", "all"]);
    expect(named.bundle?.runs[0]?.files.map((f) => f.name)).toEqual(["node_modules/p/b.xml"]);
  });

  it("a recursive pattern that also matches folders lists each file once", async () => {
    write("r/run01/a.xml", JUNIT);
    const { bundle } = await run(["r/**", "--run-per", "all"]);
    expect(bundle?.runs[0]?.files).toHaveLength(1);
  });

  it("-o must be a .json file", async () => {
    write("r/a.xml", JUNIT);
    expect((await run(["r/a.xml", "-o", "out.xml"])).code).toBe(2);
    expect((await run(["r/a.xml", "-o", "out.txt"])).code).toBe(2);
  });
});

describe("collect: more CI environments", () => {
  beforeEach(() => write("r/a.xml", JUNIT));

  it("GitHub pull_request: the head SHA comes from the event file, not GITHUB_SHA", async () => {
    const { bundle } = await run(
      ["r/a.xml"],
      {
        GITHUB_ACTIONS: "true",
        GITHUB_SHA: SHA,
        GITHUB_EVENT_NAME: "pull_request",
        GITHUB_EVENT_PATH: "/e.json",
        GITHUB_HEAD_REF: "feature",
      },
      { readEventFile: () => JSON.stringify({ pull_request: { head: { sha: HEAD } } }) },
    );
    expect(bundle?.runs[0]?.meta).toMatchObject({ commit: HEAD, branch: "feature" });
  });

  it("GitHub pull_request without an event file drops the commit with a warning", async () => {
    const { bundle, stderr } = await run(
      ["r/a.xml"],
      { GITHUB_ACTIONS: "true", GITHUB_SHA: SHA, GITHUB_EVENT_NAME: "pull_request" },
      { readEventFile: () => undefined },
    );
    expect(bundle?.runs[0]?.meta.commit).toBeUndefined();
    expect(stderr).toContain("Ignored GITHUB_SHA on a pull request");
  });

  it("GitHub push keeps GITHUB_SHA", async () => {
    const { bundle } = await run(["r/a.xml"], {
      GITHUB_ACTIONS: "true",
      GITHUB_SHA: SHA,
      GITHUB_EVENT_NAME: "push",
    });
    expect(bundle?.runs[0]?.meta.commit).toBe(SHA);
  });

  it("Azure DevOps: PR source branch and commit, refs/heads removed", async () => {
    const pr = await run(["r/a.xml"], {
      TF_BUILD: "True",
      BUILD_SOURCEVERSION: SHA,
      SYSTEM_PULLREQUEST_SOURCECOMMITID: HEAD,
      SYSTEM_PULLREQUEST_SOURCEBRANCH: "refs/heads/feature/y",
      BUILD_SOURCEBRANCH: "refs/pull/5/merge",
    });
    expect(pr.bundle?.runs[0]?.meta).toMatchObject({ commit: HEAD, branch: "feature/y" });
    const plain = await run(["r/a.xml"], {
      TF_BUILD: "True",
      BUILD_SOURCEVERSION: SHA,
      BUILD_SOURCEBRANCH: "refs/heads/main",
    });
    expect(plain.bundle?.runs[0]?.meta).toMatchObject({ commit: SHA, branch: "main" });
  });

  it("Jenkins is only detected with JENKINS_URL; BRANCH_NAME PR-123 is kept as is", async () => {
    const without = await run(["r/a.xml"], {
      GIT_COMMIT: SHA,
      BUILD_URL: "https://ci.example/1/",
      BUILD_NUMBER: "1",
    });
    expect(without.bundle?.runs[0]?.meta).toEqual({});
    const pr = await run(["r/a.xml"], {
      JENKINS_URL: "https://ci.example/",
      GIT_COMMIT: SHA,
      BRANCH_NAME: "PR-123",
      GIT_BRANCH: "origin/PR-123",
    });
    expect(pr.bundle?.runs[0]?.meta).toMatchObject({ commit: SHA, branch: "PR-123" });
  });

  it("GitLab: an invalid CI_COMMIT_SHA is dropped", async () => {
    const { bundle, stderr } = await run(["r/a.xml"], {
      GITLAB_CI: "true",
      CI_COMMIT_SHA: "short",
      CI_COMMIT_REF_NAME: "main",
    });
    expect(bundle?.runs[0]?.meta).toEqual({ branch: "main" });
    expect(stderr).toContain("Ignored CI_COMMIT_SHA");
  });
});

describe("collect: JSON reports named by a pattern", () => {
  const playwright = JSON.stringify({ config: {}, suites: [] });

  it("reads an explicit .json report, refuses other JSON, and does not search folders for .json", async () => {
    write("out/results.json", playwright);
    write("out/package.json", '{"name":"x"}');
    write("folder/inner.json", playwright);
    write("folder/a.xml", JUNIT);
    const result = await run(["out/*.json", "folder"]);
    expect(result.code).toBe(0);
    expect(result.bundle?.runs.flatMap((r) => r.files.map((f) => f.name)).sort()).toEqual([
      "folder/a.xml",
      "out/results.json",
    ]);
    expect(result.stderr).toContain(
      "Skipped out/package.json: not a Playwright or Cucumber JSON report",
    );
  });
});
