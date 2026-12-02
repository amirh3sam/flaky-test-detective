import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  adaptReport,
  analyzeRuns,
  flattenCases,
  identifyReport,
  parseCucumberJson,
  parseJunit,
} from "../src/index";
import { FIXTURES, jsonFiles, pathParts, read, xmlFiles } from "./helpers";

const JSON_SET = join(FIXTURES, "cucumber-json", "cucumber-java-framework");
const XML_SET = join(FIXTURES, "cucumber", "cucumber-java-framework");
const files = jsonFiles(JSON_SET).sort();
const name = (path: string) => pathParts(path).slice(1).join("/");
/** `run05-39758065455.json` and `run05-39758065455/cucumber.xml` are the same run. */
const runOf = (path: string) => /(run\d+)-/.exec(path.replaceAll("\\", "/"))?.[1] ?? "";
const xmlOfRun = new Map(xmlFiles(XML_SET).map((path) => [runOf(path), path]));

const fromJson = (path: string) =>
  identifyReport(adaptReport(parseCucumberJson(read(path), { fileName: name(path) }), "cucumber"));
const fromXml = (path: string) => identifyReport(adaptReport(parseJunit(read(path))));

describe("cucumber JSON fixtures: cucumber-java-framework (24 runs)", () => {
  it("has 24 files; every one is 8 scenarios in the 2 features", () => {
    expect(files).toHaveLength(24);
    for (const path of files) {
      const report = parseCucumberJson(read(path));
      expect(report.suites.map((s) => [s.name, s.cases.length])).toEqual([
        ["Admin user management", 3],
        ["Login", 5],
      ]);
      expect(flattenCases(report)).toHaveLength(8);
    }
  });

  it("gives the same 8 test ids in every run, with and without the [TC-nnn] tag", () => {
    const ids = files.map((path) => fromJson(path).map((c) => c.identity.id));
    for (const list of ids) expect(list).toEqual(ids[0]);
    expect(ids[0]).toEqual([
      "cucumber:Admin user management::Open the System Users page from the menu",
      "cucumber:Admin user management::Search users by username and status",
      "cucumber:Admin user management::Reset clears the search filters",
      "cucumber:Login::Successful login with valid credentials",
      "cucumber:Login::Login is rejected when <reason> - #1.1: Login is rejected when the password is wrong",
      "cucumber:Login::Login is rejected when <reason> - #1.2: Login is rejected when the user is unknown",
      "cucumber:Login::Login is not submitted without a password",
      "cucumber:Login::Successful logout",
    ]);
  });

  it("names the outline rows like the JUnit formatter, so they share one family", () => {
    const rows = fromJson(files[0] as string).filter((c) => c.identity.family !== undefined);
    expect(rows.map((c) => c.name)).toEqual([
      "Login is rejected when <reason> - #1.1: Login is rejected when the password is wrong",
      "Login is rejected when <reason> - #1.2: Login is rejected when the user is unknown",
    ]);
    expect(new Set(rows.map((c) => c.identity.family))).toEqual(
      new Set(["cucumber:Login::Login is rejected when <reason>"]),
    );
    // run13 and later write the tag in the titles; the display name keeps it, the id does not.
    const tagged = fromJson(files[12] as string).filter((c) => c.identity.family !== undefined);
    expect(tagged[0]?.name).toBe(
      "[TC-102] Login is rejected when <reason> - #1.1: [TC-102] Login is rejected when the password is wrong",
    );
    expect(tagged[0]?.identity.id).toBe(rows[0]?.identity.id);
  });

  it("counts 8 failed scenarios in all: 1 in run05 and 7 in run20", () => {
    const failedBy = files.map((path) => [
      runOf(path),
      fromJson(path).filter((c) => c.status === "failed").length,
    ]);
    expect(failedBy.filter(([, n]) => n !== 0)).toEqual([
      ["run05", 1],
      ["run20", 7],
    ]);
  });

  it("run20 fails in the Background: the scenario's own steps are only skipped", () => {
    const json = JSON.parse(read(files[19] as string));
    const scenario = json[0].elements[1];
    expect(scenario.type).toBe("scenario");
    expect(scenario.steps.map((s: { result: { status: string } }) => s.result.status)).toEqual([
      "skipped",
      "skipped",
    ]);
    const first = fromJson(files[19] as string)[0];
    expect(first?.status).toBe("failed");
    expect(first?.failure).toMatchObject({
      type: "org.opentest4j.AssertionFailedError",
      message: expect.stringContaining("Login page is not displayed"),
    });
    expect(first?.failure?.stack).toContain("LoginSteps.theAdminIsLoggedIn");
  });

  it("run05 keeps the failed step's error; the screenshot data is trimmed from the file", () => {
    const failed = fromJson(files[4] as string).filter((c) => c.status === "failed");
    expect(failed.map((c) => c.identity.id)).toEqual([
      "cucumber:Admin user management::Search users by username and status",
    ]);
    expect(failed[0]?.failure?.message).toBe(
      "Unexpected username in results: 09876543 ==> expected: <true> but was: <false>",
    );
    expect(read(files[4] as string)).not.toMatch(/iVBOR/);
    expect(read(files[4] as string)).toContain('"mime_type":"image/png"');
  });

  it("the Before hook's console output is the case's system-out", () => {
    const report = parseCucumberJson(read(files[0] as string));
    expect(flattenCases(report)[0]?.systemOut).toBe("Browser: chrome (headless)");
  });

  it("sets each feature's timestamp to its first scenario's start", () => {
    const text = read(files[0] as string);
    const starts = (JSON.parse(text) as { elements: { start_timestamp?: string }[] }[]).map(
      (feature) =>
        feature.elements
          .map((e) => e.start_timestamp)
          .filter((t): t is string => t !== undefined)
          .sort()[0],
    );
    expect(starts.every((t) => t?.startsWith("2026-10-10T09:1"))).toBe(true);
    expect(parseCucumberJson(text).suites.map((s) => s.timestamp)).toEqual(starts);
  });
});

