import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Bundle, bundleText } from "@ftd/core";
import { describe, expect, it } from "vitest";
import { analyzeRuns } from "../src/lib/core";
import { routeJsonFiles } from "../src/lib/json-routing";
import { prepareSources } from "../src/lib/prepare-sources";
import { splitProjectFiles } from "../src/lib/project-file";

const fixture = (name: string) =>
  readFileSync(
    join(
      __dirname,
      "..",
      "..",
      "..",
      "packages",
      "core",
      "fixtures",
      "playwright-json",
      "template-retries",
      name,
    ),
    "utf8",
  );
const report = fixture("run02.json");
const bundle: Bundle = {
  format: "ftd-bundle",
  version: 1,
  runs: [{ meta: { label: "#1" }, files: [{ name: "a.xml", content: "<testsuite/>" }] }],
};
const file = (path: string, text: string) => ({ path, text });
const paths = (files: { path: string }[]) => files.map((f) => f.path);

describe("routeJsonFiles", () => {
  it("sends a Playwright report to the report reader, whatever its name or folder", () => {
    const routed = routeJsonFiles([
      file("results.json", report),
      file("ci/run01/test-results/anything.json", report),
      file("ci/RUN-2/R.JSON", `\uFEFF${report}`),
    ]);
    expect(paths(routed.playwrightFiles)).toEqual([
      "results.json",
      "ci/run01/test-results/anything.json",
      "ci/RUN-2/R.JSON",
    ]);
    expect(routed).toMatchObject({ bundleFiles: [], projectFiles: [], ignored: 0 });
  });

  it("keeps bundles and project files on their own routes", () => {
    const projectMark =
      '{"exportedFrom":"flaky-test-detective","format":"ftd-project","version":1}';
    const routed = routeJsonFiles([
      file("a.ftd.json", bundleText(bundle)),
      file("b.json", bundleText(bundle)),
      file("c.ftd-project.json", "{ broken"),
      file("ci/renamed-backup.json", projectMark),
    ]);
    expect(paths(routed.bundleFiles)).toEqual(["a.ftd.json", "b.json"]);
    expect(paths(routed.projectFiles)).toEqual(["c.ftd-project.json", "ci/renamed-backup.json"]);
    expect(routed.playwrightFiles).toEqual([]);
    expect(routed.ignored).toBe(0);
  });

  it("a loose unknown .json still goes to the project reader (it explains why it fails)", () => {
    const routed = routeJsonFiles([file("package.json", '{"name":"x"}'), file("empty.json", "")]);
    expect(paths(routed.projectFiles)).toEqual(["package.json", "empty.json"]);
    expect(routed.ignored).toBe(0);
  });

  it("an unknown .json inside a folder is only counted, whatever it holds", () => {
    const routed = routeJsonFiles([
      file("repo/package.json", '{"name":"x"}'),
      file("repo/tsconfig.json", "{ not even json"),
      file("repo/ci/summary.json", report.replace('"config"', '"configs"')),
    ]);
    expect(routed).toMatchObject({
      bundleFiles: [],
      playwrightFiles: [],
      projectFiles: [],
      ignored: 3,
    });
  });

  it("a folder file that starts with config but is not a report is still skipped with a reason by the analyzer", () => {
    const routed = routeJsonFiles([file("repo/x.json", '{"config": 1}')]);
    expect(paths(routed.playwrightFiles)).toEqual(["repo/x.json"]);
    const { runs } = prepareSources({ files: routed.playwrightFiles, zips: [] });
    const out = analyzeRuns({ runs });
    expect(out.merge.runs).toEqual([]);
    expect(out.skipped.map((s) => s.reason)).toEqual([
      expect.stringMatching(/^Not a Playwright JSON report/),
    ]);
  });
});

describe("the worker's pipeline with Playwright JSON", () => {
  it("a drop of two JSON reports, an XML file and a project-like file makes the right runs", () => {
    const xml = `<testsuite name="s" tests="1"><testcase classname="a.B" name="ok"/></testsuite>`;
    const input = [
      file("run01/r.json", fixture("run01.json")),
      file("run02/r.json", report),
      file("run03/r.xml", xml),
      file("run03/package.json", "{}"),
    ];
    const { projectFiles: json, others } = splitProjectFiles(input);
    const routed = routeJsonFiles(json);
    const prepared = prepareSources({ files: [...others, ...routed.playwrightFiles], zips: [] });
    const out = analyzeRuns({ runs: prepared.runs });
    expect(out.skipped).toEqual([]);
    expect(routed.ignored).toBe(1);
    expect(out.merge.runs.map((r) => [r.label, r.producer])).toEqual([
      ["run01", "playwright"],
      ["run02", "playwright"],
      ["run03", "unknown"],
    ]);
    // run02 has the retry-pass of the random planted test
    expect(out.merge.results.filter((r) => r.passedOnRetry)).toHaveLength(1);
  });
});
