import { analyzeMerge, analyzeRuns, MergeResultSchema } from "@ftd/core";
import { describe, expect, it } from "vitest";
import {
  applyRunEdit,
  buildRunRows,
  COMMIT_ERROR,
  editedRun,
  MAX_BRANCH,
  MAX_LABEL,
  runsPage,
  shortCommit,
  startedText,
  validateRunEdit,
} from "../src/lib/runs-view";
import { planSave } from "../src/lib/storage-plan";

type Outcome = "pass" | "fail" | "retry";

const xml = (cases: Record<string, Outcome>, time: string) => {
  const body = Object.entries(cases)
    .map(([name, outcome]) => {
      const inner =
        outcome === "fail"
          ? '<failure message="boom"/>'
          : outcome === "retry"
            ? '<flakyFailure message="first try"/>'
            : "";
      return `<testcase classname="s.Suite" name="${name}" time="1">${inner}</testcase>`;
    })
    .join("");
  return `<testsuite name="s.Suite" timestamp="${time}">${body}</testsuite>`;
};

const analysis = (outcomes: Record<string, Outcome>[]) =>
  analyzeRuns({
    runs: outcomes.map((cases, i) => ({
      name: `run${i + 1}`,
      files: [
        {
          name: `run${i + 1}/a.xml`,
          text: xml(cases, `2026-11-0${i + 1}T10:00:00Z`),
        },
      ],
    })),
  });

// "flip" passes in run 1 and fails in run 2: flaky on the same commit once both share one.
const flipRuns = [
  { flip: "pass", other: "pass", slow: "pass" },
  { flip: "fail", other: "pass", slow: "pass" },
  { flip: "pass", other: "fail", slow: "pass" },
] satisfies Record<string, Outcome>[];

describe("buildRunRows", () => {
  const { merge } = analysis(flipRuns);

  it("has one row per run in run order, numbered from 1", () => {
    const rows = buildRunRows(merge);
    expect(rows.map((row) => row.position)).toEqual([1, 2, 3]);
    expect(rows.map((row) => row.label)).toEqual(["run1", "run2", "run3"]);
    expect(rows.map((row) => row.id)).toEqual(merge.runs.map((run) => run.id));
  });

  it("counts tests, failures and retry passes per run", () => {
    const rows = buildRunRows(merge);
    expect(rows.map((row) => [row.tests, row.failed, row.passedOnRetry])).toEqual([
      [3, 0, 0],
      [3, 1, 0],
      [3, 1, 0],
    ]);
    const retried = analysis([{ a: "retry", b: "fail", c: "pass" }]);
    expect(
      buildRunRows(retried.merge).map((row) => [row.tests, row.failed, row.passedOnRetry]),
    ).toEqual([[3, 1, 1]]);
  });

  it("leaves the commit absent when it is unknown", () => {
    for (const row of buildRunRows(merge)) expect("commit" in row).toBe(false);
  });

  it("gives a run without results zero counts", () => {
    const [first] = merge.runs;
    if (first === undefined) throw new Error("no run");
    const [row] = buildRunRows({ runs: [first], results: [] });
    expect([row?.tests, row?.failed, row?.passedOnRetry]).toEqual([0, 0, 0]);
  });
});

describe("validateRunEdit", () => {
  const ok = { label: "Nightly 12", commit: "", branch: "" };

  it("trims the text and drops an empty commit and branch", () => {
    expect(validateRunEdit({ label: "  Nightly  ", commit: "  ", branch: " " })).toEqual({
      ok: true,
      edit: { label: "Nightly" },
    });
  });

  it("requires a label of at most 100 characters", () => {
    expect(validateRunEdit({ ...ok, label: "   " })).toEqual({
      ok: false,
      errors: { label: "Enter a label." },
    });
    expect(validateRunEdit({ ...ok, label: "x".repeat(MAX_LABEL) }).ok).toBe(true);
    const long = validateRunEdit({ ...ok, label: "x".repeat(MAX_LABEL + 1) });
    expect(long.ok).toBe(false);
  });

  it("counts the trimmed label, not the padding", () => {
    expect(validateRunEdit({ ...ok, label: ` ${"x".repeat(MAX_LABEL)} ` }).ok).toBe(true);
  });

  it("accepts 7 to 40 hex digits and 64, any case, and stores lower case", () => {
    for (const commit of ["abc1234", "1234567", "deadbeef", "A".repeat(40), "0".repeat(64)]) {
      const checked = validateRunEdit({ ...ok, commit });
      expect(checked).toEqual({
        ok: true,
        edit: { label: "Nightly 12", commit: commit.toLowerCase() },
      });
    }
  });

  it("rejects anything else with a clear message", () => {
    for (const commit of [
      "abc123",
      "a".repeat(41),
      "a".repeat(63),
      "xyz1234",
      "abc 1234",
      "main",
    ]) {
      expect(validateRunEdit({ ...ok, commit })).toEqual({
        ok: false,
        errors: { commit: COMMIT_ERROR },
      });
    }
  });

  it("limits the branch to 200 characters and reports every error at once", () => {
    expect(validateRunEdit({ ...ok, branch: "b".repeat(MAX_BRANCH) }).ok).toBe(true);
    const checked = validateRunEdit({
      label: "",
      commit: "zz",
      branch: "b".repeat(MAX_BRANCH + 1),
    });
    expect(checked.ok).toBe(false);
    if (!checked.ok)
      expect(Object.keys(checked.errors).sort()).toEqual(["branch", "commit", "label"]);
  });
});

