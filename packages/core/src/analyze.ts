import { clusterFailures, withSignatures } from "./cluster";
import { durationStats } from "./durations";
import { singleLine } from "./export/escape";
import { looksLikeSha, mergeRuns, type RunInput, runMetaFromFiles } from "./merge";
import type { Cluster, DurationRow, MergeResult, RunMeta, TestStats } from "./model/types";
import { adaptReport } from "./parse/adapters";
import {
  CucumberJsonParseError,
  type CucumberJsonParseErrorCode,
  looksLikeCucumberJson,
  parseCucumberJson,
} from "./parse/cucumber-json";
import { JunitParseError, type JunitParseErrorCode, parseJunit } from "./parse/junit";
import {
  looksLikePlaywrightJson,
  PlaywrightJsonParseError,
  type PlaywrightJsonParseErrorCode,
  parsePlaywrightJson,
} from "./parse/playwright-json";
import { scoreTests } from "./score";

export interface AnalyzeFile {
  /** Path inside the upload or zip, folders included. */
  name: string;
  text: string;
}

export interface AnalyzeRun {
  name: string;
  files: AnalyzeFile[];
}

export interface AnalyzeProgress {
  done: number;
  total: number;
  file?: string;
}

export interface AnalyzeOptions {
  onProgress?: (progress: AnalyzeProgress) => void;
  /** Known metadata per run, keyed by `AnalyzeRun.name` (GitHub fetch, CLI bundle, the user). */
  hints?: Record<string, Partial<RunMeta>>;
  /** Files past this count are skipped. Default `DEFAULT_MAX_FILES`. */
  maxFiles?: number;
  /** Total text length (UTF-16 units, about bytes for XML) past which files are skipped. Default `DEFAULT_MAX_TOTAL_CHARS`. */
  maxTotalChars?: number;
  /** Project id on the merged runs. Default `mergeRuns`' own default. */
  projectId?: string;
}

export const DEFAULT_MAX_FILES = 5000;
export const DEFAULT_MAX_TOTAL_CHARS = 200 * 1024 * 1024;
/** File names and reasons come from untrusted input and are shown in the UI. */
export const MAX_SKIP_TEXT = 200;

export interface SkippedFile {
  file: string;
  run: string;
  reason: string;
  code?: JunitParseErrorCode | PlaywrightJsonParseErrorCode | CucumberJsonParseErrorCode;
}

/** Plain data only (no classes, Maps or functions), so it crosses a Worker boundary as is. */
export interface AnalysisResult {
  merge: MergeResult;
  stats: TestStats[];
  clusters: Cluster[];
  durations: DurationRow[];
  skipped: SkippedFile[];
}

const REASONS: Record<JunitParseErrorCode, string> = {
  "invalid-xml": "Not valid XML",
  "not-junit": "Not a JUnit report",
  empty: "The file is empty",
  "too-large": "The file is larger than the size limit",
};

const JSON_REASONS: Record<PlaywrightJsonParseErrorCode, string> = {
  "invalid-json": "Not valid JSON",
  "not-playwright-json": "Not a Playwright JSON report",
  empty: "The file is empty",
  "too-large": "The file is larger than the size limit",
};

const CUCUMBER_REASONS: Record<CucumberJsonParseErrorCode, string> = {
  "invalid-json": "Not valid JSON",
  "not-cucumber-json": "Not a Cucumber JSON report",
  empty: "The file is empty",
  "too-large": "The file is larger than the size limit",
};

type Why = {
  reason: string;
  code?: JunitParseErrorCode | PlaywrightJsonParseErrorCode | CucumberJsonParseErrorCode;
};

function reasonOf(error: unknown, fileName: string): Why {
  if (error instanceof CucumberJsonParseError) {
    const detail = error.message.startsWith(`${fileName}: `)
      ? error.message.slice(fileName.length + 2)
      : error.message;
    const base = CUCUMBER_REASONS[error.code];
    return {
      reason: error.code === "empty" || error.code === "too-large" ? base : `${base}: ${detail}`,
      code: error.code,
    };
  }
  if (error instanceof PlaywrightJsonParseError) {
    const detail = error.message.startsWith(`${fileName}: `)
      ? error.message.slice(fileName.length + 2)
      : error.message;
    const base = JSON_REASONS[error.code];
    return {
      reason: error.code === "empty" || error.code === "too-large" ? base : `${base}: ${detail}`,
      code: error.code,
    };
  }
  if (error instanceof JunitParseError) {
    const detail = error.message.startsWith(`${fileName}: `)
      ? error.message.slice(fileName.length + 2)
      : error.message;
    const base = REASONS[error.code];
    return {
      reason: error.code === "empty" || error.code === "too-large" ? base : `${base}: ${detail}`,
      code: error.code,
    };
  }
  const detail = error instanceof Error ? error.message : "unknown error";
  return { reason: `Could not read the file: ${detail}` };
}

function skippedFile(file: string, run: string, why: Why): SkippedFile {
  const entry: SkippedFile = {
    file: singleLine(file, MAX_SKIP_TEXT),
    run: singleLine(run, MAX_SKIP_TEXT),
    reason: singleLine(why.reason, MAX_SKIP_TEXT),
  };
  if (why.code !== undefined) entry.code = why.code;
  return entry;
}

