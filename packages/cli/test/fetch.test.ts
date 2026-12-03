import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { API_ORIGIN, type Bundle, parseBundleText } from "@ftd/core";
import { CommanderError } from "commander";
import { strToU8, zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createNodeGithubClient } from "../src/github-node";
import { createProgram } from "../src/program";

const TOKEN = "github_pat_SECRET0123456789";
const SHA = "0123456789abcdef0123456789abcdef01234567";
const report = (name: string, failed = false) =>
  `<testsuites><testsuite name="s" tests="1"><testcase classname="s" name="${name}">${
    failed ? '<failure message="boom">trace</failure>' : ""
  }</testcase></testsuite></testsuites>`;

const zip = (entries: Record<string, string>): Uint8Array =>
  zipSync(Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, strToU8(v)])));

const runRow = (id: number, extra: Record<string, unknown> = {}) => ({
  id,
  run_number: id - 1000,
  display_title: `Run ${id}`,
  head_branch: "main",
  head_sha: SHA,
  run_started_at: "2026-11-20T10:00:00Z",
  html_url: `https://github.com/acme/app/actions/runs/${id}?check_suite_focus=true`,
  conclusion: "success",
  ...extra,
});
const artifactRow = (id: number, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  size_in_bytes: 500,
  expired: false,
  ...extra,
});

const jsonResponse = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), {
    ...init,
    headers: { "content-type": "application/json", ...init.headers },
  });
const status = (code: number, headers: Record<string, string> = {}) =>
  new Response("{}", { status: code, headers });

interface Seen {
  url: string;
  authorization: string | null;
}

/** A fake GitHub: `handlers` are matched by a part of the URL; the first match answers. */
function fakeGithub(handlers: [string, () => Response][]) {
  const seen: Seen[] = [];
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    const text = String(url);
    seen.push({ url: text, authorization: new Headers(init?.headers).get("authorization") });
    const handler = handlers.find(([part]) => text.includes(part));
    return handler === undefined ? status(404) : handler[1]();
  }) as typeof fetch;
  return { fetcher, seen };
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ftd-fetch-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

interface Outcome {
  code: number;
  stdout: string;
  stderr: string;
  text?: string;
  bundle?: Bundle;
}

async function run(
  args: string[],
  env: Record<string, string>,
  fetcher: typeof fetch,
  maxBundleChars?: number,
): Promise<Outcome> {
  let stdout = "";
  let stderr = "";
  const program = createProgram({
    env,
    cwd: dir,
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
    fetch: { fetcher, ...(maxBundleChars === undefined ? {} : { maxBundleChars }) },
  });
  let code = 0;
  try {
    await program.parseAsync(["fetch", ...args], { from: "user" });
  } catch (error) {
    if (!(error instanceof CommanderError)) throw error;
    code = error.exitCode;
  }
  const out = join(
    dir,
    args.includes("-o") ? (args[args.indexOf("-o") + 1] ?? "") : "bundle.ftd.json",
  );
  let text: string | undefined;
  try {
    text = readFileSync(out, "utf8");
  } catch {
    text = undefined;
  }
  return {
    code,
    stdout,
    stderr,
    ...(text === undefined ? {} : { text, bundle: parseBundleText(text) }),
  };
}

const env = { GITHUB_TOKEN: TOKEN };
const noToken = (outcome: Outcome) => {
  expect(outcome.stdout).not.toContain(TOKEN);
  expect(outcome.stderr).not.toContain(TOKEN);
  expect(outcome.text ?? "").not.toContain(TOKEN);
};