describe("applyRunEdit", () => {
  const { merge } = analysis(flipRuns);
  const [one, two] = merge.runs;
  if (one === undefined || two === undefined) throw new Error("runs missing");
  const sha = "abc1234def";

  it("changes only the edited run and keeps every id", () => {
    const next = applyRunEdit(merge, one.id, { label: "Renamed", commit: sha, branch: "main" });
    expect(next.runs.map((run) => run.id)).toEqual(merge.runs.map((run) => run.id));
    expect(next.runs[0]).toMatchObject({
      id: one.id,
      label: "Renamed",
      commit: sha,
      branch: "main",
    });
    expect(next.runs[1]).toEqual(two);
    expect(next.results).toEqual(merge.results);
    expect(next.tests).toEqual(merge.tests);
    expect(MergeResultSchema.safeParse(next).success).toBe(true);
  });

  it("does not touch its input", () => {
    const before = structuredClone(merge);
    applyRunEdit(merge, one.id, { label: "Renamed", commit: sha });
    expect(merge).toEqual(before);
    expect(merge.runs[0]).not.toHaveProperty("commit");
  });

  it("returns the same merge for an unknown run id", () => {
    expect(applyRunEdit(merge, "run-nope", { label: "x" })).toBe(merge);
  });

  it("removes a cleared commit and branch instead of storing an empty string", () => {
    const set = applyRunEdit(merge, one.id, { label: "r", commit: sha, branch: "main" });
    const cleared = applyRunEdit(set, one.id, { label: "r" });
    expect(cleared.runs[0]).not.toHaveProperty("commit");
    expect(cleared.runs[0]).not.toHaveProperty("branch");
  });

  it("puts runs back in order when a new label moves a run without a date", () => {
    const undated = {
      runs: [
        { id: "a", projectId: "p", label: "run1", source: "file" as const },
        { id: "b", projectId: "p", label: "run2", source: "file" as const },
      ],
      tests: [],
      results: [],
    };
    const next = applyRunEdit(undated, "a", { label: "run9" });
    expect(next.runs.map((run) => run.id)).toEqual(["b", "a"]);
  });

  it("same commit on a pass run and a fail run makes the test flaky (same commit); clearing reverts", () => {
    const flip = (result: ReturnType<typeof analyzeMerge>) =>
      result.stats.find((stat) => stat.testId.endsWith("flip"));
    expect(flip(analyzeMerge(merge))?.verdict).not.toBe("flaky-same-commit");

    const both = applyRunEdit(
      applyRunEdit(merge, one.id, { label: one.label, commit: sha }),
      two.id,
      {
        label: two.label,
        commit: sha,
      },
    );
    expect(flip(analyzeMerge(both))?.verdict).toBe("flaky-same-commit");

    const reverted = applyRunEdit(both, two.id, { label: two.label });
    expect(flip(analyzeMerge(reverted))?.verdict).not.toBe("flaky-same-commit");
  });

  it("matches a commit typed in a different case after lower-casing", () => {
    const a = validateRunEdit({ label: "a", commit: "ABC1234", branch: "" });
    const b = validateRunEdit({ label: "b", commit: "abc1234", branch: "" });
    expect(a.ok && b.ok && a.edit.commit === b.edit.commit).toBe(true);
  });
});

describe("re-importing after an edit", () => {
  it("is skipped as the same run, because the edited run keeps its id", () => {
    const { merge } = analysis(flipRuns);
    const first = merge.runs[0];
    if (first === undefined) throw new Error("no run");
    const edited = applyRunEdit(merge, first.id, { label: "Renamed", commit: "abc1234" });
    const plan = planSave(merge, "default", {
      runIds: new Set(edited.runs.map((run) => run.id)),
      testIds: new Set(edited.tests.map((test) => test.id)),
    });
    expect(plan.addedRuns).toBe(0);
    expect(plan.runResults).toEqual([]);
  });
});

describe("editedRun", () => {
  it("keeps the id, project, source and other fields", () => {
    const run = {
      id: "run-1234abcd",
      projectId: "default",
      label: "old",
      source: "github" as const,
      producer: "playwright" as const,
      startedAt: "2026-11-01T10:00:00.000Z",
      commit: "abc1234",
      ciRunUrl: "https://example.test/run/1",
    };
    expect(editedRun(run, { label: "new", branch: "dev" })).toEqual({
      id: "run-1234abcd",
      projectId: "default",
      label: "new",
      source: "github",
      producer: "playwright",
      startedAt: "2026-11-01T10:00:00.000Z",
      ciRunUrl: "https://example.test/run/1",
      branch: "dev",
    });
  });
});

describe("display helpers", () => {
  it("formats the start in UTC and says nothing for a missing or broken date", () => {
    expect(startedText("2026-11-25T23:23:02.263Z")).toBe("2026-11-25 23:23 UTC");
    expect(startedText(undefined)).toBeUndefined();
    expect(startedText("not a date")).toBeUndefined();
  });

  it("shortens a commit to 7 characters", () => {
    expect(shortCommit("0123456789abcdef")).toBe("0123456");
    expect(shortCommit("abc1234")).toBe("abc1234");
  });

  it("pages a long list and clamps the page", () => {
    const rows = Array.from({ length: 250 }, (_, i) => i);
    expect(runsPage(rows, 1, 100).items).toHaveLength(100);
    expect(runsPage(rows, 3, 100)).toMatchObject({ page: 3, pages: 3, start: 200 });
    expect(runsPage(rows, 3, 100).items).toHaveLength(50);
    expect(runsPage(rows, 99, 100).page).toBe(3);
    expect(runsPage(rows, -4, 100).page).toBe(1);
    expect(runsPage([], 1).pages).toBe(1);
  });
});
