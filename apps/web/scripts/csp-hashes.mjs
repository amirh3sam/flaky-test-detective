// Runs after `next build`: puts the sha256 of every inline script of the prerendered pages into
// the CSP header stored in .next/routes-manifest.json, so script-src needs no 'unsafe-inline'.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const MARKER = "'sha256-FTD-HASHES-PENDING'"; // same value as SCRIPT_HASH_MARKER in security-headers.ts
const next = join(import.meta.dirname, "..", ".next");
const pagesDir = join(next, "server", "app");

const hashes = new Set();
const pages = readdirSync(pagesDir, { recursive: true }).filter((f) => f.endsWith(".html"));
for (const file of pages) {
  const html = readFileSync(join(pagesDir, file), "utf8");
  for (const m of html.matchAll(/<script(?<attrs>[^>]*)>(?<body>[\s\S]*?)<\/script>/g)) {
    if (/\bsrc\s*=/.test(m.groups.attrs) || m.groups.body === "") continue;
    hashes.add(`'sha256-${createHash("sha256").update(m.groups.body).digest("base64")}'`);
  }
}
if (hashes.size === 0)
  throw new Error("csp-hashes: found no inline scripts, the build output changed");

const manifestPath = join(next, "routes-manifest.json");
const manifest = readFileSync(manifestPath, "utf8");
if (!manifest.includes(MARKER))
  throw new Error("csp-hashes: CSP marker not found in routes-manifest.json");
const patched = manifest.replaceAll(MARKER, [...hashes].sort().join(" "));

// Fail the build rather than ship a policy that is open or half written.
const policies = JSON.parse(patched)
  .headers.flatMap((rule) => rule.headers)
  .filter((h) => h.key === "Content-Security-Policy")
  .map((h) => h.value);
if (policies.length === 0)
  throw new Error("csp-hashes: no Content-Security-Policy in the manifest");
for (const policy of policies) {
  if (policy.includes("FTD-HASHES-PENDING")) throw new Error("csp-hashes: marker still in the CSP");
  for (const part of policy.split(";").map((p) => p.trim())) {
    const [name, ...sources] = part.split(/\s+/);
    if (["script-src", "style-src"].includes(name) && sources.some((s) => s.startsWith("'unsafe-")))
      throw new Error(`csp-hashes: ${name} contains an 'unsafe-' source`);
  }
}

writeFileSync(manifestPath, patched);
console.log(
  `csp-hashes: ${hashes.size} inline script hashes from ${pages.length} pages added to the CSP`,
);
