import type { Attempt, ParsedCase, ParsedReport, ParsedSuite, Status } from "../model/types";
import {
  attribute,
  childrenOf,
  findForbiddenMarkup,
  findSyntaxError,
  parseXmlTree,
  tagName,
  textOf,
  type XmlNode,
} from "./xml";

export type JunitParseErrorCode = "invalid-xml" | "not-junit" | "empty" | "too-large";

export class JunitParseError extends Error {
  readonly code: JunitParseErrorCode;

  constructor(code: JunitParseErrorCode, detail: string, fileName?: string) {
    super(fileName ? `${fileName}: ${detail}` : detail);
    this.name = "JunitParseError";
    this.code = code;
  }
}

export interface ParseJunitOptions {
  fileName?: string;
  maxBytes?: number;
}

const DEFAULT_MAX_BYTES = 50 * 1024 * 1024;

export function parseJunit(xml: string, opts: ParseJunitOptions = {}): ParsedReport {
  const fail = (code: JunitParseErrorCode, detail: string) =>
    new JunitParseError(code, detail, opts.fileName);

  if (exceedsBytes(xml, opts.maxBytes ?? DEFAULT_MAX_BYTES)) {
    throw fail("too-large", "report is larger than the size limit");
  }
  const text = xml.replace(/^\uFEFF/, "");
  if (text.trim() === "") throw fail("empty", "report is empty");
  const forbidden = findForbiddenMarkup(text);
  if (forbidden) throw fail("invalid-xml", forbidden);
  const syntaxError = findSyntaxError(text);
  if (syntaxError) throw fail("invalid-xml", syntaxError);

  try {
    return reportFrom(parseXmlTree(text), fail);
  } catch (error) {
    if (error instanceof JunitParseError) throw error;
    throw fail("invalid-xml", error instanceof Error ? error.message : "cannot parse XML");
  }
}

function reportFrom(
  tree: XmlNode[],
  fail: (code: JunitParseErrorCode, detail: string) => JunitParseError,
): ParsedReport {
  const root = tree.find((node) => !tagName(node)?.startsWith("?"));
  const rootTag = root && tagName(root);
  if (!root || (rootTag !== "testsuites" && rootTag !== "testsuite")) {
    throw fail("not-junit", `root element is <${rootTag ?? "none"}>, expected <testsuites>`);
  }
  return rootTag === "testsuite" ? reportFromSuiteRoot(root) : reportFromSuitesRoot(root);
}

/** All test cases of the report in document order (a suite's own cases before its nested suites). */
export function flattenCases(report: ParsedReport): ParsedCase[] {
  const collect = (suite: ParsedSuite): ParsedCase[] => [
    ...suite.cases,
    ...suite.suites.flatMap(collect),
  ];
  return report.suites.flatMap(collect);
}

function reportFromSuiteRoot(root: XmlNode): ParsedReport {
  return { format: "junit", suites: [suiteFrom(root)], properties: {} };
}

function reportFromSuitesRoot(root: XmlNode): ParsedReport {
  const children = childrenOf(root);
  const totals = compact({
    tests: toCount(attribute(root, "tests")),
    failures: toCount(attribute(root, "failures")),
    errors: toCount(attribute(root, "errors")),
    skipped: toCount(attribute(root, "skipped")),
    durationMs: toDurationMs(attribute(root, "time")),
  });
  // Some producers put <testcase> straight under <testsuites>; keep them in a synthetic suite.
  const suites = children.filter(isTag("testsuite")).map(suiteFrom);
  const looseCases = children.filter(isTag("testcase")).map(caseFrom);
  if (looseCases.length > 0) {
    suites.push({
      name: attribute(root, "name") ?? "",
      properties: {},
      cases: looseCases,
      suites: [],
    });
  }
  return compact({
    format: "junit" as const,
    name: attribute(root, "name") || undefined,
    suites,
    properties: propertiesOf(children),
    totals: Object.keys(totals).length > 0 ? totals : undefined,
  });
}

function suiteFrom(node: XmlNode): ParsedSuite {
  const children = childrenOf(node);
  return compact({
    name: attribute(node, "name") ?? "",
    file: attribute(node, "file"),
    timestamp: attribute(node, "timestamp"),
    hostname: attribute(node, "hostname"),
    durationMs: toDurationMs(attribute(node, "time")),
    properties: propertiesOf(children),
    systemOut: streamOf(children, "system-out"),
    systemErr: streamOf(children, "system-err"),
    cases: children.filter(isTag("testcase")).map(caseFrom),
    suites: children.filter(isTag("testsuite")).map(suiteFrom),
  });
}

const FAILING_TAGS = new Set(["failure", "error"]);
const RETRY_ATTEMPTS: Record<string, { status: Status; kind: "flaky" | "rerun" }> = {
  flakyFailure: { status: "failed", kind: "flaky" },
  flakyError: { status: "error", kind: "flaky" },
  rerunFailure: { status: "failed", kind: "rerun" },
  rerunError: { status: "error", kind: "rerun" },
};

