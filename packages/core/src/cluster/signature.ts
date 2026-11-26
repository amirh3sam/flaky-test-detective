import type { Producer } from "../model/types";

/** Input caps keep every step linear, whatever a hostile report contains. */
const MAX_INPUT = 64 * 1024;
const MAX_LINE = 300;
const MAX_HEADLINE = 200;
const MAX_DETAIL = 100;
const FRAME_COUNT = 3;
const KIND_LINES = 25;
const KIND_CHARS = 2000;
const EXAMPLE_CHARS = 1000;
const EXAMPLE_DETAIL_LINES = 4;

// biome-ignore lint/suspicious/noControlCharactersInRegex: ANSI escape sequences start with ESC
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

export const stripAnsi = (text: string): string => text.replace(ANSI, "");

/**
 * Request/session ids: one-case letters mixed with digits, 8+ chars, standing alone (not part of a
 * file name, qualified name or camelCase identifier). Only used on message lines, never on frames.
 */
const ID_LOWER = /(?<![\w.$/-])(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{8,}(?![\w$]|\.[A-Za-z])/g;
const ID_UPPER = /(?<![\w.$/-])(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{8,}(?![\w$]|\.[A-Za-z])/g;
const NEVER = /(?!)/g;

/** Placeholders for ids, hex and numbers; the order matters (see DECISIONS "Failure clusters"). */
function scrub(text: string, { paths }: { paths: boolean }): string {
  let out = text
    .replace(/(https?:\/\/[^\s?#"'<>)]+)[?#][^\s"'<>)]*/g, "$1?<QUERY>")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<UUID>");
  if (paths) {
    out = out
      .replace(/(?<!\w)[A-Za-z]:[\\/][^\s"'<>|*?,;)\]]*/g, "<PATH>")
      .replace(/(?<![\w.:/<-])\/(?:[\w.@~+%-]+\/)+[\w.@~+%-]*/g, "<PATH>");
  }
  return (
    out
      .replace(
        /\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?/g,
        "<DATE>",
      )
      .replace(/(?<!\d)\d{1,2}:\d{2}:\d{2}(?:[.,]\d+)?/g, "<TIME>")
      .replace(/[\w<>.$-]*\/[\w-]*thread[\w-]*/gi, "<THREAD>")
      .replace(/<THREAD>(?:,\s*<THREAD>)+/g, "<THREAD>")
      .replace(/\b0x[0-9a-f]{4,}\b/gi, "<ADDR>")
      .replace(/\b(?=[0-9a-f]*[a-f])(?=[0-9a-f]*\d)[0-9a-f]{8,}\b/gi, "<HEX>")
      .replace(paths ? ID_LOWER : NEVER, "<ID>")
      .replace(paths ? ID_UPPER : NEVER, "<ID>")
      .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, "<IP>")
      .replace(/(<IP>|localhost|\b[a-z0-9-]+(?:\.[a-z0-9-]+)+):\d{2,5}\b/gi, "$1:<PORT>")
      .replace(/\bport([\s=:]+)\d+/gi, "port$1<PORT>")
      .replace(
        // HTTP status codes are signal, not noise: keep them when they are named as a status.
        /\b(Received|Error|status(?: code)?|HTTP(?:\/[\d.]+)?|code|returned|response|expected|but was)([\s:=<]{1,4})([45]\d\d)\b/gi,
        "$1$2<S$3>",
      )
      // `expected:<200>` (JUnit) already has brackets; keep one pair.
      .replace(/<(\d+(?:\.\d+)?)>/g, "<N>")
      .replace(/(?<![A-Za-z_\d])\d+(?:\.\d+)?/g, "<N>")
      .replace(/<S(\d{3})>/g, "$1")
  );
}

const compact = (line: string) => line.replace(/\s+/g, " ").trim();

function toLines(text: string | undefined): string[] {
  if (!text) return [];
  return stripAnsi(text.slice(0, MAX_INPUT))
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) =>
      line
        .slice(0, MAX_LINE * 2)
        .trim()
        .slice(0, MAX_LINE),
    );
}

const isJsOrJavaFrame = (line: string) =>
  /^at\s+(?!least\b|most\b|the\b)\S/.test(line) && /(?:\)|:\d+(?::\d+)?)$/.test(line);
/** Cucumber prints the Gherkin step as a frame (`at ✽.step text(...)`); it names the scenario, not the cause. */
const isGherkinFrame = (body: string) => body.startsWith("✽");
const PY_FILE_FRAME = /^File "([^"]*)", line \d+(?:, in (.*))?$/;
const PYTEST_FRAME = /^((?:[A-Za-z]:)?[^\s:"'<>|]+\.py):\d+:/;
const isFrame = (line: string) =>
  isJsOrJavaFrame(line) || PY_FILE_FRAME.test(line) || PYTEST_FRAME.test(line);

const isCodeFrame = (line: string) =>
  /^(?:>\s*)?\d+\s*\|/.test(line) || /^[|\s^~]+$/.test(line) || /^>\s{2,}/.test(line);
const isSeparator = (line: string) => /^[_=\-─━~\s]{4,}$/.test(line);
const isNoise = (line: string) =>
  /^\[[^\]]*\]\s*›/.test(line) ||
  /^(?:Error Context|Call log|Retry #\d+|Traceback \(most recent call last\))/.test(line) ||
  /^\.\.\. \d+ (?:more|common frames omitted)/.test(line) ||
  // Playwright lists attachments after the error ("attachment #2: trace (application/zip) ───").
  /^attachment #\d+:/.test(line) ||
  /^Usage:$|^npx playwright show-trace\b/.test(line) ||
  /(?:^|\/|\\)test-results(?:\/|\\)/.test(line);

const isMeaningful = (line: string) =>
  line !== "" && !isFrame(line) && !isCodeFrame(line) && !isSeparator(line) && !isNoise(line);

const withoutPytestPrefix = (line: string) => line.replace(/^E\s{2,}/, "");

const FRAMEWORK_JAVA =
  /^(?:[\w.-]+\/)?(?:(?:java|javax|jdk|sun)\.|com\.sun\.|(?:org\.junit|junit|org\.opentest4j|org\.gradle|worker\.org\.gradle|org\.apache\.maven\.surefire|org\.apache\.tools\.ant|org\.testng|io\.cucumber)\b)/;
const FRAMEWORK_PATH =
  /node_modules[\\/]|node:internal|\(node:|[\\/]internal[\\/]process|@playwright[\\/]test|playwright-core|[\\/]playwright[\\/]lib[\\/]|jest-(?:circus|runner|jasmine2|runtime|cli)|[\\/](?:_pytest|pytest|pluggy|xdist|execnet|pytest_rerunfailures)[\\/]|[\\/]lib[\\/]python[\d.]+[\\/](?!site-packages)/;

const isFrameworkFrame = (frame: string) =>
  FRAMEWORK_JAVA.test(frame) ||
  FRAMEWORK_PATH.test(frame) ||
  frame.includes("Native Method") ||
  frame.includes("Unknown Source");

const shortenPaths = (text: string) =>
  text.replace(/[^\s()"']+/g, (token) =>
    /[\\/]/.test(token)
      ? token
          .split(/[\\/]+/)
          .filter(Boolean)
          .slice(-2)
          .join("/")
      : token,
  );

function normalizeFrame(raw: string): string {
  const withoutPositions = raw.replace(/:\d+(?::\d+)?(?=\)?$)/, "");
  return compact(scrub(shortenPaths(withoutPositions), { paths: false }));
}

function topFrames(lines: string[], producer: Producer | undefined): string[] {
  const javaOrJs: string[] = [];
  const python: string[] = [];
  for (const line of lines) {
    if (isJsOrJavaFrame(line)) {
      const body = line.replace(/^at\s+/, "");
      if (!isFrameworkFrame(body) && !isGherkinFrame(body)) javaOrJs.push(normalizeFrame(body));
      continue;
    }
    const file = PY_FILE_FRAME.exec(line);
    const path = file?.[1] ?? PYTEST_FRAME.exec(line)?.[1];
    if (path === undefined || isFrameworkFrame(path.replace(/\\/g, "/"))) continue;
    python.push(normalizeFrame(file?.[2] ? `${path} in ${file[2]}` : path));
  }
  const isPython = producer === "pytest" || (python.length > 0 && javaOrJs.length === 0);
  // Python tracebacks list the innermost frame last; Java and JS list it first.
  return isPython ? python.slice(-FRAME_COUNT) : javaOrJs.slice(0, FRAME_COUNT);
}

function findHeadline(messageLines: string[], stackLines: string[]): string | undefined {
  const fromMessage = messageLines.find(isMeaningful);
  if (fromMessage !== undefined) return withoutPytestPrefix(fromMessage);
  const pytestLine = stackLines.find((line) => /^E\s{2,}\S/.test(line));
  if (pytestLine !== undefined) return withoutPytestPrefix(pytestLine);
  if (stackLines.some((line) => line.startsWith("Traceback (most recent call last)"))) {
    // The exception line is the last unindented line of a Python traceback.
    const last = stackLines.findLast(
      (line) => line !== "" && !isFrame(line) && !isNoise(line) && !/^\s/.test(line),
    );
    if (last !== undefined) return last;
  }
  return stackLines.find(isMeaningful);
}

const detailLine = (lines: string[], label: RegExp) => {
  const hit = lines.find((line) => label.test(line));
  return hit === undefined ? undefined : scrub(compact(hit), { paths: true }).slice(0, MAX_DETAIL);
};

export interface FailureFingerprint {
  signature: string;
  /** Cleaned error text without frames and source snippets, for kind detection. */
  kindText: string;
}

/**
 * Normalized fingerprint of one failure, or undefined when there is nothing to read.
 * Signature = first meaningful line, Playwright `Locator:` / `Received:` lines, the last
 * `Caused by:` line and the top 3 non-framework frames, volatile parts replaced by placeholders.
 */
export function failureFingerprint(
  message?: string,
  stack?: string,
  producer?: Producer,
): FailureFingerprint | undefined {
  const messageLines = toLines(message);
  const stackLines = toLines(stack);
  const headlineRaw = findHeadline(messageLines, stackLines);
  if (headlineRaw === undefined) return undefined;

  const all = [...messageLines, ...stackLines];
  // Scrub first: the "Error:" prefix is what marks `Error: 404 not found` as a status.
  const headline = scrub(compact(headlineRaw), { paths: true })
    .replace(/^Error:\s+/, "")
    .slice(0, MAX_HEADLINE);
  if (headline === "") return undefined;

  const parts = [headline];
  for (const label of [/^Locator:\s*\S/, /^Received:\s*\S/]) {
    const line = detailLine(all, label);
    if (line !== undefined) parts.push(line);
  }
  const caused = all.findLast((line) => /^Caused by:\s*\S/.test(line));
  if (caused !== undefined) {
    const cause = scrub(compact(caused), { paths: true }).slice(0, MAX_HEADLINE);
    if (!headline.includes(cause.replace(/^Caused by:\s*/, ""))) parts.push(cause);
  }
  for (const frame of topFrames(all, producer)) parts.push(`  at ${frame}`);

  const kindText = all
    .filter(isMeaningful)
    .slice(0, KIND_LINES)
    .map(withoutPytestPrefix)
    .join("\n")
    .slice(0, KIND_CHARS);
  return { signature: parts.join("\n"), kindText };
}

export function errorSignature(
  message?: string,
  stack?: string,
  producer?: Producer,
): string | undefined {
  return failureFingerprint(message, stack, producer)?.signature;
}

/** Readable sample of a failure: the original message, else the first readable stack lines. */
export function failureExample(message?: string, stack?: string): string {
  const text = message?.trim() ? stripAnsi(message.slice(0, MAX_INPUT)).trim() : "";
  const detail = toLines(stack).filter(isMeaningful);
  if (text === "") return detail.slice(0, 5).join("\n").slice(0, EXAMPLE_CHARS);
  // A short message such as Playwright's "expect(received).toBe(expected)" hides the cause
  // ("Received: 429") in the stack, so add the next meaningful lines the message doesn't have.
  const extra = [...new Set(detail)]
    .filter((line) => !text.includes(line) && !line.includes(text))
    .slice(0, EXAMPLE_DETAIL_LINES);
  return [text, ...extra].join("\n").slice(0, EXAMPLE_CHARS);
}
