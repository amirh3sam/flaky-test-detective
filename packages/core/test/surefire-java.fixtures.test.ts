import { describe, expect, it } from "vitest";
import {
  adaptReport,
  clusterFailures,
  identifyReport,
  type MergeResult,
  mergeRuns,
  parseJunit,
  runMetaFromFiles,
  scoreTests,
  type TestStats,
} from "../src/index";
import { fixtureRuns } from "./helpers";

// Real Maven Surefire reports from the owner's two Cucumber templates, 10 runs per set, with three
// planted tests: random ~30% failure, a race against a 1 s timeout, and one that always fails.
// "reruns" sets ran with -Dsurefire.rerunFailingTestsCount=2: real flakyFailure/rerunFailure elements.
const BDD_NONE = "surefire/bdd-cucumber-no-reruns";
const BDD_RERUNS = "surefire/bdd-cucumber-reruns";
const MYFW = "surefire/myframework-reruns";

const RANDOM = "Random failure about 30 percent of attempts";
const RACE = "Race against a tight timeout";
const ALWAYS = "Always fails (not flaky, consistently failing)";
const PLANTED = "Planted flaky behaviour";
const idOf = (feature: string, name: string) => `surefire:${feature}::${name}`;

const cache = new Map<string, { merge: MergeResult; stats: TestStats[] }>();
function load(set: string) {
  let hit = cache.get(set);
  if (!hit) {
    const inputs = fixtureRuns(set).map((files) => {
      const parsed = files.map((f) => ({
        name: f.name,
        report: adaptReport(parseJunit(f.xml, { fileName: f.name })),
      }));
      return { meta: runMetaFromFiles(parsed), files: parsed.map((p) => p.report) };
    });
    const merge = mergeRuns(inputs);
    hit = { merge, stats: scoreTests(merge) };
    cache.set(set, hit);
  }
  return hit;
}

// One symbol per run, oldest first: "." passed, "F" failed (+ number of reruns), "pN" passed after N retries.
function history(set: string, testId: string): string {
  const { merge } = load(set);
  return merge.runs
    .map((run) => {
      const r = merge.results.find((x) => x.runId === run.id && x.testId === testId);
      if (!r) return "?";
      const retries = r.attempts.length - 1;
      if (r.status === "passed") return r.passedOnRetry ? `p${retries}` : ".";
      return retries > 0 ? `F${retries}` : "F";
    })
    .join(" ");
}

const stat = (set: string, testId: string) =>
  load(set).stats.find((s) => s.testId === testId) as TestStats;

describe("Surefire Java sets: shape", () => {
  it.each([
    [BDD_NONE, 1, 6],
    [BDD_RERUNS, 1, 6],
    [MYFW, 9, 11],
  ])("%s: 10 runs of %i file(s) and %i cases each", (set, files, cases) => {
    const runs = fixtureRuns(set);
    expect(runs).toHaveLength(10);
    for (const run of runs) {
      expect(run).toHaveLength(files);
      const count = run
        .map((f) => parseJunit(f.xml, { fileName: f.name }))
        .reduce((sum, r) => sum + r.suites.reduce((n, s) => n + s.cases.length, 0), 0);
      expect(count).toBe(cases);
    }
  });

  it("counts the rerun elements in the XML (independent of the parser)", () => {
    const count = (set: string, tag: RegExp) =>
      fixtureRuns(set)
        .flat()
        .reduce((sum, f) => sum + (f.xml.match(tag) ?? []).length, 0);
    const flaky = /<flaky(Failure|Error)\b/g;
    const rerun = /<rerun(Failure|Error)\b/g;
    expect([count(BDD_NONE, flaky), count(BDD_NONE, rerun)]).toEqual([0, 0]);
    expect([count(BDD_RERUNS, flaky), count(BDD_RERUNS, rerun)]).toEqual([8, 24]);
    expect([count(MYFW, flaky), count(MYFW, rerun)]).toEqual([7, 108 - 24]);
  });

  it("MyFrameWorkTemp: the feature without a title is one unnamed case, and tests= is not trusted", () => {
    const files = fixtureRuns(MYFW)[0] ?? [];
    expect(files.map((f) => f.name.split("/").at(-1))).toContain("TEST-EMPTY_NAME #1.xml");
    const planted = files.find((f) => f.name.includes("TEST-Planted")) as {
      name: string;
      xml: string;
    };
    const report = parseJunit(planted.xml, { fileName: planted.name });
    expect(planted.xml).toMatch(/<testsuite [^>]*\btests="1"/);
    expect(report.suites.flatMap((s) => s.cases)).toHaveLength(3);
  });
});

describe("Surefire Java sets: identity", () => {
  it("gives the same ids in every run (no id depends on the run)", () => {
    for (const set of [BDD_NONE, BDD_RERUNS, MYFW]) {
      const perRun = fixtureRuns(set).map((files) =>
        files
          .flatMap((f) => identifyReport(adaptReport(parseJunit(f.xml, { fileName: f.name }))))
          .map((c) => c.identity.id)
          .sort(),
      );
      for (const ids of perRun) expect(ids, set).toEqual(perRun[0]);
    }
  });

  it("uses feature name + scenario name as the id; outline rows share one family", () => {
    const { merge } = load(BDD_RERUNS);
    const ids = merge.tests.map((t) => t.id).sort();
    expect(ids).toEqual(
      [
        idOf(PLANTED, ALWAYS),
        idOf(PLANTED, RACE),
        idOf(PLANTED, RANDOM),
        idOf(
          "User Authentication (Login Functionality)",
          "Successful login with valid credentials from configuration",
        ),
        "surefire:com.amir.bdd.runners.CukesRunner/Examples::Example #1.1",
        "surefire:com.amir.bdd.runners.CukesRunner/Examples::Example #1.2",
      ].sort(),
    );
    const rows = merge.tests.filter((t) => t.id.includes("Example #1."));
    expect(new Set(rows.map((t) => t.family)).size).toBe(1);
    expect(rows[0]?.family).toBeTruthy();
  });

  it("MyFrameWorkTemp: 11 tests, the empty-name case is (unnamed)", () => {
    const ids = load(MYFW).merge.tests.map((t) => t.id);
    expect(ids).toHaveLength(11);
    expect(ids).toContain("surefire:EMPTY_NAME #1::(unnamed)");
    expect(ids).toContain(idOf(PLANTED, RACE));
  });
});

