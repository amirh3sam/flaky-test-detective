// Service worker (FR-14). `build-sw.mjs` copies this to public/sw.js with the precache list of the
// build inside. It keeps only the app's own static files: pages, scripts, styles, sample zips and
// icons. It never sees report data (that lives in IndexedDB), and it never touches a request to
// another origin (GitHub), a request with an Authorization header, or anything but GET.
const PRECACHE = /*__FTD_PRECACHE__*/ null;

const CACHE_PREFIX = "ftd-shell-";
const CACHE = `${CACHE_PREFIX}${PRECACHE.version}`;
// Next's own 404 page, stored under a key that is not a real route.
const NOT_FOUND_KEY = "/404";
const NOT_FOUND_PROBE = "/__offline-404-probe__";

async function fetchFresh(url) {
  // "reload" skips the browser's HTTP cache so the stored copy is the current build's.
  return fetch(url, { cache: "reload", credentials: "same-origin" });
}

async function precache() {
  const cache = await caches.open(CACHE);
  await Promise.all(
    [...PRECACHE.pages, ...PRECACHE.assets].map(async (url) => {
      const response = await fetchFresh(url);
      if (!response.ok) throw new Error(`precache: ${url} answered ${response.status}`);
      await cache.put(url, response);
    }),
  );
  const missing = await fetchFresh(NOT_FOUND_PROBE);
  if (missing.status !== 404) throw new Error("precache: the 404 page was not served as a 404");
  await cache.put(NOT_FOUND_KEY, missing);
}

self.addEventListener("install", (event) => {
  // No skipWaiting here: a new version waits until the person chooses "Reload" (see SKIP_WAITING).
  event.waitUntil(precache());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith(CACHE_PREFIX) && name !== CACHE) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  // Only a page of this origin (a window client) may ask; a worker or other source is ignored.
  if (event.source?.type === "window" && event.data?.type === "SKIP_WAITING") self.skipWaiting();
});

function pageKey(pathname) {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return PRECACHE.pages.includes(path) ? path : NOT_FOUND_KEY;
}

// Network first, so a new deploy shows up at once. The stored page answers when offline, and also
// when the network gives no answer within NAVIGATION_TIMEOUT_MS (a bad connection must not hang the
// app). A late network answer is dropped; the next load tries the network again.
const NAVIGATION_TIMEOUT_MS = 4000;

async function navigate(request) {
  const stored = async () =>
    (await caches.open(CACHE)).match(pageKey(new URL(request.url).pathname));
  const network = fetch(request);
  network.catch(() => {}); // the race below may already be over when it fails
  const timeout = new Promise((resolve) => setTimeout(resolve, NAVIGATION_TIMEOUT_MS, null));
  try {
    const first = await Promise.race([network, timeout]);
    if (first) return first;
    return (await stored()) ?? (await network);
  } catch (error) {
    const cached = await stored();
    if (cached) return cached;
    throw error;
  }
}

// Build output is content-hashed and sample zips come with the build: the stored copy is right.
// The worker script is requested with a ?params=... query that it reads from its own location, and a
// stored response would report the URL without it. A copy built here takes the request's URL.
async function cacheFirst(request) {
  const cached = await (await caches.open(CACHE)).match(request, { ignoreSearch: true });
  if (!cached) return fetch(request);
  return new Response(cached.body, {
    status: cached.status,
    statusText: cached.statusText,
    headers: cached.headers,
  });
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || request.headers.has("authorization")) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    event.respondWith(navigate(request));
  } else if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/sample/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/manifest.webmanifest"
  ) {
    event.respondWith(cacheFirst(request));
  }
});
