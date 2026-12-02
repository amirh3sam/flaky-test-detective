import type { SourceFile } from "./collect";
import {
  DEFAULT_MAX_FILES,
  DEFAULT_MAX_TOTAL_CHARS,
  looksLikeCucumberJson,
  looksLikePlaywrightJson,
} from "./core";

export interface ReadResult {
  files: { path: string; text: string }[];
  /** `.zip` files, read whole; the worker unzips them. */
  zips: { name: string; data: ArrayBuffer }[];
  /** Files refused before reading, with the reason to show. */
  rejected: { file: string; reason: string }[];
  /** `.json` files from folders that are not reports, bundles or project files: counted, never read in full. */
  ignored: number;
}

const SNIFF_BYTES = 2048;
const SNIFF_BATCH = 64;
const JSON_MARK = /"format"\s*:\s*"ftd-(?:bundle|project)"/;

/**
 * A `.json` found inside a folder is only wanted when it is one of ours: a bundle or project file
 * (by name or format mark in its first 2 KB), a Playwright report (first key "config") or a Cucumber
 * report (an array of features, seen in its first 2 KB). A folder
 * can hold thousands of other JSON files (package.json, lockfiles); they must not use up the file
 * or size caps, so they are decided here from 2 KB and dropped before the caps are applied.
 */
async function isWantedJson(source: SourceFile): Promise<boolean> {
  const lower = source.path.toLowerCase();
  if (lower.endsWith(".ftd.json") || lower.endsWith(".ftd-project.json")) return true;
  try {
    const head = await source.file.slice(0, SNIFF_BYTES).text();
    return JSON_MARK.test(head) || looksLikePlaywrightJson(head) || looksLikeCucumberJson(head);
  } catch {
    return true;
  }
}

async function dropForeignJson(
  sources: SourceFile[],
): Promise<{ kept: SourceFile[]; ignored: number }> {
  const kept: SourceFile[] = [];
  let ignored = 0;
  for (let i = 0; i < sources.length; i += SNIFF_BATCH) {
    const batch = sources.slice(i, i + SNIFF_BATCH);
    const verdicts = await Promise.all(
      batch.map((source) =>
        source.path.includes("/") && source.path.toLowerCase().endsWith(".json")
          ? isWantedJson(source)
          : true,
      ),
    );
    batch.forEach((source, at) => {
      if (verdicts[at]) kept.push(source);
      else ignored += 1;
    });
  }
  return { kept, ignored };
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
  const result: ReadResult = { files: [], zips: [], rejected: [], ignored: 0 };
  const wanted: SourceFile[] = [];
  let bytes = 0;
  const { kept, ignored } = await dropForeignJson(sources);
  result.ignored = ignored;
  for (const source of kept) {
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
