import { unzipSync } from "fflate";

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
  /** Entries silently left out: folders and files that are not `.xml`. */
  ignored: number;
  /** Bytes read from the zip, for the caller's running budget. */
  bytes: number;
}

class ZipRefused extends Error {}

const size = (bytes: number) =>
  bytes >= 1048576 ? `${Math.round(bytes / 1048576)} MB` : `${Math.round(bytes / 1024)} KB`;

/** A deflated entry should not be much bigger than its declared plain size; if it is, the header lies. */
const looksWrong = (compressed: number, declared: number) => compressed > declared * 1.01 + 1024;

/**
 * Unzips only the `.xml` entries that pass the safety rules, with `prefix` (the zip's file name)
 * in front of every path so two zips with a `run1/` folder never merge.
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
  let seen = 0;
  let reserved = 0;

  let raw: Record<string, Uint8Array>;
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
        if (!lower.endsWith(".xml")) {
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
        if (reserved + bytes > maxTotalBytes) {
          out.skipped.push({
            file: label(checked.path),
            reason: `Skipped: only ${size(Math.max(0, maxTotalBytes - reserved))} of the import size limit is left`,
          });
          return false;
        }
        reserved += bytes;
        accepted[name] = checked.path;
        return true;
      },
    });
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

  const decoder = new TextDecoder("utf-8");
  for (const [name, bytes] of Object.entries(raw)) {
    const path = accepted[name];
    if (path === undefined) continue;
    if (bytes.length > maxEntryBytes || out.bytes + bytes.length > maxTotalBytes) {
      out.skipped.push({
        file: label(path),
        reason: "Skipped: the file is larger than it declared",
      });
      continue;
    }
    out.bytes += bytes.length;
    out.files.push({ path: label(path), text: decoder.decode(bytes) });
  }
  return out;
}
