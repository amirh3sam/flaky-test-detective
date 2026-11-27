import { describe, expect, it } from "vitest";
import {
  AdaptedReportSchema,
  type Attempt,
  adaptReport,
  detectProducer,
  type ParsedCase,
  type ParsedReport,
  type ParsedSuite,
  type Producer,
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
  classname: "A",
  status,
  durationMs: 10,
  attempts: [attempt(status, status === "passed" ? {} : { message: `${name} failed` })],
  ...extra,
});

const makeSuite = (cases: ParsedCase[], extra: Partial<ParsedSuite> = {}): ParsedSuite => ({
  name: "A",
  hostname: "host",
  timestamp: "2026-01-01T00:00:00Z",
  properties: {},
  cases,
  suites: [],
  ...extra,
});

const makeReport = (suites: ParsedSuite[], extra: Partial<ParsedReport> = {}): ParsedReport => ({
  format: "junit",
  suites,
  properties: {},
  ...extra,
});

const withRetry = (name: string, kind: "flaky" | "rerun", status: "passed" | "failed" = "passed") =>
  makeCase(name, status, {
    attempts: [
      attempt("failed", { kind, message: "first" }),
      attempt(status, status === "passed" ? {} : { message: "again" }),
    ],
  });

const gradleReport = (cases: ParsedCase[]) => makeReport([makeSuite(cases)]);
const adaptedCases = (report: ParsedReport, producer: Producer = "gradle") =>
  adaptReport(report, producer).suites.flatMap((s) => s.cases);