/** Runs 1002 (newest) and 1001, one `junit` artifact each. */
const twoRuns = () =>
  fakeGithub([
    ["/runs?", () => jsonResponse({ workflow_runs: [runRow(1002), runRow(1001)] })],
    [
      "/runs/1002/artifacts",
      () => jsonResponse({ total_count: 1, artifacts: [artifactRow(52, "junit")] }),
    ],
    [
      "/runs/1001/artifacts",
      () => jsonResponse({ total_count: 1, artifacts: [artifactRow(51, "junit")] }),
    ],
    ["/artifacts/52/zip", () => new Response(zip({ "a.xml": report("t2", true) }))],
    [
      "/artifacts/51/zip",
      () => new Response(zip({ "a.xml": report("t1"), "b.xml": report("t3"), "x.txt": "no" })),
    ],
  ]);

const playwrightJson = (title: string) =>
  JSON.stringify({
    config: {},
    suites: [
      {
        title: "a.spec.ts",
        file: "a.spec.ts",
        specs: [
          {
            title,
            file: "a.spec.ts",
            tests: [
              { projectName: "chromium", status: "expected", results: [{ status: "passed" }] },
            ],
          },
        ],
      },
    ],
  });
const cucumberJson = JSON.stringify([
  {
    keyword: "Feature",
    name: "F",
    uri: "f.feature",
    elements: [
      {
        keyword: "Scenario",
        name: "S",
        type: "scenario",
        steps: [{ keyword: "Given ", name: "x", result: { status: "passed", duration: 1 } }],
      },
    ],
  },
]);

describe("fetch: JSON reports inside artifacts", () => {
  it("includes Playwright and Cucumber JSON next to XML and leaves other JSON out", async () => {
    const github = fakeGithub([
      ["/runs?", () => jsonResponse({ workflow_runs: [runRow(1001)] })],
      [
        "/runs/1001/artifacts",
        () => jsonResponse({ total_count: 1, artifacts: [artifactRow(7, "reports")] }),
      ],
      [
        "/artifacts/7/zip",
        () =>
          new Response(
            zip({
              "pw/results.json": playwrightJson("t"),
              "cuc/cucumber.json": cucumberJson,
              "pw/package.json": '{"name":"x"}',
              "junit/a.xml": report("t1"),
              "broken.json": '{"config":{},"suites":"nope"}',
            }),
          ),
      ],
    ]);
    const outcome = await run(["acme/app"], env, github.fetcher);
    expect(outcome.code).toBe(0);
    expect(outcome.bundle?.runs[0]?.files.map((f) => f.name)).toEqual([
      "reports/cuc/cucumber.json",
      "reports/junit/a.xml",
      "reports/pw/results.json",
    ]);
    expect(outcome.stderr).toContain("run #1: 1 artifact, 3 reports");
    expect(outcome.stderr).toContain("broken.json");
    expect(outcome.stderr).toContain("not a usable Playwright JSON report");
    noToken(outcome);
  });
});

