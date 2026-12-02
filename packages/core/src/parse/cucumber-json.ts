import { z } from "zod";
import { stripAnsi } from "../cluster/signature";
import type { Attempt, ParsedCase, ParsedReport, ParsedSuite, Status } from "../model/types";
import { exceedsBytes } from "./junit";

export type CucumberJsonParseErrorCode =
  | "invalid-json"
  | "not-cucumber-json"
  | "empty"
  | "too-large";

export class CucumberJsonParseError extends Error {
  readonly code: CucumberJsonParseErrorCode;

  constructor(code: CucumberJsonParseErrorCode, detail: string, fileName?: string) {
    super(fileName ? `${fileName}: ${detail}` : detail);
    this.name = "CucumberJsonParseError";
    this.code = code;
  }
}

export interface ParseCucumberJsonOptions {
  fileName?: string;
  maxBytes?: number;
}

const DEFAULT_MAX_BYTES = 50 * 1024 * 1024;
/** Tries of one scenario that are kept (the newest). */
export const MAX_CUCUMBER_ATTEMPTS = 100;
export const MAX_CUCUMBER_CASES = 200_000;
/** Steps and hooks read per scenario; the rest are cut, not refused. */
const MAX_STEPS = 10_000;
const MAX_TITLE = 4096;
/** Error text and console output are cut, not refused: one noisy scenario must not lose the report. */
const MAX_MESSAGE = 10_000;
const MAX_STACK = 50_000;
const MAX_OUTPUT = 100_000;
/** Outline names are only rebuilt for names and slugs of a sane length. */
const MAX_OUTLINE_NAME = 200;
/** Id parts longer than this are not read as an outline row. */
const MAX_ID = 2000;
/** Character comparisons for rebuilding outline names, for the whole file. When spent, rows keep their own name. */
const MATCH_BUDGET = 5_000_000;
const MAX_PLACEHOLDERS = 10;

