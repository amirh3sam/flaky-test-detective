import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { GithubError, type GithubRun } from "../src/lib/github";
import { createGithubClient, fetchRunArtifacts } from "../src/lib/github-client";
import { prepareSources } from "../src/lib/prepare-sources";

const TOKEN = "github_pat_SECRET0123456789";
const repo = { owner: "acme", repo: "app" };

const report = (name: string, failed = false) =>
  `<testsuites><testsuite name="s" tests="1"><testcase classname="s" name="${name}">${
    failed ? '<failure message="boom">trace</failure>' : ""
  }</testcase></testsuite></testsuites>`;

const zip = (entries: Record<string, string>): ArrayBuffer => {
  const bytes = zipSync(
    Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, strToU8(v)])),
  );
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
};

const makeRun = (id: number, extra: Partial<GithubRun> = {}): GithubRun => ({
  id,
  runNumber: id - 1000,
  title: `Run ${id}`,
  branch: "main",
  commit: `${id}`.padStart(40, "a"),
  startedAt: "2026-11-20T10:00:00Z",
  url: `https://github.com/acme/app/actions/runs/${id}`,
  conclusion: "failure",
  ...extra,
});

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

interface Seen {
  url: string;
  headers: Headers;
}

function fakeFetch(handler: (url: string) => Response | Promise<Response>) {
  const seen: Seen[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    seen.push({ url, headers: new Headers(init?.headers) });
    return handler(url);
  }) as typeof fetch;
  return { fetcher, seen };
}

describe("createGithubClient", () => {
  it("sends the token only to api.github.com, in a header, and reports the rate limit", async () => {
    const rates: number[] = [];
    const { fetcher, seen } = fakeFetch(() =>
      json({ workflow_runs: [] }, 200, {
        "x-ratelimit-remaining": "4990",
        "x-ratelimit-limit": "5000",
      }),
    );
    const client = createGithubClient(
      () => TOKEN,
      (r) => rates.push(r.remaining),
      fetcher,
    );
    await client.listRuns({ ...repo, count: 3 });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url.startsWith("https://api.github.com/")).toBe(true);
    expect(seen[0]?.url).not.toContain(TOKEN);
    expect(seen[0]?.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(rates).toEqual([4990]);
  });

  it.each([
    [401, /did not accept the token/],
    [404, /Not found/],
    [410, /expired/],
  ])("turns HTTP %i into a readable GithubError without the token", async (status, message) => {
    const { fetcher } = fakeFetch(() => json({ message: `Bad credentials ${TOKEN}` }, status));
    const client = createGithubClient(() => TOKEN, undefined, fetcher);
    const error = await client.downloadArtifact(repo, 1).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GithubError);
    expect((error as GithubError).status).toBe(status);
    expect((error as GithubError).message).toMatch(message);
    expect((error as GithubError).message).not.toContain(TOKEN);
  });

  it("explains a rate limit and a network failure", async () => {
    const limited = createGithubClient(
      () => TOKEN,
      undefined,
      fakeFetch(() =>
        json({}, 403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1700000000" }),
      ).fetcher,
    );
    await expect(limited.listRuns({ ...repo, count: 1 })).rejects.toThrow(/rate limit is used up/);
    const offline = createGithubClient(() => TOKEN, undefined, (() =>
      Promise.reject(new TypeError(`Failed to fetch ${TOKEN}`))) as typeof fetch);
    const error = await offline.listRuns({ ...repo, count: 1 }).catch((e: unknown) => e);
    expect((error as Error).message).toMatch(/Could not reach GitHub/);
    expect((error as Error).message).not.toContain(TOKEN);
  });
});

