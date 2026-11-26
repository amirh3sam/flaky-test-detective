import { describe, expect, it } from "vitest";
import {
  decodeXmlEntities,
  flattenCases,
  JunitParseError,
  type ParsedReport,
  ParsedReportSchema,
  parseJunit,
} from "../src/index";

function parse(xml: string, opts?: Parameters<typeof parseJunit>[1]): ParsedReport {
  const report = parseJunit(xml, opts);
  expect(ParsedReportSchema.safeParse(report).success).toBe(true);
  return report;
}

const suiteOf = (body: string) => `<testsuite name="s">${body}</testsuite>`;
const onlyCase = (body: string) => {
  const [testCase] = flattenCases(parse(suiteOf(`<testcase name="t">${body}</testcase>`)));
  if (!testCase) throw new Error("no case");
  return testCase;
};

function errorOf(fn: () => unknown): JunitParseError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(JunitParseError);
    return error as JunitParseError;
  }
  throw new Error("expected parseJunit to throw");
}

describe("roots", () => {
  it("reads <testsuites> children and keeps root attributes as totals", () => {
    const report = parse(
      `<testsuites tests="8" failures="1" errors="2" skipped="3" time="6.2620640000000005">
         <testsuite name="a"/><testsuite name="b"/></testsuites>`,
    );
    expect(report.suites.map((s) => s.name)).toEqual(["a", "b"]);
    expect(report.totals).toEqual({
      tests: 8,
      failures: 1,
      errors: 2,
      skipped: 3,
      durationMs: 6262,
    });
  });

  it("does not validate totals against the real counts", () => {
    const report = parse(
      `<testsuites tests="99"><testsuite name="a"><testcase name="t"/></testsuite></testsuites>`,
    );
    expect(report.totals?.tests).toBe(99);
    expect(flattenCases(report)).toHaveLength(1);
  });

  it("keeps the root <testsuites name> and omits an empty or missing one", () => {
    expect(parse(`<testsuites name="jest tests"/>`).name).toBe("jest tests");
    expect(parse(`<testsuites name="">` + `</testsuites>`).name).toBeUndefined();
    expect(parse("<testsuites/>").name).toBeUndefined();
    expect(parse(`<testsuite name="x"/>`).name).toBeUndefined();
  });

  it("omits totals when the root has no counts", () => {
    expect(parse("<testsuites/>").totals).toBeUndefined();
  });

  it("wraps a <testsuite> root in one suite", () => {
    const report = parse(
      `<?xml version="1.0"?><testsuite name="only"><testcase name="t"/></testsuite>`,
    );
    expect(report).toMatchObject({ format: "junit", suites: [{ name: "only" }] });
    expect(report.totals).toBeUndefined();
  });

  it("strips a byte order mark", () => {
    expect(parse(`﻿<testsuite name="bom"/>`).suites[0]?.name).toBe("bom");
  });
});

describe("suites", () => {
  it("keeps three levels of nesting and cases at every level", () => {
    const report = parse(
      `<testsuites><testsuite name="l1"><testcase name="c1"/>
         <testsuite name="l2"><testcase name="c2"/>
           <testsuite name="l3"><testcase name="c3"/></testsuite>
         </testsuite><testcase name="c1b"/></testsuite></testsuites>`,
    );
    const l1 = report.suites[0];
    expect(l1?.cases.map((c) => c.name)).toEqual(["c1", "c1b"]);
    expect(l1?.suites[0]?.cases.map((c) => c.name)).toEqual(["c2"]);
    expect(l1?.suites[0]?.suites[0]?.cases.map((c) => c.name)).toEqual(["c3"]);
    expect(flattenCases(report).map((c) => c.name)).toEqual(["c1", "c1b", "c2", "c3"]);
  });

  it("accepts an empty suite and missing attributes", () => {
    const report = parse("<testsuite/>");
    expect(report.suites).toEqual([{ name: "", properties: {}, cases: [], suites: [] }]);
  });

  it("reads suite attributes", () => {
    const suite = parse(
      `<testsuite name="s" file="a.spec.ts" timestamp="2026-01-02T03:04:05Z" hostname="h" time="1.5"/>`,
    ).suites[0];
    expect(suite).toMatchObject({
      name: "s",
      file: "a.spec.ts",
      timestamp: "2026-01-02T03:04:05Z",
      hostname: "h",
      durationMs: 1500,
    });
  });

  it("ignores unknown elements and attributes", () => {
    const report = parse(
      `<testsuite name="s" weird="1"><mystery><testcase name="hidden"/></mystery>
         <testcase name="t" extra="x"><unknown/></testcase></testsuite>`,
    );
    expect(flattenCases(report).map((c) => c.name)).toEqual(["t"]);
  });

  it("keeps the same testcase twice, in order", () => {
    const cases = flattenCases(
      parse(
        suiteOf(
          `<testcase name="t" classname="C"><failure message="boom"/></testcase>
           <testcase name="t" classname="C"/>`,
        ),
      ),
    );
    expect(cases.map((c) => c.status)).toEqual(["failed", "passed"]);
  });

  it("reads suite-level system-out and system-err", () => {
    const suite = parse(
      suiteOf(`<system-out>out</system-out><system-err><![CDATA[err]]></system-err>`),
    ).suites[0];
    expect(suite).toMatchObject({ systemOut: "out", systemErr: "err" });
  });
});