const SNIFF_CHARS = 2048;
const REPORT_START = /^﻿?\s*\[\s*\{/;

/**
 * Cucumber's JSON formatter writes an array of features, each with `"elements"` (scenarios, and with
 * cucumber-jvm also the background before each scenario), and every element and step has a
 * `"keyword"`. Only the first 2 KB are read, so deciding on a 50 MB file is cheap;
 * `parseCucumberJson` still checks the whole shape.
 */
export function looksLikeCucumberJson(text: string): boolean {
  const head = text.slice(0, SNIFF_CHARS);
  return REPORT_START.test(head) && /"elements"\s*:\s*\[/.test(head) && /"keyword"\s*:/.test(head);
}

const cut = (text: string) => (text.length > MAX_TITLE ? text.slice(0, MAX_TITLE) : text);

const ItemSchema = z.object({
  keyword: z.string().optional(),
  name: z.string().optional(),
  match: z.object({ location: z.string().optional() }).optional(),
  result: z
    .object({
      status: z.string().optional(),
      /** Nanoseconds. */
      duration: z.number().optional(),
      error_message: z.string().optional(),
    })
    .optional(),
  /** Text the step or hook printed with `scenario.log`. */
  output: z.array(z.unknown()).optional(),
});
const ElementSchema = z.object({
  type: z.string().optional(),
  id: z.string().optional(),
  line: z.number().optional(),
  name: z.string().optional(),
  start_timestamp: z.string().optional(),
  before: z.array(ItemSchema).optional(),
  steps: z.array(ItemSchema).optional(),
  after: z.array(ItemSchema).optional(),
});
const FeatureSchema = z.object({
  uri: z.string().optional(),
  id: z.string().optional(),
  name: z.string().optional(),
  elements: z.array(ElementSchema).optional(),
});
const ReportSchema = z.array(FeatureSchema);

type Item = z.infer<typeof ItemSchema>;
type Element = z.infer<typeof ElementSchema>;

/**
 * Cucumber's JSON report (cucumber-jvm `--plugin json:`, cucumber-js `--format json:`) as the same
 * parsed model the JUnit parser makes, so adapters, identity and merge need no new code. Marked
 * producer "cucumber" by the caller.
 *
 * - One `ParsedSuite` per feature (name = classname of every case = the feature name, like the JUnit
 *   formatter). One case per scenario; its name is the scenario name. A scenario outline row is
 *   named like the JUnit formatter does, `<outline name> - #<table>.<row>: <row name>`, so the test
 *   ids are the same as those of the same test read from Cucumber's JUnit report (see `outlineName`).
 * - A `background` element is not a case: its steps belong to the scenario that follows it (cucumber-jvm
 *   repeats the background before every scenario). Hooks (`before` / `after`) count too.
 * - Status is the most severe step result, as in the JUnit formatter: any result other than passed
 *   or skipped (failed, undefined, pending, ambiguous, unknown) is a failure, else any skipped step
 *   makes the scenario skipped, else it passed.
 * - Duration is the sum over background steps, steps and hooks, nanoseconds to milliseconds: the
 *   same as the JUnit formatter's `time` (checked on a real report written by both).
 * - The error is the first non-passing result that is not skipped. Its `error_message` (a stack
 *   trace) is the stack; a Java type before the first colon is the type; the text up to the first frame is the
 *   message. A result without one (undefined, pending) gets "Step undefined: Given the step".
 * - The same scenario (same id and line) more than once is a retry: earlier failed copies are
 *   attempts before the last one ("flaky" when the last passed, else "rerun"). cucumber-js drops
 *   copies that were retried, so there it never happens.
 * - Tags, arguments, embeddings (screenshots) and descriptions are not read. Rules are not
 *   visible in the format.
 */
export function parseCucumberJson(text: string, opts: ParseCucumberJsonOptions = {}): ParsedReport {
  const fail = (code: CucumberJsonParseErrorCode, detail: string) =>
    new CucumberJsonParseError(code, detail, opts.fileName);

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

  let features: z.infer<typeof ReportSchema>;
  try {
    const parsed = ReportSchema.safeParse(json);
    if (!parsed.success) {
      const at = parsed.error.issues[0]?.path.map(String).join(".").slice(0, 200);
      throw fail(
        "not-cucumber-json",
        `expected an array of features${at ? ` (problem at ${at})` : ""}`,
      );
    }
    features = parsed.data;
    json = undefined;
  } catch (error) {
    if (error instanceof CucumberJsonParseError) throw error;
    throw fail("not-cucumber-json", "cannot read the report");
  }
  if (features.length > 0 && features.every((feature) => feature.elements === undefined)) {
    throw fail("not-cucumber-json", "no feature has elements");
  }
  return reportFrom(features, fail);
}

function reportFrom(
  features: z.infer<typeof ReportSchema>,
  fail: (code: CucumberJsonParseErrorCode, detail: string) => CucumberJsonParseError,
): ParsedReport {
  const suites: ParsedSuite[] = [];
  let caseCount = 0;
  const matcher: Matcher = { budget: MATCH_BUDGET, cache: new Map() };
  for (const feature of features) {
    const featureName = cut(feature.name ?? feature.uri ?? feature.id ?? "");
    const groups = scenarioGroups(feature.elements ?? []);
    const outlines = new Map<string, OutlineTable>();
    const cases: ParsedCase[] = [];
    let start: string | undefined;
    for (const group of groups) {
      if (++caseCount > MAX_CUCUMBER_CASES) {
        throw fail("too-large", `more than ${MAX_CUCUMBER_CASES} scenarios`);
      }
      const last = group.at(-1)?.element;
      if (last === undefined) continue;
      const name = cut(scenarioName(last, outlines, matcher));
      cases.push(caseFrom(name, featureName, feature.uri, group));
      for (const { element } of group) {
        if (earlier(element.start_timestamp, start)) start = element.start_timestamp;
      }
    }
    const durations = cases.flatMap((c) => (c.durationMs === undefined ? [] : [c.durationMs]));
    const suite: ParsedSuite = {
      name: featureName,
      durationMs: durations.reduce((sum, ms) => sum + ms, 0),
      properties: {},
      cases,
      suites: [],
    };
    if (start !== undefined) suite.timestamp = start;
    suites.push(suite);
  }
  return { format: "junit", suites, properties: {} };
}

interface Scenario {
  element: Element;
  /** Steps of the background elements that came right before this scenario. */
  background: Item[];
}

/**
 * Scenarios in file order, each with the background that precedes it. Copies of one scenario (same
 * id and line) are one group, oldest first; an element without id and line is its own group.
 */
function scenarioGroups(elements: Element[]): Scenario[][] {
  const groups = new Map<string, Scenario[]>();
  let background: Item[] = [];
  let unnamed = 0;
  for (const element of elements) {
    if (element.type === "background") {
      for (const item of element.steps ?? []) {
        if (background.length >= MAX_STEPS) break;
        background.push(item);
      }
      continue;
    }
    if (element.type !== undefined && element.type !== "scenario") continue;
    const key =
      element.id === undefined && element.line === undefined
        ? `#${unnamed++}`
        : JSON.stringify([element.id ?? null, element.line ?? null, element.name ?? null]);
    const group = groups.get(key) ?? [];
    group.push({ element, background });
    groups.set(key, group);
    background = [];
  }
  return [...groups.values()];
}

interface OutlineTable {
  table: number;
  examples: string;
  row: number;
}

/**
 * The name the JUnit formatter gives the scenario. A plain scenario is just its name. An outline
 * row has id `feature;outline-slug;examples-slug;row` (cucumber-jvm; the first example row is 2),
 * and the JSON only holds the row's own name, so the outline's name is rebuilt from the slug
 * (`templateFromSlug`) and the row is `#<table>.<row - 1>`. The table number counts up when the
 * examples name changes or the row number does not grow. When the name cannot be rebuilt the row's own name is kept.
 */
function scenarioName(
  element: Element,
  outlines: Map<string, OutlineTable>,
  matcher: Matcher,
): string {
  const name = element.name ?? "";
  const id = element.id ?? "";
  if (id.length > MAX_ID) return name;
  const parts = id.split(";");
  const rowText = parts.at(-1) ?? "";
  if (parts.length < 4 || !/^\d{1,9}$/.test(rowText) || Number(rowText) < 2) return name;
  const row = Number(rowText);
  const slug = parts.at(-3) ?? "";
  const examples = parts.at(-2) ?? "";

  const key = parts.slice(0, -2).join(";");
  const seen = outlines.get(key);
  const table =
    seen === undefined
      ? 1
      : seen.examples !== examples || row <= seen.row
        ? seen.table + 1
        : seen.table;
  outlines.set(key, { table, examples, row });

  const template = templateFromSlug(slug, name, matcher);
  if (template === undefined) return name;
  const label = `${template} - #${table}.${row - 1}`;
  return template === name ? label : `${label}: ${name}`;
}

/** Work left for rebuilding outline names in this file, and the answers already found. */
interface Matcher {
  budget: number;
  cache: Map<string, string | undefined>;
}

const isAlphanumeric = (char: string) => /[\p{L}\p{N}]/u.test(char);

/** Does the slug text `literal` describe `text` at `at`? A slug is the name in lower case with each blank, quote, comma and so on as "-". */
function slugFits(text: string, at: number, literal: string, matcher: Matcher): boolean {
  if (at < 0 || at + literal.length > text.length) return false;
  matcher.budget -= 1;
  for (let i = 0; i < literal.length; i++) {
    if (--matcher.budget < 0) return false;
    const char = text.charAt(at + i);
    const wanted = literal.charAt(i);
    if (wanted === "-" ? isAlphanumeric(char) : char.toLowerCase() !== wanted) return false;
  }
  return true;
}

/**
 * The outline name (`Login is rejected when <reason>`) from its lower-case slug
 * (`login-is-rejected-when-<reason>`) and the row's own name: the letters come from the row name,
 * the `<placeholders>` from the slug (so they keep the slug's lower case). The first literal
 * part sits at the start, the last at the end and the others at their first match. That is
 * quadratic in the worst case, so names and slugs are at most 200 characters, equal answers are
 * cached and the whole file shares a budget of comparisons (`MATCH_BUDGET`); once it is spent every
 * row keeps its own name.
 */
function templateFromSlug(slug: string, rowName: string, matcher: Matcher): string | undefined {
  if (slug === "" || slug.length > MAX_OUTLINE_NAME || rowName.length > MAX_OUTLINE_NAME) {
    return undefined;
  }
  const key = `${slug}\0${rowName}`;
  if (matcher.cache.has(key)) return matcher.cache.get(key);
  const found = matchSlug(slug, rowName, matcher);
  // An answer cut short by the budget is not a real answer, so it is not remembered.
  if (matcher.budget >= 0) matcher.cache.set(key, found);
  return found;
}

function matchSlug(slug: string, rowName: string, matcher: Matcher): string | undefined {
  const tokens = slug.split(/(<[^<>]*>)/);
  const literals = tokens.filter((_, index) => index % 2 === 0);
  const placeholders = tokens.filter((_, index) => index % 2 === 1);
  if (placeholders.length > MAX_PLACEHOLDERS) return undefined;

  const first = literals[0] ?? "";
  if (!slugFits(rowName, 0, first, matcher)) return undefined;
  if (placeholders.length === 0) return first.length === rowName.length ? rowName : undefined;

  const last = literals.at(-1) ?? "";
  const lastAt = rowName.length - last.length;
  if (lastAt < first.length || !slugFits(rowName, lastAt, last, matcher)) return undefined;

  const out = [rowName.slice(0, first.length)];
  let position = first.length;
  for (let i = 0; i < placeholders.length; i++) {
    out.push(placeholders[i] ?? "");
    if (i === placeholders.length - 1) {
      out.push(rowName.slice(lastAt));
      break;
    }
    const literal = literals[i + 1] ?? "";
    let at = position;
    while (at + literal.length <= lastAt && !slugFits(rowName, at, literal, matcher)) at++;
    if (at + literal.length > lastAt) return undefined;
    out.push(rowName.slice(at, at + literal.length));
    position = at + literal.length;
  }
  return out.join("");
}

/** Is `candidate` a real time that is before `best` (or `best` is not set)? */
function earlier(candidate: string | undefined, best: string | undefined): boolean {
  const time = candidate === undefined ? Number.NaN : Date.parse(candidate);
  if (!Number.isFinite(time)) return false;
  return best === undefined || time < Date.parse(best);
}

interface Try {
  status: Status;
  items: Item[];
}

/** Hooks before the scenario run first, then the background, the steps and the hooks after. */
function itemsOf({ element, background }: Scenario): Item[] {
  return [
    ...(element.before ?? []).slice(0, MAX_STEPS),
    ...background,
    ...(element.steps ?? []).slice(0, MAX_STEPS),
    ...(element.after ?? []).slice(0, MAX_STEPS),
  ];
}

const statusOf = (item: Item) => (item.result?.status ?? "").toLowerCase();
const isGood = (status: string) => status === "passed" || status === "skipped";

/** The JUnit formatter's rule: the most severe result decides; only passed and skipped are not failures. */
function verdict(items: Item[]): Status {
  let skipped = false;
  for (const item of items) {
    if (item.result === undefined) continue;
    const status = statusOf(item);
    if (!isGood(status)) return "failed";
    if (status === "skipped") skipped = true;
  }
  return skipped ? "skipped" : "passed";
}

function caseFrom(
  name: string,
  classname: string,
  uri: string | undefined,
  group: Scenario[],
): ParsedCase {
  // Only the newest tries are kept.
  const tries: Try[] = group.slice(-MAX_CUCUMBER_ATTEMPTS).map((scenario) => {
    const items = itemsOf(scenario);
    return { status: verdict(items), items };
  });
  const final = tries.at(-1) ?? { status: "passed" as Status, items: [] };
  const earlierKind: Attempt["kind"] = final.status === "passed" ? "flaky" : "rerun";
  const earlierTries = tries
    .slice(0, -1)
    .filter((attempt) => attempt.status === "failed")
    .map((attempt) => attemptFrom(attempt, earlierKind));
  const primary = attemptFrom(final, "primary");

  const testCase: ParsedCase = {
    name,
    classname,
    status: final.status,
    attempts: [...earlierTries, primary],
  };
  if (uri !== undefined) testCase.file = cut(uri);
  if (primary.durationMs !== undefined) testCase.durationMs = primary.durationMs;
  if (final.status === "failed") {
    const failure: NonNullable<ParsedCase["failure"]> = {};
    if (primary.message !== undefined) failure.message = primary.message;
    if (primary.type !== undefined) failure.type = primary.type;
    if (primary.stack !== undefined) failure.stack = primary.stack;
    if (Object.keys(failure).length > 0) testCase.failure = failure;
  }
  if (primary.systemOut !== undefined) testCase.systemOut = primary.systemOut;
  return testCase;
}

function attemptFrom(attempt: Try, kind: Attempt["kind"]): Attempt {
  const result: Attempt = { status: attempt.status, kind };
  const duration = sumDurations(attempt.items);
  if (duration !== undefined) result.durationMs = duration;
  if (attempt.status === "failed") Object.assign(result, errorOf(attempt.items));
  const out = outputOf(attempt.items);
  if (out !== undefined) result.systemOut = out;
  return result;
}

/** A Java type is a dotted name before the first colon: `org.opentest4j.AssertionFailedError`. */
const JAVA_ERROR = /^([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+)(?::[ \t]*([\s\S]*))?$/;
/** Where the stack frames start: a line `\tat ...` or `    at ...`. */
const FIRST_FRAME = /\n[ \t]+at /;

function errorOf(items: Item[]): Pick<Attempt, "type" | "message" | "stack"> {
  const bad = items.find((item) => item.result !== undefined && !isGood(statusOf(item)));
  if (bad === undefined) return {};
  const raw = bad.result?.error_message;
  const stack = clean(raw, MAX_STACK);
  if (stack === undefined) {
    const what =
      bad.name === undefined
        ? `hook${bad.match?.location ? ` ${bad.match.location}` : ""}`
        : `${(bad.keyword ?? "").trim()} ${bad.name}`.trim();
    return { message: clean(`Step ${statusOf(bad)}: ${what}`, MAX_MESSAGE) ?? "Step failed" };
  }
  const head = stack.split(FIRST_FRAME, 1)[0] ?? stack;
  const java = JAVA_ERROR.exec(head);
  if (java === null) return { message: clean(head, MAX_MESSAGE) ?? head, stack };
  const result: Pick<Attempt, "type" | "message" | "stack"> = { type: java[1] ?? "", stack };
  const message = clean(java[2], MAX_MESSAGE);
  if (message !== undefined) result.message = message;
  return result;
}

function clean(text: string | undefined, max: number): string | undefined {
  if (text === undefined) return undefined;
  const cleaned = stripAnsi(text.slice(0, max)).trim();
  return cleaned === "" ? undefined : cleaned;
}

function outputOf(items: Item[]): string | undefined {
  let joined = "";
  for (const item of items) {
    for (const line of item.output ?? []) {
      if (typeof line !== "string") continue;
      joined += joined === "" ? line : `\n${line}`;
      if (joined.length >= MAX_OUTPUT) return joined.slice(0, MAX_OUTPUT);
    }
  }
  return joined.trim() === "" ? undefined : joined;
}

function sumDurations(items: Item[]): number | undefined {
  let nanoseconds = 0;
  let any = false;
  for (const item of items) {
    const duration = item.result?.duration;
    if (duration === undefined || !Number.isFinite(duration) || duration < 0) continue;
    nanoseconds += duration;
    any = true;
  }
  const ms = Math.round(nanoseconds / 1e6);
  return any && Number.isSafeInteger(ms) ? ms : undefined;
}