describe("fetchRunArtifacts", () => {
  const artifactList = (list: unknown[]) => json({ artifacts: list });
  const handler = (url: string): Response => {
    const id = /runs\/(\d+)\/artifacts/.exec(url)?.[1];
    if (id === "1002") return json({ message: "Bad credentials" }, 401);
    if (id === "1003") {
      return artifactList([{ id: 31, name: "junit", size_in_bytes: 10, expired: true }]);
    }
    if (id !== undefined) {
      return artifactList([
        { id: Number(id) * 10, name: "junit", size_in_bytes: 100, expired: false },
        { id: Number(id) * 10 + 1, name: "coverage", size_in_bytes: 100, expired: false },
      ]);
    }
    const artifact = /artifacts\/(\d+)\/zip/.exec(url)?.[1];
    return new Response(zip({ "result.xml": report(`t${artifact}`) }), { status: 200 });
  };

  it("downloads per run, names expired artifacts and goes on, and shapes files for the zip path", async () => {
    const { fetcher } = fakeFetch(handler);
    const client = createGithubClient(() => TOKEN, undefined, fetcher);
    const fetched = await fetchRunArtifacts(client, repo, [
      makeRun(1001),
      makeRun(1003),
      makeRun(1004),
    ]);
    expect(fetched.files.map((f) => f.path)).toEqual([
      "run-1001/junit.zip",
      "run-1001/coverage.zip",
      "run-1004/junit.zip",
      "run-1004/coverage.zip",
    ]);
    expect(fetched.downloadedRuns).toBe(2);
    expect(Object.keys(fetched.hints)).toEqual(["run-1001", "run-1004"]);
    expect(fetched.unreadable).toEqual([
      { file: "run #3 (Run 1003): junit", reason: expect.stringMatching(/expired/) },
    ]);
  });

  it("stops on a bad token, keeps what was fetched and says how many runs were left", async () => {
    const { fetcher, seen } = fakeFetch(handler);
    const client = createGithubClient(() => TOKEN, undefined, fetcher);
    const fetched = await fetchRunArtifacts(client, repo, [
      makeRun(1001),
      makeRun(1002),
      makeRun(1003),
      makeRun(1004),
    ]);
    expect(fetched.files.map((f) => f.path)).toEqual([
      "run-1001/junit.zip",
      "run-1001/coverage.zip",
    ]);
    expect(fetched.unreadable).toEqual([
      { file: "run #2 (Run 1002)", reason: expect.stringMatching(/did not accept the token/) },
    ]);
    expect(fetched.notes[0]).toMatch(/2 more runs were not fetched/);
    expect(seen.some((r) => r.url.includes("/runs/1003/") || r.url.includes("/runs/1004/"))).toBe(
      false,
    );
  });

  it.each([
    ["a rate limit (403, none left)", 403, { "x-ratelimit-remaining": "0" }, true],
    [
      "a secondary rate limit (403 with retry-after)",
      403,
      { "retry-after": "30", "x-ratelimit-remaining": "10" },
      true,
    ],
    ["429", 429, {}, true],
    ["another 403", 403, { "x-ratelimit-remaining": "10" }, false],
    ["404", 404, {}, false],
  ])("%s: stops the loop = %s", async (_name, status, headers, stops) => {
    const { fetcher } = fakeFetch((url) => {
      if (url.includes("/runs/1001/")) return json({ message: "no" }, status, headers);
      return handler(url);
    });
    const client = createGithubClient(() => TOKEN, undefined, fetcher);
    const fetched = await fetchRunArtifacts(client, repo, [makeRun(1001), makeRun(1004)]);
    expect(fetched.files.length > 0).toBe(!stops);
    expect(fetched.unreadable).toHaveLength(1);
  });

  it("says how long to wait on a secondary rate limit", async () => {
    const { fetcher } = fakeFetch(() => json({}, 403, { "retry-after": "42" }));
    const client = createGithubClient(() => TOKEN, undefined, fetcher);
    await expect(client.listRuns({ ...repo, count: 1 })).rejects.toThrow(
      /secondary rate limit\). Wait 42 seconds/,
    );
  });

  it("stops on a network failure", async () => {
    const client = createGithubClient(() => TOKEN, undefined, (() =>
      Promise.reject(new TypeError("Failed to fetch"))) as typeof fetch);
    const fetched = await fetchRunArtifacts(client, repo, [makeRun(1001), makeRun(1004)]);
    expect(fetched.unreadable).toHaveLength(1);
    expect(fetched.notes[0]).toMatch(/1 more run was not fetched/);
  });

  it("trims the token before sending it", async () => {
    const { fetcher, seen } = fakeFetch(() => json({ workflow_runs: [] }));
    await createGithubClient(() => `  ${TOKEN}\n`, undefined, fetcher).listRuns({
      ...repo,
      count: 1,
    });
    expect(seen[0]?.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
  });

  it("refuses an invalid size, an oversized Content-Length and an oversized body", async () => {
    const odd = fakeFetch(() =>
      artifactList([
        { id: 1, name: "a", size_in_bytes: -5, expired: false },
        { id: 2, name: "b", size_in_bytes: 1.5, expired: false },
        { id: 3, name: "c", expired: false },
      ]),
    );
    const none = await fetchRunArtifacts(
      createGithubClient(() => TOKEN, undefined, odd.fetcher),
      repo,
      [makeRun(1001)],
    );
    expect(none.files).toEqual([]);
    expect(none.unreadable.map((u) => u.reason)).toEqual([
      expect.stringMatching(/valid size/),
      expect.stringMatching(/valid size/),
      expect.stringMatching(/valid size/),
    ]);

    const declared = createGithubClient(
      () => TOKEN,
      undefined,
      fakeFetch(() => new Response("x", { headers: { "content-length": String(101 * 1048576) } }))
        .fetcher,
    );
    await expect(declared.downloadArtifact(repo, 1)).rejects.toThrow(/over the 100 MB limit/);

    const body = createGithubClient(
      () => TOKEN,
      undefined,
      fakeFetch(() => new Response(new ArrayBuffer(101 * 1048576))).fetcher,
    );
    await expect(body.downloadArtifact(repo, 1)).rejects.toThrow(/over the 100 MB limit/);
  });

  it("adds a row when a run has more than 100 artifacts", async () => {
    const { fetcher } = fakeFetch((url) =>
      url.includes("/artifacts?")
        ? json({
            total_count: 150,
            artifacts: [{ id: 5, name: "junit", size_in_bytes: 10, expired: false }],
          })
        : handler(url),
    );
    const fetched = await fetchRunArtifacts(
      createGithubClient(() => TOKEN, undefined, fetcher),
      repo,
      [makeRun(1001)],
    );
    expect(fetched.unreadable[0]?.reason).toMatch(/More than 100 artifacts; only the first 100/);
    expect(fetched.files).toHaveLength(1);
  });

  it("keeps two artifacts with the same name apart", async () => {
    const { fetcher } = fakeFetch((url) =>
      url.includes("/artifacts?")
        ? artifactList([
            { id: 11, name: "junit", size_in_bytes: 10, expired: false },
            { id: 12, name: "junit", size_in_bytes: 10, expired: false },
          ])
        : handler(url),
    );
    const fetched = await fetchRunArtifacts(
      createGithubClient(() => TOKEN, undefined, fetcher),
      repo,
      [makeRun(1001)],
    );
    expect(fetched.files.map((f) => f.path)).toEqual([
      "run-1001/junit.zip",
      "run-1001/junit-12.zip",
    ]);
  });

  it("filters artifacts by name and says when none match", async () => {
    const { fetcher, seen } = fakeFetch(handler);
    const client = createGithubClient(() => TOKEN, undefined, fetcher);
    const fetched = await fetchRunArtifacts(client, repo, [makeRun(1001)], { nameFilter: "JUNIT" });
    expect(fetched.files.map((f) => f.path)).toEqual(["run-1001/junit.zip"]);
    expect(seen.filter((s) => s.url.endsWith("/zip"))).toHaveLength(1);
    const none = await fetchRunArtifacts(client, repo, [makeRun(1001)], { nameFilter: "nope" });
    expect(none.files).toEqual([]);
    expect(none.unreadable[0]?.reason).toContain('"nope"');
  });

  it("skips oversized artifacts, and stops on abort", async () => {
    const big = fakeFetch(() =>
      artifactList([{ id: 1, name: "huge", size_in_bytes: 500 * 1048576, expired: false }]),
    );
    const fetched = await fetchRunArtifacts(
      createGithubClient(() => TOKEN, undefined, big.fetcher),
      repo,
      [makeRun(1001)],
    );
    expect(fetched.files).toEqual([]);
    expect(fetched.unreadable[0]?.reason).toMatch(/over the 100 MB limit/);

    const controller = new AbortController();
    const slow = fakeFetch(() => {
      controller.abort();
      return Promise.reject(new DOMException("aborted", "AbortError"));
    });
    await expect(
      fetchRunArtifacts(
        createGithubClient(() => TOKEN, undefined, slow.fetcher),
        repo,
        [makeRun(1001)],
        {
          signal: controller.signal,
        },
      ),
    ).rejects.toThrow();
  });

  it("imports as one run per GitHub run with commit, branch and source from the API", async () => {
    const { fetcher } = fakeFetch(handler);
    const client = createGithubClient(() => TOKEN, undefined, fetcher);
    const fetched = await fetchRunArtifacts(client, repo, [makeRun(1001), makeRun(1004)]);
    const zips = await Promise.all(
      fetched.files.map(async ({ file, path }) => ({ name: path, data: await file.arrayBuffer() })),
    );
    const { runs, skipped } = prepareSources({ files: [], zips });
    expect(skipped).toEqual([]);
    expect(runs.map((r) => r.name)).toEqual(["run-1001", "run-1004"]);
    expect(runs[0]?.files).toHaveLength(2);
    expect(fetched.hints["run-1001"]).toMatchObject({
      label: "#1",
      source: "github",
      branch: "main",
    });
  });
});