describe("detectProducer", () => {
  it("says surefire for a flaky or rerun attempt", () => {
    const suite = makeSuite([withRetry("t", "flaky")], { hostname: undefined });
    expect(detectProducer(makeReport([suite]))).toBe("surefire");
    expect(detectProducer(makeReport([makeSuite([withRetry("t", "rerun", "failed")])]))).toBe(
      "surefire",
    );
  });

  it("says surefire for java.* suite properties, also in nested suites", () => {
    const javaSuite = makeSuite([], { properties: { "java.version": "17" } });
    expect(detectProducer(makeReport([javaSuite]))).toBe("surefire");
    expect(detectProducer(makeReport([makeSuite([], { suites: [javaSuite] })]))).toBe("surefire");
  });

  it("says gradle for a bare suite root with hostname, timestamp and no properties", () => {
    expect(detectProducer(gradleReport([makeCase("t")]))).toBe("gradle");
  });

  it("treats a pytest-shaped bare testsuite as gradle (harmless without a fail-then-pass pair)", () => {
    const pytest = gradleReport([makeCase("test_a"), makeCase("test_b", "failed")]);
    expect(detectProducer(pytest)).toBe("gradle");
    expect(adaptedCases(pytest).map((c) => c.status)).toEqual(["passed", "failed"]);
  });

  it("says jest-junit only for the default root name, before any other rule", () => {
    expect(detectProducer(makeReport([makeSuite([])], { name: "jest tests" }))).toBe("jest-junit");
    const withJava = makeSuite([], { properties: { "java.version": "17" } });
    expect(detectProducer(makeReport([withJava], { name: "jest tests" }))).toBe("jest-junit");
    expect(
      detectProducer(makeReport([makeSuite([], { hostname: undefined })], { name: "my suite" })),
    ).toBe("unknown");
  });

  it("says pytest for the root name or a single suite named pytest, not for a renamed report", () => {
    const named = makeReport([makeSuite([], { name: "x" })], { name: "pytest tests" });
    expect(detectProducer(named)).toBe("pytest");
    expect(detectProducer(makeReport([makeSuite([], { name: "pytest" })]))).toBe("pytest");
    const two = makeReport([makeSuite([], { name: "pytest" }), makeSuite([], { name: "pytest" })]);
    expect(detectProducer(two)).toBe("gradle");
  });

  it("says unknown (not playwright) for the Vitest root name, even though the shape looks like playwright", () => {
    const suites = () => [
      makeSuite([makeCase("t", "passed", { classname: "src/a.test.ts" })], {
        name: "src/a.test.ts",
        hostname: "ip-10-0-1-2",
        timestamp: "2026-01-01T00:00:00Z",
      }),
    ];
    const totals = { tests: 1, failures: 0, errors: 0, skipped: 0 };
    expect(detectProducer(makeReport(suites(), { totals, name: "vitest tests" }))).toBe("unknown");
    expect(detectProducer(makeReport(suites(), { totals, name: "" }))).toBe("playwright");
  });

  it("says playwright for the file-per-suite shape with project hostname and totals", () => {
    const totals = { totals: { tests: 1 } };
    const report = makeReport([makeSuite([makeCase("t")], { hostname: "chromium" })], totals);
    expect(detectProducer(report)).toBe("playwright");
    const noHostname = makeReport([makeSuite([makeCase("t")], { hostname: undefined })], totals);
    expect(detectProducer(noHostname)).toBe("unknown");
  });

  it("does not say playwright without totals, properties, nesting or other classnames", () => {
    const suite = () => makeSuite([makeCase("t")]);
    const totals = { totals: { tests: 1 } };
    expect(detectProducer(makeReport([suite()]))).toBe("gradle");
    expect(detectProducer(makeReport([suite()], { ...totals, properties: { a: "b" } }))).toBe(
      "unknown",
    );
    const withProps = makeSuite([makeCase("t")], { properties: { a: "b" } });
    expect(detectProducer(makeReport([withProps], totals))).toBe("unknown");
    const nested = makeSuite([], { suites: [suite()] });
    expect(detectProducer(makeReport([nested], totals))).toBe("unknown");
    const otherClass = makeSuite([makeCase("t", "passed", { classname: "B" })]);
    expect(detectProducer(makeReport([otherClass], totals))).toBe("unknown");
    const noTimestamp = makeSuite([makeCase("t")], { timestamp: undefined });
    expect(detectProducer(makeReport([noTimestamp], totals))).toBe("unknown");
  });

  it("accepts a custom root name (PLAYWRIGHT_JUNIT_SUITE_NAME) but never takes jest or pytest", () => {
    const suites = () => [makeSuite([makeCase("t")])];
    const totals = { tests: 1 };
    expect(detectProducer(makeReport(suites(), { totals, name: "e2e" }))).toBe("playwright");
    expect(detectProducer(makeReport(suites(), { totals, name: "jest tests" }))).toBe("jest-junit");
    expect(detectProducer(makeReport(suites(), { totals, name: "pytest tests" }))).toBe("pytest");
  });

  it("keeps Surefire and Gradle away from playwright", () => {
    const javaSuite = makeSuite([makeCase("t")], { properties: { "java.version": "17" } });
    expect(detectProducer(makeReport([javaSuite], { totals: { tests: 1 } }))).toBe("surefire");
    expect(detectProducer(gradleReport([makeCase("t", "failed"), makeCase("t")]))).toBe("gradle");
    const bareSurefire = makeSuite([withRetry("t", "flaky")], { hostname: undefined });
    expect(detectProducer(makeReport([bareSurefire], { totals: { tests: 1 } }))).toBe("surefire");
  });

  it("says cucumber for one bare suite named Cucumber without hostname or properties", () => {
    const suite = (extra: Partial<ParsedSuite> = {}) =>
      makeSuite([makeCase("s")], { name: "Cucumber", hostname: undefined, ...extra });
    expect(detectProducer(makeReport([suite()]))).toBe("cucumber");
    expect(detectProducer(makeReport([suite({ name: "cucumber" })]))).toBe("unknown");
    expect(detectProducer(makeReport([suite({ hostname: "h" })]))).toBe("gradle");
    expect(detectProducer(makeReport([suite({ properties: { a: "b" } })]))).toBe("unknown");
    expect(detectProducer(makeReport([suite(), suite()]))).toBe("unknown");
    expect(detectProducer(makeReport([suite({ suites: [suite()] })]))).toBe("unknown");
    expect(detectProducer(makeReport([suite()], { totals: { tests: 1 } }))).toBe("unknown");
    expect(detectProducer(makeReport([suite()], { name: "x" }))).toBe("unknown");
  });

  it("checks surefire java.* properties before cucumber", () => {
    const suite = makeSuite([makeCase("s")], {
      name: "Cucumber",
      hostname: undefined,
      properties: { "java.version": "17" },
    });
    expect(detectProducer(makeReport([suite]))).toBe("surefire");
  });

  it("says unknown when signals are missing or contradict", () => {
    expect(detectProducer(makeReport([]))).toBe("unknown");
    expect(detectProducer(makeReport([makeSuite([], { hostname: undefined })]))).toBe("unknown");
    expect(detectProducer(makeReport([makeSuite([], { timestamp: undefined })]))).toBe("unknown");
    expect(detectProducer(makeReport([makeSuite([])], { totals: { tests: 1 } }))).toBe("unknown");
    expect(detectProducer(makeReport([makeSuite([], { properties: { browser: "x" } })]))).toBe(
      "unknown",
    );
    expect(detectProducer(makeReport([makeSuite([])], { properties: { a: "b" } }))).toBe("unknown");
  });
});

