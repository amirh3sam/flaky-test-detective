import { describe, expect, it } from "vitest";
import {
  adaptReport,
  type IdentifiedCase,
  identifyReport,
  parseJunit,
  testIdentity,
} from "../src/index";
import { FIXTURES, pathParts, read, xmlFiles } from "./helpers";

const files = xmlFiles(FIXTURES).map((path) => {
  const parts = pathParts(path);
  const adapted = adaptReport(parseJunit(read(path), { fileName: parts.join("/") }));
  return {
    name: parts.join("/"),
    set: parts.slice(0, 2).join("/"),
    run: parts[2]?.replace(/\.xml$/, "") ?? "",
    adapted,
    cases: identifyReport(adapted),
  };
});

const inSet = (set: string) => files.filter((f) => f.set === set);
const idsOf = (cases: IdentifiedCase[]) => cases.map((c) => c.identity.id);
const runs = (set: string) => [...new Set(inSet(set).map((f) => f.run))];
const idsOfRun = (set: string, run: string) =>
  new Set(
    inSet(set)
      .filter((f) => f.run === run)
      .flatMap((f) => idsOf(f.cases)),
  );
const union = (set: string) => new Set(inSet(set).flatMap((f) => idsOf(f.cases)));

// Distinct ids per set across all runs and files. Jest includes the "#2" ids of repeated titles.
const DISTINCT: Record<string, number> = {
  "cucumber/cucumber-java-framework": 8,
  "gradle/kafka-flaky-jdk17": 18,
  "gradle/kafka-flaky-jdk25": 18,
  "jest-junit/vsts-retrospectives": 2727,
  "playwright/template-no-retries": 8,
  "playwright/template-retries": 8,
  "pytest/dbt-databricks-sql-endpoint": 239,
  "pytest/sqlmesh-windows": 2934,
  "surefire/bdd-cucumber": 4,
  "surefire/bdd-cucumber-no-reruns": 6,
  "surefire/bdd-cucumber-reruns": 6,
  "surefire/myframework-reruns": 11,
  "vitest-playwright/ftd-ci": 1394,
};

