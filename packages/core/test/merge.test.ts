import { describe, expect, it } from "vitest";
import {
  type AdaptedReport,
  type Attempt,
  adaptReport,
  looksLikeSha,
  MergeResultSchema,
  mergeRuns,
  normalizeTimestamp,
  type ParsedCase,
  type ParsedReport,
  type ParsedSuite,
  type RunFile,
  runMetaFromFiles,
} from "../src/index";

const attempt = (status: Attempt["status"], extra: Partial<Attempt> = {}): Attempt => ({
  status,
  kind: "primary",
  ...extra,
});

const makeCase = (
  name: string,
  status: ParsedCase["status"] = "passed",
  extra: Partial<ParsedCase> = {},
): ParsedCase => ({
  name,
  classname: "com.A",
  status,
  durationMs: 10,
  attempts: [
    attempt(status, status === "passed" ? {} : { message: `${name} broke`, stack: "at x" }),
  ],
  ...(status === "passed" ? {} : { failure: { message: `${name} broke`, stack: "at x" } }),
  ...extra,
});

const makeReport = (
  cases: ParsedCase[],
  suite: Partial<ParsedSuite> = {},
  report: Partial<ParsedReport> = {},
): ParsedReport => ({
  format: "junit",
  properties: {},
  suites: [{ name: "com.A", properties: {}, cases, suites: [], ...suite }],
  ...report,
});

const adapted = (cases: ParsedCase[], suite: Partial<ParsedSuite> = {}): AdaptedReport =>
  adaptReport(makeReport(cases, suite), "surefire");

const file = (name: string, report: ParsedReport | AdaptedReport = makeReport([])): RunFile => ({
  name,
  report,
});

describe("looksLikeSha", () => {
  it.each([
    "a1b2c3d",
    "0123456789abcdef0123456789abcdef01234567",
    "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef", // a full-length hex string is always taken
    "cafe1234",
  ])("accepts %s", (token) => {
    expect(looksLikeSha(token)).toBe(true);
  });

  it.each([
    "deadbeef", // only letters
    "decade",
    "cafe", // too short
    "45663980629", // CI run id
    "20261125", // date
    "1234567",
    "1e10000",
    "abc123", // 6 chars
    "g123456a", // not hex
    "a".repeat(41),
  ])("rejects %s", (token) => {
    expect(looksLikeSha(token)).toBe(false);
  });
});

describe("normalizeTimestamp", () => {
  it.each([
    ["2026-11-25T19:16:45.634Z", "2026-11-25T19:16:45.634Z"],
    ["2026-11-19T21:38:55.125065+00:00", "2026-11-19T21:38:55.125Z"],
    ["2026-11-19T21:38:55", "2026-11-19T21:38:55.000Z"],
    ["2026-11-19 21:38", "2026-11-19T21:38:00.000Z"],
    ["2026-11-19T23:38:55+0200", "2026-11-19T21:38:55.000Z"],
  ])("%s", (raw, iso) => {
    expect(normalizeTimestamp(raw)).toBe(iso);
  });

  it.each([
    "",
    "yesterday",
    "2026-13-45T00:00:00Z",
    "2024-02-30T00:00:00Z",
    "2023-02-31T00:00:00Z",
    "2026-01-01T24:00:00Z",
    "2026-01-01T10:60:00Z",
    "2026-01-01T10:00:60Z",
    "2026-00-10T10:00:00Z",
    "2026-01-01T10:00:00+25:00",
  ])("ignores %j", (raw) => {
    expect(normalizeTimestamp(raw)).toBeUndefined();
  });
});