describe("adaptReport: surefire", () => {
  it("marks a flakyFailure case that finally passed", () => {
    const [c] = adaptedCases(makeReport([makeSuite([withRetry("t", "flaky")])]), "surefire");
    expect(c).toMatchObject({ status: "passed", passedOnRetry: true, retryCount: 1 });
  });

  it("handles flakyError the same way", () => {
    const flakyError = makeCase("t", "passed", {
      attempts: [attempt("error", { kind: "flaky" }), attempt("passed")],
    });
    const [c] = adaptedCases(makeReport([makeSuite([flakyError])]), "surefire");
    expect(c).toMatchObject({ passedOnRetry: true, retryCount: 1 });
  });

  it("does not mark a rerun-only case that kept failing", () => {
    const [c] = adaptedCases(
      makeReport([makeSuite([withRetry("t", "rerun", "failed")])]),
      "surefire",
    );
    expect(c).toMatchObject({ status: "failed", passedOnRetry: false, retryCount: 1 });
  });

  it("leaves plain cases unchanged apart from the new fields", () => {
    const plain = [makeCase("a"), makeCase("b", "failed"), makeCase("c", "skipped")];
    const adapted = adaptedCases(makeReport([makeSuite(plain)]), "surefire");
    expect(adapted).toEqual(plain.map((c) => ({ ...c, passedOnRetry: false, retryCount: 0 })));
  });
});

