import { describe, expect, it } from "vitest";
import {
  type Cluster,
  ClusterSchema,
  clusterFailures,
  type MergeResult,
  NO_MESSAGE_SIGNATURE,
  type Result,
  resultKey,
  withSignatures,
} from "../src/index";

type Attempts = Result["attempts"];

function result(
  runId: string,
  testId: string,
  status: Result["status"],
  extra: Partial<Result> = {},
): Result {
  return {
    runId,
    testId,
    status,
    attempts: [{ status }],
    passedOnRetry: false,
    ...extra,
  };
}

const failed = (runId: string, testId: string, message?: string, stack?: string): Result =>
  result(runId, testId, "failed", {
    ...(message === undefined ? {} : { message }),
    attempts: [
      {
        status: "failed",
        ...(message === undefined ? {} : { message }),
        ...(stack === undefined ? {} : { stack }),
      },
    ],
  });

function merge(results: Result[]): MergeResult {
  const ids = [...new Set(results.map((r) => r.testId))];
  return {
    runs: [],
    tests: ids.map((id) => ({ id, suite: "s", name: id, producer: "unknown" as const })),
    results,
  };
}

describe("clusterFailures (FR-6 acceptance)", () => {
  // 47 failures of 3 kinds: 20 timeouts, 15 locator misses, 12 assertions
  const results: Result[] = [];
  for (let i = 0; i < 20; i++) {
    results.push(
      failed(
        `r${i}`,
        `t${i % 4}`,
        `Timeout ${1000 + i * 37}ms exceeded while waiting for response`,
      ),
    );
  }
  for (let i = 0; i < 15; i++) {
    results.push(
      failed(
        `r${i}`,
        `t${4 + (i % 3)}`,
        `Error: expect(locator).toBeVisible() failed\n\nLocator: locator('#go')\nExpected: visible\nReceived: hidden\nTimeout: ${i}ms`,
      ),
    );
  }
  for (let i = 0; i < 12; i++) {
    results.push(
      failed(`r${i}`, `t${7 + (i % 2)}`, `AssertionError: expected ${i} to equal ${i + 1}`),
    );
  }
  const { clusters } = clusterFailures(merge(results));

  it("47 failures of 3 kinds -> 3 clusters with counts, tests and an example", () => {
    expect(results).toHaveLength(47);
    expect(clusters.map((c) => [c.kind, c.resultCount, c.testIds.length])).toEqual([
      ["timeout", 20, 4],
      ["timeout", 15, 3],
      ["assertion", 12, 2],
    ]);
    expect(clusters[0]?.example).toBe("Timeout 1000ms exceeded while waiting for response");
    expect(clusters[2]?.example).toBe("AssertionError: expected 0 to equal 1");
    for (const cluster of clusters) expect(ClusterSchema.safeParse(cluster).success).toBe(true);
  });

  it("an opened cluster lists every test and run (members)", () => {
    expect(clusters[0]?.members).toHaveLength(20);
    expect(clusters[0]?.members[0]).toEqual({ runId: "r0", testId: "t0", recovered: false });
    expect(new Set(clusters[2]?.members.map((m) => m.testId))).toEqual(new Set(["t7", "t8"]));
    expect(clusters[2]?.testIds).toEqual(["t7", "t8"]);
  });
});

