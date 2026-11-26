import { DEFAULT_MAX_FILES, DEFAULT_MAX_TOTAL_CHARS } from "@ftd/core";

export interface ReadResult {
  files: { path: string; text: string }[];
  /** Files refused before reading, with the reason to show. */
  rejected: { file: string; reason: string }[];
}

const BATCH = 8;

/**
 * Reads files a few at a time and checks `size` first, so a huge or endless selection cannot
 * fill memory. The caps match `analyzeRuns`.
 */
export async function readFiles(
  files: File[],
  limits: { maxFiles?: number; maxTotalBytes?: number } = {},
): Promise<ReadResult> {
  const maxFiles = limits.maxFiles ?? DEFAULT_MAX_FILES;
  const maxTotal = limits.maxTotalBytes ?? DEFAULT_MAX_TOTAL_CHARS;
  const result: ReadResult = { files: [], rejected: [] };
  const wanted: { file: File; path: string }[] = [];
  let bytes = 0;
  for (const file of files) {
    const path = file.webkitRelativePath || file.name;
    if (wanted.length >= maxFiles) {
      result.rejected.push({
        file: path,
        reason: `Skipped: more than ${maxFiles} files in one import`,
      });
    } else if (bytes + file.size > maxTotal) {
      result.rejected.push({
        file: path,
        reason: `Skipped: the import is over ${Math.round(maxTotal / 1048576)} MB in total`,
      });
    } else {
      bytes += file.size;
      wanted.push({ file, path });
    }
  }
  for (let i = 0; i < wanted.length; i += BATCH) {
    const batch = await Promise.all(
      wanted.slice(i, i + BATCH).map(async ({ file, path }) => ({ path, text: await file.text() })),
    );
    result.files.push(...batch);
  }
  return result;
}
