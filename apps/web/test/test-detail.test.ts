import { analyzeRuns } from "@ftd/core";
import { describe, expect, it } from "vitest";
import {
  attemptsSummary,
  backLink,
  buildTestDetail,
  clusterLink,
  detailLink,
  firstLine,
  keyMatches,
  MIN_WIDTH,
  markerName,
  parseFrom,
  pitchFor,
  shortKey,
  timelineLayout,
  timelineSummary,
} from "../src/lib/test-detail";

const ESC = String.fromCharCode(27);
const suite = (time: string, body: string) =>
  `<testsuite name="s" timestamp="${time}">${body}</testsuite>`;
const pass = (name: string, t = "1.2") => `<testcase classname="s" name="${name}" time="${t}"/>`;
const fail = (name: string, message: string, stack = "") =>
  `<testcase classname="s" name="${name}" time="0.5"><failure message="${message}">${stack}</failure></testcase>`;
const skip = (name: string) => `<testcase classname="s" name="${name}"><skipped/></testcase>`;
const retryPass = (name: string) =>
  `<testcase classname="s" name="${name}" time="2"><flakyFailure message="first try failed" type="E">at x.js:1</flakyFailure></testcase>`;

const run = (n: number, body: string) => ({
  name: `run${n}`,
  files: [{ name: `run${n}/r.xml`, text: suite(`2026-11-0${n}T10:30:00Z`, body + retryPass("z")) }],
});

// Every run also has a retry-pass "z", so all reports are read as Surefire (same ids in every run).
// "a": pass, fail (ANSI), skipped, pass, retry-pass, absent. "b" only exists in run 1.
const result = analyzeRuns({
  runs: [
    run(1, pass("a") + pass("b")),
    run(2, fail("a", `${ESC}[31mTimeout 5000ms exceeded${ESC}[0m`, "line1\nline2")),
    run(3, skip("a")),
    run(4, pass("a")),
    run(5, retryPass("a")),
    run(6, pass("c")),
  ],
});
const idOf = (name: string) => {
  const test = result.merge.tests.find((t) => t.name === name);
  if (!test) throw new Error(`no test ${name}`);
  return test.id;
};
const detail = (name: string) => {
  const found = buildTestDetail(result, idOf(name));
  if (!found) throw new Error("no detail");
  return found;
};

