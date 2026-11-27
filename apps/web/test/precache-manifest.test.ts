import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildPrecacheManifest,
  PLACEHOLDER,
  renderServiceWorker,
  routeOfHtml,
} from "../scripts/precache-manifest.mjs";

const input = {
  buildId: "abc123\n",
  htmlFiles: ["index.html", "project.html", "_not-found.html", "_global-error.html"],
  staticFiles: [
    "chunks/a.js",
    "chunks/a.js.map",
    "abc123/_buildManifest.js",
    String.raw`media\font.woff2`,
  ],
  publicFiles: ["sample/manifest.json", String.raw`icons\icon.svg`],
};

describe("routeOfHtml", () => {
  it("maps prerendered pages to routes", () => {
    expect(routeOfHtml("index.html")).toBe("/");
    expect(routeOfHtml("project.html")).toBe("/project");
    expect(routeOfHtml(String.raw`a\b.html`)).toBe("/a/b");
    expect(routeOfHtml("docs/index.html")).toBe("/docs");
  });
  it("leaves out the 404, the crash page and non-HTML files", () => {
    expect(routeOfHtml("_not-found.html")).toBeNull();
    expect(routeOfHtml("_global-error.html")).toBeNull();
    expect(routeOfHtml("index.rsc")).toBeNull();
  });
});

describe("buildPrecacheManifest", () => {
  const manifest = buildPrecacheManifest(input);

  it("uses the build id as the version", () => {
    expect(manifest.version).toBe("abc123");
  });
  it("lists the routes, sorted", () => {
    expect(manifest.pages).toEqual(["/", "/project"]);
  });
  it("lists static files under /_next/static (no source maps), public files and the manifest", () => {
    expect(manifest.assets).toEqual([
      "/_next/static/abc123/_buildManifest.js",
      "/_next/static/chunks/a.js",
      "/_next/static/media/font.woff2",
      "/icons/icon.svg",
      "/manifest.webmanifest",
      "/sample/manifest.json",
    ]);
  });
  it("gives the same manifest for the same build, whatever the file order", () => {
    const shuffled = buildPrecacheManifest({
      ...input,
      htmlFiles: [...input.htmlFiles].reverse(),
      staticFiles: [...input.staticFiles].reverse(),
      publicFiles: [...input.publicFiles].reverse(),
    });
    expect(shuffled).toEqual(manifest);
  });
  it("refuses an odd build id and a build without a start page", () => {
    expect(() => buildPrecacheManifest({ ...input, buildId: 'a"b' })).toThrow(/build id/);
    expect(() => buildPrecacheManifest({ ...input, htmlFiles: ["project.html"] })).toThrow(
      /start page/,
    );
  });
});

describe("renderServiceWorker", () => {
  const manifest = buildPrecacheManifest(input);

  it("puts the manifest in place of the placeholder", () => {
    const out = renderServiceWorker(`const PRECACHE = ${PLACEHOLDER};`, manifest);
    expect(out).toBe(`const PRECACHE = ${JSON.stringify(manifest)};`);
    expect(out).not.toContain("__FTD_PRECACHE__");
  });
  it("needs the placeholder exactly once", () => {
    expect(() => renderServiceWorker("nothing", manifest)).toThrow(/placeholder/);
    expect(() => renderServiceWorker(`${PLACEHOLDER} ${PLACEHOLDER}`, manifest)).toThrow(
      /placeholder/,
    );
  });
  it("is not confused by $ in file names", () => {
    const odd = { ...manifest, assets: ["/a$&b.js"] };
    expect(renderServiceWorker(PLACEHOLDER, odd)).toContain("/a$&b.js");
  });
  it("works on the real template, which has the placeholder once", () => {
    const template = readFileSync(join(__dirname, "..", "scripts", "sw-template.js"), "utf8");
    expect(renderServiceWorker(template, manifest)).toContain('"version":"abc123"');
  });
});
