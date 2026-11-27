import { describe, expect, it } from "vitest";
import {
  type AdaptedReport,
  type AdaptedSuite,
  IdentifiedCaseSchema,
  identifyReport,
  type NormalizedCase,
  type Producer,
  testIdentity,
  UNNAMED,
} from "../src/index";

const kase = (name: string, extra: Partial<NormalizedCase> = {}): NormalizedCase => ({
  name,
  status: "passed",
  attempts: [{ status: "passed", kind: "primary" }],
  passedOnRetry: false,
  retryCount: 0,
  ...extra,
});

const suiteOf = (name: string, extra: Partial<AdaptedSuite> = {}): AdaptedSuite => ({
  name,
  properties: {},
  cases: [],
  suites: [],
  ...extra,
});

const identify = (
  producer: Producer,
  c: NormalizedCase,
  suite: AdaptedSuite = suiteOf("suite"),
  suitePath: string[] = [suite.name],
) => testIdentity(c, { producer, suite, suitePath });

describe("surefire / gradle / unknown", () => {
  it("is producer:classname::name", () => {
    const id = identify("surefire", kase("testA", { classname: "com.acme.FooTest" }));
    expect(id).toEqual({
      id: "surefire:com.acme.FooTest::testA",
      suite: "com.acme.FooTest",
      name: "testA",
    });
  });

  it("collapses whitespace but stays case-sensitive", () => {
    const a = identify("gradle", kase("  test   A\n", { classname: "Foo" }));
    expect(a.id).toBe("gradle:Foo::test A");
    expect(identify("gradle", kase("test a", { classname: "Foo" })).id).not.toBe(a.id);
  });

  it("includes the producer so the same names never merge across producers", () => {
    const c = kase("t", { classname: "C" });
    expect(identify("gradle", c).id).not.toBe(identify("unknown", c).id);
  });

  it("falls back to the suite path without a classname, and to (unnamed) without a name", () => {
    const suite = suiteOf("inner");
    const id = identify("unknown", kase(""), suite, ["outer", "inner"]);
    expect(id.id).toBe(`unknown:outer/inner::${UNNAMED}`);
    expect(id.name).toBe(UNNAMED);
  });

  it("uses the case file, then the suite file, as file", () => {
    expect(identify("surefire", kase("t", { file: "a\\B.java" })).file).toBe("a/B.java");
    expect(identify("surefire", kase("t"), suiteOf("s", { file: "x.java" })).file).toBe("x.java");
    expect(identify("surefire", kase("t")).file).toBeUndefined();
  });

  it.each([
    ["add[1]", "add"],
    ["add(String)[2]", "add"],
    ["add(int, int)[3] 1, 2", "add"],
    ["add [1] a, b", "add"],
    [
      "testClassicClose [1] Type=Raft-Isolated, Listener=ListenerName(EXTERNAL)",
      "testClassicClose",
    ],
    ["add[a, b]", "add"],
    ["add[List[int]]", "add"],
    ["test(boolean).hasConsumerRack = false", "test"],
    ["test(String).groupProtocol=consumer", "test"],
  ])("derives family %j -> %j", (name, family) => {
    const id = identify("gradle", kase(name, { classname: "K" }));
    expect(id.family).toBe(`gradle:K::${family}`);
    expect(id.id).toBe(`gradle:K::${name.replace(/\s+/g, " ")}`);
  });

  it.each([
    "testPlain",
    "test()",
    "test(TestInfo)",
    "[important] display name",
    "should work for [1] case",
    "works [a]",
  ])("has no family for %j", (name) => {
    expect(identify("gradle", kase(name, { classname: "K" })).family).toBeUndefined();
  });

  it("gives indexed variants separate ids and one family", () => {
    const one = identify("surefire", kase("add[1]", { classname: "K" }));
    const two = identify("surefire", kase("add[2]", { classname: "K" }));
    expect(one.id).not.toBe(two.id);
    expect(one.family).toBe(two.family);
  });

  it("keeps same-named methods of two classes apart in family too", () => {
    const a = identify("surefire", kase("add[1]", { classname: "A" }));
    const b = identify("surefire", kase("add[1]", { classname: "B" }));
    expect(a.family).not.toBe(b.family);
  });

  it("gives Surefire + Cucumber rows the runner class and a family without the row", () => {
    const suite = suiteOf("com.acme.CukesRunner");
    const row = identify("surefire", kase("Example #1.2", { classname: "Examples" }), suite);
    expect(row.id).toBe("surefire:com.acme.CukesRunner/Examples::Example #1.2");
    expect(row.family).toBe("surefire:com.acme.CukesRunner/Examples::Example");
    expect(row.suite).toBe("Examples");
    const other = identify(
      "surefire",
      kase("Example #1.2", { classname: "Examples" }),
      suiteOf("R2"),
    );
    expect(other.id).not.toBe(row.id);
  });
});