describe("case status", () => {
  it("reads a plain passing case", () => {
    expect(
      flattenCases(parse(suiteOf(`<testcase name="t" classname="C" file="f.ts" time="0.355"/>`))),
    ).toEqual([
      {
        name: "t",
        classname: "C",
        file: "f.ts",
        durationMs: 355,
        status: "passed",
        attempts: [{ status: "passed", kind: "primary", durationMs: 355 }],
      },
    ]);
  });

  it("reads failure with message, type and CDATA stack", () => {
    const testCase = onlyCase(
      `<failure message="expected 1" type="AssertionError"><![CDATA[at Foo.bar(Foo.java:1)\n  at Baz]]></failure>`,
    );
    expect(testCase.status).toBe("failed");
    expect(testCase.failure).toEqual({
      message: "expected 1",
      type: "AssertionError",
      stack: "at Foo.bar(Foo.java:1)\n  at Baz",
    });
    expect(testCase.attempts).toEqual([
      {
        status: "failed",
        kind: "primary",
        message: "expected 1",
        type: "AssertionError",
        stack: "at Foo.bar(Foo.java:1)\n  at Baz",
      },
    ]);
  });

  it("reads error, and a failure with no details", () => {
    expect(onlyCase(`<error message="bang" type="java.io.IOException"/>`)).toMatchObject({
      status: "error",
      failure: { message: "bang", type: "java.io.IOException" },
    });
    const bare = onlyCase("<failure/>");
    expect(bare.status).toBe("failed");
    expect(bare).not.toHaveProperty("failure");
  });

  it("reads skipped, with no failure details", () => {
    const testCase = onlyCase(`<skipped message="not today"/>`);
    expect(testCase.status).toBe("skipped");
    expect(testCase.failure).toBeUndefined();
    expect(testCase.attempts).toEqual([
      { status: "skipped", kind: "primary", message: "not today" },
    ]);
  });

  it("lets error beat failure, and failure beat skipped, in any order", () => {
    expect(onlyCase(`<failure message="f"/><error message="e"/>`)).toMatchObject({
      status: "error",
      failure: { message: "e" },
    });
    expect(onlyCase(`<skipped/><failure message="f"/>`).status).toBe("failed");
  });

  it("keeps extra failure/error elements as attempts of kind extra", () => {
    const testCase = onlyCase(
      `<failure message="f1"/><error message="e1"/><failure message="f2"/><error message="e2"/>`,
    );
    expect(testCase.status).toBe("error");
    expect(testCase.attempts.map((a) => [a.status, a.kind, a.message])).toEqual([
      ["error", "primary", "e1"],
      ["failed", "extra", "f1"],
      ["failed", "extra", "f2"],
      ["error", "extra", "e2"],
    ]);
  });
});

