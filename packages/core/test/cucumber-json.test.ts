import { describe, expect, it } from "vitest";
import {
  adaptReport,
  analyzeRuns,
  CucumberJsonParseError,
  flattenCases,
  identifyReport,
  looksLikeCucumberJson,
  MAX_CUCUMBER_ATTEMPTS,
  MAX_CUCUMBER_CASES,
  parseCucumberJson,
} from "../src/index";

// Hand-made inputs in the shape cucumber-jvm writes (`before`/`after` hooks, `background` elements,
// outline ids `feature;outline;examples;row`); the real reports are in the fixtures tests.

interface ItemInput {
  keyword?: string;
  name?: string;
  match?: { location: string };
  result?: { status?: string; duration?: number; error_message?: string | undefined };
  output?: unknown[];
}

const step = (status: string, extra: ItemInput["result"] = {}, name = "a step"): ItemInput => ({
  keyword: "Given ",
  name,
  result: { status, duration: 1_000_000, ...extra },
});

interface ElementInput {
  type?: string;
  keyword?: string;
  id?: string;
  line?: number;
  name?: string;
  start_timestamp?: string;
  steps?: ItemInput[];
  before?: ItemInput[];
  after?: ItemInput[];
}

const scenario = (name: string, steps: ItemInput[], extra: ElementInput = {}): ElementInput => ({
  type: "scenario",
  keyword: "Scenario",
  id: `feature;${name.toLowerCase().replaceAll(" ", "-")}`,
  line: 3,
  name,
  steps,
  ...extra,
});
const background = (steps: ItemInput[]): ElementInput => ({
  type: "background",
  keyword: "Background",
  name: "",
  line: 2,
  steps,
});
const feature = (
  elements: ElementInput[],
  name = "Feature",
  uri = "classpath:features/f.feature",
) => ({
  uri,
  id: "feature",
  keyword: "Feature",
  name,
  elements,
});
const parse = (features: unknown[]) => parseCucumberJson(JSON.stringify(features));
const firstCase = (elements: ElementInput[]) => flattenCases(parse([feature(elements)]))[0];

describe("looksLikeCucumberJson", () => {
  const sample = JSON.stringify([feature([scenario("a", [step("passed")])])]);

  it("accepts an array of features, also pretty-printed and with a byte order mark", () => {
    expect(looksLikeCucumberJson(sample)).toBe(true);
    expect(looksLikeCucumberJson(JSON.stringify(JSON.parse(sample), null, 2))).toBe(true);
    expect(looksLikeCucumberJson(`﻿${sample}`)).toBe(true);
  });

  it("accepts cucumber-js key order (description and elements first)", () => {
    const js = `[\n  {\n    "description": "",\n    "elements": [\n      {\n        "id": "f;a",\n        "keyword": "Scenario",\n        "steps": []\n      }\n    ],\n    "keyword": "Feature"\n  }\n]`;
    expect(looksLikeCucumberJson(js)).toBe(true);
  });

  it.each([
    ["a Playwright report", `{"config":{},"suites":[]}`],
    ["a project file", `{"format":"ftd-project","runs":[]}`],
    ["an empty array", "[]"],
    ["package.json", `{"name":"x","version":"1.0.0"}`],
    ["an array of other objects", `[{"filePath":"a.js","messages":[]}]`],
    ["an array with elements but no keyword", `[{"elements":[{"name":"x"}]}]`],
    ["JUnit XML", `<testsuite name="s"/>`],
    ["an empty file", ""],
  ])("rejects %s", (_name, text) => {
    expect(looksLikeCucumberJson(text)).toBe(false);
  });

  it("reads only the first 2 KB", () => {
    const late = `[{"description":"${"x".repeat(2100)}","elements":[{"keyword":"Scenario"}]}]`;
    expect(looksLikeCucumberJson(late)).toBe(false);
  });
});

