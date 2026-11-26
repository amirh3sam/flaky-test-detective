# Decision log

Newest on top. Each entry: date, decision, why, alternatives.

---

## 2026-11-26 — Slow & variable tab (FR-7)
| # | Decision | Why | Alternatives |
| --- | --- | --- | --- |
| 1 | **Lists come from core** (`slowestTests`, `mostVariableTests`, `suites` on `AnalysisResult.durations`), so the UI shows exactly what the Markdown report shows. One suite filter and one "Top 20 / Top 50" choice apply to both lists. No sorting or paging in the tab: the lists are already ranked and short | Thin UI, one definition | Own sorting |
| 2 | **Duration format** is one function, `formatDuration` in `@ftd/core` (`src/export/format.ts`), used by the Markdown report and the Slow tab so screen and export agree. The value is rounded first, then the unit is chosen: under 1 s "850 ms", under 1 min "12.3 s", under 1 h "9.3 min", else "1.5 h"; one decimal, no trailing zero. So 999.6 ms is "1 s", 59 990 ms is "1 min", 3 599 950 ms is "1 h" (never "1000 ms", "60 s", "60 min"). The Markdown report used two decimals for seconds ("2.50 s"); it now reads "2.5 s" (export snapshots updated) | One definition, no off-by-rounding units | Separate formatters |
| 3 | **CV words** (`cvLabel`): under 0.2 "steady", 0.2 to under 0.5 "variable", 0.5 and up "very variable". The thresholds are a reading aid for the number shown beside it, not a verdict; they are also written in the tab | Plain words for people who do not know CV | Number only |
| 4 | **Sparkline** (`buildSparkline`, plain SVG): one slot per run in run order, y axis from 0 to the largest duration (a steady test is a flat line, spikes are not exaggerated), a `null` run breaks the line (never drawn as 0), one dot per run with a duration up to 30 runs (line only beyond). Only attributes and CSS classes, no `style` attribute. `role="img"`, `aria-label` and `<title>` say "Duration over N runs: min, median, max, K without a time"; `data-runs` carries N for tests | Accessible, CSP-safe, no chart library | Hidden data table per row (heavy) |
| 5 | **Guard note** under the variable list: tests under 100 ms or with fewer than 3 runs are left out (core's `DEFAULT_MIN_MEDIAN_MS` and `DEFAULT_MIN_SAMPLES`, read from core, so the note cannot drift). If nothing qualifies the tab says why | Explains why a test may be missing | none |
| 6 | Test names link to `/project?tab=flaky&q=<name>` (same link as the Clusters tab). The tab stays mounted when hidden, so its filters survive a tab switch | Consistency | none |

---

## 2026-11-26 — Clusters tab (FR-6)
| # | Decision | Why | Alternatives |
| --- | --- | --- | --- |
| 1 | One card per cluster in core order (most failures first) with kind badge, counts (failures, tests, runs, passed on retry) and the example; members in a disclosure, paginated past 50 | FR-6: counts, affected tests, example, and every test and run on open | A flat table of failures |
| 2 | A cluster example is the failure message plus up to 4 stack lines the message lacks (no frames, no code frames, no Playwright attachment/usage lines, no duplicates), capped at 1,000 chars | Playwright's message is often only "expect(received).toBe(expected)"; the cause ("Received: 429") is in the body | Message only (hid the cause); full stack (noisy) |
| 3 | Test names link to the Flaky tab with `?tab=flaky&q=<name>` | Simple, static, CSP-safe | A separate test page (comes with FR-8) |
| 4 | Clusters tab state is kept across tab switches, same as the Flaky tab | Users compare tabs | Reset on switch |

---

## 2026-11-26 — Project overview routing and Flaky table
| # | Decision | Why | Alternatives |
| --- | --- | --- | --- |
| 1 | **Static `/project` instead of `/project/[id]`.** v1 has one local project (id `default`). The tab is `?tab=flaky|clusters|slow|runs`, read with `useSearchParams` inside a `Suspense` boundary; an unknown tab falls back to Flaky. Tab changes use `history.replaceState` (Next keeps `useSearchParams` in sync, no request is made). The build lists `/project` as static (○) and the CSP hash step now covers 4 pages | The CSP hashes only inline scripts of prerendered pages (see "Security headers (CSP)", #7): a dynamic route would not hydrate | Dynamic `[id]` plus nonce CSP (loses static output) |
| 2 | **Test detail (FR-8) will be `/project?test=<id>`**, same reason. A real `/project/[id]/...` comes only with several projects, together with a nonce-based CSP | Keeps every route static | none |
| 3 | **Data source of `/project`:** first the result held in memory by this tab (`lib/session-result.ts`, set by the start page after an import or load, cleared by "Delete all data"), else IndexedDB analyzed in the worker. So "Open full report" also works when saving is off (private mode). After a reload without saving there is nothing: the page says "Saving is off in this browser" and links back. Nothing saved: "Import reports first" with a link to `/` | Honest in every state, no new storage | URL-encoded data; sessionStorage (size limits, extra copy of report data) |
| 4 | **Rank** is the position in the core order (verdict strength, score, id) over all tests and stays put when sorting or filtering. Default view = core order; sort cycle per column: first direction (numbers high first, names A to Z), the other direction, back to core order. Ties keep core order | Same order as the summary and the Markdown report | Re-rank after each sort |
| 5 | **Default verdict filter = the three flaky verdicts**; all six verdicts are checkboxes with counts, each with its own icon shape plus text. "Consistently failing" is off by default (not flaky) | FR-5 and the quarantine default | Show everything |
| 6 | **Pagination, not virtualization:** 50 rows per page, selectable 25/50/100/250, page resets to 1 when a filter or sort changes, "Next/Previous" use `aria-disabled` so focus is not lost on the last page. Simple, keyboard friendly, and a page of 250 rows renders fast; revisit if a 10k-test set appears | SQLMesh has about 2,900 tests | Windowing (focus and find-in-page problems) |
| 7 | **Untrusted text:** names, suites and files render as React text and are cut at 300 characters in the table; the search is a plain substring match (no pattern, no HTML). Last result comes from the newest run (by run order) that has the test, with "(on retry)" when it passed after a retry | Safe, and a 100 KB name cannot break the layout | Full text with wrapping |
| 8 | **Header line:** "N runs · first to last date (UTC) · commit unknown" (or "known for X of N runs"). When no run has a commit it adds that flips are shown as "flipped across runs", never "same commit" (FR-4) | Honest wording | none |
| 9 | **The in-memory session store is per tab.** A second tab may show stale data after "Delete all data" or an import elsewhere until it reloads (IndexedDB stays the truth). Table layout: `/project` is `max-w-7xl` and all columns fit at 1280 px (name column absorbs the width and wraps; e2e checks the last header is inside the viewport); the sideways scroll region remains for narrow screens. The Flaky tab stays mounted (hidden) when another tab is open, so its filters survive. The live status is debounced (400 ms) in a separate screen-reader line | Honest limits, calmer announcements | BroadcastChannel sync |

---

## 2026-11-26 — Security headers (CSP)
| # | Decision | Why | Alternatives |
| --- | --- | --- | --- |
| 1 | **Headers on every route** (`apps/web/security-headers.ts`, set in `next.config.ts` `headers()` for `/:path*`): `Content-Security-Policy`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` (legacy companion to `frame-ancestors 'none'`), `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()`, `Cross-Origin-Opener-Policy: same-origin` | Privacy promise: no data leaves, no framing, no referrer leak, no sensor access | Per-route headers |
| 2 | **Production CSP:** `default-src 'self'; script-src 'self' <sha256 hashes>; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' https://api.github.com; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests`. `connect-src` is the privacy lock: report data can only be sent to our own origin or the GitHub API. No `'unsafe-inline'`, no `'unsafe-eval'`, no style attributes needed (React sets `style` through the CSSOM, which CSP allows, so the progress bar works) | Strictest policy the app really runs under; the e2e suite proves it | `'unsafe-inline'` for styles |
| 3 | **Script strategy: hashes written after the build** (`apps/web/scripts/csp-hashes.mjs`, chained in the web `build` script: `next build && node scripts/csp-hashes.mjs`). The prerendered HTML has about 10 inline scripts per page (React bootstrap and the `__next_f` RSC payload) whose text changes with every build. After `next build` the script hashes every inline script of `.next/server/app/*.html` (sha256) and replaces a marker in the CSP stored in `.next/routes-manifest.json`; `next start` and Vercel read headers from that file. 23 hashes today, about 1.2 KB of header. If the marker is missing or no inline script is found the build fails; if the step is skipped the page will not hydrate and the e2e suite fails (fails closed). The script also fails the build if the final CSP still has the marker or any `'unsafe-` source in `script-src` or `style-src`. **Vercel is unverified until the first preview deploy:** `apps/web/vercel.json` sets an explicit `buildCommand` (`next build && node scripts/csp-hashes.mjs`) so the hash step cannot be skipped; Vercel reads `vercel.json` from the project's Root Directory (set it to `apps/web`, with source files outside the root directory enabled for the workspace packages). On the first preview run `curl -I <url>` and check that `script-src` holds real `'sha256-...'` values and not the marker | Keeps the pages **static** (CDN cached, `cacheComponents` and `partialPrefetching` stay on) and has no blanket script permission | See 4 to 6 |
| 4 | **Rejected: nonce via `proxy.ts`.** Next's guide says nonces force dynamic rendering of every page, and that Partial Prerendering is incompatible (the prerendered shell has no nonce). We use `cacheComponents` and have no server data, so we would give up static output and the CDN for no gain | Wrong cost for a static, local-first app | Nonce plus `await connection()` |
| 5 | **Rejected: `'unsafe-inline'` for scripts** (Next's "without nonces" recipe). Works, but any injected inline script would run, so a future XSS bug would be exploitable. Kept in **development only** (with `'unsafe-eval'` for React refresh and the dev overlay, and `'unsafe-inline'` styles) | Weak in production | Accept the weakness |
| 6 | **Rejected: `experimental.sri`.** SRI only adds `integrity` to external `<script src>`; the inline bootstrap and RSC payload scripts stay inline, so `script-src 'self'` alone still blocks them. Experimental too | Does not solve the inline scripts | SRI plus hashes |
| 7 | **Known limits of 3:** the hash set is the union over all prerendered pages and applies to every route (a hash from `/_not-found` is also valid on `/`; harmless, the scripts are build output). A new page that is dynamic (not prerendered) would have inline scripts without a hash and break: then move that route to a nonce. The script walks `.next/server/app` recursively, so nested routes are covered (every `*.html`, the 404 included; the e2e loads `/no-such-page` with zero violations). Needs the `next build` output layout; a Next upgrade that changes it makes the build fail loudly | Honest trade-off | none |
| 8 | **zod without eval.** zod 4 probes `new Function("")` on first use; a strict CSP reports that caught probe as a violation. `@ftd/core/strict-csp` (side-effect module: `z.config({ jitless: true })`) is imported first by `apps/web/src/lib/core.ts`, the only module in the app that imports `@ftd/core` (it re-exports it); the page and the worker both go through it, and a unit test (`apps/web/test/core-import.test.ts`) fails on any direct `@ftd/core` import elsewhere, so a new file cannot build schemas before the switch. The CLI does not import it, so Node keeps the fast path. Cost: validation is a little slower in the browser | Lets production run with no `'unsafe-eval'` and zero violations | Allow `'unsafe-eval'`; patch zod |
| 9 | **`worker-src 'self' blob:`** as briefed; today the comlink worker is a same-origin file under `/_next/static`, so `'self'` is enough and `blob:` is kept in case the bundler wraps workers. **`img-src data: blob:`** for later chart exports. **`upgrade-insecure-requests` in production only** (dev runs on http) | Matches the brief | Drop `blob:` once proven unneeded |
| 10 | **GitHub artifacts (later):** the M0 spike showed downloads redirect to `*.blob.core.windows.net`. `connect-src` gets `https://*.blob.core.windows.net` **only in the PR that adds the GitHub fetch**, with its own test (the e2e asserts it is absent for now) | Least privilege until the feature exists | Add it now |
| 11 | **Not set:** `Strict-Transport-Security` (Vercel adds it on its domains; over `http://localhost` it would be ignored; set it ourselves only if we leave Vercel), `Permissions-Policy: interest-cohort=()` (FLoC is gone) and `browsing-topics=()` (the Chromium we test with logs "Unrecognized feature" for it) | No console noise, no false sense of security | Set them anyway |
| 12 | **Tests (`e2e/security-headers.spec.ts`, shared `e2e/helpers.ts`):** every header on `/`, a 404 and a missing static file; each CSP directive, and script-src holds only `'self'` and sha256 hashes (no marker, no unsafe-*); a full import (5 runs, 2 flaky, reload) with zero `securitypolicyviolation` events, zero CSP console errors (page and worker) and zero outside requests; proof of enforcement (an injected inline script does not run, a fetch to another site is blocked, the page cannot be framed). `watch()` in `helpers.ts` now fails every spec that uses it on a CSP violation | The policy must be proven to be on AND to not break the app | Header-only check |
| 13 | **Own 404 page** (`src/app/not-found.tsx`): Next's default 404 uses inline `<style>` and `style` attributes, which this CSP blocks (the e2e on `/no-such-page` caught it). Ours uses Tailwind classes only. Next's built-in 500 page (`_global-error.html`, shown only when the root layout itself crashes) also has inline styles and is not replaced (a custom `global-error.tsx` did not override the prerendered file); under the CSP it shows unstyled but works. Accepted | The e2e must stay at zero violations | Allow inline styles |
| 14 | **Checked in `next dev`:** headers present (dev policy), import of 5 runs gives 2 flaky, no CSP errors in the console (only the React DevTools hint and HMR logs) | Dev must stay usable | none |

---

## 2026-11-26 — Local storage (FR-13)
| # | Decision | Why | Alternatives |
| --- | --- | --- | --- |
| 1 | **`idb` 8.0.4** (exact, approved in ARCHITECTURE) is the only new dependency. `apps/web/src/lib/db.ts` is the thin IndexedDB layer (`loadSaved`, `saveImport`, `deleteAll`); all logic that can be tested without a browser is in `storage-plan.ts` (`planSave`, `nextProject`, `mergeFromRecords`, `toStorageError`), unit-tested. Real IndexedDB is covered by Playwright in real Chromium | `fake-indexeddb` would be a new dependency; real Chromium is the better proof | fake-indexeddb |
| 2 | **Schema v1**, database `ftd`: `projects` (key `id`), `runs` (key `id`, index `projectId`), `tests` (key `[projectId, id]`), `results` (key `[projectId, runId, testId]`; indexes `byTest [projectId, testId]` and `byRun [projectId, runId]`). Tests and results carry `projectId` because their ids are only unique inside a project; stored copies add that field, loading strips it. `MIGRATIONS[n]` upgrades n to n+1, so v2 is one more entry (a guard fails if `DB_VERSION` and the list disagree). A run id is a hash of the run's metadata and is not scoped by project, so two projects could clash on it; v1 has one project (`default`, "My project") | Matches ARCHITECTURE section 4; compound keys are the correct scope | Test key = id only |
| 3 | **Only parsed data is stored** (Run, TestCase, Result with signature). No raw XML. Scores, clusters and durations are **not stored**: on load `analyzeMerge(merge)` (new in core, `analyzeRuns` uses it too) recomputes them in the worker (`analyzeSaved`), so stored data is the single source of truth and a scoring change needs no migration | Cheap to recompute, nothing to keep in sync | Store the derived data |
| 4 | **Combine rule** (`combineMerges(a, b)` in core, pure): union of runs by id, tests by id, results by run + test. Order is exactly what `mergeRuns` gives (runs by start time then natural label, a before b on a tie; tests by id; results by run then test id); a TestCase comes from the earliest run that has it. Tested: any split of 5 runs combined equals one analysis of all 5, in any order | `mergeRuns` needs adapted reports we do not keep, so we merge merges | Keep reports and re-merge |
| 5 | **Duplicate rule:** the same run id is the same run (it hashes label, start, commit, branch, source, producer), so the stored copy wins and the imported copy is dropped. The page says "N runs were already saved and skipped" or "These runs are already saved, so nothing was added". **Known limit:** two different runs with identical metadata get `-2` suffixes by import order, so a re-import in a different order, or a partial overlap of such twins, may treat one as new. A run with the same label and no time but other content is also taken as the same run | Importing the same files twice must not double the data | Compare result contents |
| 6 | **Saving:** one readwrite transaction writes the new runs, their results, new tests and the project record (`runIds`). On any failure, also a write that throws at once, the transaction is aborted explicitly, so nothing is half-saved (e2e checks the stored counts are 0). `saveImport` writes only what is new and never overwrites; a repeat import writes nothing. After a save the page reloads what is stored and analyzes that, so it shows the truth even if another tab added runs. Fresh imports use project id `default` (`AnalyzeOptions.projectId`), so fresh and reloaded analyses are identical | Atomic; cheap | Rewrite everything |
| 7 | **Loading:** `indexedDB.databases()` is checked first, so a browser with nothing saved never creates an empty `ftd` database (opening would). Every record is validated with the core zod schemas (and its `projectId`) before use, then again as a merge in the worker; over 2,000 runs or 2,000,000 results is refused without reading. Damaged or too-large data shows a "Saved data looks damaged" panel with Delete all data (also when it is found during an import; the new runs are still shown, marked not saved). An import waits for the first load to finish, so it cannot race it | "Delete all" must leave IndexedDB empty, also after a reload | Always open |
| 8 | **Delete all data:** `deleteDB("ftd")` after closing our own connection; another tab's connection steps aside on `blocking`. In-page confirm (a labelled section, focus on "Keep my data", focus back on the button when closed; no `window.confirm`). After deleting, the notice takes focus and the page is the empty state; running imports are cancelled first | Accessible and testable; the whole database is gone, not just emptied | `window.confirm`; clear each store |
| 9 | **Failure handling:** no IndexedDB, or a `SecurityError` (private mode, blocked site data): the analysis works and a notice says it is not saved. Only `SecurityError` counts as unavailable; `InvalidStateError` (connection closed by the browser) reconnects and retries once, then is a plain save failure. `QuotaExceededError`: a clear "no space left" message, the analysis stays visible, and the failed transaction is rolled back. Error text never includes report data. Delete waits on other tabs; after 3 s the page says "Close other tabs of this app to finish deleting". The saved line says failure messages and stack traces are kept on this device. Persistent storage (`navigator.storage.persist`) is not requested yet | Never lose the analysis because saving failed | Block the import |
| 10 | **UX:** on load a saved project shows the normal summary plus "Saved in this browser. N runs kept on this device only. Add more runs above any time." and "Delete all data". The dropzone stays on top as "add more runs". After an import the summary covers saved plus new runs. Cancel with saved data returns to the saved summary ("Nothing was added") | Same screen, one flow | A separate project page (later) |

---

## 2026-11-26 — Dropzone: files, folders, .zip (FR-1)
| # | Decision | Why | Alternatives |
| --- | --- | --- | --- |
| 1 | **Unzip in the worker.** The page reads each `.zip` as an `ArrayBuffer` and hands it over with `Comlink.transfer` (moved, not copied). New worker call `analyzeSources({files, zips}, onProgress)`: `prepareSources` (unzip, safety rules, `groupFilesIntoRuns`) then `analyzeRuns`. Try again re-reads the `File` objects, because transferred buffers are empty afterwards | A 200 MB zip must not freeze the page; one hand-over | Unzip on the main thread; streaming `Unzip` class |
| 2 | **fflate 0.8.3** (exact, approved in ARCHITECTURE) is the only new dependency. `unzipSync` with a `filter` callback | Small, no network, the filter sees sizes before inflating | JSZip; native DecompressionStream (no zip container) |
| 3 | **Zip caps** (`apps/web/src/lib/zip-safety.ts`, pure, unit-tested with zips built by fflate): max 5,000 entries (more refuses the whole zip with one message); 50 MB per entry; 200 MB in total. Units differ by source: loose files count characters of text (`analyzeRuns` cap, about bytes for XML), zip entries count bytes, and a zip file itself counts by its compressed size in `readFiles`. Size checks use the central directory before inflating: a stored entry uses its stored length, a deflated entry the larger of its declared plain size and its compressed size. fflate inflates into a buffer of exactly the declared size, so a header that lies about its size cannot grow memory; the real length is checked again after reading. The over-budget message names the room left ("only 1 KB of the import size limit is left") | Zip bomb and memory safety | Check only after inflating |
| 3a | **Lying-header rule:** a deflated entry whose compressed size is above `declared * 1.01 + 1024` is skipped with "the size header looks wrong". This stops a long stream hiding behind a tiny declared size (CPU hang); a test patches a 100 MB zeros stream to declare 100 bytes and checks it is skipped in under a second | Cheap check from the central directory, before any inflating | Inflate and cut off |
| 3b | Accepted entry names are kept in a null-prototype object, so names like `__proto__` or `constructor` stay plain keys | Untrusted names | `Map` |
| 3c | **Job counter:** one `latest` counter in the importer covers scan, read and analyze. Every await and catch checks it and goes quiet if it changed. Cancel bumps it and disposes the worker. A new import while one runs **supersedes** it (the worker call is stopped, the old results never show; the dropzone buttons are also disabled while busy). `readFiles` takes a `shouldStop` check so Cancel stops reading remaining files. Folder walking reads one entry at a time, so file order and the number of `file()` calls are fixed. An e2e test cancels mid-work (idle, "Cancelled" notice, no error panel) and then imports cleanly | No stale results or false errors | Ignore drops while busy |
| 3d | The dropzone sets `data-ready="true"` after mount; every e2e test waits for it before dropping or picking files | A synthetic drop fired before hydration was lost on slower CI machines (flaky e2e on the first PR run) | Fixed waits; retries in Playwright |
| 4 | **Path rules:** entry names with `..`, a leading `/` or `\`, a drive letter (`C:`) or a NUL byte are skipped with a reason (backslashes count as slashes). Nothing is written to disk, but the path becomes a run name and a label. **Nested zips** (`*.zip` inside a zip) are skipped with a reason, never opened. Only `*.xml` entries are read; folders and other files are left out silently and counted ("N other files were ignored"). A corrupt or encrypted zip gives one skipped row, not a crash | Privacy and predictable output | Recurse into nested zips |
| 5 | **Path prefixing:** every entry path starts with the zip file name (`ci.zip/run01/a.xml`), so two zips that both hold `run1/` stay separate runs. A zip named like a run folder (`run03.zip`) groups its flat files into one run (`groupFilesIntoRuns` already treats `run03.zip` as a run folder) | Reviewer note: no merging across zips | Strip the zip name |
| 6 | **Folders:** dropped folders are walked with `webkitGetAsEntry` / `readEntries` (batches until empty) to keep relative paths, so `runNN` folders are seen. Entries are taken synchronously in the drop handler (the browser empties them afterwards). Limits: 50,000 items visited (then a note), 32 levels deep. Inside folders only `.xml` and `.zip` are kept (others counted), so a drop that holds `node_modules` cannot use up the 5,000-file cap; a file chosen on its own is always kept, so a wrong type gets a parser reason. Choose folder uses `<input webkitdirectory>` | Real CI downloads are folders | Flat file list only |
| 7 | **UI states:** idle (the dropzone is the empty state), working (indeterminate bar while scanning and reading, then `done/total` from worker progress, throttled to one update per 60 ms; Cancel), error (worker crash: message plus Try again), done (runs, tests, flaky count, top 5 flaky with verdict label and score, then the skipped-file list). The skipped list shows at most 200 rows, collapses into a `<details>` from 6 rows, and every name and reason goes through `singleLine` and React text, never HTML. Changes go to a polite `role=status` region; progress is a `role=progressbar`. Light and dark themes follow the system; the indeterminate bar only moves without `prefers-reduced-motion` | FR-1, accessibility | |
| 8 | **Core change:** `singleLine` and `MAX_SKIP_TEXT` are now exported from `@ftd/core` (no behaviour change) so zip skip text is cleaned like parser skip text | One cleaning rule | Copy it |
| 9 | **`/dev/worker` probe removed**, with `build:e2e` (root and web), `apps/web/scripts/build-e2e.mjs` and `NEXT_PUBLIC_E2E` in CI. `e2e/dropzone.spec.ts` covers what `worker.spec.ts` did: the work runs in a dedicated worker (Playwright `worker` event, scope `DedicatedWorkerGlobalScope`; the `scope()` call stays in the worker API for the unit tests), a progress bar is shown, broken and empty files are skipped with reasons while the rest load, 5 retry runs (folder, zip and drop) give the 2 flaky-retry tests, no page errors and no request leaves the app origin. The exact progress sequence (0, then once per file) stays unit-tested in core. CI and local runs now use the same `npm run build` then `npm run test:e2e` | The probe was only a test harness | Keep the probe |

---

## 2026-11-26 — Parse worker (FR-1)
| # | Decision | Why | Alternatives |
| --- | --- | --- | --- |
| 1 | `analyzeRuns({runs: {name, files: {name, text}[]}[]}, {onProgress?, hints?})` in `packages/core/src/analyze.ts` (pure) -> `{merge, stats, clusters, durations, skipped}`. Steps: `parseJunit` -> `adaptReport` -> `runMetaFromFiles` per run -> `mergeRuns` -> `withSignatures` -> `scoreTests` -> `clusterFailures` -> `durationStats`. `hints` is keyed by run name. The result is plain data (checked with `structuredClone` and JSON round trip), so it crosses the Worker boundary as is | One call for the worker, the CLI and tests | Worker calls each step |
| 2 | **Bad files never throw.** Every file error goes to `skipped: {file, run, reason, code?}`; `code` is the `JunitParseErrorCode`. Reasons: `Not valid XML: <detail>`, `Not a JUnit report: <detail>`, `The file is empty`, `The file is larger than the size limit`; any other error is `Could not read the file: <detail>`. The file name is not repeated in the reason. A run whose files were all skipped is left out of the merge | FR-1: a broken file is skipped with a clear reason, the rest load | Fail the whole import |
| 3 | **Progress:** `onProgress({done, total, file?})` is called once with `done = 0`, then once per file (also for skipped files); `total` is the file count | Drives a progress bar | Percent only |
| 4 | **Grouping (`groupFilesIntoRuns(files: {path, text}[])`):** a file under a **run folder** belongs to that run, together with every file below the same folder path. A run folder is the first folder on the path (the file name itself never counts) that matches `run<N>`, `run-<N>`, `run_<N>`, `run<NN>-<id>` (case-insensitive) or is a commit SHA by `looksLikeSha`. The run name is the path up to and including that folder. Any other file is a run of its own, named by its path. Paths split on `/` and `\`; runs keep first-file order | Matches the real fixture layouts (`run01-45663980629/*.xml`, `run01.xml`) and the CLI bundle; strict on purpose: guessing that a plain folder is one run would merge unrelated files | One run per top folder; always one run per file |
| 5 | **Worker bundling:** `new Worker(new URL("../worker/parse.worker.ts", import.meta.url), { type: "module" })` in `apps/web/src/lib/analyzer.ts` works as is with Next 16 + Turbopack. CI tests `next build` + `next start`; `next dev` was checked by hand once (same e2e passed). `@ftd/core` is bundled into the worker through `transpilePackages`. No config change needed | Supported pattern, no plugin | Inline `Blob` worker; webpack worker-loader |
| 6 | **API:** `createAnalyzer()` -> `{analyze(input, onProgress?), scope(), dispose()}`. The worker starts on first call and `dispose()` releases the Comlink proxy and terminates it (a later call starts a new one). The progress callback goes through `Comlink.proxy`. The worker only receives strings from the page; it makes no requests. The analysis is one synchronous job, so progress messages arrive while it runs but the main thread is never blocked | Privacy: nothing leaves the page | Chunked async parsing (later if files are huge) |
| 7 | **Dev probe:** `/dev/worker` (file input + counts) exists only for the e2e test; the dropzone task replaces it. e2e checks `scope() === "worker"`, that progress starts at `0/N`, ends at `N/N` and never goes back, a skipped broken and empty file, 12 retry runs -> 2 `flaky-retry`, and that no request left the origin (listener from page load to the end). No exact progress string is asserted: callbacks travel on their own port and can land after the result | A test harness must not become a public page; ordering across ports is not guaranteed | Assert the full sequence (flaky) |
| 8 | **(Removed in the Dropzone task, see below.)** **Probe gating:** the page calls `notFound()` unless `NEXT_PUBLIC_E2E === "1"` and sets `robots: noindex`. CI builds with that variable; locally use `npm run build:e2e` (root) before `npm run test:e2e`. A plain `npm run build` + `next start` returns 404 for `/dev/worker` (checked by hand, `/` is 200) | The probe must not ship | Separate test app; always-on hidden route |
| 9 | **Input caps (privacy and memory):** `analyzeRuns` skips files past `maxFiles` (default 5,000) or `maxTotalChars` (default 200 MB of text); a skipped file gets a visible reason, never a crash. `readFiles` (`apps/web/src/lib/read-files.ts`) checks `file.size` before `.text()` and reads 8 files at a time, with the same caps. Per file the parser limit stays 50 MB | A huge folder drop must not freeze or crash the tab | No cap |
| 10 | **Skip text is untrusted:** `file`, `run` and `reason` in `skipped` go through `singleLine(…, 200)` (no control, bidi or ANSI characters, one line, 200 characters max) | File names are shown in the UI | Escape at render time only |
| 11 | **Analyzer failures:** `createAnalyzer` tracks calls in flight. A worker `error`, a `messageerror` or `dispose()` rejects them with a plain `Error`, terminates the worker and clears it, so the next call starts a fresh one. Unit-tested with a fake `Worker` (`apps/web/test/analyzer.test.ts`). The worker releases the progress callback proxy at the end of every call | No hanging promises or leaked ports | Let calls hang |
| 12 | **Next telemetry** is build-time only and sends no report data (the app has no server code that sees reports); CI still sets `NEXT_TELEMETRY_DISABLED=1` | Keep the "nothing leaves" story simple | |

---

## 2026-11-26 — Export: Markdown report and quarantine list (FR-9)
| # | Decision | Why | Alternatives |
| --- | --- | --- | --- |
| 1 | Code in `packages/core/src/export/`: `markdownReport({merge, stats, clusters, durations}, {title?, topN = 10, generatedAt?})` -> string; `quarantineList(stats, {verdicts?, minScore?, tests?})` -> `{text, json}`; `QuarantineSchema`, `VERDICT_LABELS`. Pure; core has no clock, so a date appears only if the caller passes `generatedAt` | FR-9; same input gives the same bytes | Date.now in core |
| 2 | **Report text is never plain Markdown.** Every string from a report (test names, error examples) goes into an inline code span: GitHub does not render HTML, links, images, `@mentions`, `#123` refs or autolinks there. The fence is longer than any backtick run inside. ANSI, control and invisible/bidi characters are removed, line breaks become spaces, names are cut to 200 and messages to 300 characters with `…` | Reports are untrusted (privacy review); one rule beats a list of escapes | Backslash-escape each special character |
| 3 | In a table cell an escaped pipe is unreliable next to a backslash, so a pipe inside report text becomes U+2223 (looks the same, is not a delimiter). Tests count the columns of every row against its header | A pipe in a test name must not add a cell | Backslash-escape the pipe |
| 4 | Text that is not a report string but may be caller-made (custom title, `generatedAt`) is backslash-escaped, `<` `>` `&` become entities, and `@` is followed by a zero-width space | Same safety without a code span in a heading | Code span in the heading |
| 5 | **Sections:** Summary (runs, date range from `startedAt`, tests, commits, flaky count by verdict, consistently failing), Top flaky tests, Failure clusters, Slowest tests, Most variable tests, footer "Generated locally by Flaky Test Detective — no data was uploaded." An empty section says "None." Commits line: "commit unknown" when no run has a SHA, "known for X of N runs" otherwise (FR-4) | Honest, short | |
| 6 | Verdict labels: "flaky (same commit)", "flaky (passed on retry)", "flipped across runs", "consistently failing", "stable", "insufficient data". Top flaky = the three flaky verdicts, strongest first, then score, then id | FR-5 wording | |
| 7 | **Quarantine defaults:** verdicts `flaky-same-commit`, `flaky-retry`, `flipped`. `consistently-failing` is broken, not flaky, so it is not quarantined by default; `stable` and `insufficient` are never flaky. Both can be added with `verdicts`. `text` = one id per line, sorted, trailing newline; `json` = `{format: "ftd-quarantine", version: 1, tests: [{id, name, verdict, score}]}`, pretty-printed. `TestStats` has no name, so pass `tests: merge.tests` for readable names (else name = id) | Plain list for test runners, JSON for tools | Names inside `TestStats` (schema change) |
| 8 | `QuarantineSchema` lives in the export module, not in the data model: it describes a file we write, not stored data | No data-schema change | |
| 9 | Hardening: invisible characters stripped include soft hyphen, bidi marks, Hangul fillers, variation selectors and tag characters. In quarantine `text` CR, LF, U+0085, U+2028 and U+2029 become a space and whitespace-only ids are skipped. In `json` the `id` stays exact (it is the key) but `name` is cleaned like report text (no ANSI, controls or invisible characters, max 200) | Names may be shown in tools; ids must match | |
| 9 | Hardening: invisible characters stripped include soft hyphen, bidi marks, Hangul fillers, variation selectors and tag characters. In quarantine `text` CR, LF, U+0085, U+2028 and U+2029 become a space and whitespace-only ids are skipped. In `json` the `id` stays exact (it is the key) but `name` is cleaned like report text (no ANSI, controls or invisible characters, max 200) | Names may be shown in tools; ids must match | |

## 2026-11-26 — Failure clusters (FR-6)
| # | Decision | Why | Alternatives |
| --- | --- | --- | --- |
| 1 | Code in `packages/core/src/cluster/`: `errorSignature(message?, stack?, producer?)`, `errorKind(text)`, `clusterFailures(merge)` -> `{clusters, signatures}`, `withSignatures(merge)` (copy with `Result.signature` filled). `Cluster` gets an additive `members: {runId, testId, recovered}[]` (also `ClusterSchema`, `ClusterKind`) | FR-6 acceptance: an opened cluster shows every test and run; `recovered` tells a retry-pass from a failed run | Look results up again by signature |
| 2 | **Signature** = first meaningful line + Playwright `Locator:` and `Received:` lines + last `Caused by:` line + top 3 non-framework frames, joined with newlines. The first line comes from the message, else the stack (`E   ` line for pytest, last unindented line of a Python traceback). Not meaningful: blank lines, frames, source snippets (`> 13 \|`, `\|  ^`), `____` separators, Playwright `[chromium] › …` headers, `Error Context:`, `Call log:`, `... N more` | Skips the parts that name the test, not the cause | Message only |
| 3 | **Frames:** Java/JS: first 3 non-framework `at …` frames. Python (`File "…", line N` or pytest `path.py:N:`): the **last** 3, the innermost. Line and column numbers are dropped and paths cut to their last 2 segments (CI checkout dirs do not matter). Framework = `java.*`/`javax.*`/`jdk.*`/`sun.*`/`com.sun.*`, `org.junit`, `junit`, `org.opentest4j`, `org.gradle`, surefire, `org.testng`, `io.cucumber`, ant, `node_modules`, `node:internal`, `@playwright/test`, `playwright-core`, jest-circus/runner/…, `_pytest`/`pytest`/`pluggy`/`xdist`/`execnet`, Python stdlib. Cucumber's `at ✽.step text(…)` frame is skipped: it names the scenario, not the cause | The same error reached from two scenarios should group; the step line is unique per scenario | Keep all frames |
| 4 | **Placeholders**, applied in this order: URL query/fragment -> `<QUERY>`; UUID -> `<UUID>`; absolute paths (`C:\…`, `/a/b`) in message lines -> `<PATH>`; ISO dates -> `<DATE>`; `hh:mm:ss` -> `<TIME>`; `x/…thread…` lists -> `<THREAD>`; `0x…` -> `<ADDR>`; 8+ hex with a digit and a letter -> `<HEX>`; IPv4 -> `<IP>`; `host:port` and `port n` -> `<PORT>`; other numbers (not glued to a letter) -> `<N>`. A 4xx/5xx right after `Received`/`status`/`HTTP`/`code`/`returned`/`response` is kept (429 and 401 differ, and the kind needs it) | FR-6 list, plus thread-pool names (Kafka leak) and ids (Azure AD, Selenium) | Replace every number |
| 5 | **Limits:** only the first 64 KB of message and of stack are read; every line is cut to 300 chars before any regex; the headline to 200 (details 100). No nested quantifiers, so cost is linear: 14 adversarial 200k-char strings run under 200 ms each | Hostile or huge reports must not freeze the worker | Trust the input |
| 6 | **Kind** is the first match in this order (case-insensitive) on the cleaned error text (no frames, no source snippets, first 25 lines): (1) timeout `\btime[d-]? ?out\b`, `\bTimeout\b`, `TimeoutException`, `deadline exceeded`; (2) locator `\blocator\b`, `NoSuchElement`, `StaleElementReference`, `ElementNotInteractable`, `ElementClickIntercepted`, `unable to locate element`, `element (was )?not (found/visible/clickable/interactable)`, `strict mode violation`, `getByX(`; (3) network `ECONN*`, `ENOTFOUND`, `EAI_AGAIN`, `ETIMEDOUT`, `EPIPE`, `socket hang up/closed/timeout`, `SocketException`, `connection reset/refused/closed/aborted`, `UnknownHost`, `net::ERR_`, `429`, `too many requests`, `HTTP/status/received/returned/response` + 5xx, `502/503/504 …`, `internal server error`, `bad gateway`, `service unavailable`; (4) assertion `AssertionError`, `AssertionFailedError`, `assert`, `expect(`, `.toXxx(`, `expected`; else `other`. A cluster's kind is the kind of its first occurrence. The regexes are exported as `KIND_RULES` | Timeout first: a Playwright `expect(locator)` that waits out its timeout is a timeout, and a Selenium `TimeoutException` wraps a NoSuchElement | Kind from the signature (loses details) |
| 7 | **What is clustered:** failed/error results, once each, with their primary failure: the result message plus the stack of the first failed attempt that has one. Retries that fail again do not add or split. Results that **passed on retry** also count: each distinct failed attempt is one member with `recovered: true`, so the cause of a flaky retry is clustered (Surefire flakyFailure, Gradle, pytest rerun, Playwright retries). A silent failed attempt of a retry-pass is skipped. A failed result with no message and no stack goes to one `(no message)` bucket (kind other) so the counts add up | Retry causes are the best flaky evidence. The Playwright retries set shows why only the primary counts: 3 attempts with 3 different texts are 1 failure | Cluster every attempt (splits one failure into 3) |
| 8 | `Result.signature` is filled by `withSignatures` (pure): the signature of a failed result, or of the first failed attempt of a retry-pass; passed results stay without. Clusters sort by `resultCount` desc, then signature; `testIds` sorted unique; `example` = first occurrence's message, trimmed, ANSI stripped, 1000 chars max (first readable stack lines if there is no message) | Deterministic output | |
| 9 | Real numbers: Kafka jdk17 2 thread leaks -> 1 cluster (both retry-passed, 2 runs), jdk25 1 -> same signature; Playwright without retries 22 failures -> 4 clusters (10 planted permanent, 5 locator timeout, 4 reqres 429 `network`, 3 planted random); with retries 12 -> 1; dbt 7 AADSTS900023 setup errors in one run -> 1; sqlmesh 3 robocopy setup errors -> 1 (different temp dirs); Cucumber 8 -> 4 (3, 3, 1 timeout, 1); jest 2 -> 1 | `test/cluster.fixtures.test.ts` | |
| 10 | **Honest risks:** the Kafka thread leak is kind `assertion` (it is a JUnit `AssertionFailedError`; the rules read the error type, not the cause). The same Cucumber login failure reached by two call paths makes 2 clusters (the frames differ). Only the first line of a multi-line message is read, so a generic first line (`Database Error`) relies on the frames to tell causes apart. Two different failures with the same first line, `Received` line and frames merge | Cheap, explainable rules; no fuzzy matching | Similarity clustering (not explainable) |

---

## 2026-11-26 — Duration stats (FR-7)
| # | Decision | Why | Alternatives |
| --- | --- | --- | --- |
| 1 | Code in `packages/core/src/durations/`: `durationStats(merge, stats?)` -> `DurationRow[]` (`testId, suite, name, medianMs, cv?, samples, series`), `slowestTests(rows, {limit = 20, suite?})`, `mostVariableTests(rows, {limit = 20, suite?, minSamples = 3, minMedianMs = 100})`, `suites(rows)`. `DurationRowSchema` added (additive). `median` and `variation` moved to `src/score/stats.ts` and shared with the flaky score; passing `stats` from `scoreTests` reuses its `medianMs`/`cv` | One definition of median and CV | Copy the helpers |
| 2 | **Which duration:** `Result.durationMs` of non-skipped results. For a merged retry that is the final attempt's time as the adapter reports it; for a same-run duplicate it is the worst copy's (DECISIONS "Merge runs" #8). Skipped results and results without a duration are `null` in `series`; a test with no duration at all has no row | Matches `TestStats.medianMs`; a skip has no real time | Sum all attempts |
| 3 | **`series`:** one slot per run in `merge.runs` order (so its length always equals the run count); `null` = no result, skipped or no duration. `samples` = non-null count. `cv` is absent with one sample or a zero mean (population CV, as in the score) | Sparkline needs gaps, not a squeezed list | Drop the gaps |
| 4 | **Suite for the filter = `TestCase.suite`**, an exact match: JUnit/Gradle/Surefire: class name; pytest: module path (`tests.core.test_context`); Playwright and jest: spec file path; Cucumber: feature location. `suites()` lists the distinct non-empty ones, sorted | It is already the identity's "where it lives"; no new concept | Path prefix match |
| 5 | **Slowest:** by `medianMs` desc, then id; no guards (a slow test is slow even with 1 sample). **Most variable:** by `cv` desc, then id, only tests with `samples >= 3` and `medianMs >= 100` | Real data: on sqlmesh the unguarded top CV is 2.11 for a 4 ms test (jitter); guarded, the top is 1.12 at 105 ms. Kafka, dbt and Playwright tops are unchanged by the guards. 100 ms is above the rounding noise of reports and below anything a user would call slow | `minMedianMs` 10 or 50; rank by stddev |
| 6 | Real tops: Kafka jdk17 slowest `UserQuotaTest::testThrottledProducerConsumer` 42,515.5 ms (most variable: `StickyAssignorTest` CV 0.21); dbt `test_full_lifecycle` 559,968.5 ms (CV 0.48 `TestDropSchemaNamed`); sqlmesh `test_plan_enable_preview_default` 10,258.5 ms; Playwright retries `Successful login with valid credentials` 1,855 ms (most variable: planted `race against a tight timeout` CV 0.64) | `test/durations.fixtures.test.ts` | |

---

## 2026-11-26 — Flaky score and verdicts (FR-5)
| # | Decision | Why | Alternatives |
| --- | --- | --- | --- |
| 1 | Code in `packages/core/src/score/` (`scoreTests(merge, {weights?, minRuns = 3})`, `scoreSeries`, `DEFAULT_WEIGHTS`). `Verdict` and `TestStats` schemas added as in ARCHITECTURE §4. One `TestStats` per TestCase, sorted by score (high first), then id | Planned shape | |
| 2 | **What counts:** only non-skipped results (a skip is no signal). `fails` = failed or error. A pass with `passedOnRetry` is a pass for flips, adds to `retriesPassed`, and is a flaky signal itself. Flips = changes between pass and fail over results in run order. Uses Result status + `passedOnRetry` only, never attempts (DECISIONS "Merge runs" #8). `passedOnRetry` on a failed result is ignored | Deterministic, matches the merge rule | Count attempts |
| 3 | **Verdicts, first match wins:** (1) `flaky-same-commit`: a known commit with at least one pass and one fail (only this sets `sameCommitFlake`); (2) `flaky-retry`: any retry-pass (wins over `insufficient`); (3) `insufficient`: no runs or fewer than `minRuns` (3) non-skipped runs; (4) `consistently-failing`: every non-skipped run failed; (5) `flipped`: at least one flip; (6) `stable` | FR-5 acceptance cases | |
| 4 | **Owner decision 2026-11-26: a retry-pass gets its own verdict `flaky-retry`** (UI wording later: "flaky (passed on retry)"). `flaky-same-commit` is only for a known commit with a pass and a fail; `sameCommitFlake` is never set by a retry-pass alone. Unknown commits never match each other | FR-4: never claim a commit we do not know; a retry-pass is still strong evidence, so it ranks second | Call retry-pass "same commit" (first draft) |
| 5 | A retry-pass beats `insufficient`: one retry-pass in a single run is real evidence (score 30). Otherwise fewer than 3 runs is `insufficient` and its score is **0** (not ranked); zero runs is always insufficient. Results of runs not in `runs` are ignored; a test is scored only on the runs it appears in | A 2-run P,F would otherwise score 75 and top the list | Score it anyway |
| 6 | **Formula:** `score = round(100 x clamp01(.45 flipRate + .25 failRate' + .2 retryPassRate + .1 recency))`. `flipRate = flips/(runs-1)` (0 if one run); `failRate' = 2 x min(r, 1-r)` with `r = fails/runs`; `retryPassRate = retriesPassed/runs`; `recency` = share of the last 5 non-skipped runs (all, if fewer) that were unstable: a retry-pass, or a result that differs from the run before it. Weights are exported constants, overridable per key (`{weights: {flip: 0}}` keeps the rest) | Recency counts instability, not failures, so a test that always fails gets 0 and consistently-failing and stable tests score 0 | Recency = share of fails (gives always-failing 10) |
| 7 | Hand cases (asserted): always pass 0; always fail 0; PF x5 in 10 runs 80; one fail at run 10: 12; at run 1: 10; one retry-pass at run 10: 4; P,F,P on one known commit: 68 | `test/score.test.ts` | |
| 8 | `medianMs` and `cv` are done here (trivial): median of the non-skipped results' durations; `cv` = population standard deviation / mean, only with 2+ durations and mean above 0. Omitted otherwise. The "Duration stats" task only needs the slow/variable lists on top | Cheap | Sample standard deviation |
| 9 | **Sorting (owner decision):** by verdict strength first (`flaky-same-commit`, `flaky-retry`, `flipped`, `consistently-failing`, `stable`, `insufficient`), then score high first, then id. Weights unchanged. Reason: the formula weighs retry-passes low (`.2 x retries/runs`), so on dbt 7 single-failure flips (19) would outscore the 5 retry-passed tests (8, 6, 4, 2, 2); now the retry-passed tests rank first. Real data: Cucumber has 7 of 8 tests failed once or twice, all `flipped`, top 17. No fixture has a commit, so none is `flaky-same-commit` | `test/score.fixtures.test.ts` | Raise `retryPass` weight |

---

## 2026-11-26 — Merge runs and run metadata (FR-3, FR-4)
| # | Decision | Why | Alternatives |
| --- | --- | --- | --- |
| 1 | Code in `packages/core/src/merge/` (`mergeRuns`, `runMetaFromFiles`, `looksLikeSha`, `normalizeTimestamp`). `Run`, `TestCase` (= `TestIdentity`), `Result`, `Project`, `RunMeta`, `MergeResult` schemas added as in ARCHITECTURE §4; `Result.attempts` keep only status, message and stack | The planned schema, nothing changed | |
| 2 | `runMetaFromFiles(files: {name, report}[], hints?)`, per field, strongest first: hints > report properties (all suites) > folder/file names > suite timestamps. Properties: keys match ignoring case and `.`/`_`/`-` (`git.commit`, `GIT_COMMIT`, `GITHUB_SHA`, `sha`, `commit`...; branch: `branch`, `git.branch`, `GITHUB_REF_NAME`, `GITHUB_REF` only as `refs/heads/x`). A commit property gets the same rule as a name token (7-40 hex with a digit and a letter, or 40/64 hex), so `revision=1234567` is not a commit; `refs/heads/` is stripped from any branch value. Impossible timestamps (Feb 30, hour 24, minute 60) are ignored; a name token inside a UUID is never a SHA. If the files of one run disagree, the field stays unknown | Never claim a commit the data does not give (FR-4). None of the 285 real fixtures has a commit or branch property, so for them both stay undefined | Take the first value |
| 3 | **SHA in names** (`looksLikeSha`): a path token of 7-40 hex characters. 40 or 64 long: always. Shorter: needs at least one digit and one letter a-f, and is not `<digits>e<digits>`. So CI run ids (`45663980629`), dates, `deadbeef`, `decade`, `cafe` are not SHAs. Cost: about 4% of real 7-char SHAs (all digits or all letters) are missed; `cafe1234` is taken. Names are searched in the folders all files share, plus the file name only when the run is one file | A missed commit only means "flipped across runs"; an invented one breaks the honest-claim rule | Always trust a hex token; require a `sha-` prefix |
| 4 | Label: the deepest path segment shaped `run-<n>`, `run<NN>` or `run<NN>-<id>` (id dropped, so `run01-45663980629` is `run01`); else the deepest shared folder; else a lone file's name; else `run` | Matches our fixture layout; the label is for people | Keep the whole folder name |
| 5 | `startedAt` = earliest suite timestamp as ISO UTC (milliseconds). A timestamp with no zone (Surefire) is read as UTC so results never depend on the machine. Unparsable ones are ignored. Producer = the one all reports agree on, else undefined | Deterministic across machines | Local time |
| 6 | Files are sorted by name before reading metadata, so file order never changes the result | Pickers and zips list files differently | |
| 7 | `mergeRuns(runs: {meta, files}[], {projectId?})` returns `{runs, tests, results}`: Result = status, attempts, `passedOnRetry`, `durationMs`, `message` (primary failure message) of the identified case. One TestCase per id (details from the first run in run order that has it) | FR-3 acceptance: same test in 10 runs = 1 TestCase, 10 Results | |
| 8 | **Same test twice in one run** (shards, a re-uploaded file): one Result. Status, duration and message come from the worst copy (error > failed > passed > skipped; earlier file wins a tie); attempts of all copies are concatenated in file order (they are not one retry sequence, so FR-5 scoring must use status + `passedOnRetry` per run, not count flips inside attempts); `passedOnRetry` only if the final status is passed and some copy had it | A failure is never hidden by a pass elsewhere; deterministic; nothing lost | Last copy wins; sum durations |
| 9 | Run order: runs with a start time first, by time; ties and runs without a start by label in natural order (`run2` before `run10`); stable. Equal start and equal label order (`run01` / `run1`) is fixed by comparing the digit text. Real data: Kafka and dbt number runs newest first (`run01` is the latest), so time order shows `run12 ... run01`; Cucumber and Playwright go `run01 ... run23` | Time is the truth; the label is a tie-break | Order by label |
| 10 | Run id = `run-` + FNV-1a hash (8 hex) of label, start, commit, branch, source and producer; the hash uses the normalized start time; `-2`, `-3` for identical metadata in input order (the one place where input order matters); `meta.id` wins when given. Tests sorted by id, results by run order then test id. No clock, no randomness | Adding or reordering other runs never changes an id | Index-based (changes with order) |
| 11 | Real numbers: Kafka jdk17 12 runs, 18 tests, 216 results; jdk25 the same; Cucumber 23 runs, 8 tests, 184; Playwright retries 12 runs, 8 tests; dbt 10 runs, 239 tests, 2,390. ConsumerBounceTest has 12 results; passedOnRetry in jdk17 run12 and run02 and jdk25 run07 (the 3 known flakes, one in each of those runs, none elsewhere). Commit and branch are undefined for every run | `test/merge.fixtures.test.ts` | |

---

## 2026-11-25 — Test identity and parameter families (FR-3)
| # | Decision | Why | Alternatives |
| --- | --- | --- | --- |
| 1 | Code in `packages/core/src/identity/` (`testIdentity`, `identifyReport`, `text`, `families`). ID grammar for every producer: `producer:location::title`; whitespace collapsed and trimmed, case-sensitive, never empty (no name becomes `(unnamed)`; no location uses the suite path). `TestIdentitySchema` / `IdentifiedCaseSchema` added; `AdaptedReport.producer` (optional) is set by `adaptReport` | One grammar to explain and parse; the adapted report must carry the producer because re-detecting after merging retries can give a different answer | Re-run `detectProducer` |
| 2 | **Family** is id-shaped (`producer:location::title-without-variant`), not just a method name, and is only set when a variant part was removed | `test_x` exists in many classes; a bare name would group unrelated tests | Bare method name |
| 3 | surefire, gradle, unknown: location = classname (suite path if empty). Family from JUnit forms: `add[1]`, `add(String)[2]`, `add [1] a, b` (Kafka), `add[a, b]`, and `method(Types).display name`. No family for `m()`, `m(TestInfo)`, `[tag] title`, `works [a]`. The same JUnit forms apply to `unknown` (e.g. a renamed pytest report); a family never crosses a location, so grouping stays inside one class/file | All seen in real Kafka names or JUnit docs. The identifier must be glued to the bracket, so display names with brackets are not cut | Cut at the first `[` or `(` |
| 4 | Surefire + Cucumber rows `Example #n.m` (classname = examples name): location = `runner suite/classname`, family = `…::Example` | The engine does not write the scenario, so two runners would collide. **Known limit:** two outlines inside one runner with the same examples name still share ids; the in-report `#2` rule keeps them apart | Plain classname (collides across runners) |
| 5 | jest-junit: location = suite name as a path (`\` to `/`, leading `./` removed), title = classname + ` › ` + name with ` › ` spacing normalized. No family (jest has no parameter marker). **Limit:** jest-junit's default `suiteNameTemplate` is `{title}` (a describe title), not a path ([README](https://github.com/jest-community/jest-junit)); only configs with `{filepath}` (like the real fixture) are file-accurate. With the default `classNameTemplate`/`titleTemplate` (`{classname} {title}`) the name already starts with the describe path, so it is not joined again (real fixture ids are unchanged) | classname is only the describe path | |
| 6 | pytest: location = classname (dotted module/class), title = name. Family = text before the first `[` when the name ends in `]` (params may contain brackets). Module-level skips (`classname=""`, module in name) give `pytest:::tests.mod`: stable, no suite-name fallback | Real dbt/SQLMesh names; 200 families in SQLMesh | Fall back to suite name `pytest` |
| 7 | playwright: location = file (posix), title = `project › describe › test`, where project = suite `hostname`. Family = the same without the project (set whenever a project exists) | The Playwright reporter writes one suite per project and file with the same classname and name, so chromium and firefox would merge. All real fixtures are chromium only, so this is not tested on real multi-project data | Leave the project out |
| 8 | cucumber: location = feature, title = scenario. A leading `[TC-123]` style tag (uppercase key, dash, digits, one or more spaces; also after `#1.2: ` and on the feature) is **removed from the id** but kept in `name`. Family = title without ` - #n.m` and the pickle name | The real set adds `[TC-101]…[TC-107]` from run13; without this rule 8 tests would split into 16 ids and history would break. All 23 runs give the same 8 ids. **Honest risk:** two scenarios that differ only by tag merge (in one report the second becomes `#2`); lowercase, mid-name and `[1]` tags are not stripped | Keep the tag (splits history); strip every bracket group (too many false merges) |
| 9 | Repeats inside one report: `identifyReport` appends `#2`, `#3` in document order; the first keeps the plain id. The result is always unique, even against a real name like `a#2`. Real data: only jest has repeats (6 per run, same titles in all 6 runs, identical `#2` ids). **Limit:** if a producer reorders cases, which copy is `#2` can swap. Same for a real case literally named `a#2`: if it comes before the second `a`, it keeps `a#2` and the repeat becomes `a#3`; if after, the real one becomes `a#2#2` | Keeps duplicate titles distinct and stable | Merge them (hides a test); index by position (unstable) |
| 10 | Identity is per file. Merging files of one run and runs of one set is done in "Merge runs" (2026-11-26) | Scope | |
| 11 | Real counts (distinct ids over all runs): cucumber 8 (23 runs), Kafka jdk17 18, jdk25 18, jest 2,727 (incl. 36 `#2`), Playwright retries 8, no-retries 8, dbt 239 (10 runs), SQLMesh 2,934, Surefire+Cucumber 4. Kafka families 7; SQLMesh families 200 | Asserted in `test/identity.fixtures.test.ts` | |

---

## 2026-11-25 — Playwright and Cucumber adapters
| # | Decision | Why | Alternatives |
| --- | --- | --- | --- |
| 1 | `Producer` gets `playwright` and `cucumber`. Adapter code moves to `src/parse/producers/` (`shared`, `gradle`, `pytest`, `playwright`, `cucumber`); `adapters.ts` keeps detection and `adaptReport` | `adapters.ts` would pass 300 lines | One big file |
| 2 | Playwright detection (after jest/pytest, before the Surefire and Gradle rules): `<testsuites>` totals present, root name allowed (`PLAYWRIGHT_JUNIT_SUITE_NAME`; `jest tests` and `pytest tests` are checked earlier), no properties anywhere, suites flat, every suite has hostname (the project, e.g. `chromium`) and timestamp, every `classname` equals its suite name (the file), at least one case. All 22 Playwright fixtures match; no other set or Surefire sample does | Root `id=""`/`name=""` are not kept by the parser, so the structure is the signal. Gradle has no totals, Surefire has properties, jest and pytest have root names | Look for `[[ATTACHMENT|` (absent in all-pass reports); keep root `id` in the parser |
| 3 | Playwright normalizer = the Surefire normalizer plus attachments: when a case has no flaky/rerun attempts, `[[ATTACHMENT|…]]` lines whose last folder ends in `-retryN` (`-retry([1-9]\d{0,2})/file`, either slash) give retryCount = highest N. Adds N earlier `rerun`/`failed` attempts without message (the JUnit reporter keeps only the final result), before the primary. Passed → `passedOnRetry`; failed after retries → not | Real fixtures: retry-pass is a plain pass with `…-chromium-retry1\trace.zip`. A report written with the reporter's `includeRetries` option has real `flakyFailure` attempts, which win, so nothing is counted twice | Count every "retry" substring; JSON reporter only |
| 4 | Attachment scan is a linear `indexOf` loop (an earlier regex was quadratic on many `[[ATTACHMENT|` openers without `]]`): path at most 1,024 chars, no line break inside, at most 10,000 attachments per case. N is limited to 3 digits, and `retry0`, `retry01`, `retry1x`, `-retryable`, `retry-button-…`, text outside an attachment line and a non-final folder do not match | A hostile report must not ask for millions of attempts; test titles can contain the word | Looser regex |
| 5 | **Known limit:** a retry that saves no attachment (`trace`, `screenshot`, `video` off for the retry) is invisible in the JUnit file. Documented in the Playwright fixture README; the Playwright JSON parser (later) or `includeRetries` fixes it. Rare false positive: a test with no project suffix whose title slug ends in `-retry1` (the folder name is the slug plus the project). A skipped case keeps retryCount but is never passedOnRetry | Not detectable from the data | Guess from `time` |
| 6 | Real counts: `template-retries` passedOnRetry per run (run01-12) = 1,1,0,1,0,0,0,2,1,1,1,1 (9, only the two planted flaky tests, always 1 retry); the always-failing test has retryCount 2 and stays failed; `template-no-retries` has 0 in all 10 runs | Matches the planted behaviour | |
| 7 | Cucumber: new real set `cucumber/cucumber-java-framework` (23 runs, cucumber-jvm 8.0.4 JUnit formatter, MIT, public GitHub Actions artifacts). Detected as `cucumber` when there is one bare top-level `<testsuite name="Cucumber">` with no hostname, properties, root name or totals; the Surefire rules run first, so `surefire/bdd-cucumber` stays surefire | A real sample exists. cucumber-js `--format junit` uses the same junit-xml-formatter, but no real cucumber-js sample was found, so that is not verified | Detect by classname shapes |
| 8 | The Cucumber adapter only normalizes: outline rows (`… - #1.1: …`) and repeated names stay separate cases; nothing is stripped. Identity (removing `#n.m`, the `[TC-nnn]` prefix that appears in run13) is FR-3 | Never merge in the adapter, no retries in this dialect | Strip the row suffix now |
| 9 | Guard totals: 285 fixture files, 37,127 cases, 58 failures | 23 Cucumber files (184 cases, 8 failures) added | |

---

## 2026-11-25 — jest-junit and pytest adapters
| # | Decision | Why | Alternatives |
| --- | --- | --- | --- |
| 1 | `ParsedReport.name` (optional) keeps the root `<testsuites name>`; empty means absent | Detection needs it | Guess from suite names |
| 2 | Detection runs before all other rules: root name `jest tests` → jest-junit; root name `pytest tests` or one top-level suite named `pytest` → pytest. Default names only; a renamed report falls through (a bare pytest suite may then look like gradle) | jest-junit `suiteName` and pytest `junit_suite_name` are configurable; honest about it | Fuzzy match |
| 3 | jest-junit: normalize only, never merge. Test ID needs the suite name (file path) because classname is the describe path | Real Jest reports hold same classname+name twice in one file (6 pairs per run) that are not retries | Merge adjacent duplicates |
| 4 | pytest: copies of one classname+name are grouped **anywhere in the suite**, not only adjacent; merged at the first copy's position; skipped cases never merge | Real dbt-databricks reports (xdist): 13 of 14 rerun groups were not adjacent | Adjacent only (would miss most reruns) |
| 5 | pytest earlier copies become `rerun` attempts with status `failed` and no message, each with its own time/output, placed before the primary attempt. The last copy sets status and case time. Passed last copy → `passedOnRetry`; error/failed → not. `retryCount` = copies − 1 | pytest-rerunfailures only reruns failures, and writes failed tries as empty `<testcase>` elements, so the reason is not in the report | Mark them passed (wrong) |
| 6 | Accepted risk: two genuinely distinct passing tests with identical classname+name in one suite would be merged as a false retry | pytest normally suffixes duplicate parametrize ids, and none were seen in 36k real cases | Require equal timing patterns |
| 7 | A group like `[failed, skipped]` is not merged: skipped copies are left out of grouping, so two cases with the same id stay | A skip is not a retry result | Treat the skip as the final attempt |

---

## 2026-11-25 — Surefire and Gradle adapters
| # | Decision | Why | Alternatives |
| --- | --- | --- | --- |
| 1 | `detectProducer` heuristic: flaky/rerun elements or `java.*` properties → surefire; bare `<testsuite>`, no totals, no properties, hostname + timestamp → gradle; else unknown. Caller can override | The XML has few signals; "unknown" never merges | Keep root `xsi`/`version` attrs in the parser (later if needed) |
| 2 | Gradle retry = **adjacent** same classname+name in one suite, all failing until a final pass → one case, `passedOnRetry` | Gradle writes retries back to back (all 3 Kafka flakes); non-adjacent same names may be different parameterized tests | Merge anywhere in the suite (reviewer: could hide real failures) |
| 3 | Merged case duration = the final run; earlier tries keep their time and output on their flaky attempts | Case time = the run that counted; nothing lost for stats | Sum the durations |
| 4 | Failsafe uses the Surefire adapter | Same writer and schema | Separate adapter |
| 5 | Surefire retry samples are hand-written, in `test/samples/` (not `fixtures/`), labelled so | No real Surefire report with retries yet; keeps "fixtures = real" | Wait for Maven runs |
| 6 | A pytest-like bare `<testsuite>` may be detected as gradle | Harmless unless an adjacent fail→pass same-name pair exists; later adapters refine detection | Stricter rules now |

---

## 2026-11-25 — Base JUnit parser
| # | Decision | Why | Alternatives |
| --- | --- | --- | --- |
| 1 | Parse-time types (`ParsedReport/Suite/Case/Attempt`) separate from the stored `Result` (owner OK) | The parser keeps everything; merge decides what to store | Parse straight into `Result` |
| 2 | Primary status precedence: error > failure > skipped > passed (owner OK) | An error is the stronger signal | Failure first |
| 3 | `attempts` in run order: flaky attempts, then primary, then extra same-run failures (`kind: "extra"`), then reruns. Exactly one `primary` | Flip counting needs chronological order; "extra" keeps duplicates from looking like retries | Primary always first |
| 4 | The same testcase twice in one file stays two cases; adapters merge later | Base parser stays producer-neutral | Merge in the base parser |
| 5 | Own single-pass entity decoder (5 named + numeric); CDATA left raw; invalid code points left literal | fast-xml-parser entity processing is off for safety | Turn entity processing on |
| 6 | Reject `<!DOCTYPE`/`<!ENTITY` with a linear scanner (skips CDATA/comments); `maxNestedTags: 100`; 50 MB default size cap | No XXE / billion laughs; a regex pre-check was quadratic (review finding) | Rely on the parser alone |
| 7 | `time`: seconds → ms, safe integers only; comma is a thousands separator only in `1,234` form, else a decimal comma | Covers English and European locales; `1e308` gave Infinity | `Number()` only |
| 8 | Loose `<testcase>` directly under `<testsuites>` goes into a synthetic suite | No silent data loss | Drop or throw |

---

## 2026-11-25 — GitHub artifacts download straight from the browser (M0 spike, FR-11)

**Finding (tested, not assumed):** a page on `http://localhost` downloaded a real `apache/kafka` artifact zip (514 KB, valid `PK` header) with plain `fetch` in **Chromium, Firefox and WebKit** (Playwright 1.65).

| Way | Result |
| --- | --- |
| (a) direct `fetch(.../actions/artifacts/{id}/zip)` with the token | ✅ works. `api.github.com` answers the preflight with `Access-Control-Allow-Origin: *` and allows `Authorization`; the 302 goes to `productionresultssa*.blob.core.windows.net`, which also sends `Access-Control-Allow-Origin: *`. About 0.8–1 s |
| (b) `redirect: "manual"` to read the signed URL | ❌ the page gets an `opaqueredirect` (no status, no `Location`). Not needed anyway, because (a) works |
| (c) relay | not needed |
| Listing runs (`/actions/runs`) | ✅ works, gives `head_sha` |
| Bad token | ✅ a readable `401`, not a CORS error, so we can show a clear message |

Browsers drop the `Authorization` header on the cross-origin redirect, so the token goes only to `api.github.com`, never to the storage host. Tested with a `gh` CLI OAuth token; a fine-grained read-only token uses the same endpoints and headers. Re-check with one when building FR-11.

**Decision:** FR-11 downloads directly from the browser. **No relay**, so `/api/gh-relay` is dropped and the "nothing uploaded" claim holds for GitHub fetch too. The CLI `fetch` stays for non-browser use and in case GitHub changes its headers.
**Why:** it works in all three engines, and a relay would add a server that sees the token.
**Alternatives:** stateless relay on Vercel; CLI-only fetch.

---

## 2026-11-25 — Fixtures
| # | Decision | Why | Alternatives |
| --- | --- | --- | --- |
| 1 | Fixtures are real reports, cleaned by a script: personal paths replaced, Surefire properties allow-listed, `system-out/err` trimmed to 15 lines. Failures untouched | Real data, small repo (170 MB → 1.7 MB), no personal data | Synthetic reports; commit raw |
| 2 | Playwright adapter must detect retry-pass from `-retryN` attachment paths in `<system-out>` | Playwright's JUnit reporter shows only the final result: a retry-pass is a plain pass | Ignore Playwright retries; require the JSON reporter |
| 3 | `packages/core/fixtures/**/*.xml -text` in .gitattributes | Git must never change fixture bytes (line endings) | Normalise to LF |
| 4 | Core typecheck split: `tsconfig.json` (src, no Node types) + `tsconfig.test.json` (src + test, Node types) | Keeps `src` pure while tests can read fixture files | Node types everywhere |
| 5 | A fixtures test guards validity, no personal data, total counts (36,943 cases, 50 failures once the Jest and pytest sets were added; now 37,127 and 58 with Cucumber) and the known Kafka flake locations | Stops silent edits or leaks | No guard |
| 6 | MyFrameWorkTemp and 10+ BDD runs postponed to a new task | Maven isn't installed; installing tools needs the owner's OK | Install Maven now |

---

## 2026-11-25 — M0 competitor gate: passed narrowly
- **Decision:** go ahead with M1. Owner skipped the Flakiness.io account test; the gate was judged on Allure (tested on 24 real Kafka runs) and Flakiness.io's local converter plus docs. Details: `docs/COMPETITORS.md`.
- **Why:** 3 gaps. (1) Allure flagged 0 of 3 real retry-pass flakes (verified). (2) Nothing tested gives local cross-run flaky detection without an account or upload. (3) Both need manual, run-by-run work to analyse CI history you already have (Allure: a script generating in order; Flakiness.io: one upload per run with `--commit-id`). Gap 4 (automatic root-cause grouping) is unverified and not counted.
- **Positioning:** retry-aware, local, works on history you already have. Never claim better detection than Flakiness.io.
- **Follow-ups:** Kafka retry flakes become a fixture and sample data. The parser must decode XML entities even with DTD/entity processing off. Re-check Flakiness.io before M2.
- **Alternatives:** finish the Flakiness.io test with an account (owner declined); stop and rethink (not needed, 3 gaps).

---

## 2026-11-25 — Scaffold choices

| #   | Decision | Why | Alternatives |
| --- | -------- | --- | ------------ |
| 1   | Root layout props typed by hand, not with Next's global `LayoutProps` | TypeScript 7.0.2 doesn't see the global types `next typegen` writes (TS 5.9 does). Keeps TS 7 as planned | Drop to TS 5.9 |
| 2   | Biome ignores `*.md`, `docs/` and `.claude/` | Biome 2.6 formats Markdown and added a blank line before frontmatter, which breaks agent/skill files | Format docs too |
| 3   | Keep create-next-app 16.4 defaults `cacheComponents` and `partialPrefetching` | Generator defaults; the app is mostly static. Revisit if they get in the way of static export | Turn them off now |
| 4   | CLI bundles `@ftd/core` (tsup `noExternal`); core is consumed as TS source | Core stays private and needs no build step for the web app | Publish core separately |
| 5   | CI uploads our own JUnit output as an artifact | Dogfood data for the demo (ARCHITECTURE §8) | No artifacts |
| 6   | GitHub Actions pinned to latest majors: checkout@v7, setup-node@v7, upload-artifact@v7 | Current releases on 2026-11-25 | Older majors |

---

## 2026-11-20 — Phase 2 choices (owner: "both" for Q2, defaults for the rest)

| #   | Decision                                                                                 | Why                                                                                           | Alternatives              |
| --- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------- |
| 1   | Competitor check is the first M0 task                                                    | Judge's condition 1; owner said go before running it                                          | Do it before the PRD      |
| 2   | **Both** GitHub Actions fetch (web) **and** CLI bundle in v1                             | Removes manual collection (Judge condition 2); the CLI covers non-GitHub CI and the CORS risk | Web-only fetch; CLI later |
| 3   | Primary user: solo SDET; team sharing only through Markdown export                       | Keeps the MVP small                                                                           | QA-lead team features     |
| 4   | MVP format: JUnit XML only                                                               | Judge condition 5; Playwright and Cucumber can emit JUnit                                     | Playwright JSON in v1     |
| 5   | History in IndexedDB + project export/import + delete all                                | Survives reloads, protects against the browser clearing storage                               | No persistence            |
| 6   | Web + installable offline PWA                                                            | Same pattern as ResistorChart; fits the privacy story                                         | Web only                  |
| 7   | Sample data from the owner's SDET template repos (planted flaky tests) + one public repo | Real data for the demo and the fixture suite                                                  | Synthetic data only       |
| 8   | Vercel Hobby `*.vercel.app` now; subdomain at launch                                     | $0                                                                                            | Custom domain now         |
| 9   | Private repo until M2, then public under MIT                                             | Polish before showing                                                                         | Public from day 1         |
| 10  | About 10 h/week; MVP about 2027-01-08 (+1–2 weeks for the CLI), launch about 2027-01-22  | Owner default plus the CLI scope                                                              | —                         |

## 2026-11-20 — Stack (versions from npm 2026-11-20)

**Decision:**

- npm-workspaces monorepo with `apps/web`, `packages/core` (pure TS) and `packages/cli`.
- Next.js 16.4, React 19.3, TS 7.0, Tailwind 4.3.
- fast-xml-parser 5.12 (DTD/entities off) in a Web Worker via comlink 4.4.
- fflate 0.8, idb 8.0, zod 4.6, commander 15.1, tsup 9.0.
- Vitest 5.1, Playwright 1.65, Biome 2.6, Vercel Hobby.

**Why:** one core shared by the web app and the CLI; familiar from FastTypingChallenge and CodeQuest; free.
**Alternatives:**

- Vite SPA instead of Next: lighter, but no route for the relay and less consistency with the owner's other projects.
- ESLint + Prettier instead of Biome.
- saxes streaming parser: kept as the fallback for huge files.

## 2026-11-20 — GitHub artifacts and CORS: test in M0, CLI as the guaranteed path

**Finding:**

- The artifact download endpoint returns a 302 to a signed storage URL (valid about 1 minute).
- Community reports say storage hosts like this don't send CORS headers, so a browser `fetch` likely fails.
- Not yet confirmed for Actions artifacts specifically.

**Decision:**

- Spend at most 1 h in M0 trying three ways: (a) direct download, (b) resolve the redirect and then fetch the blob, (c) a stateless relay function that streams and stores nothing (it must respect Vercel's 4.5 MB body limit).
- `npx flaky-test-detective fetch` always works locally.
- If a relay is used, the UI says so, and the claim becomes "nothing stored" for that path.

**Alternatives:** CLI-only GitHub fetch, or a third-party CORS proxy (rejected for privacy).

---

## 2026-11-20 — Subagents run on Sonnet

**Decision:** Every subagent uses Sonnet (`model: sonnet` in agent files and in ad-hoc subagent calls). The main session keeps its own model.
**Why:** The owner asked for it.
**Alternatives:** `model: inherit` (the template default: same model as the main session).

---

## 2026-11-20 — Idea council verdict: BUILD, BUT (owner chose "go anyway")

**Decision:** Build Flaky Test Detective as a portfolio piece, under the Judge's conditions below. The owner said "go anyway" without running the cheapest next test first, so that test is now the first task in M0.

**Verdict:** BUILD, BUT. Confidence medium. Judge 6/10 · Believer 7/10 · Skeptic 4/10 · Investor 7/10.

**What it turns on:** a reviewer must see within 10 seconds that it does something clearly different from Flakiness.io and Allure. Otherwise it's just "another flaky-test detector".

**Conditions (carry into PRD risks and ROADMAP):**

1. **Compare against competitors first.** Before building any UI, try Flakiness.io and Allure history on real reports from several runs. Write down 3 concrete things they don't do. If we can't find 3, stop and rethink.
2. **No manual collection in v1.** Ship a way to get many runs without downloading them by hand: either fetch GitHub Actions artifacts in the browser with a token the user supplies (it stays in the browser), or a tiny CLI that bundles N runs into one file. Bundled sample data, so anyone can try it in 10 seconds.
3. **Real fixture suite first.** Use real output from Surefire, jest-junit, pytest, Playwright-JUnit and Cucumber, covering retries (`flakyFailure`/`rerunFailure`), parameterized tests and nesting. Test ID merging and error normalization against it before adding features. This suite is the portfolio centrepiece.
4. **Honest "same commit".** Use it only when the commit can be read from the report data. Otherwise label the signal "flipped across runs".
5. **Tight MVP.** JUnit MVP plus the collection fix only. Playwright/Cucumber JSON parsers, the PR-comment Action and the Claude skill come after. The fix-suggesting skill is the weakest part.

**Top risks raised:**

- **Skeptic:**
  - Manual multi-run upload makes it a one-time demo.
  - Crowded free space: Allure, Flakiness.io, Trunk's free tier, flakewall, flakemap, FlakyGuard and others.
  - Test-ID merging across JUnit producers is messy.
  - JUnit XML has no commit SHA.
  - Error grouping needs constant tuning.
  - Large files need a Web Worker and a streaming parser.
  - IndexedDB data can be cleared by the browser.
- **Investor:**
  - No moat as a product, and no revenue by design.
  - The payoff depends on execution polish and on getting it seen.
  - Time estimates (MVP about 40–70 h) are guesses.

**Cheapest next test:** an afternoon with no code. Download 10+ JUnit artifacts from a public repo with known flaky CI, ideally from two different producers. Load them into Flakiness.io and Allure with history, and write down what each makes hard or misses.

**What would change the verdict:**

- **To DON'T BUILD:** Flakiness.io's free viewer already handles merging several JUnit runs and grouping failures with almost no setup.
- **To a clean BUILD:** Allure and Flakiness.io need heavy setup or miss JUnit from mixed producers, and hiring managers prefer one deep tool over several small ones.

**Alternatives considered:**

- Contributing to Playwright or Allure instead: gives an outside-validated signal, but shows less of the owner's own product judgement.
- The other project ideas from the 2026-11-20 brainstorm: API Contract Playground, a QA training game, a HomeLab dashboard.