describe("retries", () => {
  it("reads flakyFailure and flakyError as flaky attempts on a passing case", () => {
    const testCase = onlyCase(
      `<flakyFailure message="m1" type="T1" time="0.5"><stackTrace>ignored</stackTrace><system-out>o1</system-out><system-err>e1</system-err>trace1</flakyFailure>
       <flakyError message="m2"/>`,
    );
    expect(testCase.status).toBe("passed");
    expect(testCase.attempts).toEqual([
      {
        status: "failed",
        kind: "flaky",
        message: "m1",
        type: "T1",
        stack: "trace1",
        systemOut: "o1",
        systemErr: "e1",
        durationMs: 500,
      },
      { status: "error", kind: "flaky", message: "m2" },
      { status: "passed", kind: "primary" },
    ]);
    expect(testCase.attempts.at(-1)?.status).toBe(testCase.status);
  });

  it("reads rerunFailure and rerunError after a failing primary", () => {
    const testCase = onlyCase(
      `<failure message="first"/><rerunFailure message="second"/><rerunError message="third"/>`,
    );
    expect(testCase.status).toBe("failed");
    expect(testCase.attempts.map((a) => [a.status, a.kind, a.message])).toEqual([
      ["failed", "primary", "first"],
      ["failed", "rerun", "second"],
      ["error", "rerun", "third"],
    ]);
  });
});

describe("loose cases and winner output", () => {
  it("keeps <testcase> directly under <testsuites> in a synthetic suite", () => {
    const report = parse(
      `<testsuites name="root"><testsuite name="a"><testcase name="in-suite"/></testsuite><testcase name="loose" time="1"/></testsuites>`,
    );
    expect(report.suites.map((s) => s.name)).toEqual(["a", "root"]);
    expect(flattenCases(report).map((c) => c.name)).toEqual(["in-suite", "loose"]);
    const unnamed = parse(`<testsuites><testcase name="x"/></testsuites>`);
    expect(unnamed.suites[0]?.name).toBe("");
  });

  it("keeps system-out and system-err nested inside the failure element", () => {
    const testCase = onlyCase(
      `<failure message="m"><system-out>o</system-out><system-err>e</system-err>trace</failure>`,
    );
    expect(testCase.attempts[0]).toMatchObject({ systemOut: "o", systemErr: "e", stack: "trace" });
  });
});

describe("system streams and properties", () => {
  it("keeps ANSI raw in text and CDATA, and concatenates repeats", () => {
    const testCase = onlyCase(
      `<system-out>\u001b[31mred\u001b[0m </system-out><system-out><![CDATA[more]]></system-out><system-err><![CDATA[\u001b[90mgrey]]></system-err>`,
    );
    expect(testCase.systemOut).toBe("\u001b[31mred\u001b[0m more");
    expect(testCase.systemErr).toBe("\u001b[90mgrey");
  });

  it("omits empty streams", () => {
    const testCase = onlyCase(`<system-out><![CDATA[]]></system-out><system-err>  </system-err>`);
    expect(testCase).not.toHaveProperty("systemOut");
    expect(testCase).not.toHaveProperty("systemErr");
  });

  it("reads properties at report, suite and case level", () => {
    const report = parse(
      `<testsuites><properties><property name="ci" value="gh"/></properties>
         <testsuite name="s"><properties><property name="jdk" value="17"/><property name="note">multi
line</property></properties>
           <testcase name="t"><properties><property name="owner" value="a &amp; b"/></properties></testcase>
         </testsuite></testsuites>`,
    );
    expect(report.properties).toEqual({ ci: "gh" });
    expect(report.suites[0]?.properties).toEqual({ jdk: "17", note: "multi\nline" });
    expect(flattenCases(report)[0]?.properties).toEqual({ owner: "a & b" });
  });

  it("stores a __proto__ property as plain data without touching prototypes", () => {
    const report = parse(
      suiteOf(
        `<properties><property name="__proto__" value="x"/><property name="polluted" value="1"/></properties>`,
      ),
    );
    const properties = report.suites[0]?.properties ?? {};
    expect(Object.keys(properties)).toEqual(["__proto__", "polluted"]);
    expect(Object.getPrototypeOf(properties)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.keys(Object.prototype)).toEqual([]);
    expect(Object.getPrototypeOf(Object.prototype)).toBeNull();
    expect(Object.getOwnPropertyDescriptor(properties, "__proto__")?.value).toBe("x");
  });

  it("rejects a <__proto__> element name instead of polluting", () => {
    expect(errorOf(() => parseJunit(`<testsuite name="s"><__proto__/></testsuite>`)).code).toBe(
      "invalid-xml",
    );
  });

  it("does not choke on a __proto__ attribute", () => {
    expect(parse(`<testsuite __proto__="x" name="s"/>`).suites[0]?.name).toBe("s");
  });
});