describe("fetch: happy path", () => {
  it("lists, downloads and writes one bundle run per GitHub run with metadata", async () => {
    const github = twoRuns();
    const outcome = await run(["acme/app", "--runs", "2"], env, github.fetcher);
    expect(outcome.code).toBe(0);
    expect(outcome.bundle?.runs).toEqual([
      {
        meta: {
          label: "#1",
          commit: SHA,
          branch: "main",
          startedAt: "2026-11-20T10:00:00.000Z",
          ciRunUrl: "https://github.com/acme/app/actions/runs/1001",
        },
        files: [
          { name: "junit/a.xml", content: report("t1") },
          { name: "junit/b.xml", content: report("t3") },
        ],
      },
      {
        meta: expect.objectContaining({ label: "#2" }),
        files: [{ name: "junit/a.xml", content: report("t2", true) }],
      },
    ]);
    expect(outcome.stderr).toContain("run #2: 1 artifact, 1 report");
    expect(outcome.stderr).toContain("run #1: 1 artifact, 2 reports");
    expect(outcome.stderr).toContain("Wrote bundle.ftd.json: 2 runs, 3 files");
    expect(github.seen[0]?.url).toBe(
      `${API_ORIGIN}/repos/acme/app/actions/runs?per_page=2&status=completed`,
    );
    noToken(outcome);
  });

  it("passes workflow and branch to the list request and writes to -o", async () => {
    const github = twoRuns();
    const outcome = await run(
      ["acme/app", "--workflow", "ci.yml", "--branch", "feat/x", "-o", "out/b.ftd.json"],
      env,
      github.fetcher,
    );
    expect(outcome.code).toBe(0);
    expect(github.seen[0]?.url).toContain("/actions/workflows/ci.yml/runs?per_page=20");
    expect(github.seen[0]?.url).toContain("branch=feat%2Fx");
  });

  it("sends the token only to api.github.com URLs and only as a header", async () => {
    const github = twoRuns();
    await run(["acme/app"], env, github.fetcher);
    expect(github.seen.length).toBeGreaterThan(0);
    for (const call of github.seen) {
      expect(call.url.startsWith(API_ORIGIN)).toBe(true);
      expect(call.url).not.toContain(TOKEN);
      expect(call.authorization).toBe(`Bearer ${TOKEN}`);
    }
  });

  it("reads the token from GH_TOKEN, and GITHUB_TOKEN wins when both are set", async () => {
    const one = twoRuns();
    expect((await run(["acme/app"], { GH_TOKEN: "tok_gh" }, one.fetcher)).code).toBe(0);
    expect(one.seen[0]?.authorization).toBe("Bearer tok_gh");
    const both = twoRuns();
    await run(["acme/app"], { GITHUB_TOKEN: "tok_a", GH_TOKEN: "tok_b" }, both.fetcher);
    expect(both.seen[0]?.authorization).toBe("Bearer tok_a");
  });

  it("leaves out cancelled, skipped and never started runs", async () => {
    const github = fakeGithub([
      [
        "/runs?",
        () =>
          jsonResponse({
            workflow_runs: [
              runRow(1003, { conclusion: "cancelled" }),
              runRow(1002, { conclusion: "skipped" }),
              runRow(1001, { conclusion: "startup_failure" }),
              runRow(1004, { conclusion: "failure" }),
            ],
          }),
      ],
      [
        "/runs/1004/artifacts",
        () => jsonResponse({ total_count: 1, artifacts: [artifactRow(9, "junit")] }),
      ],
      ["/artifacts/9/zip", () => new Response(zip({ "a.xml": report("t") }))],
    ]);
    const outcome = await run(["acme/app"], env, github.fetcher);
    expect(outcome.code).toBe(0);
    expect(outcome.bundle?.runs).toHaveLength(1);
    expect(outcome.stderr).toContain("Left out 3 cancelled, skipped or never started runs");
    expect(github.seen.filter((c) => c.url.includes("/artifacts?"))).toHaveLength(1);
  });
});

describe("fetch: artifact filter", () => {
  it("downloads only artifacts whose name contains the text (case-insensitive)", async () => {
    const github = fakeGithub([
      ["/runs?", () => jsonResponse({ workflow_runs: [runRow(1001)] })],
      [
        "/runs/1001/artifacts",
        () =>
          jsonResponse({
            total_count: 2,
            artifacts: [artifactRow(1, "Coverage"), artifactRow(2, "JUnit-Reports")],
          }),
      ],
      ["/artifacts/2/zip", () => new Response(zip({ "a.xml": report("t") }))],
    ]);
    const outcome = await run(["acme/app", "--artifact", "junit"], env, github.fetcher);
    expect(outcome.code).toBe(0);
    expect(github.seen.some((c) => c.url.includes("/artifacts/1/zip"))).toBe(false);
    expect(outcome.bundle?.runs[0]?.files[0]?.name).toBe("JUnit-Reports/a.xml");
  });

  it("says so when no artifact matches and exits 1", async () => {
    const github = fakeGithub([
      ["/runs?", () => jsonResponse({ workflow_runs: [runRow(1001)] })],
      [
        "/runs/1001/artifacts",
        () => jsonResponse({ total_count: 1, artifacts: [artifactRow(1, "Coverage")] }),
      ],
    ]);
    const outcome = await run(["acme/app", "--artifact", "junit"], env, github.fetcher);
    expect(outcome.code).toBe(1);
    expect(outcome.stderr).toContain('no artifact name contains "junit"');
    expect(outcome.text).toBeUndefined();
  });
});

