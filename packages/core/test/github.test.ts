import { describe, expect, it } from "vitest";
import {
  artifactFileName,
  artifactSkipReason,
  artifactsUrl,
  artifactZipUrl,
  describeHttpFailure,
  describeRun,
  isValidWorkflow,
  parseArtifacts,
  parseRepo,
  parseRunCount,
  parseRuns,
  readRateLimit,
  runFolder,
  runHint,
  runsUrl,
  sanitizeCiRunUrl,
  shortSha,
} from "../src/github";

const run = {
  id: 9001,
  runNumber: 42,
  title: "Fix login",
  branch: "main",
  commit: "ABCDEF0123456789abcdef0123456789abcdef01",
  startedAt: "2026-11-20T10:00:00Z",
  url: "https://github.com/acme/app/actions/runs/9001?check_suite_focus=true#x",
  conclusion: "failure",
};

describe("parseRepo", () => {
  it("accepts owner/repo and trims", () => {
    expect(parseRepo(" acme/web-app.v2_x ")).toEqual({ owner: "acme", repo: "web-app.v2_x" });
  });
  it.each([
    "acme",
    "acme/",
    "/repo",
    "acme/repo/extra",
    "acme/../x",
    "acme/..",
    "acme/.",
    "a_b/repo",
    "acme/re po",
    "https://github.com/acme/repo",
    "acme/repo?x=1",
    "",
  ])("refuses %j", (input) => {
    expect(parseRepo(input)).toBeUndefined();
  });
});

describe("other inputs", () => {
  it("validates the workflow and the run count", () => {
    expect(isValidWorkflow("ci.yml")).toBe(true);
    expect(isValidWorkflow("12345")).toBe(true);
    expect(isValidWorkflow("../x")).toBe(false);
    expect(isValidWorkflow("a b")).toBe(false);
    expect(parseRunCount("1")).toBe(1);
    expect(parseRunCount(" 50 ")).toBe(50);
    for (const bad of ["0", "51", "-1", "1.5", "abc", ""])
      expect(parseRunCount(bad)).toBeUndefined();
  });
});

describe("URL builders", () => {
  const repo = { owner: "acme", repo: "web-app" };
  it("lists the runs of every workflow", () => {
    expect(runsUrl({ ...repo, count: 15 })).toBe(
      "https://api.github.com/repos/acme/web-app/actions/runs?per_page=15&status=completed",
    );
  });
  it("adds a workflow and an encoded branch", () => {
    expect(runsUrl({ ...repo, workflow: "ci.yml", branch: "feat/a b&c", count: 5 })).toBe(
      "https://api.github.com/repos/acme/web-app/actions/workflows/ci.yml/runs?per_page=5&status=completed&branch=feat%2Fa+b%26c",
    );
  });
  it("builds the artifact URLs on api.github.com only", () => {
    expect(artifactsUrl(repo, 7)).toBe(
      "https://api.github.com/repos/acme/web-app/actions/runs/7/artifacts?per_page=100",
    );
    expect(artifactZipUrl(repo, 8)).toBe(
      "https://api.github.com/repos/acme/web-app/actions/artifacts/8/zip",
    );
  });
});

describe("response parsing", () => {
  it("reads runs and drops rows without an id", () => {
    const runs = parseRuns({
      workflow_runs: [
        {
          id: 1,
          run_number: 3,
          display_title: "T",
          head_branch: "main",
          head_sha: "abc1234",
          run_started_at: "2026-01-01T00:00:00Z",
          html_url: "https://github.com/a/b/actions/runs/1",
          conclusion: "success",
        },
        { run_number: 4 },
        "junk",
      ],
    });
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ id: 1, runNumber: 3, title: "T", branch: "main" });
  });
  it("rejects an answer of the wrong shape", () => {
    expect(() => parseRuns({ message: "hi" })).toThrow(/does not understand/);
    expect(() => parseArtifacts(null)).toThrow(/does not understand/);
  });
  it("reads artifacts", () => {
    expect(
      parseArtifacts({ artifacts: [{ id: 5, name: "junit", size_in_bytes: 99, expired: true }] }),
    ).toEqual({
      artifacts: [{ id: 5, name: "junit", sizeBytes: 99, expired: true }],
      truncated: false,
    });
    expect(parseArtifacts({ total_count: 101, artifacts: [] }).truncated).toBe(true);
  });
  it("marks invalid artifact sizes as unknown", () => {
    const sizes = [-1, 1.5, Number.MAX_SAFE_INTEGER + 2, "9", null].map((size_in_bytes, id) => ({
      id: id + 1,
      name: "a",
      size_in_bytes,
    }));
    expect(parseArtifacts({ artifacts: sizes }).artifacts.map((a) => a.sizeBytes)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });
  it("puts run titles and branches on one line, cut", () => {
    const [run] = parseRuns({
      workflow_runs: [{ id: 1, display_title: `a\nb${"x".repeat(500)}`, head_branch: "m\nain" }],
    });
    expect(run?.title).not.toContain("\n");
    expect(run?.title.length).toBeLessThanOrEqual(200);
    expect(run?.branch).toBe("m ain");
  });
});