describe("buildTestDetail", () => {
  it("returns undefined for an unknown id", () => {
    expect(buildTestDetail(result, "nope")).toBeUndefined();
    expect(buildTestDetail(result, "")).toBeUndefined();
  });

  it("has one entry per run in run order, with gaps for runs without the test", () => {
    const d = detail("a");
    expect(d.timeline.map((r) => r.label)).toEqual(result.merge.runs.map((r) => r.label));
    expect(d.timeline.map((r) => r.outcome)).toEqual([
      "passed",
      "failed",
      "skipped",
      "passed",
      "retry-passed",
      "not-run",
    ]);
    expect(d.counts).toEqual({
      passed: 2,
      retryPassed: 1,
      failed: 1,
      error: 0,
      skipped: 1,
      notRun: 1,
    });
    expect(detail("b").timeline.map((r) => r.outcome)).toEqual([
      "passed",
      "not-run",
      "not-run",
      "not-run",
      "not-run",
      "not-run",
    ]);
  });

  it("flags flips like core: skips and gaps are ignored, a retry-pass counts as a pass", () => {
    const d = detail("a");
    expect(d.timeline.map((r) => r.flip)).toEqual([false, true, false, true, false, false]);
    expect(d.timeline.filter((r) => r.flip).length).toBe(d.flips);
    expect(d.flips).toBe(2);
  });

  it("copies the header numbers from the stats", () => {
    const d = detail("a");
    const stat = result.stats.find((s) => s.testId === d.testId);
    expect(d).toMatchObject({
      name: "a",
      suite: "s",
      verdict: stat?.verdict,
      score: stat?.score,
      runs: stat?.runs,
      fails: 1,
      retriesPassed: 1,
    });
  });

  it("keeps the failed message without ANSI, the stack, the date and the duration", () => {
    const failed = detail("a").timeline[1];
    expect(failed?.message).toBe("Timeout 5000ms exceeded");
    expect(failed?.stack).toBe("line1\nline2");
    expect(failed?.date).toBe("2026-11-02");
    expect(failed?.time).toBe("2026-11-02 10:30");
    expect(failed?.durationMs).toBe(500);
    expect(failed?.attempts).toEqual(["failed"]);
    expect(failed?.commit).toBeUndefined();
  });

  it("shows the failed try of a retry-pass and its attempts", () => {
    const retried = detail("a").timeline[4];
    expect(retried?.attempts).toEqual(["failed", "passed"]);
    expect(attemptsSummary(retried?.attempts ?? [])).toBe("failed → passed");
    expect(retried?.message).toBe("first try failed");
    expect(retried?.clusters.length).toBeGreaterThan(0);
  });

  it("finds the clusters of the test and the cluster of each failing run", () => {
    const d = detail("a");
    expect(d.clusters.length).toBeGreaterThan(0);
    const timeout = d.clusters.find((c) => c.kind === "timeout");
    expect(timeout).toMatchObject({ failures: 1, runs: 1, tests: 1, totalFailures: 1 });
    expect(d.timeline[1]?.clusters).toEqual([{ signature: timeout?.signature, kind: "timeout" }]);
    expect(d.timeline[0]?.clusters).toEqual([]);
    expect(detail("c").clusters).toEqual([]);
  });

  it("lists every cluster of a retry-pass, the one of the message first", () => {
    const two = analyzeRuns({
      runs: [1, 2].map((n) => ({
        name: `r${n}`,
        files: [
          {
            name: `r${n}/r.xml`,
            text: suite(
              `2026-11-0${n}T10:00:00Z`,
              `<testcase classname="s" name="q" time="1"><flakyFailure message="Timeout 5000ms exceeded" type="E">at a.js:1</flakyFailure><flakyFailure message="HTTP 503 service unavailable" type="E">at b.js:2</flakyFailure></testcase>`,
            ),
          },
        ],
      })),
    });
    const id = two.merge.tests.find((t) => t.name === "q")?.id ?? "";
    const d = buildTestDetail(two, id);
    const first = d?.timeline[0];
    expect(first?.outcome).toBe("retry-passed");
    expect(first?.clusters.map((c) => c.kind).sort()).toEqual(["network", "timeout"]);
    expect(first?.clusters[0]?.signature).toBe(
      two.merge.results.find((r) => r.testId === id)?.signature,
    );
    expect(first?.message).toBe("Timeout 5000ms exceeded");
    expect(first?.clusters[0]?.kind).toBe("timeout");
  });

  it("gives every marker a spoken name", () => {
    const names = detail("a").timeline.map((r) => r.name);
    expect(names[1]).toBe("run2, 2026-11-02: failed, 500 ms, flipped");
    expect(names[0]).toBe("run1, 2026-11-01: passed, 1.2 s");
    expect(names[5]).toBe("run6, 2026-11-06: not run");
  });

  it("gives each row a unique anchor", () => {
    const anchors = detail("a").timeline.map((r) => r.anchor);
    expect(new Set(anchors).size).toBe(anchors.length);
  });
});

describe("markerName, attemptsSummary, firstLine", () => {
  it("leaves out an unknown date and time", () => {
    expect(markerName({ label: "r", date: "", outcome: "skipped", flip: false })).toBe(
      "r: skipped",
    );
  });

  it("summarizes tries", () => {
    expect(attemptsSummary([])).toBe("");
    expect(attemptsSummary(["passed"])).toBe("1 try");
    expect(attemptsSummary(["failed", "failed", "passed"])).toBe("failed → failed → passed");
  });

  it("cuts the first line and says when there is more", () => {
    expect(firstLine("", "")).toEqual({ text: "", more: false });
    expect(firstLine("one line", "")).toEqual({ text: "one line", more: false });
    expect(firstLine("one\r\ntwo", "")).toEqual({ text: "one", more: true });
    expect(firstLine("", "at x")).toEqual({ text: "", more: true });
    expect(firstLine("m", "at x").more).toBe(true);
    const long = firstLine("x".repeat(500), "");
    expect(long.text.length).toBeLessThan(500);
    expect(long.more).toBe(true);
  });
});

