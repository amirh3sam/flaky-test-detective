import { describe, expect, it } from "vitest";
import { code, singleLine, truncate } from "../src/export/escape";
import {
  type Cluster,
  type DurationRow,
  type MergeResult,
  markdownReport,
  QuarantineSchema,
  quarantineList,
  type TestStats,
  VERDICT_LABELS,
  type Verdict,
} from "../src/index";

const HOSTILE = [
  "<img src=x onerror=alert(1)>",
  "[click](javascript:alert(1))",
  "![pixel](http://evil.example/p.png)",
  "| a | b |",
  "@octocat and @org/team",
  "fixes #1",
  "<!-- hidden -->",
  "```\nfence\n```",
  "http://evil.example/auto",
  "\u001b[31mred\u001b[0m text",
  "line1\nline2\r\nline3",
];

function stat(testId: string, verdict: Verdict, extra: Partial<TestStats> = {}): TestStats {
  return {
    testId,
    runs: 6,
    fails: 2,
    flips: 3,
    retriesPassed: 1,
    sameCommitFlake: verdict === "flaky-same-commit",
    score: 50,
    verdict,
    ...extra,
  };
}

function makeMerge(names: string[], withCommit = false): MergeResult {
  return {
    runs: [1, 2, 3].map((n) => ({
      id: `r${n}`,
      projectId: "p",
      label: `run ${n}`,
      startedAt: `2026-11-0${n}T10:00:00Z`,
      ...(withCommit && n < 3 ? { commit: "a".repeat(40) } : {}),
      source: "file" as const,
    })),
    tests: names.map((name, i) => ({
      id: `t${i}`,
      suite: "s",
      name,
      producer: "surefire" as const,
    })),
    results: [],
  };
}

const cluster = (example: string, extra: Partial<Cluster> = {}): Cluster => ({
  signature: example,
  example,
  kind: "timeout",
  testIds: ["t0"],
  resultCount: 3,
  members: [],
  ...extra,
});

const row = (name: string, medianMs: number, cv?: number): DurationRow => ({
  testId: name,
  suite: "s",
  name,
  medianMs,
  ...(cv === undefined ? {} : { cv }),
  samples: 5,
  series: [medianMs],
});

function build(names: string[], verdicts: Verdict[], examples: string[] = []) {
  const merge = makeMerge(names);
  const stats = names.map((_, i) => stat(`t${i}`, verdicts[i] ?? "flipped"));
  return {
    merge,
    stats,
    clusters: examples.map((e) => cluster(e)),
    durations: names.map((n, i) => row(n, 1500 + i, 0.5)),
  };
}

/** Remove inline code spans so what is left is what GitHub would interpret as Markdown. */
const outsideCode = (md: string) => md.replace(/(`+) [\s\S]*? \1(?!`)/g, "CODE");

