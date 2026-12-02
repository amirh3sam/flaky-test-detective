import { describe, expect, it } from "vitest";
import {
  adaptReport,
  analyzeRuns,
  flattenCases,
  identifyReport,
  looksLikePlaywrightJson,
  MAX_PLAYWRIGHT_RESULTS,
  PlaywrightJsonParseError,
  parsePlaywrightJson,
} from "../src/index";

interface ResultInput {
  status?: string;
  duration?: number;
  startTime?: string;
  error?: { message?: string; stack?: string; value?: string } | null;
  errors?: { message?: string; stack?: string }[];
  stdout?: { text?: string; buffer?: string }[];
  stderr?: { text?: string }[];
}

const result = (status: string, extra: ResultInput = {}): ResultInput => ({
  status,
  duration: 100,
  startTime: "2026-01-02T03:04:05.000Z",
  ...extra,
});

const failed = (message: string, extra: ResultInput = {}) =>
  result("failed", { error: { message, stack: `${message}\n    at a.ts:1:1` }, ...extra });

const test = (
  results: ResultInput[],
  outcome: string,
  projectName = "chromium",
  expectedStatus = "passed",
) => ({
  projectId: projectName,
  projectName,
  expectedStatus,
  status: outcome,
  timeout: 30000,
  annotations: [],
  results,
});

const spec = (title: string, tests: ReturnType<typeof test>[]) => ({
  title,
  ok: true,
  tags: [],
  id: "x",
  file: "a/b.spec.ts",
  line: 1,
  column: 1,
  tests,
});

const fileSuite = (
  title: string,
  specs: ReturnType<typeof spec>[],
  suites: object[] = [],
): object => ({ title, file: title, line: 0, column: 0, specs, suites });

const report = (suites: object[], extra: object = {}) =>
  JSON.stringify({
    config: { metadata: {} },
    suites,
    errors: [],
    stats: { startTime: "2026-01-01T00:00:00.000Z", duration: 1 },
    ...extra,
  });

const parse = (suites: object[], extra: object = {}) => parsePlaywrightJson(report(suites, extra));

const only = (text: string) => {
  const cases = flattenCases(parsePlaywrightJson(text));
  expect(cases).toHaveLength(1);
  return cases[0] as (typeof cases)[number];
};

