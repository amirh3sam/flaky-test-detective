// Runs after `next build` and `csp-hashes.mjs`: lists what the build produced and writes
// public/sw.js (git-ignored) with that list inside. The file changes with every build, which is
// what makes browsers notice a new version. See DECISIONS "PWA (FR-14)".
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildPrecacheManifest, renderServiceWorker } from "./precache-manifest.mjs";

const web = join(import.meta.dirname, "..");
const next = join(web, ".next");
const list = (dir, keep = () => true) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1))
    .filter(keep);

const manifest = buildPrecacheManifest({
  buildId: readFileSync(join(next, "BUILD_ID"), "utf8"),
  htmlFiles: list(join(next, "server", "app"), (file) => file.endsWith(".html")),
  staticFiles: list(join(next, "static")),
  publicFiles: [
    ...list(join(web, "public", "sample")).map((file) => `sample/${file}`),
    ...list(join(web, "public", "icons")).map((file) => `icons/${file}`),
  ],
});
const template = readFileSync(join(import.meta.dirname, "sw-template.js"), "utf8");
writeFileSync(join(web, "public", "sw.js"), renderServiceWorker(template, manifest));
console.log(
  `build-sw: ${manifest.pages.length} pages and ${manifest.assets.length} files precached, version ${manifest.version}`,
);