describe("identity on real fixtures", () => {
  it("covers every fixture set", () => {
    expect([...new Set(files.map((f) => f.set))].sort()).toEqual(Object.keys(DISTINCT).sort());
  });

  it.each(Object.entries(DISTINCT))("%s has %i distinct ids", (set, count) => {
    expect(union(set).size).toBe(count);
  });

  it("gives every case in every file a unique, non-empty id with its producer prefix", () => {
    for (const f of files) {
      const ids = idsOf(f.cases);
      expect(new Set(ids).size, f.name).toBe(ids.length);
      for (const c of f.cases) {
        expect(c.identity.id.startsWith(`${c.identity.producer}:`), f.name).toBe(true);
        expect(c.identity.name.length).toBeGreaterThan(0);
      }
    }
  });

  it("repeats a raw id inside one file only for jest-junit titles", () => {
    const repeats = (set: string) =>
      inSet(set).map((f) => {
        const raw = f.adapted.suites.flatMap((s) => s.cases).length;
        const distinct = new Set(
          f.adapted.suites.flatMap((s) =>
            s.cases.map(
              (c) =>
                testIdentity(c, {
                  producer: f.adapted.producer ?? "unknown",
                  suite: s,
                  suitePath: [s.name],
                }).id,
            ),
          ),
        ).size;
        return raw - distinct;
      });
    for (const set of Object.keys(DISTINCT)) {
      const total = repeats(set).reduce((a, b) => a + b, 0);
      if (set.startsWith("jest-junit")) expect(repeats(set)).toEqual([6, 6, 6, 6, 6, 6]);
      else expect(total, set).toBe(0);
    }
  });

  it("keeps the jest #n indexes stable across the 6 runs", () => {
    const set = "jest-junit/vsts-retrospectives";
    const indexed = (run: string) =>
      [...idsOfRun(set, run)].filter((id) => /#\d+$/.test(id)).sort();
    const first = indexed(runs(set)[0] as string);
    expect(first).toHaveLength(6);
    for (const run of runs(set)) expect(indexed(run)).toEqual(first);
    expect(first.every((id) => id.endsWith("#2"))).toBe(true);
  });

  it("gives the same jest tests the same ids in all 6 runs", () => {
    const set = "jest-junit/vsts-retrospectives";
    const [first, ...rest] = runs(set);
    for (const run of rest) {
      expect(idsOfRun(set, run).size).toBeGreaterThan(2000);
      const a = idsOfRun(set, first as string);
      const b = idsOfRun(set, run);
      const common = [...a].filter((id) => b.has(id)).length;
      expect(common / a.size).toBeGreaterThan(0.95);
    }
  });

  it("keeps Kafka ConsumerBounceTest on the same ids and families in all 12 runs", () => {
    const set = "gradle/kafka-flaky-jdk17";
    const bounce = (run: string) =>
      inSet(set)
        .filter((f) => f.run === run && f.name.endsWith("ConsumerBounceTest.xml"))
        .flatMap((f) => f.cases);
    const [first, ...rest] = runs(set);
    expect(rest).toHaveLength(11);
    const reference = bounce(first as string);
    expect(reference.length).toBeGreaterThan(0);
    for (const run of rest) {
      expect(idsOf(bounce(run)).sort()).toEqual(idsOf(reference).sort());
    }
    for (const c of reference) {
      expect(c.identity.family).toBe(
        "gradle:org.apache.kafka.clients.consumer.ConsumerBounceTest::testClassicClose",
      );
      expect(c.identity.id).toMatch(/::testClassicClose \[1\] Type=Raft-Isolated, /);
    }
  });

  it("reduces Kafka parameterized names to families", () => {
    const families = new Set(
      [...inSet("gradle/kafka-flaky-jdk17"), ...inSet("gradle/kafka-flaky-jdk25")]
        .flatMap((f) => f.cases)
        .map((c) => c.identity.family)
        .filter(Boolean),
    );
    expect(families).toContain(
      "gradle:org.apache.kafka.clients.consumer.CooperativeStickyAssignorTest::testLargeAssignmentAndGroupWithNonEqualSubscription",
    );
    expect(families.size).toBe(7);
  });

  it("gives the 8 Cucumber scenarios one id each across all 23 runs, with and without [TC-nnn]", () => {
    const set = "cucumber/cucumber-java-framework";
    expect(runs(set)).toHaveLength(23);
    const reference = [...idsOfRun(set, runs(set)[0] as string)].sort();
    expect(reference).toHaveLength(8);
    for (const run of runs(set)) expect([...idsOfRun(set, run)].sort()).toEqual(reference);
    const tagged = files.filter(
      (f) => f.set === set && f.cases.some((c) => c.name.startsWith("[TC-")),
    );
    expect(tagged.length).toBe(11);
    expect(tagged.every((f) => f.cases.every((c) => c.identity.name.startsWith("[TC-")))).toBe(
      true,
    );
  });

  it("splits the Cucumber outline rows into two ids with one family", () => {
    const run = inSet("cucumber/cucumber-java-framework")[0]?.cases ?? [];
    const rows = run.filter((c) => c.identity.family);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.identity.id).not.toBe(rows[1]?.identity.id);
    expect(rows[0]?.identity.family).toBe("cucumber:Login::Login is rejected when <reason>");
    expect(rows[1]?.identity.family).toBe(rows[0]?.identity.family);
  });

  it("gives pytest dbt tests the same ids in all 10 runs", () => {
    const set = "pytest/dbt-databricks-sql-endpoint";
    expect(runs(set)).toHaveLength(10);
    const reference = [...idsOfRun(set, runs(set)[0] as string)].sort();
    expect(reference).toHaveLength(239);
    for (const run of runs(set)) expect([...idsOfRun(set, run)].sort()).toEqual(reference);
  });

  it("reduces pytest parametrize ids to families and keeps module-level skips", () => {
    const sqlmesh = inSet("pytest/sqlmesh-windows").flatMap((f) => f.cases);
    const withFamily = sqlmesh.filter((c) => c.identity.family);
    expect(withFamily.length).toBeGreaterThan(1000);
    for (const c of withFamily) {
      expect(c.identity.id.startsWith(`${c.identity.family}[`)).toBe(true);
    }
    expect(new Set(withFamily.map((c) => c.identity.family)).size).toBe(200);
    const module = sqlmesh.filter((c) => c.classname === "");
    expect(module.length).toBeGreaterThan(0);
    expect(module[0]?.identity.id).toMatch(/^pytest:::tests\./);
  });

  it("gives our own Vitest tests the same ids in all 5 runs, although the CI machine changes", () => {
    const set = "vitest-playwright/ftd-ci";
    const unit = (run: string) =>
      inSet(set)
        .filter((f) => f.run === run && f.name.endsWith("unit-junit.xml"))
        .flatMap((f) => f.cases);
    const hostnames = (run: string) =>
      new Set(
        inSet(set)
          .filter((f) => f.run === run && f.name.endsWith("unit-junit.xml"))
          .flatMap((f) => f.adapted.suites.map((s) => s.hostname)),
      );
    expect(runs(set)).toHaveLength(5);
    const all = runs(set);
    const [first, ...rest] = all;
    expect(new Set(all.flatMap((run) => [...hostnames(run)])).size).toBeGreaterThan(1);
    const reference = new Set(idsOf(unit(first as string)));
    for (const run of rest) {
      const ids = idsOf(unit(run));
      expect(
        ids.every((id) => id.startsWith("vitest:packages/") || id.startsWith("vitest:apps/")),
      ).toBe(true);
      expect(ids.some((id) => /runner-\d/.test(id))).toBe(false);
      // Later runs only added tests as the project grew, so the older run is a subset (never a rename).
      const newer = new Set(ids);
      const [older, newest] = [reference, newer].sort((x, y) => x.size - y.size);
      expect([...(older as Set<string>)].every((id) => (newest as Set<string>).has(id))).toBe(true);
    }
  });

  it("gives the Playwright planted flaky tests the same ids in all 12 runs", () => {
    const set = "playwright/template-retries";
    expect(runs(set)).toHaveLength(12);
    const planted = (run: string) =>
      [...idsOfRun(set, run)].filter((id) => id.includes("planted/flaky.spec.ts")).sort();
    const reference = planted(runs(set)[0] as string);
    expect(reference).toHaveLength(3);
    expect(reference[0]).toMatch(
      /^playwright:planted\/flaky\.spec\.ts::chromium › Planted flaky @planted › /,
    );
    for (const run of runs(set)) expect(planted(run)).toEqual(reference);
  });

  it("gives both Playwright sets the same ids as each other where tests match", () => {
    const a = union("playwright/template-retries");
    const b = union("playwright/template-no-retries");
    expect([...a].filter((id) => b.has(id)).length).toBeGreaterThanOrEqual(5);
  });

  it("gives the Surefire + Cucumber runner a runner-qualified row family and an unnamed case", () => {
    const cases = inSet("surefire/bdd-cucumber").flatMap((f) => f.cases);
    const rows = cases.filter((c) => c.identity.family);
    expect(rows.map((c) => c.identity.id)).toEqual([
      "surefire:com.amir.bdd.runners.CukesRunner/Examples::Example #1.1",
      "surefire:com.amir.bdd.runners.CukesRunner/Examples::Example #1.2",
    ]);
    expect(new Set(rows.map((c) => c.identity.family)).size).toBe(1);
    expect(idsOf(cases)).toContain("surefire:com.amir.bdd.runners.FailedTestRunner::(unnamed)");
  });
});