describe("parsePlaywrightJson: statuses and attempts", () => {
  it("maps the outcome to the case status", () => {
    const run = (results: ResultInput[], outcome: string, expected = "passed") =>
      only(report([fileSuite("a.spec.ts", [spec("t", [test(results, outcome, "p", expected)])])]));
    expect(run([result("passed")], "expected").status).toBe("passed");
    expect(run([failed("boom")], "unexpected").status).toBe("failed");
    expect(
      run(
        [result("timedOut", { error: { message: "Test timeout of 30000ms exceeded." } })],
        "unexpected",
      ),
    ).toMatchObject({
      status: "failed",
      failure: { message: "Test timeout of 30000ms exceeded." },
    });
    expect(run([result("skipped", { duration: 0 })], "skipped", "skipped").status).toBe("skipped");
    // test.fail(): it failed as expected, so the test is fine
    expect(run([failed("expected failure")], "expected", "failed")).toMatchObject({
      status: "passed",
      attempts: [{ status: "passed", kind: "primary" }],
    });
    // test.fail() that passed is a failure
    expect(run([result("passed")], "unexpected", "failed")).toMatchObject({
      status: "failed",
      failure: { message: "Expected the test to fail, but it passed" },
    });
  });

  it("falls back to the last result when there is no outcome", () => {
    const noOutcome = (results: ResultInput[]) => {
      const t = test(results, "x");
      Reflect.deleteProperty(t, "status");
      return only(report([fileSuite("a.spec.ts", [spec("t", [t])])]));
    };
    expect(noOutcome([failed("a"), result("passed")]).status).toBe("passed");
    expect(noOutcome([result("timedOut")]).status).toBe("failed");
    expect(noOutcome([result("interrupted")]).status).toBe("skipped");
    expect(noOutcome([result("brand-new-status")]).status).toBe("skipped");
    expect(noOutcome([]).status).toBe("skipped");
  });

  it("turns earlier failed results into rerun attempts, the last one is the primary", () => {
    const c = only(
      report([
        fileSuite("a.spec.ts", [
          spec("flaky", [
            test([failed("one"), failed("two"), result("passed", { duration: 7 })], "flaky"),
          ]),
        ]),
      ]),
    );
    expect(c.status).toBe("passed");
    expect(c.attempts.map((a) => [a.kind, a.status, a.message])).toEqual([
      ["rerun", "failed", "one"],
      ["rerun", "failed", "two"],
      ["primary", "passed", undefined],
    ]);
    expect(c.attempts[0]?.stack).toBe("one\n    at a.ts:1:1");
    expect(c.failure).toBeUndefined();
    expect(c.durationMs).toBe(100 + 100 + 7);
  });

  it("a test that fails every try is failed and keeps every error", () => {
    const c = only(
      report([
        fileSuite("a.spec.ts", [
          spec("bad", [test([failed("x"), failed("x"), failed("x")], "unexpected")]),
        ]),
      ]),
    );
    expect(c.status).toBe("failed");
    expect(c.attempts.map((a) => a.kind)).toEqual(["rerun", "rerun", "primary"]);
    expect(c.failure).toEqual({ message: "x", stack: "x\n    at a.ts:1:1" });
  });

  it("ignores an interrupted result unless it is all there is", () => {
    const mixed = only(
      report([
        fileSuite("a.spec.ts", [
          spec("t", [test([failed("one"), result("interrupted")], "unexpected")]),
        ]),
      ]),
    );
    expect(mixed.attempts).toHaveLength(1);
    expect(mixed.status).toBe("failed");
    const alone = only(
      report([fileSuite("a.spec.ts", [spec("t", [test([result("interrupted")], "skipped")])])]),
    );
    expect(alone).toMatchObject({ status: "skipped", attempts: [{ status: "skipped" }] });
  });

  it("strips ANSI colour codes from messages and stacks, and reads the first error only", () => {
    const c = only(
      report([
        fileSuite("a.spec.ts", [
          spec("t", [
            test(
              [
                result("failed", {
                  error: {
                    message: "\u001b[2mexpect(\u001b[22m\u001b[31mx\u001b[39m) failed",
                    stack: "\u001b[31mS\u001b[39m",
                  },
                  errors: [{ message: "second" }],
                }),
              ],
              "unexpected",
            ),
          ]),
        ]),
      ]),
    );
    expect(c.failure).toEqual({ message: "expect(x) failed", stack: "S" });
  });

  it("uses the thrown value when an error has no message, and handles a null error", () => {
    const c = only(
      report([
        fileSuite("a.spec.ts", [
          spec("t", [
            test([result("failed", { error: { value: "plain string thrown" } })], "unexpected"),
          ]),
        ]),
      ]),
    );
    expect(c.failure?.message).toBe("plain string thrown");
    const n = only(
      report([
        fileSuite("a.spec.ts", [
          spec("t", [test([result("failed", { error: null, errors: [] })], "unexpected")]),
        ]),
      ]),
    );
    expect(n.status).toBe("failed");
    expect(n.failure).toBeUndefined();
  });

  it("keeps console output (text only) and ignores binary entries", () => {
    const c = only(
      report([
        fileSuite("a.spec.ts", [
          spec("t", [
            test(
              [
                result("passed", {
                  stdout: [{ text: "hello " }, { buffer: "AAEC" }, { text: "world" }],
                  stderr: [{ text: "warn" }],
                }),
              ],
              "expected",
            ),
          ]),
        ]),
      ]),
    );
    expect(c.systemOut).toBe("hello world");
    expect(c.systemErr).toBe("warn");
    expect(c.attempts[0]?.systemOut).toBe("hello world");
  });
});

