import { readFileSync } from "node:fs";
import { glob, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import nodePath from "node:path";
import {
  type Bundle,
  type BundleMeta,
  bundleText,
  CucumberJsonParseError,
  groupFilesIntoRuns,
  JunitParseError,
  looksLikeCucumberJson,
  looksLikePlaywrightJson,
  MAX_BUNDLE_CHARS,
  MAX_BUNDLE_FILES,
  MAX_BUNDLE_RUNS,
  PlaywrightJsonParseError,
  parseCucumberJson,
  parseJunit,
  parsePlaywrightJson,
} from "@ftd/core";
import { ciMetadata, type Env } from "./ci-env";

export type RunPer = "dir" | "file" | "all";

export interface CollectOptions {
  patterns: string[];
  output: string;
  label?: string | undefined;
  commit?: string | undefined;
  branch?: string | undefined;
  startedAt?: string | undefined;
  runPer: RunPer;
  maxSizeMb: number;
}

export interface CollectDeps {
  env: Env;
  cwd: string;
  /** Tests inject these; the defaults read the real disk. */
  readText?: (path: string) => Promise<string>;
  readEventFile?: (path: string) => string | undefined;
  /** Largest bundle text in characters (the app's limit); tests use a small one. */
  maxBundleChars?: number;
}

export interface CollectResult {
  /** Undefined when no usable report was found; nothing is written then. */
  bundle?: Bundle;
  outputPath: string;
  runs: number;
  files: number;
  skipped: number;
  bytes: number;
  warnings: string[];
}

/** A limit or input problem the user can fix (exit 2); anything else is an I/O failure (exit 3). */
export class CollectError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CollectError";
  }
}

export const MAX_FILE_BYTES = 50 * 1024 * 1024;
/** Room for the JSON around one file (key names, indentation, commas). */
export const FILE_OVERHEAD = 64;
export const RUN_OVERHEAD = 256;

/** The slice of `node:path` the naming rules use, so tests can pass `win32` or `posix`. */
export type PathApi = Pick<
  typeof nodePath,
  "relative" | "isAbsolute" | "dirname" | "basename" | "sep" | "resolve"
>;

const isXml = (path: string): boolean => path.toLowerCase().endsWith(".xml");
const isJson = (path: string): boolean => path.toLowerCase().endsWith(".json");

class NotAReport extends Error {}

/**
 * Throws unless the text is a JUnit XML, Playwright JSON or Cucumber JSON report (decided from the
 * content, like the app does). The message is a short reason without file content.
 */
export function checkReport(text: string, fileName: string): void {
  try {
    if (looksLikePlaywrightJson(text)) parsePlaywrightJson(text, { fileName });
    else if (looksLikeCucumberJson(text)) parseCucumberJson(text, { fileName });
    else if (isJson(fileName)) throw new NotAReport("not a Playwright or Cucumber JSON report");
    else parseJunit(text, { fileName });
  } catch (error) {
    if (error instanceof NotAReport) throw error;
    const kind = looksLikePlaywrightJson(text)
      ? "Playwright JSON"
      : looksLikeCucumberJson(text)
        ? "Cucumber JSON"
        : "JUnit";
    const code =
      error instanceof JunitParseError ||
      error instanceof PlaywrightJsonParseError ||
      error instanceof CucumberJsonParseError
        ? error.code
        : "unreadable";
    throw new NotAReport(`not a usable ${kind} report (${code})`);
  }
}

/** The reason `checkReport` refused a file. */
export const reportProblem = (error: unknown): string =>
  error instanceof NotAReport ? error.message : "not a usable report (unreadable)";
const hasNodeModules = (path: string): boolean => path.split(/[\\/]+/).includes("node_modules");

