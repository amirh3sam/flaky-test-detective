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

  it("adapts an empty report", () => {
    expect(adaptReport(makeReport([]))).toEqual(makeReport([]));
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