describe("timelineLayout", () => {
  const outcomes = (...list: string[]) => list.map((outcome) => ({ outcome })) as never;

  it("puts passes on top, failures at the bottom and gaps in the middle", () => {
    const layout = timelineLayout(
      outcomes("passed", "failed", "skipped", "retry-passed", "not-run"),
    );
    const ys = layout.points.map((p) => p.y);
    expect(ys[0]).toBe(ys[3]);
    expect(ys[1]).toBeGreaterThan(ys[0] ?? 0);
    expect(ys[2]).toBe(ys[4]);
    expect(ys[2]).toBeGreaterThan(ys[0] ?? 0);
    expect(ys[2]).toBeLessThan(ys[1] ?? 0);
  });

  it("joins only neighbours that both ran, and marks the flips", () => {
    const layout = timelineLayout(
      outcomes("passed", "failed", "skipped", "passed", "passed", "error"),
    );
    // 0-1 flip, 1-2 none (skip), 2-3 none, 3-4 steady, 4-5 flip.
    expect(layout.segments).toHaveLength(3);
    expect(layout.segments.map((s) => s.flip)).toEqual([true, false, true]);
  });

  it("is as wide as the runs need, and 200 runs stay one thin row", () => {
    expect(timelineLayout(outcomes("passed", "failed")).width).toBe(MIN_WIDTH);
    const many = timelineLayout(
      Array.from({ length: 200 }, () => ({ outcome: "passed" as const })),
    );
    expect(many.pitch).toBe(pitchFor(200));
    expect(many.width).toBe(200 * many.pitch);
    expect(many.points).toHaveLength(200);
    expect(new Set(many.points.map((p) => p.x)).size).toBe(200);
    expect(many.pitch).toBeGreaterThanOrEqual(24);
    expect(many.ticks.map((t) => t.label).slice(0, 2)).toEqual(["10", "20"]);
    expect(many.ticks.at(-1)?.label).toBe("190");
  });

  it("handles no runs and one run", () => {
    expect(timelineLayout([]).points).toEqual([]);
    expect(timelineLayout(outcomes("passed")).segments).toEqual([]);
  });
});

describe("timelineSummary and links", () => {
  it("writes the text fallback", () => {
    expect(timelineSummary(detail("a"))).toBe(
      "Timeline of 6 runs, oldest first: 2 passed, 1 passed on retry, 1 failed, 1 skipped, 1 not run, 2 flips.",
    );
  });

  it("encodes the untrusted id and goes back to the tab it came from", () => {
    const href = detailLink("junit:a/b::c & d?=#<x>", "slow");
    const params = new URL(href, "http://x").searchParams;
    expect(params.get("test")).toBe("junit:a/b::c & d?=#<x>");
    expect(params.get("from")).toBe("slow");
    expect(href).not.toContain("<");
    expect(backLink("flaky")).toBe("/project");
    expect(backLink("clusters")).toBe("/project?tab=clusters");
    expect(parseFrom("slow")).toBe("slow");
    expect(parseFrom("nonsense")).toBe("flaky");
    expect(parseFrom(null)).toBe("flaky");
    const cluster = new URL(clusterLink("A & B"), "http://x").searchParams;
    expect(cluster.get("tab")).toBe("clusters");
    expect(cluster.get("cluster")).toBe(shortKey("A & B"));
    expect(keyMatches("A & B", cluster.get("cluster") ?? "")).toBe(true);
    expect(keyMatches("A & C", cluster.get("cluster") ?? "")).toBe(false);
  });

  it("keeps the focused cluster in the Back link and the member links", () => {
    expect(backLink("clusters", "~abc")).toBe("/project?tab=clusters&cluster=%7Eabc");
    expect(backLink("slow", "~abc")).toBe("/project?tab=slow");
    expect(
      new URL(detailLink("t", "clusters", "~abc"), "http://x").searchParams.get("cluster"),
    ).toBe("~abc");
  });

  it("uses a short stable key when the test id is too long for a URL", () => {
    const id = `junit:${"x".repeat(5000)}::long`;
    const href = detailLink(id, "flaky");
    expect(href.length).toBeLessThan(200);
    const key = new URL(href, "http://x").searchParams.get("test") ?? "";
    expect(key.startsWith("~")).toBe(true);
    expect(detailLink(id, "flaky")).toBe(href);
    expect(shortKey(`${id}y`)).not.toBe(key);
    // A normal id stays readable.
    expect(detailLink("junit:a::b", "flaky")).toContain("test=junit%3Aa%3A%3Ab");

    const long = analyzeRuns({
      runs: [1, 2].map((n) => ({
        name: `r${n}`,
        files: [
          {
            name: `r${n}/r.xml`,
            text: suite(`2026-11-0${n}T10:00:00Z`, pass("L".repeat(5000))),
          },
        ],
      })),
    });
    const test = long.merge.tests[0];
    expect(test).toBeDefined();
    expect(buildTestDetail(long, shortKey(test?.id ?? ""))?.testId).toBe(test?.id);
    expect(buildTestDetail(long, test?.id ?? "")?.timeline).toHaveLength(2);
    expect(buildTestDetail(long, "~nope")).toBeUndefined();
  });
});
