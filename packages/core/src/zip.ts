import { strFromU8, unzipSync } from "fflate";
import { looksLikeCucumberJson } from "./parse/cucumber-json";
import { looksLikePlaywrightJson } from "./parse/playwright-json";

export interface ZipLimits {
  /** Central-directory entries (files and folders). More than this and the whole zip is refused. */
  maxEntries: number;
  /** Bytes taken from this zip in total (callers pass what is left of the import's budget). */
  maxTotalBytes: number;
  maxEntryBytes: number;
}

export const ZIP_LIMITS: ZipLimits = {
  maxEntries: 5000,
  maxTotalBytes: 200 * 1024 * 1024,
  maxEntryBytes: 50 * 1024 * 1024,
};

export type PathCheck = { ok: true; path: string } | { ok: false; reason: string };

/**
 * Entry names come from the zip and are untrusted. Refuses absolute paths, drive letters, `..`
 * and NUL; returns a clean `a/b/c.xml` otherwise. Nothing is ever written to disk, but the path
 * becomes a run name and a label, so it must stay inside the zip's own prefix.
 */
export function checkEntryPath(raw: string): PathCheck {
  if (raw.includes("\0"))
    return { ok: false, reason: "Skipped: unsafe path (contains a NUL byte)" };
  const slashed = raw.replaceAll("\\", "/");
  if (slashed.startsWith("/")) return { ok: false, reason: "Skipped: unsafe path (absolute)" };
  if (/^[a-zA-Z]:/.test(slashed)) {
    return { ok: false, reason: "Skipped: unsafe path (drive letter)" };
  }
  const parts = slashed.split("/").filter((part) => part !== "" && part !== ".");
  if (parts.includes("..")) return { ok: false, reason: "Skipped: unsafe path (contains ..)" };
  if (parts.length === 0) return { ok: false, reason: "Skipped: empty path" };
  return { ok: true, path: parts.join("/") };
}

export interface ZipExtract {
  files: { path: string; text: string }[];
  /** Entries (or the whole zip) refused, each with a reason to show. */
  skipped: { file: string; reason: string }[];
  /** Entries silently left out: folders, files that are not `.xml`, and `.json` files that are not Playwright or Cucumber reports. */
  ignored: number;
  /** Bytes read from the zip, for the caller's running budget. */
  bytes: number;
}

class ZipRefused extends Error {}

const size = (bytes: number) =>
  bytes >= 1048576 ? `${Math.round(bytes / 1048576)} MB` : `${Math.round(bytes / 1024)} KB`;

const budgetReason = (left: number) =>
  `Skipped: only ${size(Math.max(0, left))} of the import size limit is left`;

/** Only the head is decoded to decide; the 2 KB matches the sniffs' own limit. */
const SNIFF_BYTES = 2048;
const isReportHead = (bytes: Uint8Array) => {
  const head = strFromU8(bytes.subarray(0, SNIFF_BYTES));
  return looksLikePlaywrightJson(head) || looksLikeCucumberJson(head);
};

/** A deflated entry should not be much bigger than its declared plain size; if it is, the header lies. */
const looksWrong = (compressed: number, declared: number) => compressed > declared * 1.01 + 1024;

/**
 * Unzips only the `.xml` entries and the Playwright or Cucumber `.json` reports that pass the safety
 * rules, with `prefix` (the zip's file name) in front of every path so two zips with a `run1/`
 * folder never merge. A `.json` entry is inflated (under the same size caps) and kept only if its
 * first 2 KB pass the report sniffs; bundles and project files inside zips are not read. Every
 * inspected `.json` counts against the total budget, report or not, and `.xml` entries go first so
 * they are never starved by it.
 *
 * Sizes come from the central directory and are checked before anything is inflated (a stored
 * entry uses its stored length, a deflated one its declared length, and a deflated entry whose
 * compressed size is far above its declared size is refused as a lying header, which also stops a
 * long stream hiding behind a tiny declared size). fflate inflates into a
 * buffer of exactly the declared size, so a header that lies cannot make it grow; the real
 * length is checked again after reading. Nested zips are never opened.
 */