describe("identity snapshots", () => {
  const first = (set: string, match = "") =>
    inSet(set).find((f) => f.name.includes(match)) ?? files[0];
  const view = (cases: IdentifiedCase[]) =>
    cases.map((c) => ({ id: c.identity.id, family: c.identity.family, name: c.identity.name }));

  it.each([
    ["cucumber/cucumber-java-framework", "run01"],
    ["cucumber/cucumber-java-framework", "run13"],
    ["surefire/bdd-cucumber", "CukesRunner"],
    ["surefire/bdd-cucumber-reruns", "run01"],
    ["surefire/myframework-reruns", "run01/TEST-Planted"],
    ["playwright/template-retries", "run01"],
  ])("%s %s (all cases)", (set, match) => {
    expect(view(first(set, match)?.cases ?? [])).toMatchSnapshot();
  });

  it.each([
    "gradle/kafka-flaky-jdk17",
    "jest-junit/vsts-retrospectives",
    "pytest/dbt-databricks-sql-endpoint",
    "pytest/sqlmesh-windows",
  ])("%s (first 30 cases and every 40th family)", (set) => {
    const cases = first(set)?.cases ?? [];
    const sampled = [
      ...cases.slice(0, 30),
      ...cases.filter((c, i) => c.identity.family && i % 40 === 0),
    ];
    expect(view(sampled)).toMatchSnapshot();
  });
});