describe("run metadata", () => {
  it("maps a run to hints", () => {
    expect(runFolder(run)).toBe("run-9001");
    expect(runHint(run)).toEqual({
      label: "#42",
      source: "github",
      commit: "abcdef0123456789abcdef0123456789abcdef01",
      branch: "main",
      startedAt: "2026-11-20T10:00:00.000Z",
      ciRunUrl: "https://github.com/acme/app/actions/runs/9001",
    });
  });
  it("leaves out what is missing or not trustworthy", () => {
    expect(
      runHint({ ...run, commit: "not-a-sha", branch: undefined, startedAt: "x", url: "http://a" }),
    ).toEqual({ label: "#42", source: "github" });
  });
  it("sanitises the run URL: https on github.com, no query, fragment or credentials", () => {
    expect(sanitizeCiRunUrl("https://user:pw@github.com/a/b/actions/runs/1?x=1#y")).toBe(
      "https://github.com/a/b/actions/runs/1",
    );
    expect(sanitizeCiRunUrl("http://github.com/a")).toBeUndefined();
    expect(sanitizeCiRunUrl("https://evil.example/a")).toBeUndefined();
    expect(sanitizeCiRunUrl("javascript:alert(1)")).toBeUndefined();
    expect(sanitizeCiRunUrl("not a url")).toBeUndefined();
    expect(sanitizeCiRunUrl(undefined)).toBeUndefined();
  });
  it("names runs on one line and cuts long titles", () => {
    expect(describeRun({ ...run, title: "a\nb" })).toBe("run #42 (a b)");
    expect(describeRun({ ...run, title: "x".repeat(100) }).length).toBeLessThan(90);
    expect(shortSha(run.commit)).toBe("ABCDEF0");
    expect(shortSha(undefined)).toBe("unknown");
  });
  it("makes artifact file names safe and unique", () => {
    const artifact = { id: 3, name: "../junit report", sizeBytes: 1, expired: false };
    expect(artifactFileName(artifact, new Set())).toBe(".._junit_report.zip");
    expect(artifactFileName(artifact, new Set([".._junit_report.zip"]))).toBe(
      ".._junit_report-3.zip",
    );
  });
});

describe("error mapping", () => {
  const rate = (remaining: number, resetsAt?: number) => ({ remaining, limit: 5000, resetsAt });
  it("maps each status to a plain sentence", () => {
    expect(describeHttpFailure(401, undefined, "runs")).toMatch(/did not accept the token \(401\)/);
    expect(describeHttpFailure(403, rate(10), "runs")).toMatch(/refused access \(403\)/);
    expect(describeHttpFailure(404, undefined, "runs")).toMatch(/owner, repository/);
    expect(describeHttpFailure(404, undefined, "download")).toMatch(/artifact was deleted/);
    expect(describeHttpFailure(410, undefined, "download")).toMatch(/expired \(410\)/);
    expect(describeHttpFailure(500, undefined, "runs")).toBe("GitHub answered with HTTP 500.");
  });
  it("tells a rate limit from a permission problem", () => {
    expect(describeHttpFailure(403, rate(0, 1_700_000_000), "runs")).toMatch(
      /rate limit is used up.*after 22:13 UTC/,
    );
    expect(describeHttpFailure(429, undefined, "runs")).toMatch(/rate limit/);
  });
  it("never contains a token-looking value", () => {
    for (const status of [401, 403, 404, 410, 429, 500])
      expect(describeHttpFailure(status, rate(0), "download")).not.toMatch(
        /github_pat|ghp_|Bearer/,
      );
  });
  it("reads rate limit headers", () => {
    const headers = new Headers({
      "x-ratelimit-remaining": "4999",
      "x-ratelimit-limit": "5000",
      "x-ratelimit-reset": "1700000000",
    });
    expect(readRateLimit(headers)).toEqual({ remaining: 4999, limit: 5000, resetsAt: 1700000000 });
    expect(readRateLimit(new Headers())).toBeUndefined();
  });
});

describe("artifactSkipReason", () => {
  const artifact = { id: 1, name: "junit", sizeBytes: 1000, expired: false };
  it("takes a normal artifact", () => {
    expect(artifactSkipReason(artifact, 0)).toBeUndefined();
  });
  it("names each reason", () => {
    expect(artifactSkipReason({ ...artifact, expired: true }, 0)).toMatch(/expired/);
    expect(artifactSkipReason({ ...artifact, sizeBytes: undefined }, 0)).toMatch(/valid size/);
    expect(artifactSkipReason({ ...artifact, sizeBytes: 101 * 1048576 }, 0)).toBe(
      "Skipped: the artifact is 101 MB, over the 100 MB limit.",
    );
    expect(artifactSkipReason({ ...artifact, sizeBytes: 60 * 1048576 }, 150 * 1048576)).toBe(
      "Skipped: the fetch is over 200 MB in total.",
    );
  });
});

describe("hardening", () => {
  it("a lone surrogate in a branch becomes U+FFFD instead of throwing", () => {
    const url = runsUrl({ owner: "a", repo: "b", branch: "x\uD800y\uDC00z", count: 1 });
    expect(url.endsWith("branch=x%EF%BF%BDy%EF%BF%BDz")).toBe(true);
    expect(runsUrl({ owner: "a", repo: "b", branch: "😀", count: 1 })).toContain(
      "branch=%F0%9F%98%80",
    );
  });
  it("keeps a plain non-ASCII path and rejects dot segments, also written as %2e", () => {
    expect(sanitizeCiRunUrl("https://github.com/ä/b/actions/runs/1?x=1")).toBe(
      "https://github.com/ä/b/actions/runs/1",
    );
    expect(sanitizeCiRunUrl("https://github.com/a/../b")).toBeUndefined();
    expect(sanitizeCiRunUrl("https://github.com/a/%2e%2e/b")).toBeUndefined();
    expect(sanitizeCiRunUrl("https://github.com/a/%2E./b")).toBeUndefined();
    expect(sanitizeCiRunUrl("https://github.com/a/..hidden/b")).toBe(
      "https://github.com/a/..hidden/b",
    );
  });
});