/**
 * Status precedence is error > failure > skipped > passed. The winning element (the first
 * <error>, else the first <failure>, else <skipped>) is the primary attempt and sets the status.
 * Attempts are in run order: flaky attempts (they failed before the final pass), the primary,
 * other <failure>/<error> elements of the same run (kind "extra"), then rerun attempts.
 */
function caseFrom(node: XmlNode): ParsedCase {
  const children = childrenOf(node);
  const durationMs = toDurationMs(attribute(node, "time"));

  const failing = children.filter((child) => FAILING_TAGS.has(tagName(child) ?? ""));
  const winner =
    failing.find(isTag("error")) ??
    failing.find(isTag("failure")) ??
    children.find(isTag("skipped"));
  const status: Status = winner ? statusOf(tagName(winner)) : "passed";
  const primary: Attempt = compact({
    ...(winner && attemptDetails(winner)),
    status,
    kind: "primary" as const,
    durationMs,
  });

  const flaky: Attempt[] = [];
  const extras: Attempt[] = [];
  const reruns: Attempt[] = [];
  for (const child of children) {
    const tag = tagName(child) ?? "";
    if (child === winner) continue;
    if (FAILING_TAGS.has(tag)) {
      extras.push(
        compact({ ...attemptDetails(child), status: statusOf(tag), kind: "extra" as const }),
      );
    } else if (RETRY_ATTEMPTS[tag]) {
      const retry = RETRY_ATTEMPTS[tag];
      (retry.kind === "flaky" ? flaky : reruns).push(
        compact({ ...attemptDetails(child), ...retry }),
      );
    }
  }

  const properties = propertiesOf(children);
  const failure = compact({ message: primary.message, type: primary.type, stack: primary.stack });
  return compact({
    name: attribute(node, "name") ?? "",
    classname: attribute(node, "classname"),
    file: attribute(node, "file"),
    durationMs,
    status,
    attempts: [...flaky, primary, ...extras, ...reruns],
    failure:
      (status === "failed" || status === "error") && Object.keys(failure).length > 0
        ? failure
        : undefined,
    systemOut: streamOf(children, "system-out"),
    systemErr: streamOf(children, "system-err"),
    properties: Object.keys(properties).length > 0 ? properties : undefined,
  });
}

function statusOf(tag: string | undefined): Status {
  if (tag === "error") return "error";
  if (tag === "failure") return "failed";
  return "skipped";
}

function attemptDetails(element: XmlNode) {
  const nested = childrenOf(element);
  return {
    message: attribute(element, "message"),
    type: attribute(element, "type"),
    stack: textOf(element).trim() || undefined,
    systemOut: streamOf(nested, "system-out"),
    systemErr: streamOf(nested, "system-err"),
    durationMs: toDurationMs(attribute(element, "time")),
  };
}

function streamOf(children: XmlNode[], tag: "system-out" | "system-err"): string | undefined {
  const text = children.filter(isTag(tag)).map(textOf).join("");
  return text.trim() === "" ? undefined : text;
}

function propertiesOf(siblings: XmlNode[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const container of siblings.filter(isTag("properties"))) {
    for (const property of childrenOf(container).filter(isTag("property"))) {
      const name = attribute(property, "name");
      if (name === undefined) continue;
      // defineProperty so a property named "__proto__" is stored as data, never as the prototype.
      Object.defineProperty(result, name, {
        value: attribute(property, "value") ?? textOf(property),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }
  return result;
}

function isTag(tag: string) {
  return (node: XmlNode) => tagName(node) === tag;
}

/** Seconds as written by producers ("0.355", "1,234.5") to whole milliseconds. */
const THOUSANDS_GROUPED = /^[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/;

/** Seconds as written by producers ("0.355", "1,234.5", "0,355") to whole milliseconds. */
function toDurationMs(seconds: string | undefined): number | undefined {
  if (seconds === undefined) return undefined;
  const trimmed = seconds.trim();
  // A comma is a thousands separator only in the grouped form; otherwise it is a decimal comma.
  const cleaned = THOUSANDS_GROUPED.test(trimmed)
    ? trimmed.replaceAll(",", "")
    : trimmed.replace(",", ".");
  const value = cleaned === "" ? Number.NaN : Number(cleaned);
  const ms = Math.round(value * 1000);
  return Number.isSafeInteger(ms) && ms >= 0 ? ms : undefined;
}

function toCount(text: string | undefined): number | undefined {
  const value = text?.trim() ? Number(text) : Number.NaN;
  return Number.isInteger(value) && value >= 0 ? value : undefined;
}

export function exceedsBytes(xml: string, maxBytes: number): boolean {
  if (xml.length > maxBytes) return true;
  // UTF-8 uses at most 3 bytes per UTF-16 unit, so only measure exactly when it could matter.
  return xml.length * 3 > maxBytes && utf8Length(xml) > maxBytes;
}

function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4; // surrogate pair
      i++;
    } else bytes += 3;
  }
  return bytes;
}

function compact<T extends object>(value: T): T {
  for (const key of Object.keys(value) as (keyof T)[]) {
    if (value[key] === undefined) delete value[key];
  }
  return value;
}