describe("fetch: errors", () => {
  it("401 while listing is a token problem: exit 2, nothing written, token not printed", async () => {
    const github = fakeGithub([["/runs?", () => status(401)]]);
    const outcome = await run(["acme/app"], env, github.fetcher);
    expect(outcome.code).toBe(2);
    expect(outcome.stderr).toContain("did not accept the token (401)");
    expect(outcome.text).toBeUndefined();
    noToken(outcome);
  });

  it("404 while listing is a usage problem: exit 2", async () => {
    const github = fakeGithub([["/runs?", () => status(404)]]);
    const outcome = await run(["acme/app"], env, github.fetcher);
    expect(outcome.code).toBe(2);
    expect(outcome.stderr).toContain("Not found (404)");
  });

  it("401 in the middle stops the fetch, keeps what came before and exits 3", async () => {
    const github = fakeGithub([
      ["/runs?", () => jsonResponse({ workflow_runs: [runRow(1002), runRow(1001)] })],
      [
        "/runs/1002/artifacts",
        () => jsonResponse({ total_count: 1, artifacts: [artifactRow(52, "junit")] }),
      ],
      ["/artifacts/52/zip", () => new Response(zip({ "a.xml": report("t") }))],
      ["/runs/1001/artifacts", () => status(401)],
    ]);
    const outcome = await run(["acme/app"], env, github.fetcher);
    expect(outcome.code).toBe(3);
    expect(outcome.bundle?.runs).toHaveLength(1);
    expect(outcome.stderr).toContain("did not accept the token (401)");
    expect(outcome.stderr).toContain("Wrote bundle.ftd.json: 1 run");
    noToken(outcome);
  });

  it("410 on a download only skips that artifact; the other runs go on", async () => {
    const github = fakeGithub([
      ["/runs?", () => jsonResponse({ workflow_runs: [runRow(1002), runRow(1001)] })],
      [
        "/runs/1002/artifacts",
        () => jsonResponse({ total_count: 1, artifacts: [artifactRow(52, "junit")] }),
      ],
      ["/artifacts/52/zip", () => status(410)],
      [
        "/runs/1001/artifacts",
        () => jsonResponse({ total_count: 1, artifacts: [artifactRow(51, "junit")] }),
      ],
      ["/artifacts/51/zip", () => new Response(zip({ "a.xml": report("t") }))],
    ]);
    const outcome = await run(["acme/app"], env, github.fetcher);
    expect(outcome.code).toBe(0);
    expect(outcome.bundle?.runs).toHaveLength(1);
    expect(outcome.stderr).toContain("The artifact has expired (410)");
    expect(outcome.stderr).toContain("run #2: 0 artifacts, 0 reports");
  });

  it("a rate limit says when it ends and exits 3", async () => {
    const github = fakeGithub([
      [
        "/runs?",
        () =>
          status(403, {
            "x-ratelimit-remaining": "0",
            "x-ratelimit-limit": "5000",
            "x-ratelimit-reset": "1795000000",
          }),
      ],
    ]);
    const outcome = await run(["acme/app"], env, github.fetcher);
    expect(outcome.code).toBe(3);
    expect(outcome.stderr).toContain("rate limit is used up (0 requests left)");
    noToken(outcome);
  });

  it("a network failure exits 3 with a fixed message", async () => {
    const fetcher = (async () => {
      throw new TypeError(`connect failed with ${TOKEN}`);
    }) as unknown as typeof fetch;
    const outcome = await run(["acme/app"], env, fetcher);
    expect(outcome.code).toBe(3);
    expect(outcome.stderr).toContain("Could not reach GitHub");
    noToken(outcome);
  });

  it("no report in any artifact exits 1 and writes nothing", async () => {
    const github = fakeGithub([
      ["/runs?", () => jsonResponse({ workflow_runs: [runRow(1001)] })],
      [
        "/runs/1001/artifacts",
        () => jsonResponse({ total_count: 1, artifacts: [artifactRow(1, "logs")] }),
      ],
      ["/artifacts/1/zip", () => new Response(zip({ "log.txt": "hello", "n.xml": "<nope/>" }))],
    ]);
    const outcome = await run(["acme/app"], env, github.fetcher);
    expect(outcome.code).toBe(1);
    expect(outcome.stderr).toContain("not a usable JUnit report");
    expect(outcome.text).toBeUndefined();
  });

  it("text from GitHub and from inside a zip is printed on one clean line", async () => {
    const github = fakeGithub([
      ["/runs?", () => jsonResponse({ workflow_runs: [runRow(1001)] })],
      [
        "/runs/1001/artifacts",
        () => jsonResponse({ total_count: 1, artifacts: [artifactRow(1, "logs")] }),
      ],
      ["/artifacts/1/zip", () => new Response(zip({ "evil\u001b[31m\nname.xml": "<nope/>" }))],
    ]);
    const outcome = await run(["acme/app"], env, github.fetcher);
    expect(outcome.stderr).not.toContain("\u001b");
    expect(outcome.stderr.split("\n").every((line) => !line.startsWith("name.xml"))).toBe(true);
  });
});