export function extractZip(
  data: Uint8Array,
  prefix: string,
  limits: Partial<ZipLimits> = {},
): ZipExtract {
  const { maxEntries, maxTotalBytes, maxEntryBytes } = { ...ZIP_LIMITS, ...limits };
  const out: ZipExtract = { files: [], skipped: [], ignored: 0, bytes: 0 };
  const label = (name: string) => `${prefix}/${name}`;
  // No prototype: an entry named __proto__ or constructor must stay a plain key.
  const accepted: Record<string, string> = Object.create(null);
  const jsonCandidates: { name: string; path: string; bytes: number }[] = [];
  let seen = 0;
  let reserved = 0;

  let raw: Record<string, Uint8Array>;
  let rawJson: Record<string, Uint8Array> = {};
  try {
    raw = unzipSync(data, {
      filter: ({ name, size: stored, originalSize, compression }) => {
        seen += 1;
        if (seen > maxEntries) {
          throw new ZipRefused(`Skipped: the zip has more than ${maxEntries} entries`);
        }
        if (name.endsWith("/") || name.endsWith("\\")) return false;
        const checked = checkEntryPath(name);
        if (!checked.ok) {
          out.skipped.push({ file: label(name), reason: checked.reason });
          return false;
        }
        const lower = checked.path.toLowerCase();
        if (lower.endsWith(".zip")) {
          out.skipped.push({
            file: label(checked.path),
            reason: "Skipped: nested zip files are not opened",
          });
          return false;
        }
        const isJson = lower.endsWith(".json");
        if (!lower.endsWith(".xml") && !isJson) {
          out.ignored += 1;
          return false;
        }
        if (compression !== 0 && looksWrong(stored, originalSize)) {
          out.skipped.push({
            file: label(checked.path),
            reason: "Skipped: the size header looks wrong",
          });
          return false;
        }
        const bytes = Math.max(stored, originalSize);
        if (bytes > maxEntryBytes) {
          out.skipped.push({
            file: label(checked.path),
            reason: `Skipped: the file is larger than ${size(maxEntryBytes)}`,
          });
          return false;
        }
        if (isJson) {
          jsonCandidates.push({ name, path: checked.path, bytes });
          return false;
        }
        if (reserved + bytes > maxTotalBytes) {
          out.skipped.push({
            file: label(checked.path),
            reason: budgetReason(maxTotalBytes - reserved),
          });
          return false;
        }
        reserved += bytes;
        accepted[name] = checked.path;
        return true;
      },
    });
    const jsonNames = new Set<string>();
    for (const candidate of jsonCandidates) {
      if (reserved + candidate.bytes > maxTotalBytes) {
        out.skipped.push({
          file: label(candidate.path),
          reason: budgetReason(maxTotalBytes - reserved),
        });
        continue;
      }
      reserved += candidate.bytes;
      accepted[candidate.name] = candidate.path;
      jsonNames.add(candidate.name);
    }
    if (jsonNames.size > 0) {
      rawJson = unzipSync(data, { filter: ({ name }) => jsonNames.has(name) });
    }
  } catch (error) {
    return {
      files: [],
      skipped: [
        {
          file: prefix,
          reason:
            error instanceof ZipRefused
              ? error.message
              : "Skipped: not a valid zip file, or it is encrypted",
        },
      ],
      ignored: 0,
      bytes: 0,
    };
  }

  for (const [name, bytes] of [...Object.entries(raw), ...Object.entries(rawJson)]) {
    const path = accepted[name];
    if (path === undefined) continue;
    if (bytes.length > maxEntryBytes || out.bytes + bytes.length > maxTotalBytes) {
      out.skipped.push({
        file: label(path),
        reason: "Skipped: the file is larger than it declared",
      });
      continue;
    }
    if (path.toLowerCase().endsWith(".json") && !isReportHead(bytes)) {
      out.bytes += bytes.length;
      out.ignored += 1;
      continue;
    }
    out.bytes += bytes.length;
    out.files.push({ path: label(path), text: strFromU8(bytes) });
  }
  return out;
}
