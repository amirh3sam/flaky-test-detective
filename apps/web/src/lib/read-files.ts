import { DEFAULT_MAX_FILES, DEFAULT_MAX_TOTAL_CHARS } from "@ftd/core";
import type { SourceFile } from "./collect";

export interface ReadResult {
  files: { path: string; text: string }[];
  /** `.zip` files, read whole; the worker unzips them. */
  zips: { name: string; data: ArrayBuffer }[];
  /** Files refused before reading, with the reason to show. */
  rejected: { file: string; reason: string }[];
}

const BATCH = 8;
const isZip = (path: string) => path.toLowerCase().endsWith(".zip");

/**
 * Reads files a few at a time and checks `size` first, so a huge or endless selection cannot
 * fill memory. The caps match `analyzeRuns`; a zip counts by its compressed size here and its
 * contents are checked again in the worker.
 */
export async function readFiles(
  sources: SourceFile[],
  limits: { maxFiles?: number; maxTotalBytes?: number } = {},
  onProgress?: (done: number, total: number) => void,
  /** Checked before each batch; true stops reading (Cancel, or a newer import). */
  shouldStop?: () => boolean,
): Promise<ReadResult> {
  const maxFiles = limits.maxFiles ?? DEFAULT_MAX_FILES;
  const maxTotal = limits.maxTotalBytes ?? DEFAULT_MAX_TOTAL_CHARS;
  const result: ReadResult = { files: [], zips: [], rejected: [] };
  const wanted: SourceFile[] = [];
  let bytes = 0;
  for (const source of sources) {
    const { file, path } = source;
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
      wanted.push(source);
    }
  }
  onProgress?.(0, wanted.length);
  for (let i = 0; i < wanted.length; i += BATCH) {
    if (shouldStop?.()) break;
    const batch = wanted.slice(i, i + BATCH);
    // Settled in order, so runs keep the order of the selection whatever the read timing.
    const read = await Promise.all(
      batch.map(async ({ file, path }) => {
        try {
          return isZip(path)
            ? ({ kind: "zip", zip: { name: path, data: await file.arrayBuffer() } } as const)
            : ({ kind: "file", file: { path, text: await file.text() } } as const);
        } catch {
          return {
            kind: "rejected",
            rejected: { file: path, reason: "Skipped: the browser could not read it" },
          } as const;
        }
      }),
    );
    for (const item of read) {
      if (item.kind === "zip") result.zips.push(item.zip);
      else if (item.kind === "file") result.files.push(item.file);
      else result.rejected.push(item.rejected);
    }
    onProgress?.(Math.min(i + BATCH, wanted.length), wanted.length);
  }
  return result;
}
