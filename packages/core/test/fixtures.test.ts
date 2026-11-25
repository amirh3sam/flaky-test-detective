import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { XMLValidator } from "fast-xml-parser";
import { describe, expect, it } from "vitest";

const FIXTURES = join(import.meta.dirname, "..", "fixtures");

function xmlFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return xmlFiles(path);
    return path.endsWith(".xml") ? [path] : [];
  });
}

const files = xmlFiles(FIXTURES);
const read = (path: string) => readFileSync(path, "utf8");
const pathParts = (path: string) => relative(FIXTURES, path).split(sep);
const count = (text: string, pattern: RegExp) => (text.match(pattern) ?? []).length;

// Owner's names and email, and GitHub token prefixes (any case).
const PERSONAL_NAMES_AND_TOKENS = /amirh|hesam|@gmail\.com|ghp_|github_pat_/i;
// Home folders other than the neutral ones the cleaner writes (C:\Users\user, CI's /home/runner).
// Case-sensitive, so API routes such as /users/2 don't match.
const PERSONAL_HOME_PATHS = /[\\/]Users[\\/](?!user[\\/])|\/home\/(?!runner\/)/;
const hasPersonalData = (text: string) =>
  PERSONAL_NAMES_AND_TOKENS.test(text) || PERSONAL_HOME_PATHS.test(text);

describe("fixtures", () => {
  it("has the expected sets", () => {
    const sets = new Set(files.map((f) => pathParts(f).slice(0, 2).join("/")));
    expect([...sets].sort()).toEqual([
      "gradle/kafka-flaky-jdk17",
      "gradle/kafka-flaky-jdk25",
      "playwright/template-no-retries",
      "playwright/template-retries",
      "surefire/bdd-cucumber",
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
    ["C:\\Users\\user\\project", false],
    ["/home/runner/work/kafka", false],
    ["GET /users/2 returns status 200", false],
  ])("privacy check flags %j: %s", (text, expected) => {
    expect(hasPersonalData(text)).toBe(expected);
  });

  it("keeps every test case and failure from the original reports", () => {
    const all = files.map(read).join("\n");
    expect(count(all, /<testcase\b/g)).toBe(615);
    expect(count(all, /<(failure|error)\b/g)).toBe(38);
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