describe("parseCucumberJson: status", () => {
  it.each([
    ["passed", ["passed", "passed"], "passed"],
    ["failed", ["passed", "failed", "skipped"], "failed"],
    ["undefined", ["passed", "undefined"], "failed"],
    ["pending", ["pending", "skipped"], "failed"],
    ["ambiguous", ["ambiguous"], "failed"],
    ["unknown", ["unknown"], "failed"],
    ["a status nobody knows", ["passed", "exploded"], "failed"],
    ["skipped", ["passed", "skipped"], "skipped"],
    ["only skipped", ["skipped", "skipped"], "skipped"],
    ["upper case", ["PASSED", "FAILED"], "failed"],
  ])("%s steps give %s", (_name, statuses, expected) => {
    const c = firstCase([
      scenario(
        "s",
        statuses.map((status) => step(status)),
      ),
    ]);
    expect(c?.status).toBe(expected);
  });

  it("a scenario without steps passed", () => {
    expect(firstCase([scenario("s", [])])?.status).toBe("passed");
    expect(firstCase([{ type: "scenario", name: "s" }])?.status).toBe("passed");
  });

  it("a failed hook fails the scenario even when every step passed or was skipped", () => {
    const before = firstCase([
      scenario("s", [step("skipped")], {
        before: [{ match: { location: "Hooks.start()" }, result: { status: "failed" } }],
      }),
    ]);
    expect(before?.status).toBe("failed");
    expect(before?.failure?.message).toBe("Step failed: hook Hooks.start()");
    const after = firstCase([
      scenario("s", [step("passed")], { after: [{ result: { status: "failed" } }] }),
    ]);
    expect(after?.status).toBe("failed");
  });

  it("an item without a result is not read", () => {
    expect(firstCase([scenario("s", [{ keyword: "Given ", name: "x" }])])?.status).toBe("passed");
  });
});

describe("parseCucumberJson: backgrounds", () => {
  it("is not a case; its failure belongs to the scenario that follows it", () => {
    const report = parse([
      feature([
        background([step("failed", { error_message: "boom: bg\n\tat a.b(C.java:1)" })]),
        scenario("one", [step("skipped")]),
        background([step("passed")]),
        scenario("two", [step("passed")]),
      ]),
    ]);
    const cases = flattenCases(report);
    expect(cases.map((c) => [c.name, c.status])).toEqual([
      ["one", "failed"],
      ["two", "passed"],
    ]);
    expect(cases[0]?.failure?.message).toBe("boom: bg");
  });

  it("a background after the last scenario is dropped", () => {
    const cases = flattenCases(
      parse([feature([scenario("one", [step("passed")]), background([step("failed")])])]),
    );
    expect(cases).toHaveLength(1);
    expect(cases[0]?.status).toBe("passed");
  });

  it("counts the background steps in the duration, hooks run before it", () => {
    const c = firstCase([
      background([step("passed", { duration: 4_000_000_000 })]),
      scenario("one", [step("passed", { duration: 2_000_000_000 })], {
        before: [{ result: { status: "passed", duration: 1_000_000_000 } }],
        after: [{ result: { status: "passed", duration: 500_000_000 } }],
      }),
    ]);
    expect(c?.durationMs).toBe(7500);
  });

  it("the first failure in run order is the one reported: before hook, background, steps, after hook", () => {
    const c = firstCase([
      background([step("failed", { error_message: "Error: from background" })]),
      scenario("one", [step("failed", { error_message: "Error: from step" })], {
        after: [{ result: { status: "failed", error_message: "Error: from after" } }],
      }),
    ]);
    expect(c?.failure?.message).toBe("Error: from background");
  });

  it("ignores elements of an unknown type", () => {
    expect(
      flattenCases(parse([feature([{ type: "hook", name: "x" }, scenario("a", [])])])),
    ).toHaveLength(1);
  });
});