describe("cucumber JSON against the JUnit report of the same run (runs 01-23)", () => {
  const pairs = files.filter((path) => xmlOfRun.has(runOf(path)));

  it("pairs 23 runs (run24 has no JUnit copy)", () => {
    expect(pairs).toHaveLength(23);
    expect(files.filter((path) => !xmlOfRun.has(runOf(path))).map(runOf)).toEqual(["run24"]);
  });

  it("gives the same ids, families, names, status and failure for every scenario", () => {
    const summary = (list: ReturnType<typeof fromJson>) =>
      list.map((c) => ({
        id: c.identity.id,
        family: c.identity.family,
        suite: c.identity.suite,
        name: c.name,
        status: c.status,
        failure: c.failure && { type: c.failure.type, message: c.failure.message },
        retryCount: c.retryCount,
      }));
    for (const path of pairs) {
      const xml = fromXml(xmlOfRun.get(runOf(path)) as string);
      expect(summary(fromJson(path)), runOf(path)).toEqual(summary(xml));
    }
  });

  it("gives the same duration within 50 ms (the formatter times the whole test case)", () => {
    for (const path of pairs) {
      const xml = fromXml(xmlOfRun.get(runOf(path)) as string);
      fromJson(path).forEach((c, i) => {
        const gap = Math.abs((c.durationMs ?? 0) - (xml[i]?.durationMs ?? 0));
        expect(gap, `${runOf(path)} ${c.name}`).toBeLessThan(50);
      });
    }
  });

  it("one run made of both files does not double count: one result per test", () => {
    const path = pairs.at(-1) as string;
    const out = analyzeRuns({
      runs: [
        {
          name: "run23",
          files: [
            { name: "run23/cucumber.json", text: read(path) },
            { name: "run23/cucumber.xml", text: read(xmlOfRun.get("run23") as string) },
          ],
        },
      ],
    });
    expect(out.skipped).toEqual([]);
    expect(out.merge.tests).toHaveLength(8);
    expect(out.merge.results).toHaveLength(8);
  });
});

describe("cucumber JSON fixtures through analyzeRuns", () => {
  const out = analyzeRuns({
    runs: files.map((path) => ({
      name: name(path).replace(/\.json$/, ""),
      files: [{ name: name(path), text: read(path) }],
    })),
  });

  it("merges 24 runs of 8 tests in time order", () => {
    expect(out.skipped).toEqual([]);
    expect(out.merge.runs).toHaveLength(24);
    expect(out.merge.tests).toHaveLength(8);
    expect(out.merge.results).toHaveLength(192);
    for (const run of out.merge.runs) {
      expect(run.producer).toBe("cucumber");
      expect(run.startedAt).toMatch(/^2026-1[012]-/);
    }
    const starts = out.merge.runs.map((r) => r.startedAt ?? "");
    expect(starts).toEqual([...starts].sort());
  });

  it("clusters the 8 failures like the JUnit report does (4 clusters of 3, 3, 1 and 1)", () => {
    expect(out.clusters.map((c) => c.resultCount).sort()).toEqual([1, 1, 3, 3]);
  });
});