describe("names and times", () => {
  it.each([
    ["0.355", 355],
    ["6.2620640000000005", 6262],
    ["1,234.5", 1_234_500],
    ["1,234", 1_234_000],
    ["0,355", 355],
    ["12,5", 12_500],
    ["1,23,456", undefined],
    ["1e308", undefined],
    ["1e300", undefined],
    ["1e15", undefined],
    ["0", 0],
    [" 2 ", 2000],
    [undefined, undefined],
    ["abc", undefined],
    ["-1", undefined],
    ["", undefined],
    ["Infinity", undefined],
  ])("time %j gives durationMs %j", (time, expected) => {
    const attr = time === undefined ? "" : ` time="${time}"`;
    const [testCase] = flattenCases(parse(suiteOf(`<testcase name="t"${attr}/>`)));
    expect(testCase?.durationMs).toBe(expected);
  });

  it("defaults a missing name to empty and leaves classname and file unset", () => {
    const [testCase] = flattenCases(parse(suiteOf("<testcase/>")));
    expect(testCase).toEqual({
      name: "",
      status: "passed",
      attempts: [{ status: "passed", kind: "primary" }],
    });
  });

  it("ignores invalid totals", () => {
    expect(
      parse(`<testsuites tests="x" failures="-2" errors="1.5" skipped=""/>`).totals,
    ).toBeUndefined();
  });
});

describe("entities", () => {
  it.each([
    ["REST API Contract &amp; Payload", "REST API Contract & Payload"],
    ["&lt;a href=&quot;x&quot;&gt;it&apos;s&lt;/a&gt;", `<a href="x">it's</a>`],
    ["&amp;lt;", "&lt;"],
    ["&#65;&#x42;&#x1F600;", "AB\u{1F600}"],
    ["&#0;", "&#0;"],
    ["&#x110000;", "&#x110000;"],
    ["&#xD800;", "&#xD800;"],
    ["&#99999999999999999999;", "&#99999999999999999999;"],
    ["&nbsp; &unknown; &amp#27;[0m &amp", "&nbsp; &unknown; &amp#27;[0m &amp"],
  ])("decodeXmlEntities(%j) is %j", (input, expected) => {
    expect(decodeXmlEntities(input)).toBe(expected);
  });

  it("decodes attribute values and text, but not CDATA", () => {
    const testCase = onlyCase(
      `<failure message="a &amp; b">x &lt; y</failure><system-out><![CDATA[1 &amp; 2 &#65;]]></system-out>`,
    );
    expect(testCase.failure).toEqual({ message: "a & b", stack: "x < y" });
    expect(testCase.systemOut).toBe("1 &amp; 2 &#65;");
  });

  it("decodes names such as the Playwright REST API suite title", () => {
    const [testCase] = flattenCases(
      parse(suiteOf(`<testcase name="REST API Contract &amp; Payload Verification @api"/>`)),
    );
    expect(testCase?.name).toBe("REST API Contract & Payload Verification @api");
  });

  it("decodes only once", () => {
    expect(onlyCase(`<system-out>&amp;lt;</system-out>`).systemOut).toBe("&lt;");
  });
});