describe("parseCucumberJson: durations", () => {
  it("turns nanoseconds into rounded milliseconds over all steps", () => {
    const c = firstCase([
      scenario("s", [
        step("passed", { duration: 1_499_999 }),
        step("passed", { duration: 700_000 }),
      ]),
    ]);
    expect(c?.durationMs).toBe(2);
    expect(c?.attempts[0]?.durationMs).toBe(2);
  });

  it("has no duration when no step has one, and skips bad ones", () => {
    const none = firstCase([scenario("s", [{ name: "x", result: { status: "skipped" } }])]);
    expect(none?.durationMs).toBeUndefined();
    const bad = firstCase([
      scenario("s", [step("passed", { duration: -5 }), step("passed", { duration: 3_000_000 })]),
    ]);
    expect(bad?.durationMs).toBe(3);
  });

  it("sums a feature's cases into the suite", () => {
    const report = parse([
      feature([
        scenario("a", [step("passed", { duration: 2_000_000 })]),
        scenario("b", [step("passed", { duration: 3_000_000 })]),
      ]),
    ]);
    expect(report.suites[0]?.durationMs).toBe(5);
  });
});

describe("parseCucumberJson: names and outlines", () => {
  const row = (id: string, name: string, line: number, extra: ElementInput = {}): ElementInput => ({
    type: "scenario",
    keyword: "Scenario Outline",
    id,
    line,
    name,
    steps: [step("passed")],
    ...extra,
  });
  const names = (elements: ElementInput[]) =>
    flattenCases(parse([feature(elements)])).map((c) => c.name);

  it("a plain scenario keeps its name; the feature is the suite and the classname", () => {
    const report = parse([
      feature([scenario("Pay by card", [])], "Checkout", "features/pay.feature"),
    ]);
    expect(report.suites[0]?.name).toBe("Checkout");
    expect(report.suites[0]?.cases[0]).toMatchObject({
      name: "Pay by card",
      classname: "Checkout",
      file: "features/pay.feature",
    });
  });

  it("names an outline row `<outline> - #1.<row>: <row name>` and rebuilds the placeholder", () => {
    expect(
      names([
        row(
          "f;login-is-rejected-when-<reason>;;2",
          "Login is rejected when the password is wrong",
          9,
        ),
        row(
          "f;login-is-rejected-when-<reason>;;3",
          "Login is rejected when the user is unknown",
          10,
        ),
      ]),
    ).toEqual([
      "Login is rejected when <reason> - #1.1: Login is rejected when the password is wrong",
      "Login is rejected when <reason> - #1.2: Login is rejected when the user is unknown",
    ]);
  });

  it("keeps the letter case of the row name and the tag in the slug", () => {
    expect(
      names([
        row(
          "f;[tc-102]-login-is-rejected-when-<reason>;;2",
          "[TC-102] Login is rejected when Bad Password",
          9,
        ),
      ]),
    ).toEqual([
      "[TC-102] Login is rejected when <reason> - #1.1: [TC-102] Login is rejected when Bad Password",
    ]);
  });

  it("an outline without placeholders in its name gets no `: row name`", () => {
    expect(
      names([row("f;add-items;;2", "Add items", 9), row("f;add-items;;3", "Add items", 10)]),
    ).toEqual(["Add items - #1.1", "Add items - #1.2"]);
  });

  it("handles several placeholders, a placeholder at the start or end and empty values", () => {
    expect(
      names([
        row("f;<user>-pays-<amount>-by-<method>;;2", "Ann pays 12 EUR by card", 9),
        row("f;<user>-pays-<amount>-by-<method>;;3", "Bo pays  by wire transfer", 10),
        row("f;<a><b>;;2", "xy", 11),
      ]),
    ).toEqual([
      "<user> pays <amount> by <method> - #1.1: Ann pays 12 EUR by card",
      "<user> pays <amount> by <method> - #1.2: Bo pays  by wire transfer",
      "<a><b> - #1.1: xy",
    ]);
  });

  it("counts a new examples table when the examples name changes or the row number restarts", () => {
    expect(
      names([
        row("f;o-<x>;;2", "o-1", 9),
        row("f;o-<x>;;3", "o-2", 10),
        row("f;o-<x>;;2", "o-3", 14),
        row("f;o-<x>;named;2", "o-4", 18),
        row("f;o-<x>;named;3", "o-5", 19),
      ]),
    ).toEqual([
      "o-<x> - #1.1: o-1",
      "o-<x> - #1.2: o-2",
      "o-<x> - #2.1: o-3",
      "o-<x> - #3.1: o-4",
      "o-<x> - #3.2: o-5",
    ]);
  });

  it("numbers the tables of each outline on its own", () => {
    expect(
      names([
        row("f;a-<x>;;2", "a-1", 1),
        row("f;b-<x>;;2", "b-1", 5),
        row("f;a-<x>;;3", "a-2", 2),
      ]),
    ).toEqual(["a-<x> - #1.1: a-1", "b-<x> - #1.1: b-1", "a-<x> - #1.2: a-2"]);
  });

  it("keeps the row's own name when the slug does not describe it", () => {
    expect(names([row("f;something-else-<x>;;2", "Unrelated name", 9)])).toEqual([
      "Unrelated name",
    ]);
    expect(names([row("f;ends-with-<x>-end;;2", "Ends with value", 9)])).toEqual([
      "Ends with value",
    ]);
  });

  it("does not take a plain scenario for an outline row", () => {
    expect(names([scenario("a;b;c;3", [])])).toEqual(["a;b;c;3"]);
    expect(names([{ type: "scenario", id: "f;x;;1", name: "x" }])).toEqual(["x"]);
  });

  it("matches a name with no cost blow-up on hostile input", () => {
    const placeholders = Array.from({ length: 10 }, (_, i) => `<p${i}>a`).join("");
    const started = Date.now();
    const out = names([row(`f;${placeholders};;2`, `${"a".repeat(990)}!`, 9)]);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(out).toHaveLength(1);
    expect(names([row(`f;${"<p>a".repeat(11)};;2`, "aaaaaaaaaaaa", 9)])).toEqual(["aaaaaaaaaaaa"]);
  });

  it("2,000 crafted outline rows finish fast: the matching work for a file is budgeted", () => {
    const slug = `<p>${"a".repeat(450)}b<q>`;
    const rows = Array.from({ length: 2000 }, (_, i) =>
      row(`f;${slug};;${i + 2}`, "a".repeat(190), i + 1),
    );
    const started = Date.now();
    const out = names(rows);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(out).toHaveLength(2000);
    const shortSlug = `<p>${"a".repeat(150)}b<q>`;
    const many = Array.from({ length: 2000 }, (_, i) =>
      row(`f;${shortSlug};;${i + 2}`, `${"a".repeat(190)}${i}`, i + 1),
    );
    const t2 = Date.now();
    expect(names(many)).toHaveLength(2000);
    expect(Date.now() - t2).toBeLessThan(1000);
  });

  it("rows keep their own name once the budget is spent, and a huge id is not read", () => {
    expect(names([row(`f;${"x".repeat(3000)};;2`, "x", 1)])).toEqual(["x"]);
  });

  it("ten thousand background steps and twenty thousand empty backgrounds stay cheap", () => {
    const elements: ElementInput[] = [
      background(Array.from({ length: 10_000 }, () => step("passed"))),
    ];
    for (let i = 0; i < 20_000; i++) elements.push(background([]));
    elements.push(scenario("s", [step("passed")]));
    const started = Date.now();
    const c = firstCase(elements);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(c?.status).toBe("passed");
  });

  it("a name or title over 4,096 characters is cut", () => {
    const long = "x".repeat(5000);
    const report = parse([feature([scenario(long, [])], long)]);
    expect(report.suites[0]?.name).toHaveLength(4096);
    expect(report.suites[0]?.cases[0]?.name).toHaveLength(4096);
  });

  it("falls back to the uri, then the id, then an empty name for a feature without one", () => {
    const name = (f: object) => parse([{ ...f, elements: [] }]).suites[0]?.name;
    expect(name({ uri: "a.feature", id: "x" })).toBe("a.feature");
    expect(name({ id: "x" })).toBe("x");
    expect(name({})).toBe("");
  });
});

