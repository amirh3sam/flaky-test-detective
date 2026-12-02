import { z } from "zod";
import { stripAnsi } from "../cluster/signature";
import type { Attempt, ParsedCase, ParsedReport, ParsedSuite, Status } from "../model/types";
import { exceedsBytes } from "./junit";

export type PlaywrightJsonParseErrorCode =
  | "invalid-json"
  | "not-playwright-json"
  | "empty"
  | "too-large";

export class PlaywrightJsonParseError extends Error {
  readonly code: PlaywrightJsonParseErrorCode;

  constructor(code: PlaywrightJsonParseErrorCode, detail: string, fileName?: string) {
    super(fileName ? `${fileName}: ${detail}` : detail);
    this.name = "PlaywrightJsonParseError";
    this.code = code;
  }
}

export interface ParsePlaywrightJsonOptions {
  fileName?: string;
  maxBytes?: number;
}

const DEFAULT_MAX_BYTES = 50 * 1024 * 1024;
/** Same bound as a result in a project file. */
export const MAX_PLAYWRIGHT_RESULTS = 100;
export const MAX_PLAYWRIGHT_CASES = 200_000;
const MAX_DEPTH = 100;
const MAX_TITLE = 4096;
/** Commit and branch names from the report's metadata. */
const MAX_REF = 256;
/** Error text and console output are cut, not refused: one noisy test must not lose the report. */
const MAX_MESSAGE = 10_000;
const MAX_STACK = 50_000;
const MAX_OUTPUT = 100_000;

/**
 * The reporter writes `{ config, suites, errors, stats }` in this order (packages/playwright/src/
 * reporters/json.ts), so the report starts with the "config" key. Looking at the first key keeps
 * the routing decision cheap on a 50 MB file; `parsePlaywrightJson` still checks the whole shape.
 */
