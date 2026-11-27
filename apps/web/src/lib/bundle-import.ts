import {
  type AnalyzeRun,
  BUNDLE_EXTENSION,
  BundleError,
  bundleToRuns,
  MAX_SKIP_TEXT,
  parseBundleText,
  type RunMeta,
  type SkippedFile,
  singleLine,
} from "./core";

const BUNDLE_FORMAT_MARK = /"format"\s*:\s*"ftd-bundle"/;
const SNIFF_CHARS = 2048;

/** A `.ftd.json` name, or a JSON file that says `"format": "ftd-bundle"` near its start (the CLI writes it first). Everything else stays with the project-file reader. */
export function isBundleFile(file: { path: string; text: string }): boolean {
  return (
    file.path.toLowerCase().endsWith(BUNDLE_EXTENSION) ||
    BUNDLE_FORMAT_MARK.test(file.text.slice(0, SNIFF_CHARS))
  );
}

export function splitBundleFiles<T extends { path: string; text: string }>(
  files: readonly T[],
): { bundleFiles: T[]; projectFiles: T[] } {
  const bundleFiles: T[] = [];
  const projectFiles: T[] = [];
  for (const file of files) (isBundleFile(file) ? bundleFiles : projectFiles).push(file);
  return { bundleFiles, projectFiles };
}

export interface BundleFilesResult {
  runs: AnalyzeRun[];
  hints: Record<string, Partial<RunMeta>>;
  skipped: SkippedFile[];
}

/** Reads bundles: a bad one is skipped with a reason, never thrown. Runs in the worker. */
export function readBundleFiles(
  files: readonly { path: string; text: string }[],
): BundleFilesResult {
  const out: BundleFilesResult = { runs: [], hints: {}, skipped: [] };
  for (const file of files) {
    try {
      const parsed = bundleToRuns(parseBundleText(file.text), file.path);
      out.runs.push(...parsed.runs);
      Object.assign(out.hints, parsed.hints);
    } catch (error) {
      const reason = error instanceof BundleError ? error.message : "The bundle could not be read";
      out.skipped.push({
        file: singleLine(file.path, MAX_SKIP_TEXT),
        run: singleLine(file.path, MAX_SKIP_TEXT),
        reason: singleLine(reason, MAX_SKIP_TEXT),
      });
    }
  }
  return out;
}
