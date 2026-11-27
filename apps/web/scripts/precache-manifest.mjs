// Pure parts of the service worker build (FR-14): turns the file lists of a finished `next build`
// into the precache manifest and into the final public/sw.js. `build-sw.mjs` does the file work.

/** Where the service worker template holds the manifest; replaced by `renderServiceWorker`. */
export const PLACEHOLDER = "/*__FTD_PRECACHE__*/ null";

/** Prerendered pages that are routes of the app. The 404 and the crash page are handled apart. */
const NOT_ROUTES = new Set(["_not-found", "_global-error"]);

/**
 * "index.html" -> "/", "project.html" -> "/project", "a/b.html" -> "/a/b"; null for pages that are
 * not routes (and for anything that is not HTML).
 * @param {string} htmlPath path inside .next/server/app, any slash style
 * @returns {string | null}
 */
export function routeOfHtml(htmlPath) {
  const path = htmlPath.replaceAll("\\", "/");
  if (!path.endsWith(".html")) return null;
  const route = path.slice(0, -".html".length);
  if (NOT_ROUTES.has(route)) return null;
  if (route === "index") return "/";
  if (route.endsWith("/index")) return `/${route.slice(0, -"/index".length)}`;
  return `/${route}`;
}

/**
 * @param {object} input
 * @param {string} input.buildId contents of .next/BUILD_ID
 * @param {string[]} input.htmlFiles every .html under .next/server/app
 * @param {string[]} input.staticFiles every file under .next/static, relative to it
 * @param {string[]} input.publicFiles files under public/ that the app needs offline, relative to it
 */
export function buildPrecacheManifest({ buildId, htmlFiles, staticFiles, publicFiles }) {
  const id = buildId.trim();
  if (!/^[\w-]+$/.test(id)) throw new Error(`precache: unexpected build id "${buildId}"`);
  const pages = htmlFiles.map(routeOfHtml).filter((route) => route !== null);
  if (!pages.includes("/")) throw new Error("precache: the start page was not prerendered");
  const assets = [
    ...staticFiles
      .map((file) => file.replaceAll("\\", "/"))
      .filter((file) => !file.endsWith(".map"))
      .map((file) => `/_next/static/${file}`),
    ...publicFiles.map((file) => `/${file.replaceAll("\\", "/")}`),
    "/manifest.webmanifest",
  ];
  return {
    version: id,
    pages: [...new Set(pages)].sort(),
    assets: [...new Set(assets)].sort(),
  };
}

/** Puts the manifest into the service worker template. */
export function renderServiceWorker(template, manifest) {
  if (template.split(PLACEHOLDER).length !== 2) {
    throw new Error("precache: the service worker template needs its placeholder exactly once");
  }
  return template.replace(PLACEHOLDER, () => JSON.stringify(manifest));
}