describe("adaptReport: gradle", () => {
  it("merges fail then pass into one passedOnRetry case at the first position", () => {
    const fail = makeCase("t", "failed", { durationMs: 5, systemOut: "old" });
    const pass = makeCase("t", "passed", { durationMs: 7, systemOut: "new" });
    const cases = adaptedCases(gradleReport([makeCase("before"), fail, pass, makeCase("after")]));
    expect(cases.map((c) => c.name)).toEqual(["before", "t", "after"]);
    expect(cases[1]).toMatchObject({
      status: "passed",
      passedOnRetry: true,
      retryCount: 1,
      durationMs: 7,
      systemOut: "new",
      attempts: [
        { kind: "flaky", status: "failed", message: "t failed" },
        { kind: "primary", status: "passed" },
      ],
    });
  });

  it("merges fail, error, pass into two flaky attempts plus the primary", () => {
    const [c, ...rest] = adaptedCases(
      gradleReport([makeCase("t", "failed"), makeCase("t", "error"), makeCase("t")]),
    );
    expect(rest).toEqual([]);
    expect(c?.attempts.map((a) => `${a.kind}:${a.status}`)).toEqual([
      "flaky:failed",
      "flaky:error",
      "primary:passed",
    ]);
    expect(c).toMatchObject({ passedOnRetry: true, retryCount: 2 });
  });

  it.each([
    ["pass, pass", ["passed", "passed"]],
    ["fail, fail", ["failed", "failed"]],
    ["pass, fail", ["passed", "failed"]],
    ["fail, skipped", ["failed", "skipped"]],
  ] as const)("keeps %s as two cases", (_name, statuses) => {
    const cases = adaptedCases(gradleReport(statuses.map((s) => makeCase("t", s))));
    expect(cases.map((c) => c.status)).toEqual([...statuses]);
    expect(cases.every((c) => !c.passedOnRetry && c.retryCount === 0)).toBe(true);
  });

  it("does not merge same-name cases that are not adjacent", () => {
    const cases = adaptedCases(
      gradleReport([makeCase("t", "failed"), makeCase("x"), makeCase("t")]),
    );
    expect(cases.map((c) => `${c.name}:${c.status}`)).toEqual(["t:failed", "x:passed", "t:passed"]);
  });

  it("merges an adjacent fail, pass pair", () => {
    expect(
      adaptedCases(gradleReport([makeCase("x"), makeCase("t", "failed"), makeCase("t")])),
    ).toHaveLength(2);
  });

  it("merges only the adjacent run when a later same-name pass follows", () => {
    const cases = adaptedCases(
      gradleReport([
        makeCase("t", "failed"),
        makeCase("t", "failed"),
        makeCase("t"),
        makeCase("x"),
        makeCase("t"),
      ]),
    );
    expect(cases.map((c) => `${c.name}:${c.retryCount}`)).toEqual(["t:2", "x:0", "t:0"]);
  });

  it("keeps each earlier try's time and output on its flaky attempt", () => {
    const fail = makeCase("t", "failed", { durationMs: 5, systemOut: "o", systemErr: "e" });
    const [c] = adaptedCases(gradleReport([fail, makeCase("t", "passed", { durationMs: 9 })]));
    expect(c?.durationMs).toBe(9);
    expect(c?.attempts[0]).toMatchObject({
      kind: "flaky",
      durationMs: 5,
      systemOut: "o",
      systemErr: "e",
    });
  });

  it("does not merge across suites", () => {
    const report = makeReport([makeSuite([makeCase("t", "failed")]), makeSuite([makeCase("t")])]);
    expect(adaptedCases(report).map((c) => c.status)).toEqual(["failed", "passed"]);
  });

  it("does not merge different classnames", () => {
    const report = gradleReport([
      makeCase("t", "failed"),
      makeCase("t", "passed", { classname: "B" }),
    ]);
    expect(adaptedCases(report).map((c) => c.status)).toEqual(["failed", "passed"]);
  });

  it.each([
    "surefire",
    "gradle",
    "jest-junit",
    "pytest",
    "playwright",
    "cucumber",
    "unknown",
  ] as const)("records the %s producer on the adapted report", (producer) => {
    expect(adaptReport(makeReport([]), producer).producer).toBe(producer);
  });

  it("adapts an empty report", () => {
    expect(adaptReport(makeReport([]))).toEqual({ ...makeReport([]), producer: "unknown" });
  });
});

describe("adaptReport: jest-junit", () => {
  it("only normalizes and never merges same-name cases", () => {
    const cases = [makeCase("t", "failed"), makeCase("t", "passed"), makeCase("t", "passed")];
    const adapted = adaptedCases(gradleReport(cases), "jest-junit");
    expect(adapted.map((c) => c.status)).toEqual(["failed", "passed", "passed"]);
    expect(adapted.every((c) => !c.passedOnRetry && c.retryCount === 0)).toBe(true);
  });
});