describe("fetch: usage", () => {
  const never = fakeGithub([]);
  it("a missing token is exit 2 and sends nothing", async () => {
    const outcome = await run(["acme/app"], {}, never.fetcher);
    expect(outcome.code).toBe(2);
    expect(outcome.stderr).toContain("GITHUB_TOKEN or GH_TOKEN");
    expect(never.seen).toHaveLength(0);
  });

  it("an empty token counts as missing", async () => {
    expect(
      (await run(["acme/app"], { GITHUB_TOKEN: "  ", GH_TOKEN: "" }, never.fetcher)).code,
    ).toBe(2);
  });

  it.each([
    [["acme"], "owner/repo"],
    [["acme/../x"], "owner/repo"],
    [["acme/app", "--runs", "0"], "--runs"],
    [["acme/app", "--runs", "51"], "--runs"],
    [["acme/app", "--runs", "x"], "--runs"],
    [["acme/app", "--workflow", "a/b"], "--workflow"],
    [["acme/app", "--branch", " "], "--branch"],
    [["acme/app", "--artifact", ""], "--artifact"],
    [["acme/app", "-o", "out.txt"], ".json"],
    [["acme/app", "--token", "x"], "unknown option"],
  ])("rejects %j", async (args, message) => {
    const outcome = await run(args, env, never.fetcher);
    expect(outcome.code).toBe(2);
    expect(outcome.stderr).toContain(message);
    expect(never.seen).toHaveLength(0);
  });
});