describe("parseCucumberJson: errors", () => {
  const failing = (error_message?: string, extra: ItemInput = {}) =>
    firstCase([
      scenario("s", [
        {
          keyword: "When ",
          name: "it breaks",
          result: { status: "failed", error_message },
          ...extra,
        },
      ]),
    ]);

  it("splits a Java stack trace into type, message and stack", () => {
    const stack =
      "org.opentest4j.AssertionFailedError: Not shown ==> expected: <true>\n\tat a.B.c(B.java:1)\n";
    const c = failing(stack);
    expect(c?.failure).toEqual({
      type: "org.opentest4j.AssertionFailedError",
      message: "Not shown ==> expected: <true>",
      stack: stack.trim(),
    });
    expect(c?.attempts[0]).toMatchObject({ type: "org.opentest4j.AssertionFailedError" });
  });

  it("keeps a multi-line message up to the first frame, and a type with no message", () => {
    expect(failing("a.B: line one\nline two\n\tat x.Y(Y.java:1)")?.failure?.message).toBe(
      "line one\nline two",
    );
    const bare = failing("java.lang.NullPointerException\n\tat x.Y(Y.java:1)");
    expect(bare?.failure?.type).toBe("java.lang.NullPointerException");
    expect(bare?.failure?.message).toBeUndefined();
  });

  it("a JavaScript error has no type: the first line before the frames is the message", () => {
    const c = failing(
      "AssertionError [ERR_ASSERTION]: expected 1 to equal 2\n    at World.<anonymous> (steps.js:4:9)",
    );
    expect(c?.failure?.type).toBeUndefined();
    expect(c?.failure?.message).toBe("AssertionError [ERR_ASSERTION]: expected 1 to equal 2");
    expect(c?.failure?.stack).toContain("steps.js");
  });

  it("strips ANSI colour codes", () => {
    const c = failing("Error: \u001b[31mred\u001b[39m text\n    at a.js:1:1");
    expect(c?.failure?.message).toBe("Error: red text");
    expect(c?.failure?.stack).not.toContain("\u001b");
  });

  it("writes a message for a failed or undefined step that has none", () => {
    expect(failing(undefined)?.failure?.message).toBe("Step failed: When it breaks");
    const undef = firstCase([
      scenario("s", [
        { keyword: "Given ", name: "a missing step", result: { status: "undefined" } },
      ]),
    ]);
    expect(undef?.status).toBe("failed");
    expect(undef?.failure?.message).toBe("Step undefined: Given a missing step");
  });

  it("cuts a very long message and stack instead of refusing the report", () => {
    const c = failing(`Error: ${"m".repeat(20_000)}\n    at a.js:1:1`);
    expect(c?.failure?.message?.length).toBeLessThanOrEqual(10_000);
    const huge = failing(`Error: boom\n${"    at frame (a.js:1:1)\n".repeat(5000)}`);
    expect(huge?.failure?.stack?.length).toBeLessThanOrEqual(50_000);
  });

  it("a failed case carries no failure object when it has nothing to say", () => {
    const c = firstCase([scenario("s", [{ result: { status: "failed" } }])]);
    expect(c?.failure?.message).toBe("Step failed: hook");
  });

  it("passed and skipped scenarios have no failure", () => {
    expect(firstCase([scenario("s", [step("skipped")])])?.failure).toBeUndefined();
  });
});

