import { XMLValidator } from "fast-xml-parser";
import { describe, expect, it } from "vitest";
import { FIXTURES, filesEndingWith, jsonFiles, pathParts, read, xmlFiles } from "./helpers";

const files = xmlFiles(FIXTURES);
const count = (text: string, pattern: RegExp) => (text.match(pattern) ?? []).length;

// Owner's names and email, and GitHub token prefixes (any case).
const PERSONAL_NAMES_AND_TOKENS = /amirh|hesam|@gmail\.com|ghp_|github_pat_/i;
// Home folders other than the neutral ones the cleaner writes (C:\Users\user, CI's /home/runner).
// Case-sensitive, so API routes such as /users/2 don't match.
const PERSONAL_HOME_PATHS = /[\\/]Users[\\/](?!user[\\/])|\/home\/(?!runner\/)/;
// Databricks and AWS key shapes, and any email address outside the reserved example domains.
const SECRET_KEYS = /dapi[0-9a-f]{20,}|AKIA[0-9A-Z]{16}/;
const EMAIL = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g;
const hasRealEmail = (text: string) =>
  [...text.matchAll(EMAIL)].some(([, domain]) => !/^(contoso|example)\.com$/i.test(domain ?? ""));
const hasPersonalData = (text: string) =>
  PERSONAL_NAMES_AND_TOKENS.test(text) ||
  PERSONAL_HOME_PATHS.test(text) ||
  SECRET_KEYS.test(text) ||
  hasRealEmail(text);

describe("fixtures", () => {
  it("has the expected sets", () => {
    const sets = new Set(files.map((f) => pathParts(f).slice(0, 2).join("/")));
    expect([...sets].sort()).toEqual([
      "cucumber/cucumber-java-framework",
      "gradle/kafka-flaky-jdk17",
      "gradle/kafka-flaky-jdk25",
      "jest-junit/vsts-retrospectives",
      "playwright/template-no-retries",
      "playwright/template-retries",
      "pytest/dbt-databricks-sql-endpoint",
      "pytest/sqlmesh-windows",
      "surefire/bdd-cucumber",
      "surefire/bdd-cucumber-no-reruns",
      "surefire/bdd-cucumber-reruns",
      "surefire/myframework-reruns",
      "vitest-playwright/ftd-ci",
    ]);
  });

  it.each(files.map((f) => [pathParts(f).join("/"), f]))("%s is well-formed XML", (_name, path) => {
    expect(XMLValidator.validate(read(path))).toBe(true);
  });

  it("contains no personal data", () => {
    const leaks = files.filter((f) => hasPersonalData(read(f)));
    expect(leaks).toEqual([]);
  });

  it.each([
    ["C:\\Users\\someone\\project", true],
    ["/Users/someone/project", true],
    ["/home/someone/project", true],
    ["token ghp_abc123", true],
    ["key dapi0123456789abcdef0123", true],
    ["key AKIAABCDEFGHIJKLMNOP", true],
    ["mail someone@company.org", true],
    ["mail jane@contoso.com", false],
    ["mail a@example.com", false],
    ["C:\\Users\\user\\project", false],
    ["/home/runner/work/kafka", false],
    ["GET /users/2 returns status 200", false],
  ])("privacy check flags %j: %s", (text, expected) => {
    expect(hasPersonalData(text)).toBe(expected);
  });

  it("has the expected JSON sets", () => {
    const sets = new Set(jsonFiles(FIXTURES).map((f) => pathParts(f).slice(0, 2).join("/")));
    expect([...sets].sort()).toEqual([
      "cucumber-json/cucumber-java-framework",
      "playwright-json/template-retries",
    ]);
  });

  // A JSON file escapes backslashes, so the checks also read the decoded strings.
  const decodedStrings = (value: unknown): string[] =>
    typeof value === "string"
      ? [value]
      : typeof value === "object" && value !== null
        ? Object.entries(value).flatMap(([key, v]) => [key, ...decodedStrings(v)])
        : [];
  const leaksInJson = (text: string) =>
    hasPersonalData(decodedStrings(JSON.parse(text)).join("\n"));

  it.each(jsonFiles(FIXTURES).map((f) => [pathParts(f).join("/"), f]))(
    "%s is valid JSON without personal data",
    (_name, path) => {
      expect(leaksInJson(read(path))).toBe(false);
    },
  );

  it("scans the JUnit copies stored as .xml.txt too", () => {
    const copies = filesEndingWith(FIXTURES, ".xml.txt");
    expect(copies.length).toBeGreaterThan(0);
    for (const path of copies) {
      expect(XMLValidator.validate(read(path))).toBe(true);
      expect(hasPersonalData(read(path))).toBe(false);
    }
  });

  it("flags a personal path inside a JSON string, where backslashes are escaped", () => {
    const personal = JSON.stringify({ stack: String.raw`at C:\Users\someone\proj\a.ts:1` });
    const neutral = JSON.stringify({ stack: String.raw`at C:\Users\user\pw-template\a.ts:1` });
    expect(leaksInJson(personal)).toBe(true);
    expect(leaksInJson(neutral)).toBe(false);
  });

  it("keeps every test case and failure from the original reports", () => {
    const all = files.map(read).join("\n");
    expect(count(all, /<testcase\b/g)).toBe(44189);
    expect(count(all, /<(failure|error)\b/g)).toBe(132);
  });

  it("keeps the Kafka Gradle retry flakes where the README says", () => {
    const flaky = files.filter(
      (f) => f.includes("ConsumerBounceTest") && count(read(f), /<failure\b/g) > 0,
    );
    const runs = flaky.map((f) => pathParts(f).slice(1, 3).join("/")).sort();
    expect(runs).toEqual([
      "kafka-flaky-jdk17/run02-45626333917",
      "kafka-flaky-jdk17/run12-45254867448",
      "kafka-flaky-jdk25/run07-45494264708",
    ]);
  });
});