describe("parsePlaywrightJson: structure", () => {
  it("names a test like the JUnit reporter: describe titles and the title joined with ' › '", () => {
    const nested = fileSuite(
      "ui\\login.spec.ts",
      [spec("top level", [test([result("passed")], "expected")])],
      [
        {
          title: "Auth @smoke",
          file: "ui/login.spec.ts",
          line: 3,
          column: 1,
          specs: [spec("logs in", [test([result("passed")], "expected")])],
          suites: [
            {
              title: "inner",
              file: "ui/login.spec.ts",
              line: 5,
              column: 1,
              specs: [spec("deep", [test([result("passed")], "expected")])],
            },
          ],
        },
      ],
    );
    const parsed = parse([nested]);
    expect(parsed.suites).toHaveLength(1);
    expect(parsed.suites[0]).toMatchObject({ name: "ui\\login.spec.ts", hostname: "chromium" });
    const cases = flattenCases(parsed);
    expect(cases.map((c) => [c.name, c.classname])).toEqual([
      ["top level", "ui\\login.spec.ts"],
      ["Auth @smoke › logs in", "ui\\login.spec.ts"],
      ["Auth @smoke › inner › deep", "ui\\login.spec.ts"],
    ]);
    expect(cases[0]?.file).toBe("a/b.spec.ts");
  });

  it("makes one suite per file and project, and the same test of two projects two cases", () => {
    const both = fileSuite("a.spec.ts", [
      spec("t", [
        test([result("passed")], "expected", "chromium"),
        test([failed("only on firefox")], "unexpected", "firefox"),
      ]),
    ]);
    const parsed = parse([
      both,
      fileSuite("b.spec.ts", [spec("u", [test([result("passed")], "expected", "firefox")])]),
    ]);
    expect(parsed.suites.map((s) => [s.name, s.hostname])).toEqual([
      ["a.spec.ts", "chromium"],
      ["a.spec.ts", "firefox"],
      ["b.spec.ts", "firefox"],
    ]);
    const adapted = adaptReport(parsed, "playwright");
    const ids = identifyReport(adapted).map((c) => [c.identity.id, c.identity.family, c.status]);
    expect(ids).toEqual([
      ["playwright:a.spec.ts::chromium › t", "playwright:a.spec.ts::t", "passed"],
      ["playwright:a.spec.ts::firefox › t", "playwright:a.spec.ts::t", "failed"],
      ["playwright:b.spec.ts::firefox › u", "playwright:b.spec.ts::u", "passed"],
    ]);
  });

  it("a project without a name has no project part in the id", () => {
    const adapted = adaptReport(
      parse([fileSuite("a.spec.ts", [spec("t", [test([result("passed")], "expected", "")])])]),
      "playwright",
    );
    expect(identifyReport(adapted)[0]?.identity).toMatchObject({
      id: "playwright:a.spec.ts::t",
    });
    expect(identifyReport(adapted)[0]?.identity.family).toBeUndefined();
  });

  it("gives the suite the earliest start time, else the report start", () => {
    const early = result("passed", { startTime: "2026-03-01T10:00:00.000Z" });
    const late = result("passed", { startTime: "2026-03-01T11:00:00.000Z" });
    const parsed = parse([
      fileSuite("a.spec.ts", [
        spec("late", [test([late], "expected")]),
        spec("early", [test([early], "expected")]),
      ]),
      fileSuite("b.spec.ts", [spec("none", [test([{ status: "passed" }], "expected")])]),
    ]);
    expect(parsed.suites.map((s) => s.timestamp)).toEqual([
      "2026-03-01T10:00:00.000Z",
      "2026-01-01T00:00:00.000Z",
    ]);
    expect(parsed.suites[1]?.cases[0]?.durationMs).toBeUndefined();
  });

  it("finds the commit and branch Playwright captured, never names or emails", () => {
    const meta = {
      config: {
        metadata: {
          gitCommit: {
            hash: "0123456789abcdef0123456789abcdef01234567",
            branch: "feature/x",
            author: { name: "Someone", email: "someone@company.org" },
          },
        },
      },
    };
    const parsed = parse([], meta);
    expect(parsed.properties).toEqual({
      "git.commit": "0123456789abcdef0123456789abcdef01234567",
      "git.branch": "feature/x",
    });
    // CI info is the fallback; a detached HEAD is not a branch
    expect(
      parse([], {
        config: {
          metadata: {
            gitCommit: { branch: "HEAD" },
            ci: { commitHash: "abcdef1234567", branch: "main" },
          },
        },
      }).properties,
    ).toEqual({ "git.commit": "abcdef1234567", "git.branch": "main" });
    expect(parse([]).properties).toEqual({});
  });

  it("keeps a property-like key named __proto__ out of everything", () => {
    const text = `{"config":{"metadata":{"__proto__":{"polluted":true}}},"suites":[{"title":"a.spec.ts","__proto__":{"polluted":true},"specs":[]}]}`;
    parsePlaywrightJson(text);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("parsePlaywrightJson: adapter", () => {
  const adaptedCase = (results: ResultInput[], outcome: string) =>
    adaptReport(
      parse([fileSuite("a.spec.ts", [spec("t", [test(results, outcome)])])]),
      "playwright",
    ).suites[0]?.cases[0];

  it("a pass after failed tries is passedOnRetry with the retry count", () => {
    expect(adaptedCase([failed("a"), failed("b"), result("passed")], "flaky")).toMatchObject({
      passedOnRetry: true,
      retryCount: 2,
    });
    expect(adaptedCase([result("passed")], "expected")).toMatchObject({
      passedOnRetry: false,
      retryCount: 0,
    });
  });

  it("a test that still fails after retries is not passedOnRetry", () => {
    expect(adaptedCase([failed("a"), failed("a")], "unexpected")).toMatchObject({
      passedOnRetry: false,
      retryCount: 1,
    });
  });
});

describe("parsePlaywrightJson: bad input", () => {
  const code = (text: string, opts = {}) => {
    try {
      parsePlaywrightJson(text, opts);
    } catch (error) {
      expect(error).toBeInstanceOf(PlaywrightJsonParseError);
      return (error as PlaywrightJsonParseError).code;
    }
    return undefined;
  };

  it("refuses empty, broken, wrong-shaped and oversized input with a code", () => {
    expect(code("")).toBe("empty");
    expect(code("  \n ")).toBe("empty");
    expect(code("{ nope")).toBe("invalid-json");
    expect(code("[]")).toBe("not-playwright-json");
    expect(code('{"config":{}}')).toBe("not-playwright-json");
    expect(code('{"suites":[]}')).toBe("not-playwright-json");
    expect(code('{"config":{},"suites":[{"title":5}]}')).toBe("not-playwright-json");
    expect(code(report([]), { maxBytes: 10 })).toBe("too-large");
    expect(code(report([]))).toBeUndefined();
  });

  it("accepts a byte order mark", () => {
    expect(parsePlaywrightJson(`﻿${report([])}`).suites).toEqual([]);
  });

  it("puts the file name in the message", () => {
    expect(() => parsePlaywrightJson("{", { fileName: "r/x.json" })).toThrow(/^r\/x\.json: /);
  });

  it("keeps the newest results past the cap and cuts long titles instead of refusing", () => {
    const many = [
      ...Array.from({ length: MAX_PLAYWRIGHT_RESULTS }, () => failed("old")),
      failed("newest"),
    ];
    const c = only(
      report([fileSuite("a.spec.ts", [spec("x".repeat(5000), [test(many, "unexpected")])])]),
    );
    expect(c.attempts).toHaveLength(MAX_PLAYWRIGHT_RESULTS);
    expect(c.attempts.at(-1)?.message).toBe("newest");
    expect(c.name).toHaveLength(4096);
  });

  it("names the field when the shape is wrong", () => {
    const bad = report([fileSuite("a.spec.ts", [spec("t", [test([], "x")])])]).replace(
      '"results":[]',
      '"results":5',
    );
    expect(() => parsePlaywrightJson(bad)).toThrow(/problem at suites.0.specs.0.tests.0.results/);
  });

  it("caps commit and branch from the metadata", () => {
    const props = parse([], {
      config: { metadata: { gitCommit: { hash: "a".repeat(1000), branch: "b".repeat(1000) } } },
    }).properties;
    expect(props["git.branch"]).toHaveLength(256);
    expect(props["git.commit"]).toHaveLength(256);
  });

  it("test.fail(): a pass before the final expected failure is the bad try", () => {
    const flaky = only(
      report([
        fileSuite("a.spec.ts", [
          spec("t", [test([result("passed"), failed("expected failure")], "flaky", "p", "failed")]),
        ]),
      ]),
    );
    expect(flaky.status).toBe("passed");
    expect(flaky.attempts.map((a) => [a.kind, a.status])).toEqual([
      ["rerun", "failed"],
      ["primary", "passed"],
    ]);
    expect(
      adaptReport(
        parsePlaywrightJson(
          report([
            fileSuite("a.spec.ts", [
              spec("t", [test([result("passed"), failed("x")], "flaky", "p", "failed")]),
            ]),
          ]),
        ),
        "playwright",
      ).suites[0]?.cases[0],
    ).toMatchObject({ passedOnRetry: true, retryCount: 1 });
  });

  it("refuses suites nested too deeply (also past the parser's own stack)", () => {
    let suite: object = { title: "leaf", specs: [] };
    for (let i = 0; i < 150; i++) suite = { title: `d${i}`, specs: [], suites: [suite] };
    expect(code(report([suite]))).toBe("not-playwright-json");
    const deep = `${'{"title":"x","suites":['.repeat(20_000)}${"]}".repeat(20_000)}`;
    expect(code(`{"config":{},"suites":[${deep}]}`)).toBeDefined();
  });

  it("cuts a huge error message instead of refusing the report", () => {
    const c = only(
      report([
        fileSuite("a.spec.ts", [spec("t", [test([failed("m".repeat(50_000))], "unexpected")])]),
      ]),
    );
    expect(c.failure?.message?.length).toBe(10_000);
  });
});

describe("looksLikePlaywrightJson", () => {
  it("looks at the first key only", () => {
    expect(looksLikePlaywrightJson(report([]))).toBe(true);
    expect(looksLikePlaywrightJson(`﻿  \n{"config": {}`)).toBe(true);
    expect(looksLikePlaywrightJson('{"format":"ftd-project","config":{}}')).toBe(false);
    expect(looksLikePlaywrightJson('{"suites":[],"config":{}}')).toBe(false);
    expect(looksLikePlaywrightJson("<testsuites/>")).toBe(false);
    expect(looksLikePlaywrightJson("")).toBe(false);
  });
});

describe("analyzeRuns with Playwright JSON", () => {
  const withRetry = report([
    fileSuite("a.spec.ts", [
      spec("flaky", [test([failed("boom"), result("passed")], "flaky")]),
      spec("steady", [test([result("passed")], "expected")]),
    ]),
  ]);

  it("reads a JSON report as a run and keeps the retry-pass", () => {
    const out = analyzeRuns({
      runs: [{ name: "run01", files: [{ name: "run01/r.json", text: withRetry }] }],
    });
    expect(out.skipped).toEqual([]);
    expect(out.merge.runs).toHaveLength(1);
    expect(out.merge.runs[0]).toMatchObject({
      producer: "playwright",
      startedAt: "2026-01-02T03:04:05.000Z",
    });
    const flaky = out.merge.results.find((r) => r.testId.endsWith("chromium › flaky"));
    expect(flaky).toMatchObject({ status: "passed", passedOnRetry: true });
  });

  it("skips a broken JSON report with its reason, and a JUnit file still works beside it", () => {
    const junit = `<testsuite name="s" tests="1"><testcase classname="a.B" name="ok"/></testsuite>`;
    const out = analyzeRuns({
      runs: [
        { name: "run01", files: [{ name: "run01/bad.json", text: '{"config": {} ' }] },
        { name: "run02", files: [{ name: "run02/r.xml", text: junit }] },
        { name: "run03", files: [{ name: "run03/no.json", text: '{"config":{},"suites":5}' }] },
      ],
    });
    expect(out.skipped.map((s) => [s.file, s.reason.split(":")[0], s.code])).toEqual([
      ["run01/bad.json", "Not valid JSON", "invalid-json"],
      ["run03/no.json", "Not a Playwright JSON report", "not-playwright-json"],
    ]);
    expect(out.merge.runs).toHaveLength(1);
  });
});