describe("runMetaFromFiles", () => {
  it("reads commit and branch from report properties, any common key", () => {
    const sha = "0123456789abcdef0123456789abcdef01234567";
    const keys: [string, string][] = [
      ["git.commit", "GIT_BRANCH"],
      ["GITHUB_SHA", "GITHUB_REF_NAME"],
      ["sha", "git.branch"],
      ["commit", "branch"],
    ];
    for (const [commitKey, branchKey] of keys) {
      const report = makeReport([], {}, { properties: { [commitKey]: sha.toUpperCase() } });
      const suite = makeReport([], { properties: { [branchKey]: " main " } });
      const meta = runMetaFromFiles([file("a.xml", report), file("b.xml", suite)]);
      expect(meta.commit, commitKey).toBe(sha);
      expect(meta.branch, branchKey).toBe("main");
    }
  });

  it("reads nested suites, and takes a branch from GITHUB_REF only for heads", () => {
    const nested = makeReport([], {
      suites: [
        { name: "in", properties: { GITHUB_REF: "refs/heads/feat/x" }, cases: [], suites: [] },
      ],
    });
    expect(runMetaFromFiles([file("a.xml", nested)]).branch).toBe("feat/x");
    const pull = makeReport([], { properties: { GITHUB_REF: "refs/pull/3/merge" } });
    expect(runMetaFromFiles([file("a.xml", pull)]).branch).toBeUndefined();
  });

  it("applies the digit+letter rule to every commit property, so revision=1234567 is no SHA", () => {
    for (const key of ["revision", "BUILD_VCS_NUMBER", "commit", "sha"]) {
      const report = makeReport([], { properties: { [key]: "1234567" } });
      expect(runMetaFromFiles([file("a.xml", report)]).commit, key).toBeUndefined();
    }
    const word = makeReport([], { properties: { sha: "deadbeef" } });
    expect(runMetaFromFiles([file("a.xml", word)]).commit).toBeUndefined();
    const full = "a".repeat(40);
    expect(
      runMetaFromFiles([file("a.xml", makeReport([], { properties: { revision: full } }))]).commit,
    ).toBe(full);
    const long = "b".repeat(64);
    expect(
      runMetaFromFiles([file("a.xml", makeReport([], { properties: { sha: long } }))]).commit,
    ).toBe(long);
  });

  it("strips refs/heads/ from any branch property", () => {
    const report = makeReport([], { properties: { GIT_BRANCH: "refs/heads/release/1.2" } });
    expect(runMetaFromFiles([file("a.xml", report)]).branch).toBe("release/1.2");
  });

  it("does not take hex groups of a UUID in a path as a commit", () => {
    const uuid = "9b2c1d4e-5a6f-4b7c-8d9e-0f1a2b3c4d5e";
    expect(runMetaFromFiles([file(`run-1-${uuid}/x.xml`)]).commit).toBeUndefined();
    expect(runMetaFromFiles([file(`${uuid}/run-1-a1b2c3d/x.xml`)]).commit).toBe("a1b2c3d");
  });

  it("ignores a commit property that is not hex, and unrelated keys", () => {
    const report = makeReport([], { properties: { commit: "HEAD", "java.version": "21" } });
    const meta = runMetaFromFiles([file("a.xml", report)]);
    expect(meta.commit).toBeUndefined();
    expect(meta.branch).toBeUndefined();
  });

  it("leaves a field undefined when the files of one run disagree", () => {
    const one = makeReport([], { properties: { commit: "aaaaaaa1", branch: "main" } });
    const two = makeReport([], { properties: { commit: "bbbbbbb2", branch: "main" } });
    const meta = runMetaFromFiles([file("a.xml", one), file("b.xml", two)]);
    expect(meta.commit).toBeUndefined();
    expect(meta.branch).toBe("main");
  });

  it("falls back to a SHA in a folder or file name", () => {
    expect(runMetaFromFiles([file("results/run-3-a1b2c3d/x.xml")]).commit).toBe("a1b2c3d");
    expect(runMetaFromFiles([file("results/9f8e7d6c.xml")]).commit).toBe("9f8e7d6c");
    expect(runMetaFromFiles([file("results/A1B2C3D4E5F6/x.xml")]).commit).toBe("a1b2c3d4e5f6");
  });

  it.each([
    "run01-45663980629/x.xml", // CI run id
    "deadbeef/x.xml",
    "cafe/x.xml",
    "build-20261125/x.xml",
    "decade-2/x.xml",
  ])("does not take a commit from %s", (path) => {
    expect(runMetaFromFiles([file(path)]).commit).toBeUndefined();
  });

  it("does not read SHAs from the file names of a multi-file run", () => {
    const meta = runMetaFromFiles([file("run-1/a1b2c3d.xml"), file("run-1/other.xml")]);
    expect(meta.commit).toBeUndefined();
  });

  it("properties beat names, hints beat both", () => {
    const report = makeReport([], { properties: { commit: "1111111a" } });
    const path = "run-1-2222222b/x.xml";
    expect(runMetaFromFiles([file(path, report)]).commit).toBe("1111111a");
    expect(runMetaFromFiles([file(path, report)], { commit: "3333333c" }).commit).toBe("3333333c");
    expect(runMetaFromFiles([file(path)]).commit).toBe("2222222b");
  });

  it.each([
    ["run01-45663980629/a.xml", "run01"],
    ["data/run-12/a.xml", "run-12"],
    ["data/run_7/a.xml", "run_7"],
    ["data/RUN03-1/deep/a.xml", "RUN03"],
    ["set/run05.xml", "run05"],
    ["nightly/monday/a.xml", "monday"],
    ["single.xml", "single"],
  ])("label of %s is %s", (path, label) => {
    expect(runMetaFromFiles([file(path)]).label).toBe(label);
  });

  it("labels a multi-file run by the shared folder, and by run when there is none", () => {
    expect(runMetaFromFiles([file("ci/x/a.xml"), file("ci/x/b.xml")]).label).toBe("x");
    expect(runMetaFromFiles([file("a.xml"), file("b.xml")]).label).toBe("run");
    expect(runMetaFromFiles([]).label).toBe("run");
  });

  it("a hint label wins over names", () => {
    expect(runMetaFromFiles([file("run-1/a.xml")], { label: "Nightly" }).label).toBe("Nightly");
  });

  it("startedAt is the earliest suite timestamp in UTC, nested ones included", () => {
    const report = makeReport([], {
      timestamp: "2026-11-25T10:00:00Z",
      suites: [
        {
          name: "n",
          properties: {},
          timestamp: "2026-11-25T09:00:00+00:00",
          cases: [],
          suites: [],
        },
      ],
    });
    const later = makeReport([], { timestamp: "2026-11-25T11:00:00" });
    const meta = runMetaFromFiles([file("a.xml", report), file("b.xml", later)]);
    expect(meta.startedAt).toBe("2026-11-25T09:00:00.000Z");
    const hinted = runMetaFromFiles([file("a.xml", report)], { startedAt: "2020-01-01T00:00:00Z" });
    expect(hinted.startedAt).toBe("2020-01-01T00:00:00Z");
  });

  it("with nothing usable, only the label is set (commit stays unknown)", () => {
    const report = makeReport([], { timestamp: "garbage" });
    expect(runMetaFromFiles([file("a.xml", report)])).toEqual({ label: "a" });
  });

  it("producer: the one the reports agree on", () => {
    const a = adapted([]);
    const b = adaptReport(makeReport([]), "pytest");
    expect(runMetaFromFiles([file("a.xml", a)]).producer).toBe("surefire");
    expect(runMetaFromFiles([file("a.xml", a), file("b.xml", a)]).producer).toBe("surefire");
    expect(runMetaFromFiles([file("a.xml", a), file("b.xml", b)]).producer).toBeUndefined();
    expect(runMetaFromFiles([file("a.xml", makeReport([]))]).producer).toBeUndefined();
  });

  it("does not depend on file order", () => {
    const a = file("r/a.xml", makeReport([], { properties: { commit: "aaaaaaa1" } }));
    const b = file("r/b.xml", makeReport([], { properties: { commit: "aaaaaaa1" } }));
    expect(runMetaFromFiles([a, b])).toEqual(runMetaFromFiles([b, a]));
  });
});