describe("parseCucumberJson: output", () => {
  it("joins what hooks and steps logged and ignores anything that is not a string", () => {
    const c = firstCase([
      scenario("s", [{ ...step("passed"), output: ["step log", 5, null] }], {
        before: [{ result: { status: "passed" }, output: ["hook log"] }],
      }),
    ]);
    expect(c?.systemOut).toBe("hook log\nstep log");
    expect(firstCase([scenario("s", [step("passed")])])?.systemOut).toBeUndefined();
  });
});

describe("parseCucumberJson: the same scenario more than once", () => {
  const copy = (statuses: string[], line = 3) =>
    scenario(
      "flaky one",
      statuses.map((status) => step(status, { error_message: `Error: ${status}` })),
      { line },
    );

  it("earlier failed copies are attempts before the last one; a pass after fails is flaky", () => {
    const report = parse([feature([copy(["failed"]), copy(["failed"]), copy(["passed"])])]);
    const c = identifyReport(adaptReport(report, "cucumber"))[0];
    expect(flattenCases(report)).toHaveLength(1);
    expect(c?.status).toBe("passed");
    expect(c?.attempts.map((a) => [a.kind, a.status])).toEqual([
      ["flaky", "failed"],
      ["flaky", "failed"],
      ["primary", "passed"],
    ]);
    expect(c).toMatchObject({ passedOnRetry: true, retryCount: 2 });
    expect(c?.attempts[0]?.message).toBe("Error: failed");
  });

  it("fails every time: rerun attempts and a failed case", () => {
    const report = parse([feature([copy(["failed"]), copy(["failed"])])]);
    const c = identifyReport(adaptReport(report, "cucumber"))[0];
    expect(c?.attempts.map((a) => a.kind)).toEqual(["rerun", "primary"]);
    expect(c).toMatchObject({ status: "failed", passedOnRetry: false, retryCount: 1 });
  });

  it("non-adjacent copies are still one scenario; earlier copies that did not fail are no attempts", () => {
    const report = parse([
      feature([
        copy(["failed"]),
        scenario("other", [step("passed")]),
        copy(["passed"]),
        copy(["passed"]),
      ]),
    ]);
    const cases = flattenCases(report);
    expect(cases.map((c) => c.name)).toEqual(["flaky one", "other"]);
    expect(cases[0]?.attempts.map((a) => a.kind)).toEqual(["flaky", "primary"]);
  });

  it("two scenarios with one name on different lines are two cases", () => {
    const report = parse([feature([copy(["passed"], 3), copy(["failed"], 9)])]);
    expect(flattenCases(report).map((c) => c.status)).toEqual(["passed", "failed"]);
  });

  it("elements without id and line are never taken for retries", () => {
    const bare = { type: "scenario", name: "same", steps: [step("failed")] };
    expect(flattenCases(parse([feature([bare, bare])]))).toHaveLength(2);
  });

  it("keeps the newest 100 tries", () => {
    const many = Array.from({ length: MAX_CUCUMBER_ATTEMPTS + 20 }, () => copy(["failed"]));
    const c = flattenCases(parse([feature([...many, copy(["passed"])])]))[0];
    expect(c?.attempts).toHaveLength(MAX_CUCUMBER_ATTEMPTS);
    expect(c?.status).toBe("passed");
  });
});