describe("markdownReport sections", () => {
  it("renders every section and the footer", () => {
    const md = markdownReport(build(["a", "b"], ["flaky-same-commit", "flipped"], ["boom"]));
    for (const h of [
      "# Flaky test report",
      "## Summary",
      "## Top flaky tests",
      "## Failure clusters",
      "## Slowest tests",
      "## Most variable tests",
    ]) {
      expect(md).toContain(h);
    }
    expect(md).toContain("_Generated locally by Flaky Test Detective — no data was uploaded._");
    expect(md).toContain("- **Runs:** 3");
    expect(md).toContain("- **Date range:** 2026-11-01 to 2026-11-03");
    expect(md).toContain("- **Flaky tests:** 2 (1 flaky (same commit), 1 flipped across runs)");
  });

  it("empty sections say None", () => {
    const md = markdownReport({
      merge: { runs: [], tests: [], results: [] },
      stats: [],
      clusters: [],
      durations: [],
    });
    expect(md.match(/_None\._/g)).toHaveLength(4);
    expect(md).toContain("- **Date range:** unknown");
    expect(md).not.toContain("| --- |");
  });

  it("uses the exact verdict wording", () => {
    expect(VERDICT_LABELS).toEqual({
      "flaky-same-commit": "flaky (same commit)",
      "flaky-retry": "flaky (passed on retry)",
      flipped: "flipped across runs",
      "consistently-failing": "consistently failing",
      stable: "stable",
      insufficient: "insufficient data",
    });
    const md = markdownReport(
      build(["a", "b", "c"], ["flaky-same-commit", "flaky-retry", "flipped"]),
    );
    for (const label of ["flaky (same commit)", "flaky (passed on retry)", "flipped across runs"]) {
      expect(md).toContain(`| ${label} |`);
    }
    expect(md).toContain("| 1 | ` a ` | flaky (same commit) | 50 | 2/6 | 3 | 1 |");
  });

  it("says commit unknown when no run has a commit, and partial when some do", () => {
    const none = markdownReport(build(["a"], ["flipped"]));
    expect(none).toContain("commit unknown");
    const some = markdownReport({ ...build(["a"], ["flipped"]), merge: makeMerge(["a"], true) });
    expect(some).toContain("known for 2 of 3 runs (commit unknown for the rest)");
  });

  it("lists consistently failing separately and never as flaky", () => {
    const md = markdownReport(build(["a", "b"], ["consistently-failing", "stable"]));
    expect(md).toContain("- **Flaky tests:** 0");
    expect(md).toContain("- **Consistently failing:** 1");
    expect(md).toContain("## Top flaky tests\n\n_None._");
  });

  it("sorts by verdict strength, then score, and honours topN", () => {
    const merge = makeMerge(["low", "high", "retry"]);
    const stats = [
      stat("t0", "flipped", { score: 20 }),
      stat("t1", "flipped", { score: 80 }),
      stat("t2", "flaky-retry", { score: 10 }),
    ];
    const md = markdownReport({ merge, stats, clusters: [], durations: [] }, { topN: 2 });
    const rows = md.split("\n").filter((l) => /^\| \d /.test(l));
    expect(rows[0]).toContain("retry");
    expect(rows[1]).toContain("high");
    expect(rows).toHaveLength(2);
    expect(md).toContain("Showing 2 of 3 flaky tests.");
  });

  it("limits clusters and shows the count", () => {
    const clusters = ["a", "b", "c"].map((e, i) => cluster(e, { resultCount: i + 1 }));
    const md = markdownReport({ ...build(["x"], ["flipped"]), clusters }, { topN: 2 });
    expect(md).toContain("Showing 2 of 3 clusters.");
    expect(md.indexOf("` c `")).toBeLessThan(md.indexOf("` b `"));
  });

  it("formats durations", () => {
    const base = build(["x"], ["flipped"]);
    const md = markdownReport({
      ...base,
      durations: [row("ms", 42.4, 0.1), row("sec", 2500, 0.2), row("min", 125_000, 0.3)],
    });
    expect(md).toContain("| 42 ms |");
    expect(md).toContain("| 2.50 s |");
    expect(md).toContain("| 2.1 min |");
  });

  it("is deterministic and shows generatedAt only when given", () => {
    const input = build(["a", "b"], ["flipped", "flaky-retry"], ["boom"]);
    expect(markdownReport(input)).toBe(markdownReport(input));
    expect(markdownReport(input)).not.toContain("Generated:");
    expect(markdownReport(input, { generatedAt: "2026-11-26T10:00:00Z" })).toContain(
      "- **Generated:** 2026\\-11\\-26T10\\:00\\:00Z",
    );
  });

  it("falls back to the id for a stat without a test", () => {
    const base = build(["a"], ["flipped"]);
    const md = markdownReport({ ...base, stats: [stat("ghost", "flipped")] });
    expect(md).toContain("` ghost `");
  });
});