describe("fetch: size caps", () => {
  it("skips an artifact over 100 MB and one with no valid size, without downloading", async () => {
    const github = fakeGithub([
      ["/runs?", () => jsonResponse({ workflow_runs: [runRow(1001)] })],
      [
        "/runs/1001/artifacts",
        () =>
          jsonResponse({
            total_count: 3,
            artifacts: [
              artifactRow(1, "huge", { size_in_bytes: 101 * 1024 * 1024 }),
              artifactRow(2, "nosize", { size_in_bytes: "big" }),
              artifactRow(3, "ok"),
            ],
          }),
      ],
      ["/artifacts/3/zip", () => new Response(zip({ "a.xml": report("t") }))],
    ]);
    const outcome = await run(["acme/app"], env, github.fetcher);
    expect(outcome.code).toBe(0);
    expect(outcome.stderr).toContain("the artifact is 101 MB, over the 100 MB limit");
    expect(outcome.stderr).toContain("did not report a valid size");
    expect(github.seen.some((c) => c.url.includes("/artifacts/1/zip"))).toBe(false);
    expect(github.seen.some((c) => c.url.includes("/artifacts/2/zip"))).toBe(false);
  });

  it("refuses a body over 100 MB by Content-Length without reading it", async () => {
    const fetcher = (async () =>
      new Response("x", {
        headers: { "content-length": String(101 * 1024 * 1024) },
      })) as unknown as typeof fetch;
    const client = createNodeGithubClient(TOKEN, fetcher);
    await expect(client.downloadArtifact({ owner: "a", repo: "b" }, 1)).rejects.toThrow(
      "over the 100 MB limit",
    );
  });

  it("drops files that would push the bundle over the JSON limit and still fits", async () => {
    const github = fakeGithub([
      ["/runs?", () => jsonResponse({ workflow_runs: [runRow(1001)] })],
      [
        "/runs/1001/artifacts",
        () => jsonResponse({ total_count: 1, artifacts: [artifactRow(1, "junit")] }),
      ],
      [
        "/artifacts/1/zip",
        () =>
          new Response(
            zip({ "a.xml": report("a".repeat(2000)), "b.xml": report("b".repeat(2000)) }),
          ),
      ],
    ]);
    const outcome = await run(["acme/app"], env, github.fetcher, 3500);
    expect(outcome.code).toBe(0);
    expect(outcome.bundle?.runs[0]?.files).toHaveLength(1);
    expect(outcome.stderr).toContain("would be over");
    expect(outcome.text?.length ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(3500);
  });
});

describe("fetch: redirect to the storage host", () => {
  const servers: Server[] = [];
  afterEach(() => {
    for (const server of servers.splice(0)) server.close();
  });
  const listen = (handler: Parameters<typeof createServer>[1]) =>
    new Promise<number>((resolve) => {
      const server = createServer(handler);
      servers.push(server);
      server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port));
    });

  it("sends the token to the API origin and not to the host it redirects to", async () => {
    const storageHeaders: IncomingHttpHeaders[] = [];
    const apiHeaders: IncomingHttpHeaders[] = [];
    const bytes = zip({ "a.xml": report("t") });
    const storage = await listen((request, response) => {
      storageHeaders.push(request.headers);
      response.end(Buffer.from(bytes));
    });
    const api = await listen((request, response) => {
      apiHeaders.push(request.headers);
      response.writeHead(302, { location: `http://127.0.0.1:${storage}/blob` });
      response.end();
    });
    // Same flow as production, with the two real hosts pointed at two local origins.
    const fetcher = ((url: string, init?: RequestInit) =>
      fetch(url.replace(API_ORIGIN, `http://127.0.0.1:${api}`), init)) as typeof fetch;
    const data = await createNodeGithubClient(TOKEN, fetcher).downloadArtifact(
      { owner: "acme", repo: "app" },
      8,
    );
    expect(Array.from(data)).toEqual(Array.from(bytes));
    expect(apiHeaders[0]?.authorization).toBe(`Bearer ${TOKEN}`);
    expect(storageHeaders).toHaveLength(1);
    expect(storageHeaders[0]?.authorization).toBeUndefined();
  });
});