describe("mergeRuns", () => {
  const input = (label: string, files: AdaptedReport[], extra = {}) => ({
    meta: { label, ...extra },
    files,
  });

  it("merges the same test over 10 runs into one TestCase with 10 Results (FR-3)", () => {
    const runs = Array.from({ length: 10 }, (_, i) =>
      input(`run${String(i + 1).padStart(2, "0")}`, [
        adapted([makeCase("flaky", i % 3 === 0 ? "failed" : "passed")]),
      ]),
    );
    const merged = mergeRuns(runs);
    expect(merged.tests).toHaveLength(1);
    expect(merged.runs).toHaveLength(10);
    expect(merged.results).toHaveLength(10);
    expect(merged.results.filter((r) => r.status === "failed")).toHaveLength(4);
    expect(new Set(merged.results.map((r) => r.testId)).size).toBe(1);
    expect(MergeResultSchema.safeParse(merged).success).toBe(true);
  });

  it("keeps parameter variants as separate tests that share a family", () => {
    const report = adapted([makeCase("add[1]"), makeCase("add[2]", "failed")]);
    const merged = mergeRuns([input("run1", [report]), input("run2", [report])]);
    expect(merged.tests.map((t) => t.name)).toEqual(["add[1]", "add[2]"]);
    expect(new Set(merged.tests.map((t) => t.family))).toEqual(new Set(["surefire:com.A::add"]));
    expect(merged.results).toHaveLength(4);
  });

  it("maps attempts, retries, duration and message into the Result", () => {
    const flaky = makeCase("t", "passed", {
      durationMs: 42,
      attempts: [
        attempt("failed", { kind: "flaky", message: "first try", stack: "at a", type: "E" }),
        attempt("passed"),
      ],
    });
    const [result] = mergeRuns([input("r", [adapted([flaky])])]).results;
    expect(result).toEqual({
      runId: expect.any(String),
      testId: "surefire:com.A::t",
      status: "passed",
      durationMs: 42,
      attempts: [{ status: "failed", message: "first try", stack: "at a" }, { status: "passed" }],
      passedOnRetry: true,
    });
    const [failed] = mergeRuns([input("r", [adapted([makeCase("f", "error")])])]).results;
    expect(failed?.message).toBe("f broke");
    expect(failed?.status).toBe("error");
  });

  it("omits optional fields it does not have", () => {
    const { durationMs: _unused, ...bare } = makeCase("t");
    const merged = mergeRuns([input("r", [adapted([bare])])]);
    expect(Object.keys(merged.results[0] ?? {}).sort()).toEqual(
      ["attempts", "passedOnRetry", "runId", "status", "testId"].sort(),
    );
    expect(merged.runs[0]).toEqual({
      id: expect.stringMatching(/^run-[0-9a-f]{8}$/),
      projectId: "local",
      label: "r",
      source: "file",
    });
  });

  describe("the same test twice in one run", () => {
    const pass = makeCase("t", "passed", { durationMs: 5 });
    const fail = makeCase("t", "failed", { durationMs: 7 });
    const retried = makeCase("t", "passed", {
      attempts: [attempt("failed", { kind: "flaky", message: "x" }), attempt("passed")],
    });

    it("worst status wins, attempts are concatenated in file order", () => {
      const merged = mergeRuns([input("r", [adapted([pass]), adapted([fail])])]);
      expect(merged.results).toHaveLength(1);
      const [result] = merged.results;
      expect(result?.status).toBe("failed");
      expect(result?.durationMs).toBe(7);
      expect(result?.message).toBe("t broke");
      expect(result?.attempts.map((a) => a.status)).toEqual(["passed", "failed"]);
    });

    it("gives the same status whichever copy comes first", () => {
      const a = mergeRuns([input("r", [adapted([fail]), adapted([pass])])]).results[0];
      expect(a?.status).toBe("failed");
      expect(a?.attempts.map((x) => x.status)).toEqual(["failed", "passed"]);
    });

    it("error beats failed beats passed beats skipped; a tie keeps the first copy", () => {
      const order = (statuses: ParsedCase["status"][]) =>
        mergeRuns([
          input(
            "r",
            statuses.map((s) => adapted([makeCase("t", s)])),
          ),
        ]).results[0]?.status;
      expect(order(["skipped", "passed"])).toBe("passed");
      expect(order(["passed", "failed", "error"])).toBe("error");
      expect(order(["error", "failed"])).toBe("error");
      const tie = mergeRuns([
        input("r", [
          adapted([makeCase("t", "failed", { durationMs: 1 })]),
          adapted([makeCase("t", "failed", { durationMs: 2 })]),
        ]),
      ]).results[0];
      expect(tie?.durationMs).toBe(1);
    });

    it("passedOnRetry survives only when the final status is passed", () => {
      const withPass = mergeRuns([input("r", [adapted([retried]), adapted([pass])])]);
      expect(withPass.results[0]?.passedOnRetry).toBe(true);
      const withFail = mergeRuns([input("r", [adapted([retried]), adapted([fail])])]);
      expect(withFail.results[0]?.passedOnRetry).toBe(false);
    });
  });

  it("orders runs by startedAt, then natural label; runs without a start come last", () => {
    const empty = adapted([]);
    const merged = mergeRuns([
      input("run10", [empty]),
      input("run2", [empty]),
      input("late", [empty], { startedAt: "2026-02-01T00:00:00Z" }),
      input("early", [empty], { startedAt: "2026-01-01T00:00:00Z" }),
      input("tie-b", [empty], { startedAt: "2026-01-01T00:00:00.000Z" }),
      input("run1", [empty]),
    ]);
    expect(merged.runs.map((r) => r.label)).toEqual([
      "early",
      "tie-b",
      "late",
      "run1",
      "run2",
      "run10",
    ]);
  });

  it("run ids are stable, do not depend on other runs, and duplicates get a suffix", () => {
    const empty = adapted([]);
    const a = mergeRuns([input("a", [empty])]).runs[0]?.id;
    const both = mergeRuns([input("b", [empty]), input("a", [empty])]);
    expect(both.runs.find((r) => r.label === "a")?.id).toBe(a);
    const twins = mergeRuns([input("a", [empty]), input("a", [empty])]).runs.map((r) => r.id);
    expect(twins).toEqual([a, `${a}-2`]);
    expect(mergeRuns([input("a", [empty], { id: "mine" })]).runs[0]?.id).toBe("mine");
    expect(mergeRuns([input("a", [empty], { commit: "abcdef1" })]).runs[0]?.id).not.toBe(a);
  });

  it("hashes the normalized start time: one instant written two ways is one id", () => {
    const empty = adapted([]);
    const id = (startedAt: string) => mergeRuns([input("a", [empty], { startedAt })]).runs[0]?.id;
    expect(id("2026-01-01T10:00:00Z")).toBe(id("2026-01-01T12:00:00.000+02:00"));
  });

  it("keeps run01 and run1 in a stable order, whatever the input order", () => {
    const empty = adapted([]);
    const labels = (names: string[]) =>
      mergeRuns(names.map((n) => input(n, [empty]))).runs.map((r) => r.label);
    expect(labels(["run1", "run01"])).toEqual(["run01", "run1"]);
    expect(labels(["run01", "run1"])).toEqual(["run01", "run1"]);
  });

  it("carries commit, branch, source and project through; commit stays absent when unknown", () => {
    const empty = adapted([]);
    const merged = mergeRuns(
      [
        input("known", [empty], { commit: "abcdef1", branch: "main", source: "github" }),
        input("unknown", [empty]),
      ],
      { projectId: "p1" },
    );
    const known = merged.runs.find((r) => r.label === "known");
    const unknown = merged.runs.find((r) => r.label === "unknown");
    expect(known).toMatchObject({
      commit: "abcdef1",
      branch: "main",
      source: "github",
      projectId: "p1",
    });
    expect(unknown && "commit" in unknown).toBe(false);
  });

  it("handles empty input, runs with no files and runs with no tests", () => {
    expect(mergeRuns([])).toEqual({ runs: [], tests: [], results: [] });
    const merged = mergeRuns([input("r1", []), input("r2", [adapted([])])]);
    expect(merged.runs).toHaveLength(2);
    expect(merged.tests).toEqual([]);
    expect(merged.results).toEqual([]);
  });

  it("takes TestCase details from the first run that has the test, in run order", () => {
    const early = adapted([makeCase("t")], { file: "early.java" });
    const late = adapted([makeCase("t")], { file: "late.java" });
    const merged = mergeRuns([
      input("b", [late], { startedAt: "2026-01-02T00:00:00Z" }),
      input("a", [early], { startedAt: "2026-01-01T00:00:00Z" }),
    ]);
    expect(merged.tests[0]?.file).toBe("early.java");
  });

  it("is deterministic and does not change its input", () => {
    const files = [adapted([makeCase("b"), makeCase("a", "failed")])];
    const snapshot = JSON.stringify(files);
    const first = mergeRuns([input("r", files)]);
    expect(JSON.stringify(mergeRuns([input("r", files)]))).toBe(JSON.stringify(first));
    expect(JSON.stringify(files)).toBe(snapshot);
    expect(first.tests.map((t) => t.name)).toEqual(["a", "b"]);
  });
});
