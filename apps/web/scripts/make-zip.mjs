// Build-only (never imported by the UI): zips report files with fflate.
import { zipSync } from "fflate";

// A fixed date keeps the zip identical from build to build.
const MTIME = new Date(Date.UTC(2026, 10, 26));

/** Same entries, same bytes. @param {{ path: string, data: Uint8Array }[]} entries */
export function makeZip(entries) {
  /** @type {Record<string, [Uint8Array, { level: 9, mtime: Date }]>} */
  const tree = {};
  for (const { path, data } of [...entries].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  )) {
    tree[path] = [data, { level: 9, mtime: MTIME }];
  }
  return zipSync(tree);
}