function limitReached(
  accepted: number,
  acceptedChars: number,
  chars: number,
  maxFiles: number,
  maxTotalChars: number,
): { reason: string } | undefined {
  if (accepted >= maxFiles) return { reason: `Skipped: more than ${maxFiles} files in one import` };
  if (acceptedChars + chars > maxTotalChars) {
    return {
      reason: `Skipped: the import is over ${Math.round(maxTotalChars / 1048576)} MB in total`,
    };
  }
  return undefined;
}

/**
 * A Playwright JSON report (it starts with its "config" key), a Cucumber JSON report (an array of
 * features, decided from its first 2 KB) or else a JUnit XML file.
 */
function parseAndAdapt(file: AnalyzeFile) {
  if (looksLikePlaywrightJson(file.text)) {
    return adaptReport(parsePlaywrightJson(file.text, { fileName: file.name }), "playwright");
  }
  if (looksLikeCucumberJson(file.text)) {
    return adaptReport(parseCucumberJson(file.text, { fileName: file.name }), "cucumber");
  }
  return adaptReport(parseJunit(file.text, { fileName: file.name }));
}

/**
 * Parses every file (a bad file is skipped with a reason, never thrown), then metadata, merge,
 * score, clusters and durations. Files past the count or size cap are skipped with a reason. A run whose files were all skipped is left out of the merge.
 */
export function analyzeRuns(
  input: { runs: AnalyzeRun[] },
  options: AnalyzeOptions = {},
): AnalysisResult {
  const total = input.runs.reduce((sum, run) => sum + run.files.length, 0);
  const skipped: SkippedFile[] = [];
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;
  const maxTotalChars = options.maxTotalChars ?? DEFAULT_MAX_TOTAL_CHARS;
  let accepted = 0;
  let acceptedChars = 0;
  const inputs: RunInput[] = [];
  let done = 0;
  options.onProgress?.({ done, total });

  for (const run of input.runs) {
    const parsed: { name: string; report: ReturnType<typeof adaptReport> }[] = [];
    for (const file of run.files) {
      const limit = limitReached(
        accepted,
        acceptedChars,
        file.text.length,
        maxFiles,
        maxTotalChars,
      );
      if (limit !== undefined) {
        skipped.push(skippedFile(file.name, run.name, limit));
        done += 1;
        options.onProgress?.({ done, total, file: singleLine(file.name, MAX_SKIP_TEXT) });
        continue;
      }
      accepted += 1;
      acceptedChars += file.text.length;
      try {
        const report = parseAndAdapt(file);
        parsed.push({ name: file.name, report });
      } catch (error) {
        skipped.push(skippedFile(file.name, run.name, reasonOf(error, file.name)));
      }
      done += 1;
      options.onProgress?.({ done, total, file: singleLine(file.name, MAX_SKIP_TEXT) });
    }
    if (parsed.length === 0) continue;
    inputs.push({
      meta: runMetaFromFiles(parsed, options.hints?.[run.name]),
      files: parsed.map((p) => p.report),
    });
  }

  return {
    ...analyzeMerge(
      withSignatures(
        mergeRuns(inputs, options.projectId === undefined ? {} : { projectId: options.projectId }),
      ),
    ),
    skipped,
  };
}

/**
 * Everything derived from a merge: scores, clusters, durations. Used after parsing and after
 * loading saved data, so stored runs are the one source of truth and nothing derived is saved.
 */
export function analyzeMerge(merge: MergeResult): Omit<AnalysisResult, "skipped"> {
  const stats = scoreTests(merge);
  return {
    merge,
    stats,
    clusters: clusterFailures(merge).clusters,
    durations: durationStats(merge, stats),
  };
}

const RUN_FOLDER = /^run[-_ ]?\d+(?:[-_. ]|$)/i;

/** A folder that names one CI run: `run01`, `run-3`, `run02-45626333917`, or a bare commit SHA. */
const isRunFolder = (folder: string): boolean => RUN_FOLDER.test(folder) || looksLikeSha(folder);

/**
 * FR-1 grouping. A file under a run folder (the first folder on its path that matches
 * `run<N>` / `run-<N>` / `run<NN>-<id>` or is a commit SHA) belongs to that run together with
 * every file below the same folder path. Any other file is a run of its own. Runs keep the order
 * of their first file.
 */
export function groupFilesIntoRuns(files: { path: string; text: string }[]): AnalyzeRun[] {
  const runs = new Map<string, AnalyzeRun>();
  for (const file of files) {
    const parts = file.path.split(/[\\/]+/).filter((part) => part !== "");
    const folders = parts.slice(0, -1);
    const at = folders.findIndex(isRunFolder);
    const name = at === -1 ? parts.join("/") : folders.slice(0, at + 1).join("/");
    let run = runs.get(name);
    if (run === undefined) {
      run = { name, files: [] };
      runs.set(name, run);
    }
    run.files.push({ name: parts.join("/"), text: file.text });
  }
  return [...runs.values()];
}
