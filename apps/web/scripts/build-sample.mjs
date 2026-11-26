// Runs before `next build` (and `next dev`): zips the sample report sets into public/sample/
// and writes manifest.json. The output is git-ignored; the fixtures stay the single source.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeZip } from "./make-zip.mjs";
import { buildManifest, isReport, SAMPLES, zipPath } from "./samples.mjs";

const fixtures = join(import.meta.dirname, "..", "..", "..", "packages", "core", "fixtures");
const out = join(import.meta.dirname, "..", "public", "sample");
const MAX_TOTAL_BYTES = 1_000_000;

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const built = {};
let total = 0;
for (const sample of SAMPLES) {
  const root = join(fixtures, ...sample.fixtureDir.split("/"));
  const relatives = readdirSync(root, { recursive: true })
    .map((path) => String(path).replaceAll("\\", "/"))
    .filter(isReport);
  if (relatives.length === 0) throw new Error(`build-sample: no XML in ${sample.fixtureDir}`);
  const entries = relatives.map((relative) => ({
    path: zipPath(sample.layout, relative),
    data: readFileSync(join(root, relative)),
  }));
  const zip = makeZip(entries);
  writeFileSync(join(out, sample.zipName), zip);
  total += zip.length;
  built[sample.id] = {
    zipBytes: zip.length,
    files: entries.map((entry) => ({ path: entry.path, bytes: entry.data.length })),
  };
}
if (total > MAX_TOTAL_BYTES) throw new Error(`build-sample: ${total} bytes is over the budget`);
writeFileSync(
  join(out, "manifest.json"),
  `${JSON.stringify(buildManifest(SAMPLES, built), null, 2)}
`,
);
console.log(`build-sample: ${SAMPLES.length} sample sets, ${total} bytes zipped`);
