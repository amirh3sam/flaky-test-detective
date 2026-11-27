import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Bundle, parseBundleText } from "@ftd/core";
import { CommanderError } from "commander";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createProgram } from "../src/program";

const FIXTURES = join(import.meta.dirname, "..", "..", "core", "fixtures");
const KAFKA17 = join(FIXTURES, "gradle", "kafka-flaky-jdk17");
const KAFKA25 = join(FIXTURES, "gradle", "kafka-flaky-jdk25");
const JUNIT = `<testsuite name="s" tests="1"><testcase classname="c" name="t"/></testsuite>`;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ftd-cli-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

interface Outcome {
  code: number;
  stderr: string;
  bundle?: Bundle;
}

async function run(args: string[], env: Record<string, string> = {}, cwd = dir): Promise<Outcome> {
  let stderr = "";
  const program = createProgram({
    env,
    cwd,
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
  const outFile = join(
    cwd,
    args.includes("-o") ? (args[args.indexOf("-o") + 1] ?? "") : "bundle.ftd.json",
  );
  let bundle: Bundle | undefined;
  try {
    bundle = parseBundleText(readFileSync(outFile, "utf8"));
  } catch {
    bundle = undefined;
  }
  return { code, stderr, ...(bundle === undefined ? {} : { bundle }) };
}

function write(path: string, text: string) {
  mkdirSync(join(dir, path, ".."), { recursive: true });
  writeFileSync(join(dir, path), text);
}

/** 12 Kafka runs + 8 more = 20 run folders. */
function twentyRunFolders() {
  cpSync(KAFKA17, join(dir, "reports", "a"), { recursive: true });
  mkdirSync(join(dir, "reports", "b"), { recursive: true });
  for (const name of readdirSync(KAFKA25).slice(0, 8)) {
    cpSync(join(KAFKA25, name), join(dir, "reports", "b", name), { recursive: true });
  }
}

const GITHUB_ENV = {
  GITHUB_ACTIONS: "true",
  GITHUB_SHA: "0123456789abcdef0123456789abcdef01234567",
  GITHUB_REF_NAME: "main",
  GITHUB_RUN_NUMBER: "42",
  GITHUB_RUN_ID: "999",
  GITHUB_SERVER_URL: "https://github.com",
  GITHUB_REPOSITORY: "o/r",
};

describe("collect: grouping", () => {
  it("20 report folders give 20 runs with relative POSIX names", async () => {
    twentyRunFolders();
    const { code, bundle, stderr } = await run(["reports/**/*.xml"]);
    expect(code).toBe(0);
    expect(bundle?.runs).toHaveLength(20);
    const names = bundle?.runs.flatMap((r) => r.files.map((f) => f.name)) ?? [];
    expect(names.length).toBeGreaterThan(100);
    for (const name of names) {
      expect(name).toMatch(/^reports\/(a|b)\/run\d+-\d+\/[^/\\]+\.xml$/);
    }
    expect(stderr).toMatch(/Wrote bundle\.ftd\.json: 20 runs, \d+ files/);
  });

  it("--run-per all makes one run; --run-per file one per file", async () => {
    write("r/run01/a.xml", JUNIT);
    write("r/run02/b.xml", JUNIT);
    write("r/run02/c.xml", JUNIT);
    expect((await run(["r/**/*.xml", "--run-per", "all"])).bundle?.runs).toHaveLength(1);
    expect((await run(["r/**/*.xml", "--run-per", "file"])).bundle?.runs).toHaveLength(3);
    expect((await run(["r/**/*.xml"])).bundle?.runs).toHaveLength(2);
  });

  it("accepts a folder and ignores non-XML files", async () => {
    write("r/a.xml", JUNIT);
    write("r/log.txt", "hello");
    const { bundle } = await run(["r"]);
    expect(bundle?.runs.flatMap((r) => r.files.map((f) => f.name))).toEqual(["r/a.xml"]);
  });
});

describe("collect: metadata", () => {
  beforeEach(() => write("r/a.xml", JUNIT));

  it("reads GitHub Actions env for a single run", async () => {
    const { bundle } = await run(["r/a.xml"], GITHUB_ENV);
    expect(bundle?.runs[0]?.meta).toEqual({
      label: "#42",
      commit: GITHUB_ENV.GITHUB_SHA,
      branch: "main",
      ciRunUrl: "https://github.com/o/r/actions/runs/999",
    });
  });

  const matrix: [string, Record<string, string>, Record<string, string>][] = [
    [
      "GitLab",
      {
        GITLAB_CI: "true",
        CI_COMMIT_SHA: "abcdef1234567",
        CI_COMMIT_REF_NAME: "dev",
        CI_PIPELINE_ID: "7",
        CI_PIPELINE_IID: "3",
        CI_PIPELINE_URL: "https://gitlab.example/p/-/pipelines/7",
      },
      {
        label: "#3",
        commit: "abcdef1234567",
        branch: "dev",
        ciRunUrl: "https://gitlab.example/p/-/pipelines/7",
      },
    ],
    [
      "Jenkins",
      {
        JENKINS_URL: "https://ci.example/",
        GIT_COMMIT: "abcdef1234567",
        GIT_BRANCH: "origin/feature/x",
        BUILD_NUMBER: "15",
        BUILD_URL: "https://ci.example/job/x/15/",
      },
      {
        label: "#15",
        commit: "abcdef1234567",
        branch: "feature/x",
        ciRunUrl: "https://ci.example/job/x/15/",
      },
    ],
    [
      "CircleCI",
      {
        CIRCLECI: "true",
        CIRCLE_SHA1: "abcdef1234567",
        CIRCLE_BRANCH: "main",
        CIRCLE_BUILD_NUM: "88",
        CIRCLE_BUILD_URL: "https://circleci.com/gh/o/r/88",
      },
      {
        label: "#88",
        commit: "abcdef1234567",
        branch: "main",
        ciRunUrl: "https://circleci.com/gh/o/r/88",
      },
    ],
    [
      "Azure DevOps",
      {
        TF_BUILD: "True",
        BUILD_SOURCEVERSION: "abcdef1234567",
        BUILD_SOURCEBRANCHNAME: "main",
        BUILD_BUILDNUMBER: "20260101.1",
      },
      { label: "#20260101.1", commit: "abcdef1234567", branch: "main" },
    ],
  ];
  it.each(matrix)("reads %s env", async (_name, env, expected) => {
    expect((await run(["r/a.xml"], env)).bundle?.runs[0]?.meta).toEqual(expected);
  });

  it("flags beat env vars", async () => {
    const { bundle } = await run(
      [
        "r/a.xml",
        "--label",
        "nightly",
        "--commit",
        "ABCDEF1234567",
        "--branch",
        "release",
        "--started-at",
        "2026-11-26 10:00:00",
      ],
      GITHUB_ENV,
    );
    expect(bundle?.runs[0]?.meta).toMatchObject({
      label: "nightly",
      commit: "abcdef1234567",
      branch: "release",
      startedAt: "2026-11-26T10:00:00.000Z",
      ciRunUrl: "https://github.com/o/r/actions/runs/999",
    });
  });

  it("drops an invalid env commit with a warning that does not print the value", async () => {
    const { bundle, stderr } = await run(["r/a.xml"], {
      ...GITHUB_ENV,
      GITHUB_SHA: "nothex-secret",
    });
    expect(bundle?.runs[0]?.meta.commit).toBeUndefined();
    expect(stderr).toContain("Ignored GITHUB_SHA");
    expect(stderr).not.toContain("nothex-secret");
  });

  it("drops a non-https CI url", async () => {
    const { bundle, stderr } = await run(["r/a.xml"], {
      GITLAB_CI: "true",
      CI_PIPELINE_URL: "http://gitlab.example/p/1",
    });
    expect(bundle?.runs[0]?.meta.ciRunUrl).toBeUndefined();
    expect(stderr).toContain("CI run URL");
  });

  it("env metadata is not applied to several runs; --label is ignored", async () => {
    write("r/run01/a.xml", JUNIT);
    write("r/run02/a.xml", JUNIT);
    const { bundle, stderr } = await run(["r/run*/*.xml", "--label", "x"], GITHUB_ENV);
    expect(bundle?.runs).toHaveLength(2);
    expect(bundle?.runs.every((r) => Object.keys(r.meta).length === 0)).toBe(true);
    expect(stderr).toContain("not applied");
    expect(stderr).toContain("--label ignored");
  });

  it("flags apply to every run", async () => {
    write("r/run01/a.xml", JUNIT);
    write("r/run02/a.xml", JUNIT);
    const { bundle } = await run(["r/run*/*.xml", "--branch", "main"]);
    expect(bundle?.runs.map((r) => r.meta.branch)).toEqual(["main", "main"]);
  });
});

describe("collect: input checks", () => {
  it("skips non-JUnit and broken XML with a warning, keeps the rest", async () => {
    write("r/ok.xml", JUNIT);
    write("r/other.xml", "<html><body/></html>");
    write("r/broken.xml", "<testsuite>");
    const { code, bundle, stderr } = await run(["r/*.xml", "--run-per", "all"]);
    expect(code).toBe(0);
    expect(bundle?.runs[0]?.files.map((f) => f.name)).toEqual(["r/ok.xml"]);
    expect(stderr).toContain("Skipped r/other.xml");
    expect(stderr).toContain("Skipped r/broken.xml");
    expect(stderr).toContain("2 skipped");
  });

  it("--max-size skips files past the total", async () => {
    write("r/a.xml", JUNIT + " ".repeat(700_000));
    write("r/b.xml", JUNIT + " ".repeat(700_000));
    const { bundle, stderr } = await run(["r/*.xml", "--run-per", "all", "--max-size", "1"]);
    expect(bundle?.runs[0]?.files).toHaveLength(1);
    expect(stderr).toContain("over 1 MB");
  });

  it("is deterministic: same input, same bytes, whatever the pattern order", async () => {
    write("r/run02/b.xml", JUNIT);
    write("r/run01/a.xml", JUNIT);
    await run(["r/run02/b.xml", "r/run01/a.xml", "-o", "one.json"]);
    await run(["r/run01/a.xml", "r/run02/b.xml", "r/run01/a.xml", "-o", "two.json"]);
    const read = (name: string) => readFileSync(join(dir, name), "utf8");
    expect(read("one.json")).toBe(read("two.json"));
    expect(read("one.json").indexOf("run01")).toBeLessThan(read("one.json").indexOf("run02"));
  });

  it("never writes an absolute path or the working folder, even for files outside it", async () => {
    write("outside/run01/a.xml", JUNIT);
    write("outside/run02/a.xml", JUNIT);
    mkdirSync(join(dir, "work"));
    const { bundle } = await run(
      [join(dir, "outside", "**", "*.xml").replaceAll("\\", "/"), "-o", "../out.json"],
      {},
      join(dir, "work"),
    );
    expect(bundle?.runs).toHaveLength(2);
    const text = readFileSync(join(dir, "out.json"), "utf8");
    expect(text).not.toContain(dir.replaceAll("\\", "\\\\"));
    expect(text).not.toContain(dir);
    expect(parseBundleText(text).runs.flatMap((r) => r.files.map((f) => f.name))).toEqual([
      "run01/a.xml",
      "run02/a.xml",
    ]);
  });

  it("creates the output folder", async () => {
    write("r/a.xml", JUNIT);
    const { code } = await run(["r/a.xml", "-o", "deep/er/b.ftd.json"]);
    expect(code).toBe(0);
    expect(readFileSync(join(dir, "deep", "er", "b.ftd.json"), "utf8")).toContain("ftd-bundle");
  });
});

describe("collect: exit codes", () => {
  it("1 when nothing matches or nothing is JUnit; no file is written", async () => {
    const none = await run(["nothing/*.xml"]);
    expect(none.code).toBe(1);
    expect(none.stderr).toContain("no JUnit reports found");
    write("r/x.xml", "<a/>");
    expect((await run(["r/x.xml"])).code).toBe(1);
    expect(readdirSync(dir)).not.toContain("bundle.ftd.json");
  });

  it.each([
    [["r/a.xml", "--run-per", "weekly"]],
    [["r/a.xml", "--commit", "xyz"]],
    [["r/a.xml", "--started-at", "yesterday"]],
    [["r/a.xml", "--max-size", "0"]],
    [["r/a.xml", "--max-size", "500"]],
    [["r/a.xml", "--bogus"]],
    [[]],
  ])("2 for bad usage %j", async (args) => {
    write("r/a.xml", JUNIT);
    expect((await run(args)).code).toBe(2);
  });
});

describe("built CLI", () => {
  const dist = join(import.meta.dirname, "..", "dist", "index.js");
  it.skipIf(!existsSync(dist))(
    "runs from dist: writes a bundle, exit 1 and 2 on the other paths",
    () => {
      write("r/run01/a.xml", JUNIT);
      const ok = spawnSync(process.execPath, [dist, "collect", "r/**/*.xml"], { cwd: dir });
      expect(ok.status).toBe(0);
      expect(parseBundleText(readFileSync(join(dir, "bundle.ftd.json"), "utf8")).runs).toHaveLength(
        1,
      );
      expect(
        spawnSync(process.execPath, [dist, "collect", "none/*.xml"], { cwd: dir }).status,
      ).toBe(1);
      expect(spawnSync(process.execPath, [dist, "collect"], { cwd: dir }).status).toBe(2);
      expect(execFileSync(process.execPath, [dist, "--version"]).toString()).toMatch(
        /^\d+\.\d+\.\d+/,
      );
    },
  );
});