describe("vitest reports (producer unknown)", () => {
  it("is unknown:file::describe > test and ignores the CI machine name", () => {
    const c = kase("Foo > does a thing", { classname: "packages/core/test/foo.test.ts" });
    const a = identify(
      "unknown",
      c,
      suiteOf("packages/core/test/foo.test.ts", { hostname: "runner-1" }),
    );
    const b = identify(
      "unknown",
      c,
      suiteOf("packages/core/test/foo.test.ts", { hostname: "runner-2" }),
    );
    expect(a.id).toBe("unknown:packages/core/test/foo.test.ts::Foo > does a thing");
    expect(a.id).toBe(b.id);
    expect(a.family).toBeUndefined();
  });
});

describe("jest-junit", () => {
  const suite = suiteOf("components\\__tests__\\feedbackItem.test.tsx");

  it("uses the suite name (file) plus classname and name", () => {
    const id = identify(
      "jest-junit",
      kase("renders  fine", { classname: "Feedback Item›Group   items" }),
      suite,
    );
    expect(id).toEqual({
      id: "jest-junit:components/__tests__/feedbackItem.test.tsx::Feedback Item › Group items › renders fine",
      suite: "components/__tests__/feedbackItem.test.tsx",
      name: "Feedback Item › Group items › renders fine",
      file: "components/__tests__/feedbackItem.test.tsx",
    });
  });

  it("works without a describe block and strips ./", () => {
    const id = identify("jest-junit", kase("top level"), suiteOf("./a/b.test.ts"));
    expect(id.id).toBe("jest-junit:a/b.test.ts::top level");
  });

  it("gives the same id for different describe/title splits of one title path", () => {
    const a = identify("jest-junit", kase("c", { classname: "A › B" }), suite);
    const b = identify("jest-junit", kase("B › c", { classname: "A" }), suite);
    expect(a.id).toBe(b.id);
  });

  it("does not repeat the describe path under jest-junit's default templates", () => {
    const dflt = identify(
      "jest-junit",
      kase("Feedback Item Group renders", { classname: "Feedback Item Group" }),
      suite,
    );
    expect(dflt.id).toBe(
      "jest-junit:components/__tests__/feedbackItem.test.tsx::Feedback Item Group renders",
    );
    const same = identify("jest-junit", kase("Top", { classname: "Top" }), suite);
    expect(same.name).toBe("Top");
    // a title that only starts with the same letters is still joined
    const other = identify(
      "jest-junit",
      kase("Feedback Itemx", { classname: "Feedback Item" }),
      suite,
    );
    expect(other.name).toBe("Feedback Item › Feedback Itemx");
  });

  it("has no family", () => {
    expect(identify("jest-junit", kase("works [1]"), suite).family).toBeUndefined();
  });
});

describe("pytest", () => {
  const classname = "tests.core.test_macros";

  it("uses the dotted classname and the name", () => {
    expect(identify("pytest", kase("test_x", { classname })).id).toBe(
      "pytest:tests.core.test_macros::test_x",
    );
  });

  it("reduces parametrize ids to a family, even with brackets inside", () => {
    const a = identify("pytest", kase("test_x[param-1]", { classname }));
    expect(a.family).toBe("pytest:tests.core.test_macros::test_x");
    const nested = identify(
      "pytest",
      kase("test_m[SELECT @EACH([x, y], c -> t.c)-args76]", { classname }),
    );
    expect(nested.family).toBe("pytest:tests.core.test_macros::test_m");
    expect(identify("pytest", kase("test_x[param-2]", { classname })).id).not.toBe(a.id);
  });

  it("has no family for a name that does not end in ]", () => {
    expect(identify("pytest", kase("test_x[a] b", { classname })).family).toBeUndefined();
    expect(identify("pytest", kase("[x]", { classname })).family).toBeUndefined();
  });

  it("keeps module-level skips (classname empty) stable", () => {
    const id = identify("pytest", kase("tests.core.test_db2", { classname: "" }));
    expect(id.id).toBe("pytest:::tests.core.test_db2");
    expect(id.suite).toBe("");
  });

  it("keeps the xunit1 file attribute", () => {
    expect(identify("pytest", kase("t", { classname, file: "tests\\a.py" })).file).toBe(
      "tests/a.py",
    );
  });
});

describe("playwright", () => {
  const chromium = suiteOf("ui\\login.spec.ts", { hostname: "chromium" });
  const title = "Auth @smoke ›  logs in";

  it("puts the project in the id and the family without it", () => {
    const id = identify("playwright", kase(title, { classname: "ui\\login.spec.ts" }), chromium);
    expect(id).toEqual({
      id: "playwright:ui/login.spec.ts::chromium › Auth @smoke › logs in",
      family: "playwright:ui/login.spec.ts::Auth @smoke › logs in",
      suite: "ui/login.spec.ts",
      name: "chromium › Auth @smoke › logs in",
      file: "ui/login.spec.ts",
    });
  });

  it("makes chromium and firefox different tests of one family", () => {
    const firefox = suiteOf("ui\\login.spec.ts", { hostname: "firefox" });
    const a = identify("playwright", kase(title, { classname: "ui\\login.spec.ts" }), chromium);
    const b = identify("playwright", kase(title, { classname: "ui\\login.spec.ts" }), firefox);
    expect(a.id).not.toBe(b.id);
    expect(a.family).toBe(b.family);
  });

  it("works without a project (no family) and falls back to the suite name", () => {
    const id = identify("playwright", kase("t"), suiteOf("a.spec.ts"));
    expect(id.id).toBe("playwright:a.spec.ts::t");
    expect(id.family).toBeUndefined();
  });
});