describe("adaptReport: pytest", () => {
  const empty = (name: string, durationMs: number, extra: Partial<ParsedCase> = {}) =>
    makeCase(name, "passed", { durationMs, ...extra });

  it("merges non-adjacent copies of one id at the first position; a passing last copy is a retry pass", () => {
    const cases = [
      empty("t", 5, { systemOut: "a" }),
      makeCase("other"),
      empty("t", 6, { systemErr: "b" }),
      empty("t", 7),
    ];
    const merged = adaptedCases(gradleReport(cases), "pytest");
    expect(merged.map((c) => c.name)).toEqual(["t", "other"]);
    expect(merged[0]).toMatchObject({
      status: "passed",
      passedOnRetry: true,
      retryCount: 2,
      durationMs: 7,
      attempts: [
        { kind: "rerun", status: "failed", durationMs: 5, systemOut: "a" },
        { kind: "rerun", status: "failed", durationMs: 6, systemErr: "b" },
        { kind: "primary", status: "passed" },
      ],
    });
    expect(merged[0]?.attempts[0]).not.toHaveProperty("message");
  });

  it("keeps a final error as an error with retryCount and no passedOnRetry", () => {
    const final = makeCase("t", "error");
    const [c] = adaptedCases(gradleReport([empty("t", 1), empty("t", 2), final]), "pytest");
    expect(c).toMatchObject({ status: "error", passedOnRetry: false, retryCount: 2 });
    expect(c?.attempts.map((a) => `${a.kind}:${a.status}`)).toEqual([
      "rerun:failed",
      "rerun:failed",
      "primary:error",
    ]);
  });

  it("keeps the details of an earlier copy that has its own failure", () => {
    const [c] = adaptedCases(gradleReport([makeCase("t", "failed"), empty("t", 2)]), "pytest");
    expect(c?.attempts[0]).toMatchObject({ kind: "rerun", status: "failed", message: "t failed" });
    expect(c?.passedOnRetry).toBe(true);
  });

  it("never merges skipped copies, and ids differ by classname", () => {
    const skipped = [makeCase("t", "skipped"), makeCase("t", "skipped")];
    expect(adaptedCases(gradleReport(skipped), "pytest")).toHaveLength(2);
    const other = makeCase("t", "passed", { classname: "B" });
    expect(adaptedCases(gradleReport([makeCase("t"), other]), "pytest")).toHaveLength(2);
    const mixed = [makeCase("t", "skipped"), makeCase("t")];
    expect(adaptedCases(gradleReport(mixed), "pytest")).toHaveLength(2);
    const failedThenSkipped = adaptedCases(
      gradleReport([makeCase("t", "failed"), makeCase("t", "skipped")]),
      "pytest",
    );
    expect(failedThenSkipped.map((c) => [c.status, c.retryCount])).toEqual([
      ["failed", 0],
      ["skipped", 0],
    ]);
  });

  it("does not merge across suites and leaves single cases alone", () => {
    const report = makeReport([makeSuite([empty("t", 1)]), makeSuite([empty("t", 1)])]);
    const cases = adaptReport(report, "pytest").suites.flatMap((s) => s.cases);
    expect(cases).toHaveLength(2);
    expect(cases.every((c) => c.retryCount === 0 && !c.passedOnRetry)).toBe(true);
  });
});