describe("errors", () => {
  it("rejects empty and whitespace-only input", () => {
    expect(errorOf(() => parseJunit("")).code).toBe("empty");
    expect(errorOf(() => parseJunit(" \n\t ")).code).toBe("empty");
  });

  it("rejects malformed XML", () => {
    expect(errorOf(() => parseJunit("<testsuite><testcase></testsuite>")).code).toBe("invalid-xml");
    expect(errorOf(() => parseJunit("not xml at all")).code).toBe("invalid-xml");
    expect(errorOf(() => parseJunit(`<?xml version="1.0"?>`)).code).toBe("invalid-xml");
  });

  it("rejects other roots", () => {
    expect(errorOf(() => parseJunit("<html><body/></html>")).code).toBe("not-junit");
    expect(errorOf(() => parseJunit("<testsuiteX/>")).message).toContain("testsuiteX");
  });

  it("puts the file name in the message when given", () => {
    const error = errorOf(() => parseJunit("", { fileName: "run1/report.xml" }));
    expect(error.message).toBe("run1/report.xml: report is empty");
    expect(error.name).toBe("JunitParseError");
    expect(errorOf(() => parseJunit("")).message).toBe("report is empty");
  });

  it("rejects input over maxBytes, counting UTF-8 bytes", () => {
    const xml = `<testsuite name="s"/>`;
    expect(parse(xml, { maxBytes: xml.length }).suites).toHaveLength(1);
    expect(errorOf(() => parseJunit(xml, { maxBytes: xml.length - 1 })).code).toBe("too-large");
    const wide = `<testsuite name="€€€"/>`;
    expect(errorOf(() => parseJunit(wide, { maxBytes: wide.length + 3 })).code).toBe("too-large");
    expect(parse(wide, { maxBytes: wide.length + 6 }).suites).toHaveLength(1);
    const mixed = `<testsuite name="é😀"/>`; // 2-byte and 4-byte characters
    expect(parse(mixed, { maxBytes: mixed.length + 3 }).suites).toHaveLength(1);
    expect(errorOf(() => parseJunit(mixed, { maxBytes: mixed.length + 2 })).code).toBe("too-large");
  });

  it("rejects a DOCTYPE with an external entity", () => {
    const xml = `<?xml version="1.0"?><!DOCTYPE r [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>
      <testsuite name="&xxe;"><testcase name="t"/></testsuite>`;
    expect(errorOf(() => parseJunit(xml)).code).toBe("invalid-xml");
  });

  it("rejects a billion-laughs document quickly", () => {
    const entities = Array.from(
      { length: 9 },
      (_, i) => `<!ENTITY l${i + 1} "${`&l${i};`.repeat(10)}">`,
    ).join("");
    const xml = `<!DOCTYPE lolz [<!ENTITY l0 "lol">${entities}]><testsuite name="&l9;"/>`;
    const start = performance.now();
    expect(errorOf(() => parseJunit(xml)).code).toBe("invalid-xml");
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it.each([
    ["unclosed CDATA", "<![CDATA[".repeat(100_000)],
    ["unclosed comment", "<!--".repeat(100_000)],
  ])("rejects %s in linear time", (_name, junk) => {
    const start = performance.now();
    expect(errorOf(() => parseJunit(`<testsuite name="s">${junk}</testsuite>`)).code).toBe(
      "invalid-xml",
    );
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it.each(["<! DOCTYPE x>", "<!\nDOCTYPE x>", "<!doctype x>"])("rejects %j", (declaration) => {
    expect(errorOf(() => parseJunit(`${declaration}<testsuite name="s"/>`)).code).toBe(
      "invalid-xml",
    );
  });

  it("rejects a bare ENTITY declaration", () => {
    expect(errorOf(() => parseJunit(`<testsuite name="s"><!ENTITY a "b"/></testsuite>`)).code).toBe(
      "invalid-xml",
    );
  });

  it("allows DOCTYPE text inside CDATA and comments", () => {
    const testCase = onlyCase(
      `<system-out><![CDATA[<!DOCTYPE html><!ENTITY x "y">]]></system-out><!-- <!DOCTYPE x> -->`,
    );
    expect(testCase.systemOut).toBe(`<!DOCTYPE html><!ENTITY x "y">`);
  });

  it("rejects absurd nesting through the parser depth limit instead of crashing", () => {
    const depth = 50_000;
    const xml = `${'<testsuite name="s">'.repeat(depth)}${"</testsuite>".repeat(depth)}`;
    expect(errorOf(() => parseJunit(xml)).code).toBe("invalid-xml");
  });
});