async function expand(pattern: string, cwd: string, warnings: string[]): Promise<string[]> {
  // Windows shells hand over backslashes; there they are path separators (glob escapes are not supported).
  const normalized = nodePath.sep === "\\" ? pattern.replaceAll("\\", "/") : pattern;
  const recursive = normalized.includes("**");
  const wantsModules = hasNodeModules(normalized);
  const found: string[] = [];
  for await (const match of glob(normalized, { cwd })) {
    const path = nodePath.resolve(cwd, match);
    if (!wantsModules && hasNodeModules(nodePath.relative(cwd, path))) continue;
    // A recursive pattern already lists the files below a folder; walking it again is wasted work.
    // An explicit .json file is read only if its content is a report; folders are only searched for .xml.
    if (isXml(path) || isJson(path)) {
      const info = await stat(path).catch(() => undefined);
      if (info?.isFile()) found.push(path);
    } else if (!recursive) {
      const info = await stat(path).catch(() => undefined);
      if (!info?.isDirectory()) continue;
      for await (const inner of glob("**/*.xml", { cwd: path })) {
        const innerPath = nodePath.resolve(path, inner);
        if (wantsModules || !hasNodeModules(nodePath.relative(cwd, innerPath))) {
          found.push(innerPath);
        }
      }
    }
  }
  if (found.length === 0) warnings.push(`No report files match "${pattern}".`);
  return found;
}

function commonFolder(paths: string[], api: PathApi): string {
  const split = paths.map((path) => api.dirname(path).split(api.sep));
  const first = split[0] ?? [];
  let length = first.length;
  for (const parts of split) {
    let i = 0;
    while (i < length && parts[i] === first[i]) i++;
    length = i;
  }
  return first.slice(0, length).join(api.sep);
}

/** FNV-1a: a short, stable tag so same-named files from different folders stay apart. */
function shortHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/**
 * Names relative to the working folder with `/`. If some file is outside it, the common folder of
 * all files is the base. If that base is a filesystem root (or there is none), or a name would
 * still be absolute or climb out (another drive), the file is named `external/<hash>/<basename>`:
 * a path, a drive or a home folder is never written.
 */
export function relativeNames(
  paths: string[],
  cwd: string,
  api: PathApi = nodePath,
): Map<string, string> {
  const inside = (path: string) => {
    const rel = api.relative(cwd, path);
    return rel !== "" && !rel.startsWith("..") && !api.isAbsolute(rel);
  };
  const common = commonFolder(paths, api);
  const rootLike = common === "" || api.dirname(common) === common;
  const base = paths.every(inside) ? cwd : rootLike ? undefined : common;
  const names = new Map<string, string>();
  for (const path of paths) {
    const rel = base === undefined ? undefined : api.relative(base, path);
    const usable = rel !== undefined && rel !== "" && !rel.startsWith("..") && !api.isAbsolute(rel);
    names.set(
      path,
      usable ? rel.split(api.sep).join("/") : `external/${shortHash(path)}/${api.basename(path)}`,
    );
  }
  return names;
}

function groupRuns(files: { name: string; text: string }[], runPer: RunPer) {
  if (runPer === "all") return [{ name: "all", files }];
  if (runPer === "file") return files.map((file) => ({ name: file.name, files: [file] }));
  return groupFilesIntoRuns(files.map((file) => ({ path: file.name, text: file.text }))).map(
    (run) => ({ name: run.name, files: run.files.map((f) => ({ name: f.name, text: f.text })) }),
  );
}

const byName = (a: { name: string }, b: { name: string }) =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : 0;

const readEvent = (path: string): string | undefined => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
};

