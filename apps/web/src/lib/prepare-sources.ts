import {
  type AnalyzeRun,
  DEFAULT_MAX_TOTAL_CHARS,
  groupFilesIntoRuns,
  MAX_SKIP_TEXT,
  type RunMeta,
  type SkippedFile,
  singleLine,
} from "./core";
import { extractZip } from "./zip-safety";

export interface SourceInput {
  files: { path: string; text: string }[];
  /** Whole `.zip` files; `name` is the path shown to the user and the prefix of every entry. */
  zips: { name: string; data: ArrayBuffer }[];
  /** Known metadata per run, keyed by run name (a GitHub fetch puts its runs under `run-<id>`). */
  hints?: Record<string, Partial<RunMeta>>;
}

export interface PreparedSources {
  runs: AnalyzeRun[];
  /** Zip problems, shaped like the analyzer's skipped files. */
  skipped: SkippedFile[];
  /** Non-`.xml` zip entries left out without a message. */
  ignored: number;
}

/** Unzips (with the safety rules) and groups everything into runs. Runs in the worker. */
export function prepareSources(
  input: SourceInput,
  /** Text already taken from the shared import budget (project files), so `.json` plus zips cannot pass the cap. */
  reservedChars = 0,
): PreparedSources {
  const files = [...input.files];
  const skipped: SkippedFile[] = [];
  let ignored = 0;
  let budget =
    DEFAULT_MAX_TOTAL_CHARS -
    reservedChars -
    files.reduce((sum, file) => sum + file.text.length, 0);
  for (const zip of input.zips) {
    const extracted = extractZip(new Uint8Array(zip.data), zip.name, {
      maxTotalBytes: Math.max(0, budget),
    });
    budget -= extracted.bytes;
    ignored += extracted.ignored;
    files.push(...extracted.files);
    for (const entry of extracted.skipped) {
      skipped.push({
        file: singleLine(entry.file, MAX_SKIP_TEXT),
        run: singleLine(zip.name, MAX_SKIP_TEXT),
        reason: singleLine(entry.reason, MAX_SKIP_TEXT),
      });
    }
  }
  return { runs: groupFilesIntoRuns(files), skipped, ignored };
}