describe("Surefire Java sets: planted tests on real data", () => {
  it("without reruns: random and race flip across runs, always-failing is consistent", () => {
    expect(history(BDD_NONE, idOf(PLANTED, RANDOM))).toBe(". F . . . . F . F F");
    expect(history(BDD_NONE, idOf(PLANTED, RACE))).toBe(". F F . F . F . F F");
    expect(history(BDD_NONE, idOf(PLANTED, ALWAYS))).toBe("F F F F F F F F F F");
    expect(stat(BDD_NONE, idOf(PLANTED, RANDOM))).toMatchObject({
      fails: 4,
      retriesPassed: 0,
      verdict: "flipped",
    });
    expect(stat(BDD_NONE, idOf(PLANTED, RACE))).toMatchObject({
      fails: 6,
      retriesPassed: 0,
      verdict: "flipped",
    });
    expect(stat(BDD_NONE, idOf(PLANTED, ALWAYS))).toMatchObject({
      runs: 10,
      fails: 10,
      verdict: "consistently-failing",
    });
    expect(load(BDD_NONE).merge.results.some((r) => r.passedOnRetry)).toBe(false);
  });

  it("with reruns (bdd): real flakyFailure makes passedOnRetry; failing after 2 reruns stays failed", () => {
    expect(history(BDD_RERUNS, idOf(PLANTED, RANDOM))).toBe(". p1 p2 . . . . . . .");
    expect(history(BDD_RERUNS, idOf(PLANTED, RACE))).toBe("F2 p1 . p1 p1 . p1 . F2 p1");
    expect(history(BDD_RERUNS, idOf(PLANTED, ALWAYS))).toBe("F2 F2 F2 F2 F2 F2 F2 F2 F2 F2");
    expect(stat(BDD_RERUNS, idOf(PLANTED, RANDOM))).toMatchObject({
      fails: 0,
      retriesPassed: 2,
      verdict: "flaky-retry",
    });
    expect(stat(BDD_RERUNS, idOf(PLANTED, RACE))).toMatchObject({
      fails: 2,
      retriesPassed: 5,
      verdict: "flaky-retry",
    });
    expect(stat(BDD_RERUNS, idOf(PLANTED, ALWAYS))).toMatchObject({
      fails: 10,
      retriesPassed: 0,
      verdict: "consistently-failing",
    });
    const { stats } = load(BDD_RERUNS);
    expect(stats.slice(0, 2).map((s) => s.testId)).toEqual([
      idOf(PLANTED, RACE),
      idOf(PLANTED, RANDOM),
    ]);
    expect(stats.filter((s) => s.verdict === "stable")).toHaveLength(3);
  });

  it("with reruns (MyFrameWorkTemp): same planted results, plus 3 real failing stories", () => {
    expect(history(MYFW, idOf(PLANTED, RANDOM))).toBe(". . . p1 p1 p1 . . . .");
    expect(history(MYFW, idOf(PLANTED, RACE))).toBe("p1 . p1 . F2 . p2 . . F2");
    expect(history(MYFW, idOf(PLANTED, ALWAYS))).toBe("F2 F2 F2 F2 F2 F2 F2 F2 F2 F2");
    const { stats } = load(MYFW);
    expect(
      stats
        .filter((s) => s.verdict === "flaky-retry")
        .map((s) => s.testId)
        .sort(),
    ).toEqual([idOf(PLANTED, RACE), idOf(PLANTED, RANDOM)]);
    const failing = stats.filter((s) => s.verdict === "consistently-failing");
    expect(failing).toHaveLength(4);
    expect(failing.every((s) => s.runs === 10 && s.fails === 10)).toBe(true);
    expect(stats.filter((s) => s.verdict === "stable")).toHaveLength(5);
  });

  it("a test that passed on its second rerun has retryCount 2", () => {
    const { merge } = load(MYFW);
    const run07 = merge.runs[6];
    const race = merge.results.find(
      (r) => r.runId === run07?.id && r.testId === idOf(PLANTED, RACE),
    );
    expect(race).toMatchObject({ status: "passed", passedOnRetry: true });
    expect(race?.attempts.map((a) => a.status)).toEqual(["failed", "failed", "passed"]);
  });
});

describe("Surefire Java sets: failure clusters", () => {
  const clusters = (set: string) => clusterFailures(load(set).merge).clusters;

  it("BDD without reruns: the planted failures form 3 clusters (10 + 6 + 4)", () => {
    expect(
      clusters(BDD_NONE)
        .map((c) => c.resultCount)
        .sort((a, b) => b - a),
    ).toEqual([10, 6, 4]);
  });

  it("MyFrameWorkTemp: each real failing story is its own cluster; the two planted flakes are others", () => {
    const list = clusters(MYFW);
    expect(list).toHaveLength(6);
    expect(list.map((c) => c.resultCount).sort((a, b) => b - a)).toEqual([10, 10, 10, 10, 5, 3]);
  });
});