/** Reads, checks and groups reports into a bundle (not written yet). Throws `CollectError` for limits the user can fix. */
export async function collectBundle(
  options: CollectOptions,
  deps: CollectDeps,
): Promise<CollectResult> {
  const warnings: string[] = [];
  const outputPath = nodePath.resolve(deps.cwd, options.output);
  const maxChars = deps.maxBundleChars ?? MAX_BUNDLE_CHARS;
  const readText = deps.readText ?? ((path: string) => readFile(path, "utf8"));
  const matched = new Set<string>();
  for (const pattern of options.patterns) {
    for (const path of await expand(pattern, deps.cwd, warnings)) matched.add(path);
  }
  if (matched.has(outputPath)) throw new CollectError("the output file is also an input");
  const paths = [...matched].sort();
  const names = relativeNames(paths, deps.cwd);
  const maxBytes = options.maxSizeMb * 1024 * 1024;

  const files: { name: string; text: string }[] = [];
  let bytes = 0;
  // Size of the JSON the app will read: escaped text, not raw bytes (quotes and newlines grow).
  let jsonChars = RUN_OVERHEAD;
  let skipped = 0;
  const skip = (name: string, reason: string) => {
    warnings.push(`Skipped ${name}: ${reason}.`);
    skipped++;
  };
  for (const path of paths) {
    const name = names.get(path) ?? "report.xml";
    try {
      const size = (await stat(path)).size;
      if (size > MAX_FILE_BYTES) {
        skip(name, "larger than 50 MB");
      } else if (bytes + size > maxBytes) {
        skip(name, `the bundle would be over ${options.maxSizeMb} MB`);
      } else {
        const text = await readText(path);
        const cost = JSON.stringify(text).length + JSON.stringify(name).length + FILE_OVERHEAD;
        try {
          checkReport(text, name);
        } catch (error) {
          skip(name, reportProblem(error));
          continue;
        }
        if (jsonChars + cost > maxChars) {
          skip(name, `the bundle would be over ${Math.round(maxChars / 1048576)} MB of JSON`);
        } else {
          files.push({ name, text });
          bytes += size;
          jsonChars += cost;
        }
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "ERROR";
      skip(name, `could not be read (${code})`);
    }
  }
  if (files.length === 0) {
    return { outputPath, runs: 0, files: 0, skipped, bytes, warnings };
  }

  const runs = groupRuns(files, options.runPer)
    .map((run) => ({ name: run.name, files: [...run.files].sort(byName) }))
    .sort(byName);
  if (runs.length > MAX_BUNDLE_RUNS || files.length > MAX_BUNDLE_FILES) {
    throw new CollectError(
      `too many reports for one bundle (limit ${MAX_BUNDLE_RUNS} runs and ${MAX_BUNDLE_FILES} files). Narrow the patterns`,
    );
  }

  // The environment describes one CI job, so it only applies when the bundle is one run.
  const env = ciMetadata(deps.env, deps.readEventFile ?? readEvent);
  const meta: BundleMeta = {};
  if (env !== undefined) {
    warnings.push(...env.warnings);
    if (runs.length === 1) Object.assign(meta, env.meta);
    else {
      warnings.push(
        `CI metadata from ${env.provider} not applied: ${runs.length} runs (use --run-per all).`,
      );
    }
  }
  if (options.label !== undefined) {
    if (runs.length === 1) meta.label = options.label;
    else warnings.push(`--label ignored: ${runs.length} runs (use --run-per all).`);
  }
  if (options.commit !== undefined) meta.commit = options.commit;
  if (options.branch !== undefined) meta.branch = options.branch;
  if (options.startedAt !== undefined) meta.startedAt = options.startedAt;

  const bundle: Bundle = {
    format: "ftd-bundle",
    version: 1,
    runs: runs.map((run) => ({
      meta: { ...meta },
      files: run.files.map((file) => ({ name: file.name, content: file.text })),
    })),
  };
  for (const name of dropUntilFits(bundle, maxChars)) {
    skip(name, "the bundle would be over the size limit");
  }
  const count = bundle.runs.reduce((sum, run) => sum + run.files.length, 0);
  if (count === 0) return { outputPath, runs: 0, files: 0, skipped, bytes, warnings };
  return { bundle, outputPath, runs: bundle.runs.length, files: count, skipped, bytes, warnings };
}

/**
 * The size estimate made while reading can be a little off; the real text must fit what the app
 * accepts. Drops the last files until it does and returns their names.
 */
export function dropUntilFits(bundle: Bundle, maxChars: number): string[] {
  const dropped: string[] = [];
  while (bundleText(bundle).length > maxChars) {
    const last = bundle.runs.at(-1);
    const file = last?.files.pop();
    if (last === undefined || file === undefined) break;
    if (last.files.length === 0) bundle.runs.pop();
    dropped.push(file.name);
  }
  return dropped;
}

export async function writeBundle(path: string, bundle: Bundle): Promise<void> {
  await mkdir(nodePath.dirname(path), { recursive: true });
  await writeFile(path, bundleText(bundle), "utf8");
}