describe("parseCucumberJson: run data", () => {
  it("takes the earliest valid start of a feature, ignoring bad times", () => {
    const report = parse([
      feature([
        scenario("a", [], { start_timestamp: "2026-01-02T00:00:10.000Z", line: 1 }),
        scenario("b", [], { start_timestamp: "2026-01-02T00:00:05.000Z", line: 2 }),
        scenario("c", [], { start_timestamp: "not a time", line: 3 }),
      ]),
    ]);
    expect(report.suites[0]?.timestamp).toBe("2026-01-02T00:00:05.000Z");
  });

  it("has no timestamp when no scenario has one (cucumber-js)", () => {
    expect(parse([feature([scenario("a", [])])]).suites[0]?.timestamp).toBeUndefined();
  });

  it("makes one suite per feature, also an empty one, and no report properties", () => {
    const report = parse([feature([], "Empty"), feature([scenario("a", [])], "Full")]);
    expect(report.suites.map((s) => [s.name, s.cases.length])).toEqual([
      ["Empty", 0],
      ["Full", 1],
    ]);
    expect(report.properties).toEqual({});
    expect(report.format).toBe("junit");
  });

  it("a feature without `elements` is an empty suite when another feature has them", () => {
    const report = parse([{ uri: "a.feature", keyword: "Feature" }, feature([scenario("a", [])])]);
    expect(report.suites.map((s) => s.cases.length)).toEqual([0, 1]);
  });
});

