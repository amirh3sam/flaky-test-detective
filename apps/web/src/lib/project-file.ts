import {
  combineMerges,
  MAX_SKIP_TEXT,
  type MergeResult,
  PROJECT_FILE_EXTENSION,
  ProjectFileError,
  parseProjectFileText,
  projectFileText,
  type Run,
  type SkippedFile,
  singleLine,
  toProjectFile,
} from "./core";
import { fileDate } from "./export-actions";
import { DEFAULT_PROJECT_NAME } from "./storage-plan";

export const PROJECT_FILE_MIME = "application/json;charset=utf-8";
export const SAMPLE_PROJECT_NAME = "Sample project";

export const isProjectFilePath = (path: string): boolean => path.toLowerCase().endsWith(".json");

/** Splits dropped files into project files (`.json`) and everything else (XML and unknown types). */
export function splitProjectFiles<T extends { path: string }>(
  files: readonly T[],
): { projectFiles: T[]; others: T[] } {
  const projectFiles: T[] = [];
  const others: T[] = [];
  for (const file of files) (isProjectFilePath(file.path) ? projectFiles : others).push(file);
  return { projectFiles, others };
}

export interface ProjectFilesResult {
  merge: MergeResult;
  skipped: SkippedFile[];
  /** Runs of the files that were already in the same drop; they are kept once. */
  overlapRuns: number;
}

/** Reads project files: a bad one is skipped with a reason, never thrown. Runs in the worker. */
export function readProjectFiles(
  files: readonly { path: string; text: string }[],
  /** Run ids already in this drop (from XML reports). */
  knownRunIds: ReadonlySet<string> = new Set(),
): ProjectFilesResult {
  let merge: MergeResult = { runs: [], tests: [], results: [] };
  const skipped: SkippedFile[] = [];
  const known = new Set(knownRunIds);
  let overlapRuns = 0;
  for (const file of files) {
    try {
      const parsed = parseProjectFileText(file.text);
      for (const run of parsed.runs) {
        if (known.has(run.id)) overlapRuns += 1;
        else known.add(run.id);
      }
      merge = combineMerges(merge, parsed);
    } catch (error) {
      const reason =
        error instanceof ProjectFileError ? error.message : "The project file could not be read";
      skipped.push({
        file: singleLine(file.path, MAX_SKIP_TEXT),
        run: singleLine(file.path, MAX_SKIP_TEXT),
        reason: singleLine(reason, MAX_SKIP_TEXT),
      });
    }
  }
  return { merge, skipped, overlapRuns };
}

export function projectName(sample: boolean): string {
  return sample ? SAMPLE_PROJECT_NAME : DEFAULT_PROJECT_NAME;
}

export function projectFileName(
  runs: readonly Pick<Run, "startedAt">[],
  now: Date,
  sample: boolean,
): string {
  return `flaky-project${sample ? "-sample" : ""}-${fileDate(runs, now)}${PROJECT_FILE_EXTENSION}`;
}

export function buildProjectFile(merge: MergeResult, sample: boolean): string {
  return projectFileText(toProjectFile(merge, projectName(sample)));
}

export const overlapNote = (runs: number): string =>
  `${runs.toLocaleString("en-US")} ${runs === 1 ? "run was" : "runs were"} already present and skipped.`;