describe("adaptReport: playwright", () => {
  const attach = (...paths: string[]) => paths.map((p) => `[[ATTACHMENT|${p}]]`).join("\n\n");
  const run = (testCase: ParsedCase) => adaptedCases(gradleReport([testCase]), "playwright")[0];
  const caseWith = (status: ParsedCase["status"], systemOut?: string) =>
    makeCase("t", status, { systemOut });

  it("finds retry1 on a passing test: passedOnRetry with one failed rerun before the primary", () => {
    const out = attach(
      "..\\test-results\\t-chromium\\test-failed-1.png",
      "..\\test-results\\t-chromium-retry1\\trace.zip",
    );
    const adapted = run(caseWith("passed", out));
    expect(adapted).toMatchObject({ status: "passed", passedOnRetry: true, retryCount: 1 });
    expect(adapted?.attempts.map((a) => `${a.kind}:${a.status}`)).toEqual([
      "rerun:failed",
      "primary:passed",
    ]);
    expect(adapted?.attempts[0]?.message).toBeUndefined();
  });

  it("takes the highest retry number and reads forward slashes too", () => {
    const out = attach(
      "test-results/t-chromium-retry1/trace.zip",
      "test-results/t-chromium-retry2/trace.zip",
    );
    expect(run(caseWith("passed", out))).toMatchObject({ passedOnRetry: true, retryCount: 2 });
  });

  it("counts retry2 even when retry1 left no attachment", () => {
    const adapted = run(caseWith("passed", attach("a/t-chromium-retry2/error-context.md")));
    expect(adapted?.retryCount).toBe(2);
    expect(adapted?.attempts.map((a) => a.kind)).toEqual(["rerun", "rerun", "primary"]);
  });

  it("counts a retry once however many attachments it has", () => {
    const out = attach(
      "a/t-chromium-retry1/trace.zip",
      "a/t-chromium-retry1/error-context.md",
      "a/t-chromium-retry1/video.webm",
    );
    expect(run(caseWith("passed", out))?.retryCount).toBe(1);
  });

  it("keeps a test that still failed after its retries as failed, not passedOnRetry", () => {
    const out = attach("a/t-chromium-retry1/trace.zip", "a/t-chromium-retry2/trace.zip");
    const adapted = run(caseWith("failed", out));
    expect(adapted).toMatchObject({ status: "failed", passedOnRetry: false, retryCount: 2 });
    expect(adapted?.attempts.map((a) => `${a.kind}:${a.status}`)).toEqual([
      "rerun:failed",
      "rerun:failed",
      "primary:failed",
    ]);
  });

  it("sees no retry without attachments, or with only first-attempt attachments", () => {
    expect(run(caseWith("passed"))).toMatchObject({ passedOnRetry: false, retryCount: 0 });
    const first = attach("a/t-chromium/test-failed-1.png", "a/t-chromium/trace.zip");
    expect(run(caseWith("passed", first))).toMatchObject({ passedOnRetry: false, retryCount: 0 });
  });

  it.each([
    "a/retry-button-chromium/trace.zip",
    "a/t-retryable/trace.zip",
    "a/t-chromium-retry1x/trace.zip",
    "a/t-chromium-retry0/trace.zip",
    "a/t-chromium-retry01/trace.zip",
    "a/t-chromium-retry1000/trace.zip",
    "a/t-chromium-retry1",
    "a/t-chromium-retry1/sub/trace.zip",
    "a/t-chromium-Retry1/trace.zip",
    "a/t-chromium_retry1/trace.zip",
  ])("does not read %s as a retry", (path) => {
    expect(run(caseWith("passed", attach(path)))).toMatchObject({
      passedOnRetry: false,
      retryCount: 0,
    });
  });

  it("reads several attachments on one line and a path that contains a single ]", () => {
    const oneLine =
      "[[ATTACHMENT|a/t-chromium/x.png]] [[ATTACHMENT|a/t-chromium-retry2/trace.zip]]";
    expect(run(caseWith("passed", oneLine))?.retryCount).toBe(2);
    const bracket = attach("a/t [1]-chromium-retry1/trace.zip");
    expect(run(caseWith("passed", bracket))?.retryCount).toBe(1);
  });

  it("ignores a path that spans lines, is over 1,024 characters or has no closing brackets", () => {
    expect(run(caseWith("passed", "[[ATTACHMENT|a/t-retry1/\nx]]"))?.retryCount).toBe(0);
    const long = attach(`${"d".repeat(1100)}/t-chromium-retry1/trace.zip`);
    expect(run(caseWith("passed", long))?.retryCount).toBe(0);
    expect(run(caseWith("passed", "[[ATTACHMENT|a/t-chromium-retry1/x"))?.retryCount).toBe(0);
  });

  it("keeps retryCount for a skipped case but never sets passedOnRetry", () => {
    const adapted = run(caseWith("skipped", attach("a/t-chromium-retry1/trace.zip")));
    expect(adapted).toMatchObject({ status: "skipped", passedOnRetry: false, retryCount: 1 });
  });

  it("stays linear on many openers without a closing ]]", () => {
    for (const hostile of [
      "[[ATTACHMENT|".repeat(100_000),
      `${"[[ATTACHMENT|a".repeat(50_000)}]]`,
      "[[ATTACHMENT|a\n".repeat(100_000),
    ]) {
      const started = performance.now();
      expect(run(caseWith("passed", hostile))?.retryCount).toBe(0);
      expect(performance.now() - started).toBeLessThan(1000);
    }
  });

  it("ignores -retryN text that is not an attachment line", () => {
    const out = "console output: see a/t-chromium-retry1/trace.zip";
    expect(run(caseWith("passed", out))?.retryCount).toBe(0);
  });

  it("keeps real flaky attempts (includeRetries) and does not count the attachments again", () => {
    const both = { ...withRetry("t", "flaky"), systemOut: attach("a/t-chromium-retry1/trace.zip") };
    const adapted = run(both);
    expect(adapted).toMatchObject({ passedOnRetry: true, retryCount: 1 });
    expect(adapted?.attempts).toHaveLength(2);
  });

  it("never merges duplicate test names and does not mutate the input", () => {
    const cases = [caseWith("failed"), caseWith("passed", attach("a/t-chromium-retry1/x"))];
    const report = gradleReport(cases);
    const before = structuredClone(report);
    const adapted = adaptedCases(report, "playwright");
    expect(adapted.map((c) => c.retryCount)).toEqual([0, 1]);
    expect(report).toEqual(before);
  });
});