describe("parseCucumberJson: bad input", () => {
  const code = (text: string, options?: { maxBytes?: number; fileName?: string }) => {
    try {
      parseCucumberJson(text, options);
    } catch (error) {
      expect(error).toBeInstanceOf(CucumberJsonParseError);
      return (error as CucumberJsonParseError).code;
    }
    return "ok";
  };

  it.each([
    ["", "empty"],
    ["  \n ", "empty"],
    ["[{", "invalid-json"],
    ["not json", "invalid-json"],
    [`{"elements":[]}`, "not-cucumber-json"],
    ["[1, 2]", "not-cucumber-json"],
    ["[null]", "not-cucumber-json"],
    [`[{"elements":"nope"}]`, "not-cucumber-json"],
    [`[{"elements":[{"steps":"nope"}]}]`, "not-cucumber-json"],
    [`[{"elements":[{"steps":[{"result":{"duration":"fast"}}]}]}]`, "not-cucumber-json"],
    [`[{"name":"x"}]`, "not-cucumber-json"],
    ["[]", "ok"],
  ])("%j is %s", (text, expected) => {
    expect(code(text)).toBe(expected);
  });

  it("refuses a report over the size limit", () => {
    expect(code(JSON.stringify([feature([])]), { maxBytes: 10 })).toBe("too-large");
  });

  it("names the file and the first bad field", () => {
    expect(() =>
      parseCucumberJson(`[{"elements":[{"steps":"nope"}]}]`, { fileName: "run1/cucumber.json" }),
    ).toThrow(
      /run1\/cucumber\.json: expected an array of features \(problem at 0\.elements\.0\.steps\)/,
    );
  });

  it("refuses more scenarios than the case cap", () => {
    const elements = `{"type":"scenario"},`.repeat(MAX_CUCUMBER_CASES + 1);
    const text = `[{"elements":[${elements.slice(0, -1)}],"keyword":"Feature"}]`;
    expect(code(text)).toBe("too-large");
  });

  it("a __proto__ key is plain data and never reaches Object.prototype", () => {
    const text = `[{"keyword":"Feature","__proto__":{"polluted":true},"elements":[{"type":"scenario","name":"a","__proto__":{"polluted":true},"steps":[{"__proto__":{"polluted":true},"result":{"status":"passed","__proto__":{"polluted":true}}}]}]}]`;
    const report = parseCucumberJson(text);
    expect(flattenCases(report)).toHaveLength(1);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.hasOwn(Object.prototype, "polluted")).toBe(false);
  });

  it("an id built like a prototype key does not break the retry grouping", () => {
    const report = parse([
      feature([
        { type: "scenario", id: "__proto__", line: 1, name: "a" },
        { type: "scenario", id: "constructor", line: 1, name: "b" },
      ]),
    ]);
    expect(flattenCases(report).map((c) => c.name)).toEqual(["a", "b"]);
  });
});

describe("cucumber JSON through analyzeRuns", () => {
  const run = (name: string, status: string, error = "Error: nope") => ({
    name,
    files: [
      {
        name: `${name}/cucumber.json`,
        text: JSON.stringify([
          feature([
            scenario("Pay", [step(status, status === "failed" ? { error_message: error } : {})]),
          ]),
        ]),
      },
    ],
  });

  it("is read as producer cucumber and merges with other runs by test id", () => {
    const out = analyzeRuns({
      runs: [run("run1", "passed"), run("run2", "failed"), run("run3", "passed")],
    });
    expect(out.skipped).toEqual([]);
    expect(out.merge.runs.map((r) => r.producer)).toEqual(["cucumber", "cucumber", "cucumber"]);
    expect(out.merge.tests.map((t) => t.id)).toEqual(["cucumber:Feature::Pay"]);
    expect(out.stats[0]).toMatchObject({ runs: 3, fails: 1, flips: 2, verdict: "flipped" });
    expect(out.clusters).toHaveLength(1);
  });

  it("skips a file that looks like Cucumber but is not, with the reason", () => {
    const bad = {
      name: "r/x.json",
      text: `[{"elements":[{"keyword":"Scenario","steps":"nope"}]}]`,
    };
    const out = analyzeRuns({ runs: [{ name: "r", files: [bad] }] });
    expect(out.skipped).toEqual([
      {
        file: "r/x.json",
        run: "r",
        reason:
          "Not a Cucumber JSON report: expected an array of features (problem at 0.elements.0.steps)",
        code: "not-cucumber-json",
      },
    ]);
  });

  it("skips an invalid file with the JSON reason", () => {
    const out = analyzeRuns({
      runs: [{ name: "r", files: [{ name: "r/x.json", text: `[{"elements":[ "keyword" ` }] }],
    });
    expect(out.skipped).toHaveLength(1);
  });
});