describe("cucumber", () => {
  const login = (name: string) => identify("cucumber", kase(name, { classname: "Login" }));

  it("uses feature and scenario", () => {
    expect(login("Successful logout")).toEqual({
      id: "cucumber:Login::Successful logout",
      suite: "Login",
      name: "Successful logout",
    });
  });

  it("strips a leading [TC-nnn] tag from the id but keeps it in the display name", () => {
    const tagged = login("[TC-104] Successful logout");
    expect(tagged.id).toBe(login("Successful logout").id);
    expect(tagged.name).toBe("[TC-104] Successful logout");
  });

  it("strips the tag in front of the feature name too", () => {
    const c = kase("s", { classname: "[PROJ-9] Login" });
    expect(identify("cucumber", c).id).toBe("cucumber:Login::s");
  });

  it("only strips a leading key-number tag followed by a space", () => {
    for (const name of ["Logout [TC-1]", "[tc-1] x", "[1] x", "[TC-1]x", "[TC-] x", "A [TC-1] x"]) {
      expect(login(name).id).toBe(`cucumber:Login::${name}`);
    }
  });

  it("keeps outline rows apart and gives them one family without the tag", () => {
    const plain = login("Rejected when <reason> - #1.1: Rejected when the password is wrong");
    const tagged = login(
      "[TC-102] Rejected when <reason> - #1.1: [TC-102] Rejected when the password is wrong",
    );
    const second = login(
      "[TC-102] Rejected when <reason> - #1.2: [TC-102] Rejected when the user is unknown",
    );
    expect(tagged.id).toBe(plain.id);
    expect(tagged.family).toBe("cucumber:Login::Rejected when <reason>");
    expect(second.family).toBe(tagged.family);
    expect(second.id).not.toBe(tagged.id);
  });

  it("handles the pickle-less row form", () => {
    expect(login("Outline - Examples - #1.1").family).toBe("cucumber:Login::Outline - Examples");
  });

  it("does not make a family out of a bare row marker", () => {
    expect(login("- #1.1").family).toBeUndefined();
  });

  it("merges scenarios that differ only by tag (known limit, told apart in-report by #2)", () => {
    expect(login("[TC-1] Same").id).toBe(login("[TC-2] Same").id);
  });
});

describe("identifyReport", () => {
  const report = (suites: AdaptedSuite[], producer?: Producer): AdaptedReport => ({
    format: "junit",
    suites,
    properties: {},
    ...(producer ? { producer } : {}),
  });

  it("numbers repeats in document order and keeps the first plain", () => {
    const suite = suiteOf("f.test.ts", {
      cases: [kase("a"), kase("b"), kase("a"), kase("a")],
    });
    const ids = identifyReport(report([suite]), "jest-junit").map((c) => c.identity.id);
    expect(ids).toEqual([
      "jest-junit:f.test.ts::a",
      "jest-junit:f.test.ts::b",
      "jest-junit:f.test.ts::a#2",
      "jest-junit:f.test.ts::a#3",
    ]);
  });

  it("never reuses an id, even when a real name looks like an index", () => {
    const suite = suiteOf("f", {
      cases: [kase("a"), kase("a"), kase("a#2")],
    });
    const ids = identifyReport(report([suite]), "jest-junit").map((c) => c.identity.id);
    expect(new Set(ids).size).toBe(3);
    expect(ids.slice(0, 2)).toEqual(["jest-junit:f::a", "jest-junit:f::a#2"]);
  });

  it("walks nested suites depth-first and passes the suite path", () => {
    const inner = suiteOf("inner", { cases: [kase("t")] });
    const outer = suiteOf("outer", { cases: [kase("u")], suites: [inner] });
    const out = identifyReport(report([outer]), "unknown");
    expect(out.map((c) => c.identity.id)).toEqual(["unknown:outer::u", "unknown:outer/inner::t"]);
  });

  it("takes the producer from the report, else unknown, and results satisfy the schema", () => {
    const suite = suiteOf("s", { cases: [kase("t", { classname: "C" })] });
    const [fromReport] = identifyReport(report([suite], "gradle"));
    expect(fromReport?.identity.producer).toBe("gradle");
    const [fallback] = identifyReport(report([suite]));
    expect(fallback?.identity.id).toBe("unknown:C::t");
    expect(IdentifiedCaseSchema.safeParse(fromReport).success).toBe(true);
  });

  it("is deterministic and does not touch the input", () => {
    const suite = suiteOf("s", { cases: [kase("t")] });
    const input = report([suite], "unknown");
    const before = JSON.stringify(input);
    expect(identifyReport(input)).toEqual(identifyReport(input));
    expect(JSON.stringify(input)).toBe(before);
  });
});