describe("adaptReport: cucumber", () => {
  it("only normalizes: outline rows and repeated names stay separate cases", () => {
    const names = [
      "Login - #1.1: wrong password",
      "Login - #1.2: unknown user",
      "Logout",
      "Logout",
    ];
    const cases = names.map((name, i) => makeCase(name, i === 3 ? "failed" : "passed"));
    const adapted = adaptedCases(gradleReport(cases), "cucumber");
    expect(adapted.map((c) => c.name)).toEqual(names);
    expect(adapted.map((c) => c.status)).toEqual(["passed", "passed", "passed", "failed"]);
    expect(adapted.every((c) => !c.passedOnRetry && c.retryCount === 0)).toBe(true);
  });
});

describe("adaptReport: general", () => {
  const gradleLike = () => gradleReport([makeCase("t", "failed"), makeCase("t")]);

  it("detects the producer by default and merges for a gradle-looking report", () => {
    expect(adaptReport(gradleLike()).suites[0]?.cases).toHaveLength(1);
  });

  it("an explicit producer overrides detection", () => {
    expect(adaptReport(gradleLike(), "surefire").suites[0]?.cases).toHaveLength(2);
    expect(adaptReport(gradleLike(), "unknown").suites[0]?.cases).toHaveLength(2);
  });

  it("unknown normalizes retries without merging", () => {
    const report = gradleReport([withRetry("u", "flaky")]);
    expect(adaptedCases(report, "unknown")[0]).toMatchObject({ passedOnRetry: true });
  });

  it("does not mutate the input", () => {
    const report = gradleReport([makeCase("t", "failed"), makeCase("t"), withRetry("u", "flaky")]);
    const before = structuredClone(report);
    adaptReport(report, "gradle");
    adaptReport(report, "surefire");
    expect(report).toEqual(before);
  });

  it("returns output that passes the schema, nested suites included", () => {
    const nested = makeSuite([makeCase("n")], { name: "inner" });
    const report = makeReport([
      makeSuite([makeCase("t", "failed"), makeCase("t")], { suites: [nested] }),
    ]);
    const adapted = adaptReport(report);
    expect(AdaptedReportSchema.safeParse(adapted).success).toBe(true);
    expect(adapted.suites[0]?.suites[0]?.cases[0]?.name).toBe("n");
  });
});