describe("markdownReport escaping", () => {
  function hostileReport() {
    const merge = makeMerge(HOSTILE);
    const stats = HOSTILE.map((_, i) => stat(`t${i}`, "flipped", { score: 90 - i }));
    return markdownReport(
      {
        merge,
        stats,
        clusters: HOSTILE.map((h, i) => cluster(h, { signature: `s${i}`, resultCount: 20 - i })),
        durations: HOSTILE.map((h, i) => row(h, 1000 + i, 0.5)),
      },
      { title: "<script>alert(1)</script> @octocat [x](y)", topN: 50 },
    );
  }

  it("keeps every table row at its header's column count", () => {
    const lines = hostileReport().split("\n");
    let width = 0;
    let checked = 0;
    for (const line of lines) {
      if (!line.startsWith("|")) {
        width = 0;
        continue;
      }
      const cells = line.split("|").length - 2;
      if (width === 0) width = cells;
      expect(cells).toBe(width);
      checked++;
    }
    expect(checked).toBeGreaterThan(40);
  });

  it("leaves no raw HTML, link, mention, image or reference outside code spans", () => {
    const rest = outsideCode(hostileReport());
    expect(rest).not.toContain("<");
    expect(rest).not.toMatch(/(?<!\\)@/);
    expect(rest).not.toMatch(/\]\(/);
    expect(rest).not.toContain("![");
    expect(rest).not.toMatch(/https?:\/\//);
    expect(rest).not.toContain("onerror=");
    expect(rest).not.toMatch(/(?<!\\)#\d/);
    expect(rest).not.toContain("\u001b");
  });

  it("puts each hostile payload inside a code span, one line each", () => {
    const md = hostileReport();
    expect(md).toContain("` <img src=x onerror=alert(1)> `");
    expect(md).toContain("` [click](javascript:alert(1)) `");
    expect(md).toContain("` @octocat and @org/team `");
    expect(md).toContain("` fixes #1 `");
    expect(md).toContain("` red text `");
    expect(md).toContain("` line1 line2 line3 `");
    expect(md).toContain("` \u2223 a \u2223 b \u2223 `");
    expect(md).toContain("```` ``` fence ``` ````");
  });

  it("escapes the title", () => {
    const md = hostileReport();
    expect(md.split("\n")[0]).toBe(
      "# &lt;script&gt;alert\\(1\\)&lt;/script&gt; \\@\u200Boctocat \\[x\\]\\(y\\)",
    );
  });

  it("truncates a 100k-character name and message", () => {
    const huge = "x".repeat(100_000);
    const md = markdownReport(build([huge], ["flipped"], [huge]));
    expect(md.length).toBeLessThan(5000);
    expect(md).toContain(`${"x".repeat(199)}…`);
    expect(md).toContain(`${"x".repeat(299)}…`);
  });

  it("uses a fence longer than any backtick run", () => {
    expect(code("a ````` b", 50)).toBe("`````` a ````` b ``````");
    expect(code("`", 50)).toBe("`` ` ``");
    expect(code("   ", 50)).toBe("`(empty)`");
  });
});

describe("escape helpers", () => {
  it("truncate counts code points and never splits a surrogate pair", () => {
    expect(truncate("abc", 3)).toBe("abc");
    expect(truncate("abcd", 3)).toBe("ab…");
    expect(truncate("😀😀😀😀", 3)).toBe("😀😀…");
    expect(truncate("😀".repeat(1000), 5)).toBe(`${"😀".repeat(4)}…`);
  });

  it("singleLine strips ANSI, control and invisible characters", () => {
    expect(
      singleLine(
        "a\u00ADb\u034Fc\u061Cd\u115Fe\u1160f\u3164g\u180Bh\u2061i\uFE0Fj\u{E0100}k\u{E0041}l",
        50,
      ),
    ).toBe("abcdefghijkl");
    expect(singleLine("a\u0085b", 50)).toBe("a b");
    expect(singleLine("\u001b[1mA\u001b[0m\u0000\u202EB\u200Bc\td", 50)).toBe("ABc d");
  });
});

describe("quarantineList", () => {
  const stats = [
    stat("b", "flaky-retry", { score: 70 }),
    stat("a", "flaky-same-commit", { score: 90 }),
    stat("c", "flipped", { score: 10 }),
    stat("d", "consistently-failing", { score: 100 }),
    stat("e", "stable", { score: 0 }),
    stat("f", "insufficient", { score: 0 }),
  ];

  it("defaults to the three flaky verdicts, sorted by id", () => {
    const { text, json } = quarantineList(stats);
    expect(text).toBe("a\nb\nc\n");
    const parsed = QuarantineSchema.parse(JSON.parse(json));
    expect(parsed.tests.map((t) => t.id)).toEqual(["a", "b", "c"]);
    expect(parsed).toMatchObject({ format: "ftd-quarantine", version: 1 });
    expect(json).toContain('\n  "tests": [');
  });

  it("filters by verdicts and minScore, and takes names from tests", () => {
    const { json } = quarantineList(stats, {
      verdicts: ["flaky-retry", "consistently-failing"],
      minScore: 80,
      tests: [{ id: "d", suite: "", name: "Readable D", producer: "surefire" }],
    });
    expect(QuarantineSchema.parse(JSON.parse(json)).tests).toEqual([
      { id: "d", name: "Readable D", verdict: "consistently-failing", score: 100 },
    ]);
  });

  it("is empty and still valid with no matches, and does not reorder its input", () => {
    const copy = [...stats];
    const { text, json } = quarantineList(stats, { minScore: 101 });
    expect(text).toBe("");
    expect(QuarantineSchema.parse(JSON.parse(json)).tests).toEqual([]);
    expect(stats).toEqual(copy);
  });

  it("keeps hostile ids exact in json and on one line in text", () => {
    const id = "x|y\n<b>@a";
    const { text, json } = quarantineList([stat(id, "flipped")]);
    expect(text).toBe("x|y <b>@a\n");
    expect(JSON.parse(json).tests[0].id).toBe(id);
  });

  it("treats every Unicode line break as one, skips blank ids, cleans the name", () => {
    const { text, json } = quarantineList(
      [stat("a\u0085b\u2028c\u2029d\re", "flipped"), stat("   ", "flipped"), stat("z", "flipped")],
      {
        tests: [
          { id: "z", suite: "", name: "\u001b[31mN\u202Eam\u{E0041}e\nx", producer: "surefire" },
        ],
      },
    );
    expect(text).toBe("a b c d e\nz\n");
    const parsed = QuarantineSchema.parse(JSON.parse(json));
    expect(parsed.tests.find((t) => t.id === "z")?.name).toBe("Name x");
    expect(parsed.tests.some((t) => t.id === "   ")).toBe(true);
  });

  it("rejects documents that are not the format", () => {
    expect(QuarantineSchema.safeParse({ format: "other", version: 1, tests: [] }).success).toBe(
      false,
    );
  });
});