describe("fetch: slow and broken bodies", () => {
  const repo = { owner: "acme", repo: "app" };
  const quick = { headersMs: 50, idleMs: 100 };
  const streamOf = (chunks: Uint8Array[], gapMs: number, hang = false) => {
    let sent = 0;
    return new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (sent >= chunks.length) {
          if (hang) await new Promise(() => {});
          controller.close();
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, gapMs));
        controller.enqueue(chunks[sent++] as Uint8Array);
      },
    });
  };

  it("a slow body that keeps moving finishes, even past the idle time in total", async () => {
    const chunks = Array.from({ length: 8 }, () => new Uint8Array(10).fill(7));
    const fetcher = (async () => new Response(streamOf(chunks, 40))) as unknown as typeof fetch;
    const started = Date.now();
    const data = await createNodeGithubClient(TOKEN, fetcher, quick).downloadArtifact(repo, 1);
    expect(data.byteLength).toBe(80);
    expect(Date.now() - started).toBeGreaterThan(quick.idleMs);
  });

  it("a body that goes quiet is cut as interrupted", async () => {
    const fetcher = (async () =>
      new Response(streamOf([new Uint8Array(10)], 5, true))) as unknown as typeof fetch;
    await expect(
      createNodeGithubClient(TOKEN, fetcher, quick).downloadArtifact(repo, 1),
    ).rejects.toThrow("The download was interrupted.");
  });

  it("an aborted body is interrupted, and the error never holds the token", async () => {
    const body = new ReadableStream<Uint8Array>({
      pull() {
        throw new Error(`socket closed ${TOKEN}`);
      },
    });
    const fetcher = (async () => new Response(body)) as unknown as typeof fetch;
    const error = await createNodeGithubClient(TOKEN, fetcher, quick)
      .downloadArtifact(repo, 1)
      .catch((e: unknown) => e as Error);
    expect((error as Error).message).toBe("The download was interrupted.");
  });

  it("no answer within the header time is a network failure", async () => {
    const fetcher = ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      })) as unknown as typeof fetch;
    await expect(
      createNodeGithubClient(TOKEN, fetcher, quick).listRuns({ ...repo, count: 1 }),
    ).rejects.toThrow("Could not reach GitHub");
  });

  it("a body over 100 MB without Content-Length is cut while streaming", async () => {
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(8 * 1024 * 1024));
      },
    });
    const fetcher = (async () => new Response(body)) as unknown as typeof fetch;
    await expect(createNodeGithubClient(TOKEN, fetcher).downloadArtifact(repo, 1)).rejects.toThrow(
      "over the 100 MB limit",
    );
    expect(pulled).toBeLessThan(20);
  });
});

describe("fetch: token format and fatal stops", () => {
  it("a token that cannot be a header value is a usage error (exit 2), not a network error", async () => {
    const github = twoRuns();
    const bad = "tok\nen";
    const outcome = await run(["acme/app"], { GITHUB_TOKEN: bad }, github.fetcher);
    expect(outcome.code).toBe(2);
    expect(outcome.stderr).toContain("The token contains characters that are not allowed");
    expect(outcome.stderr).not.toContain("Could not reach GitHub");
    expect(outcome.stderr).not.toContain("tok\nen");
    expect(github.seen).toHaveLength(0);
  });

  it("a rate limit while listing the artifacts of a later run keeps the earlier runs", async () => {
    const github = fakeGithub([
      ["/runs?", () => jsonResponse({ workflow_runs: [runRow(1003), runRow(1002), runRow(1001)] })],
      [
        "/runs/1003/artifacts",
        () => jsonResponse({ total_count: 1, artifacts: [artifactRow(53, "junit")] }),
      ],
      ["/artifacts/53/zip", () => new Response(zip({ "a.xml": report("t") }))],
      ["/runs/1002/artifacts", () => status(429)],
    ]);
    const outcome = await run(["acme/app"], env, github.fetcher);
    expect(outcome.code).toBe(3);
    expect(outcome.bundle?.runs).toHaveLength(1);
    expect(outcome.stderr).toContain("Stopped early: 1 more run was not fetched");
    expect(outcome.stderr).toContain("Wrote bundle.ftd.json: 1 run");
    expect(github.seen.some((c) => c.url.includes("/runs/1001/"))).toBe(false);
  });
});