const REPORT_START = /^﻿?\s*\{\s*"config"\s*:/;

export function looksLikePlaywrightJson(text: string): boolean {
  return REPORT_START.test(text.slice(0, 64));
}

// Long titles are cut where they are used, not refused: one odd test must not lose the report.
const Title = z.string();
const cut = (text: string) => (text.length > MAX_TITLE ? text.slice(0, MAX_TITLE) : text);
const ErrorSchema = z.object({
  message: z.string().optional(),
  stack: z.string().optional(),
  /** Set instead of message when the test threw a value that is not an Error. */
  value: z.string().optional(),
});
const StdioSchema = z.array(z.object({ text: z.string().optional() }));
const ResultSchema = z.object({
  status: z.string().optional(),
  duration: z.number().optional(),
  startTime: z.string().optional(),
  error: ErrorSchema.nullish(),
  errors: z.array(ErrorSchema).optional(),
  stdout: StdioSchema.optional(),
  stderr: StdioSchema.optional(),
});
const TestSchema = z.object({
  projectName: Title.optional(),
  status: z.string().optional(),
  expectedStatus: z.string().optional(),
  results: z.array(ResultSchema),
});
const SpecSchema = z.object({
  title: Title,
  file: Title.optional(),
  tests: z.array(TestSchema),
});
const SuiteSchema = z.object({
  title: Title,
  file: Title.optional(),
  specs: z.array(SpecSchema).optional(),
  get suites() {
    return z.array(SuiteSchema).optional();
  },
});
const ReportSchema = z.object({
  config: z.object({
    metadata: z
      .object({
        gitCommit: z
          .object({ hash: z.string().optional(), branch: z.string().optional() })
          .optional(),
        ci: z
          .object({ commitHash: z.string().optional(), branch: z.string().optional() })
          .optional(),
      })
      .optional(),
  }),
  suites: z.array(SuiteSchema),
  stats: z.object({ startTime: z.string().optional() }).optional(),
});

type Result = z.infer<typeof ResultSchema>;
type Test = z.infer<typeof TestSchema>;
type Suite = z.infer<typeof SuiteSchema>;

/**
 * Playwright's JSON report (`--reporter=json`) as the same parsed model the JUnit parser makes, so
 * adapters, identity and merge need no new code. Marked producer "playwright" by the caller.
 *
 * - One `ParsedSuite` per file and project (like the JUnit reporter: name = file as Playwright wrote
 *   it, hostname = project name, classname of every case = file). A test name is the describe
 *   titles and the test title joined with " › ", exactly as the JUnit reporter writes it, so the
 *   test ids are the same as the ids of the same test read from a JUnit report.
 * - Every test of a spec (one per project) is one case. Its results are the attempts in order:
 *   earlier failed results are `rerun` attempts with their error, the last result is the primary.
 *   A case is passed when Playwright's outcome is "expected" or "flaky", failed on "unexpected",
 *   skipped on "skipped". Without an outcome the last result decides.
 * - Case duration is the sum over all results (the JUnit reporter without includeRetries does the same).
 * - Messages and stacks lose ANSI colour codes. Annotations, tags, steps and attachments are not read.
 * - Only the first error of a result is kept (soft assertions can add more).
 * - A commit and branch Playwright captured into config.metadata (gitCommit, ci) become the
 *   report properties `git.commit` and `git.branch`, which run metadata already understands.
 *   Names, emails, subjects and diffs are never read.
 */
export function parsePlaywrightJson(
  text: string,
  opts: ParsePlaywrightJsonOptions = {},
): ParsedReport {
  const fail = (code: PlaywrightJsonParseErrorCode, detail: string) =>
    new PlaywrightJsonParseError(code, detail, opts.fileName);

  if (exceedsBytes(text, opts.maxBytes ?? DEFAULT_MAX_BYTES)) {
    throw fail("too-large", "report is larger than the size limit");
  }
  const body = text.replace(/^﻿/, "");
  if (body.trim() === "") throw fail("empty", "report is empty");

  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch (error) {
    throw fail("invalid-json", error instanceof Error ? error.message : "cannot parse JSON");
  }

  let checked: z.infer<typeof ReportSchema>;
  try {
    const parsed = ReportSchema.safeParse(json);
    if (!parsed.success) {
      const at = parsed.error.issues[0]?.path.map(String).join(".").slice(0, 200);
      throw fail(
        "not-playwright-json",
        `expected an object with config and suites${at ? ` (problem at ${at})` : ""}`,
      );
    }
    checked = parsed.data;
  } catch (error) {
    if (error instanceof PlaywrightJsonParseError) throw error;
    // Nesting so deep that the validator itself ran out of stack.
    throw fail("not-playwright-json", "nested too deeply");
  }
  return reportFrom(checked, fail);
}

function reportFrom(
  report: z.infer<typeof ReportSchema>,
  fail: (code: PlaywrightJsonParseErrorCode, detail: string) => PlaywrightJsonParseError,
): ParsedReport {
  const fallbackStart = report.stats?.startTime;
  const suites: ParsedSuite[] = [];
  let caseCount = 0;

  for (const fileSuite of report.suites) {
    // Cases of this file by project, in the order projects first appear, and the earliest start.
    const byProject = new Map<string, { cases: ParsedCase[]; start: string | undefined }>();
    const visit = (suite: Suite, describes: string[], depth: number) => {
      if (depth > MAX_DEPTH) throw fail("not-playwright-json", "nested too deeply");
      for (const spec of suite.specs ?? []) {
        for (const test of spec.tests) {
          if (++caseCount > MAX_PLAYWRIGHT_CASES) {
            throw fail("too-large", `more than ${MAX_PLAYWRIGHT_CASES} tests`);
          }
          const project = cut(test.projectName ?? "");
          const group = byProject.get(project) ?? { cases: [], start: undefined };
          byProject.set(project, group);
          const name = cut([...describes, spec.title].map(cut).join(" › "));
          const { testCase, start } = caseFrom(
            name,
            cut(fileSuite.title),
            spec.file === undefined ? undefined : cut(spec.file),
            test,
          );
          group.cases.push(testCase);
          if (earlier(start, group.start)) group.start = start;
        }
      }
      for (const child of suite.suites ?? []) visit(child, [...describes, child.title], depth + 1);
    };
    // The file suite's own title is the file; only suites below it are describe blocks.
    visit(fileSuite, [], 0);

    for (const [project, group] of byProject) {
      suites.push(suiteFrom(cut(fileSuite.title), project, group, fallbackStart));
    }
  }

  const properties = gitProperties(report.config.metadata);
  return { format: "junit", suites, properties };
}

function suiteFrom(
  file: string,
  project: string,
  { cases, start }: { cases: ParsedCase[]; start: string | undefined },
  fallbackStart: string | undefined,
): ParsedSuite {
  const durations = cases.flatMap((c) => (c.durationMs === undefined ? [] : [c.durationMs]));
  const suite: ParsedSuite = {
    name: file,
    hostname: project,
    durationMs: durations.reduce((sum, ms) => sum + ms, 0),
    properties: {},
    cases,
    suites: [],
  };
  const timestamp = start ?? fallbackStart;
  if (timestamp !== undefined) suite.timestamp = timestamp;
  return suite;
}

/** Is `candidate` a real time that is before `best` (or `best` is not set)? */
function earlier(candidate: string | undefined, best: string | undefined): boolean {
  const time = candidate === undefined ? Number.NaN : Date.parse(candidate);
  if (!Number.isFinite(time)) return false;
  return best === undefined || time < Date.parse(best);
}

function gitProperties(
  metadata: z.infer<typeof ReportSchema>["config"]["metadata"],
): Record<string, string> {
  const properties: Record<string, string> = {};
  const commit = (metadata?.gitCommit?.hash ?? metadata?.ci?.commitHash)?.slice(0, MAX_REF);
  // `git rev-parse --abbrev-ref HEAD` says "HEAD" on a detached checkout: that is no branch.
  const branch = [metadata?.gitCommit?.branch, metadata?.ci?.branch].find(
    (name) => name !== undefined && name !== "" && name !== "HEAD",
  );
  if (commit) properties["git.commit"] = commit;
  if (branch) properties["git.branch"] = branch.slice(0, MAX_REF);
  return properties;
}

const RESULT_STATUS: Record<string, Status> = {
  passed: "passed",
  failed: "failed",
  timedOut: "failed",
  // Not a verdict on the test: the run stopped (Ctrl+C, maxFailures) before it finished.
  interrupted: "skipped",
  skipped: "skipped",
};

const statusOfResult = (result: Result): Status => RESULT_STATUS[result.status ?? ""] ?? "skipped";

/** What Playwright's `test.outcome()` says, mapped to the final status of the case. */
const OUTCOME_STATUS: Record<string, Status> = {
  expected: "passed",
  flaky: "passed",
  unexpected: "failed",
  skipped: "skipped",
};

function caseFrom(
  name: string,
  classname: string,
  file: string | undefined,
  test: Test,
): { testCase: ParsedCase; start: string | undefined } {
  // An interrupted result is not a try of the test (the outcome ignores it too), unless it is all there is.
  // Past the cap only the newest results are kept.
  const all = test.results.slice(-MAX_PLAYWRIGHT_RESULTS);
  const finished = all.filter((result) => result.status !== "interrupted");
  const results = finished.length > 0 ? finished : all;
  const last = results.at(-1);
  const status: Status =
    OUTCOME_STATUS[test.status ?? ""] ?? (last === undefined ? "skipped" : statusOfResult(last));

  // A try is a failed try when its status is not the one the test expected (test.fail() expects
  // "failed", so a pass before the final failure is the bad try there).
  const expected = test.expectedStatus ?? "passed";
  const earlier = results
    .slice(0, -1)
    .filter((result) => result.status !== expected && statusOfResult(result) !== "skipped")
    .map((result) => {
      const attempt = attemptFrom(result, "failed", "rerun");
      if (attempt.message === undefined && result.status === "passed") {
        attempt.message = "Expected the test to fail, but it passed";
      }
      return attempt;
    });
  const primary =
    last === undefined
      ? ({ status, kind: "primary" } satisfies Attempt)
      : attemptFrom(last, status, "primary", status === "failed");
  if (status === "failed" && primary.message === undefined && last !== undefined) {
    // A test that was marked as expected to fail but passed has no error of its own.
    if (statusOfResult(last) === "passed")
      primary.message = "Expected the test to fail, but it passed";
  }

  const durationMs = sumDurations(all);
  const failure = status === "failed" ? failureOf(primary) : undefined;
  const systemOut = outputOf(all, "stdout");
  const systemErr = outputOf(all, "stderr");
  const testCase: ParsedCase = {
    name,
    classname,
    status,
    attempts: [...earlier, primary],
  };
  if (file !== undefined) testCase.file = file;
  if (durationMs !== undefined) testCase.durationMs = durationMs;
  if (failure !== undefined) testCase.failure = failure;
  if (systemOut !== undefined) testCase.systemOut = systemOut;
  if (systemErr !== undefined) testCase.systemErr = systemErr;
  return { testCase, start: results.find((result) => result.startTime !== undefined)?.startTime };
}

function attemptFrom(
  result: Result,
  status: Status,
  kind: Attempt["kind"],
  withError = status === "failed",
): Attempt {
  const attempt: Attempt = { status, kind };
  const duration = toDurationMs(result.duration);
  if (duration !== undefined) attempt.durationMs = duration;
  if (withError) {
    const error = result.error ?? result.errors?.[0];
    const message = clean(error?.message ?? error?.value, MAX_MESSAGE);
    const stack = clean(error?.stack, MAX_STACK);
    if (message !== undefined) attempt.message = message;
    if (stack !== undefined) attempt.stack = stack;
  }
  const out = joinText(result.stdout);
  const err = joinText(result.stderr);
  if (out !== undefined) attempt.systemOut = out;
  if (err !== undefined) attempt.systemErr = err;
  return attempt;
}

function failureOf(primary: Attempt): ParsedCase["failure"] {
  const failure: NonNullable<ParsedCase["failure"]> = {};
  if (primary.message !== undefined) failure.message = primary.message;
  if (primary.stack !== undefined) failure.stack = primary.stack;
  return Object.keys(failure).length > 0 ? failure : undefined;
}

function clean(text: string | undefined, max: number): string | undefined {
  if (text === undefined) return undefined;
  const cleaned = stripAnsi(text.slice(0, max)).trim();
  return cleaned === "" ? undefined : cleaned;
}

function joinText(entries: { text?: string | undefined }[] | undefined): string | undefined {
  if (entries === undefined) return undefined;
  const joined = entries.map((entry) => entry.text ?? "").join("");
  return joined.trim() === "" ? undefined : joined.slice(0, MAX_OUTPUT);
}

function outputOf(results: Result[], stream: "stdout" | "stderr"): string | undefined {
  return joinText(results.flatMap((result) => result[stream] ?? []));
}

function toDurationMs(value: number | undefined): number | undefined {
  if (value === undefined) return undefined;
  const ms = Math.round(value);
  return Number.isSafeInteger(ms) && ms >= 0 ? ms : undefined;
}

function sumDurations(results: Result[]): number | undefined {
  let total = 0;
  let any = false;
  for (const result of results) {
    const ms = toDurationMs(result.duration);
    if (ms === undefined) continue;
    total += ms;
    any = true;
  }
  return any && Number.isSafeInteger(total) ? total : undefined;
}
