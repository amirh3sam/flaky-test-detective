/**
 * Deterministic synthetic CI history for the performance checks (NFR: 30 runs x 2,000 tests).
 * Generated on demand, never committed as fixtures. Same inputs give the same bytes.
 * The XML is shaped like a Surefire report (testsuite per class, testcase with classname, failure with a stack).
 */

export interface PerfRunFile {
  name: string;
  xml: string;
}

export interface PerfOptions {
  runs?: number;
  testsPerRun?: number;
  /** Shifts every run's start by this many days, so a second set holds runs the first does not. */
  dayOffset?: number;
}

/** Small seeded generator (mulberry32), so no `Math.random` and no flaky data. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const AREAS = [
  "auth",
  "billing",
  "catalog",
  "checkout",
  "inventory",
  "notifications",
  "orders",
  "payments",
  "search",
  "shipping",
];
const KINDS = ["Service", "Repository", "Controller", "Validator", "Mapper", "Client"];
const VERBS = [
  "returns",
  "rejects",
  "creates",
  "updates",
  "removes",
  "retries",
  "caches",
  "parses",
];
const THINGS = ["empty input", "a duplicate", "an expired token", "unicode names", "a large batch"];

const MESSAGES: ((n: number) => { message: string; stack: string })[] = [
  (n) => ({
    message: `expected: <200> but was: <${500 + (n % 4)}>`,
    stack: "org.opentest4j.AssertionFailedError: expected: <200> but was: <503>",
  }),
  (n) => ({
    message: `Connection refused: localhost:${5000 + (n % 90)}`,
    stack: "java.net.ConnectException: Connection refused: localhost:5432",
  }),
  (n) => ({
    message: `Timed out after ${1000 + (n % 9) * 1000} ms waiting for element #order-${n}`,
    stack: "org.openqa.selenium.TimeoutException: Timed out after 5000 ms",
  }),
  (n) => ({
    message: `NullPointerException: Cannot invoke "String.length()" because "name" is null (id ${n})`,
    stack: 'java.lang.NullPointerException: Cannot invoke "String.length()"',
  }),
  (n) => ({
    message: `expected [${n % 7}] to equal [${(n % 7) + 1}]`,
    stack: "org.junit.ComparisonFailure: expected [3] to equal [4]",
  }),
];

interface PerfTest {
  classname: string;
  name: string;
  /** Chance that one run fails this test. */
  failRate: number;
  /** Median duration in seconds. */
  seconds: number;
  message: number;
}

function buildTests(count: number, random: () => number): PerfTest[] {
  const tests: PerfTest[] = [];
  for (let i = 0; i < count; i++) {
    const area = AREAS[i % AREAS.length] as string;
    const kind = KINDS[Math.floor(i / AREAS.length) % KINDS.length] as string;
    const group = Math.floor(i / (AREAS.length * KINDS.length));
    const verb = VERBS[Math.floor(random() * VERBS.length)] as string;
    const thing = THINGS[Math.floor(random() * THINGS.length)] as string;
    // About 3% of all results fail: 0.2% of tests always, 10% flaky at 30%, the rest almost never.
    const roll = random();
    const failRate = roll < 0.002 ? 1 : roll < 0.1 ? 0.3 : 0.0005;
    tests.push({
      classname: `com.example.${area}.${kind}${group}Test`,
      // The index keeps ids unique; the last test is a unicode name on purpose.
      name: i === count - 1 ? `ünïcödé_測試_${i}` : `${verb}_${thing.replaceAll(" ", "_")}_${i}`,
      failRate,
      seconds: 0.01 + random() * random() * 2,
      message: Math.floor(random() * MESSAGES.length),
    });
  }
  return tests;
}

const escapeXml = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/** `runs` XML reports (default 30) of `testsPerRun` tests (default 2,000), one file per run. */
export function perfReports(options: PerfOptions = {}): PerfRunFile[] {
  const runs = options.runs ?? 30;
  const testsPerRun = options.testsPerRun ?? 2000;
  const random = seeded(20261126);
  const tests = buildTests(testsPerRun, random);
  const files: PerfRunFile[] = [];
  for (let run = 1; run <= runs; run++) {
    const stamp = new Date(
      Date.UTC(2026, 9, 1, 8, 0, 0) + (run + (options.dayOffset ?? 0)) * 86_400_000,
    ).toISOString();
    const bySuite = new Map<string, string[]>();
    let failures = 0;
    let time = 0;
    tests.forEach((test, index) => {
      const seconds = test.seconds * (0.7 + random() * 0.6);
      time += seconds;
      const fails = random() < test.failRate;
      let body = "";
      if (fails) {
        failures += 1;
        const picked = (MESSAGES[test.message] as (typeof MESSAGES)[number])(index * 31 + run);
        const frames = [
          picked.stack,
          `\tat ${test.classname}.${test.name}(${test.classname.split(".").pop()}.java:${40 + (index % 60)})`,
          "\tat java.base/jdk.internal.reflect.DirectMethodHandleAccessor.invoke(DirectMethodHandleAccessor.java:103)",
          "\tat org.junit.platform.engine.support.hierarchical.ThrowableCollector.execute(ThrowableCollector.java:73)",
        ].join("\n");
        body = `<failure message="${escapeXml(picked.message)}" type="java.lang.AssertionError">${escapeXml(frames)}</failure>`;
      }
      const row = `<testcase name="${escapeXml(test.name)}" classname="${escapeXml(test.classname)}" time="${seconds.toFixed(3)}">${body}</testcase>`;
      const rows = bySuite.get(test.classname) ?? [];
      rows.push(row);
      bySuite.set(test.classname, rows);
    });
    const suites = [...bySuite.entries()].map(
      ([name, rows]) =>
        `<testsuite name="${escapeXml(name)}" tests="${rows.length}" failures="${rows.filter((r) => r.includes("<failure")).length}" errors="0" skipped="0" timestamp="${stamp}" time="1">\n${rows.join("\n")}\n</testsuite>`,
    );
    files.push({
      name: `run${String(run).padStart(2, "0")}.xml`,
      xml: `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites tests="${testsPerRun}" failures="${failures}" time="${time.toFixed(3)}">\n${suites.join("\n")}\n</testsuites>\n`,
    });
  }
  return files;
}
