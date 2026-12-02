import type { RunMeta } from "./core";

/** A file plus the path to show and group by (`folder/run01/a.xml`), which `File` itself lacks for dropped folders. */
export interface SourceFile {
  file: File;
  path: string;
}

export interface Collected {
  files: SourceFile[];
  /** Files inside folders that are not reports (logs, screenshots): counted, not listed. */
  ignored: number;
  /** Things the user should know, such as a scan that stopped early. */
  notes: string[];
  /** Entries the browser could not read. */
  unreadable: { file: string; reason: string }[];
  /** Known run metadata keyed by run folder name (set by the GitHub fetch only). */
  hints?: Record<string, Partial<RunMeta>>;
}

export const MAX_VISITED = 50_000;
/** Dependency and VCS folders hold no reports and can hold tens of thousands of files. */
const SKIPPED_FOLDERS = new Set(["node_modules", ".git"]);
const inSkippedFolder = (path: string) =>
  path
    .split("/")
    .slice(0, -1)
    .some((part) => SKIPPED_FOLDERS.has(part));
const MAX_DEPTH = 32;

/**
 * A file picked or dropped on its own is always kept, so a wrong type gets a clear reason from
 * the parser. Inside a folder only `.xml`, `.zip` and `.json` are kept: a folder drop often holds
 * thousands of unrelated files that would otherwise use up the file cap. A `.json` is kept because it
 * may be a Playwright or Cucumber report, a bundle or a project file; the worker counts the ones that are none of
 * these as ignored (see `routeJsonFiles`).
 */
export function wanted(path: string): boolean {
  if (!path.includes("/")) return true;
  const lower = path.toLowerCase();
  return lower.endsWith(".xml") || lower.endsWith(".zip") || lower.endsWith(".json");
}

/** From `<input type=file>`: `webkitRelativePath` is set when a folder was chosen. */
export function collectFromFiles(files: File[]): Collected {
  const out = emptyCollected();
  for (const file of files) {
    const path = (file.webkitRelativePath || file.name).replaceAll("\\", "/");
    if (inSkippedFolder(path)) continue;
    if (wanted(path)) out.files.push({ file, path });
    else out.ignored += 1;
  }
  return out;
}

// Structural types for the File and Directory Entries API, so tests can pass fakes.
export interface EntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
}
interface FileEntryLike extends EntryLike {
  file(ok: (file: File) => void, fail: (error: unknown) => void): void;
}
interface DirectoryEntryLike extends EntryLike {
  createReader(): {
    readEntries(ok: (entries: EntryLike[]) => void, fail: (error: unknown) => void): void;
  };
}

const emptyCollected = (): Collected => ({ files: [], ignored: 0, notes: [], unreadable: [] });

const readFile = (entry: FileEntryLike) => new Promise<File>((ok, fail) => entry.file(ok, fail));

async function readAll(entry: DirectoryEntryLike): Promise<EntryLike[]> {
  const reader = entry.createReader();
  const all: EntryLike[] = [];
  // readEntries returns at most ~100 entries per call, so keep asking until it returns none.
  for (;;) {
    const batch = await new Promise<EntryLike[]>((ok, fail) => reader.readEntries(ok, fail));
    if (batch.length === 0) return all;
    all.push(...batch);
  }
}

/**
 * Walks dropped entries (from `DataTransferItem.webkitGetAsEntry()`) and keeps relative paths.
 * Call `webkitGetAsEntry` for every item synchronously inside the drop handler: the browser
 * invalidates the items once the handler returns.
 */
export async function collectFromEntries(
  entries: EntryLike[],
  limits: { maxVisited?: number } = {},
): Promise<Collected> {
  const maxVisited = limits.maxVisited ?? MAX_VISITED;
  const out = emptyCollected();
  let visited = 0;
  let stopped = false;

  const visit = async (entry: EntryLike, parent: string, depth: number): Promise<void> => {
    if (stopped) return;
    if (++visited > maxVisited) {
      stopped = true;
      out.notes.push(
        `Stopped scanning after ${maxVisited.toLocaleString("en-US")} items. Drop a smaller folder to see the rest.`,
      );
      return;
    }
    const path = parent === "" ? entry.name : `${parent}/${entry.name}`;
    try {
      if (entry.isFile) {
        if (!wanted(path)) {
          out.ignored += 1;
          return;
        }
        out.files.push({ file: await readFile(entry as FileEntryLike), path });
      } else if (entry.isDirectory) {
        if (SKIPPED_FOLDERS.has(entry.name)) return;
        if (depth >= MAX_DEPTH) {
          out.unreadable.push({ file: path, reason: "Skipped: folders nested too deeply" });
          return;
        }
        const children = await readAll(entry as DirectoryEntryLike);
        // One at a time: a bounded number of file() calls and the same order on every run.
        for (const child of children) await visit(child, path, depth + 1);
      }
    } catch {
      out.unreadable.push({ file: path, reason: "Skipped: the browser could not read it" });
    }
  };

  for (const entry of entries) await visit(entry, "", 0);
  return out;
}

export function mergeCollected(parts: Collected[]): Collected {
  const out = emptyCollected();
  for (const part of parts) {
    out.files.push(...part.files);
    out.ignored += part.ignored;
    out.notes.push(...part.notes);
    out.unreadable.push(...part.unreadable);
  }
  return out;
}