describe("clusterFailures rules", () => {
  it("sorts by count desc, then signature", () => {
    const { clusters } = clusterFailures(
      merge([
        failed("1", "a", "zzz"),
        failed("1", "b", "aaa"),
        failed("2", "b", "aaa"),
        failed("1", "c", "mmm"),
      ]),
    );
    expect(clusters.map((c) => [c.signature, c.resultCount])).toEqual([
      ["aaa", 2],
      ["mmm", 1],
      ["zzz", 1],
    ]);
  });

  it("only failed and error results count; passed and skipped are ignored", () => {
    const { clusters } = clusterFailures(
      merge([
        failed("1", "a", "boom"),
        result("1", "b", "error", {
          message: "boom",
          attempts: [{ status: "error", message: "boom" }],
        }),
        result("1", "c", "passed"),
        result("1", "d", "skipped", { message: "boom" }),
      ]),
    );
    expect(clusters).toHaveLength(1);
    expect(clusters[0]).toMatchObject({ resultCount: 2, testIds: ["a", "b"] });
  });

  it("a result without any message goes to one '(no message)' bucket", () => {
    const { clusters, signatures } = clusterFailures(
      merge([
        result("1", "a", "failed"),
        result("2", "b", "failed", { attempts: [{ status: "failed", message: "  " }] }),
      ]),
    );
    expect(clusters).toHaveLength(1);
    expect(clusters[0]).toMatchObject({
      signature: NO_MESSAGE_SIGNATURE,
      kind: "other",
      resultCount: 2,
    });
    expect(signatures.get(resultKey("1", "a"))).toBe(NO_MESSAGE_SIGNATURE);
  });

  it("a failed result counts once, with its primary failure, even if every retry fails too", () => {
    const attempts: Attempts = [
      { status: "failed" },
      { status: "failed", message: "boom 1" },
      { status: "failed", message: "boom 2", stack: "Error: boom 2\n\tat a.b(C.java:1)" },
    ];
    const { clusters } = clusterFailures(
      merge([result("1", "a", "failed", { message: "boom 0", attempts })]),
    );
    expect(clusters).toHaveLength(1);
    expect(clusters[0]?.resultCount).toBe(1);
    expect(clusters[0]?.signature).toBe("boom <N>\n  at a.b(C.java)");
  });

  it("failed attempts of a result that passed on retry are clustered and marked recovered", () => {
    const flaky = result("1", "a", "passed", {
      passedOnRetry: true,
      attempts: [
        { status: "failed", message: "Timeout 100ms" },
        { status: "failed", message: "Timeout 200ms" },
        { status: "failed", message: "other" },
        { status: "passed" },
      ],
    });
    const { clusters, signatures } = clusterFailures(
      merge([flaky, failed("2", "a", "Timeout 5ms")]),
    );
    expect(clusters.map((c) => [c.signature, c.resultCount])).toEqual([
      ["Timeout <N>ms", 2],
      ["other", 1],
    ]);
    expect(clusters[0]?.members).toEqual([
      { runId: "1", testId: "a", recovered: true },
      { runId: "2", testId: "a", recovered: false },
    ]);
    expect(signatures.get(resultKey("1", "a"))).toBe("Timeout <N>ms");
  });

  it("silent attempts of a retry-pass are skipped; a plain pass without retry is ignored", () => {
    const flaky = result("1", "a", "passed", {
      passedOnRetry: true,
      attempts: [{ status: "failed" }, { status: "passed" }],
    });
    const plain = result("1", "b", "passed", {
      attempts: [{ status: "failed", message: "x" }, { status: "passed" }],
    });
    expect(clusterFailures(merge([flaky, plain])).clusters).toEqual([]);
  });

  it("uses the producer hint from the test (pytest takes the innermost frames)", () => {
    const stack = "tests\\a.py:1: \ntests\\b.py:2: \ntests\\c.py:3: \ntests\\d.py:4: \nE   boom";
    const m = merge([failed("1", "a", undefined, stack)]);
    const asPytest: MergeResult = {
      ...m,
      tests: m.tests.map((t) => ({ ...t, producer: "pytest" as const })),
    };
    expect(clusterFailures(asPytest).clusters[0]?.signature).toBe(
      "boom\n  at tests/b.py\n  at tests/c.py\n  at tests/d.py",
    );
  });

  it("is deterministic and does not mutate the input", () => {
    const m = merge([failed("1", "a", "x 1"), failed("2", "b", "x 2")]);
    const snapshot = JSON.stringify(m);
    expect(JSON.stringify(clusterFailures(m))).toBe(JSON.stringify(clusterFailures(m)));
    expect(JSON.stringify(m)).toBe(snapshot);
  });

  it("an empty merge has no clusters", () => {
    expect(clusterFailures(merge([]))).toEqual({ clusters: [], signatures: new Map() });
  });
});

describe("withSignatures", () => {
  it("fills Result.signature on a copy: failures and retry-passes get one, others stay without", () => {
    const m = merge([
      failed("1", "a", "boom 1"),
      result("1", "b", "passed"),
      result("1", "c", "passed", {
        passedOnRetry: true,
        attempts: [{ status: "failed", message: "boom 2" }, { status: "passed" }],
      }),
    ]);
    const snapshot = JSON.stringify(m);
    const out = withSignatures(m);
    expect(out.results.map((r) => r.signature)).toEqual(["boom <N>", undefined, "boom <N>"]);
    expect(JSON.stringify(m)).toBe(snapshot);
    expect(out.results[0]).not.toBe(m.results[0]);
    expect(out.results[1]).toBe(m.results[1]);
  });
});

describe("Cluster shape", () => {
  it("rejects an unknown kind and an empty cluster", () => {
    const base: Cluster = {
      signature: "s",
      example: "e",
      kind: "other",
      testIds: ["t"],
      resultCount: 1,
      members: [],
    };
    expect(ClusterSchema.safeParse(base).success).toBe(true);
    expect(ClusterSchema.safeParse({ ...base, kind: "weird" }).success).toBe(false);
    expect(ClusterSchema.safeParse({ ...base, resultCount: 0 }).success).toBe(false);
  });
});
