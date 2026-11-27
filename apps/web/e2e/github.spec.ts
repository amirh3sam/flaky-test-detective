import { readFileSync } from "node:fs";
import { expect, type Page, type Route, test } from "@playwright/test";
import { zipSync } from "fflate";
import { open, retries, watch } from "./helpers";

/** The only two outside hosts this spec may reach (both are mocked below, never the real ones). */
const API = "https://api.github.com";
const BLOB = "https://productionresultssa1.blob.core.windows.net";
const ALLOWED = [
  /^https:\/\/api\.github\.com\//,
  /^https:\/\/productionresultssa\d*\.blob\.core\.windows\.net\//,
];
const TOKEN = "github_pat_E2E0123456789SECRETVALUE";
const REPO = "acme/web-app";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, accept, x-github-api-version, content-type",
  "access-control-allow-methods": "GET, OPTIONS",
  "access-control-expose-headers": "x-ratelimit-remaining, x-ratelimit-limit, x-ratelimit-reset",
};

const sha = (n: number) => `${n}`.padStart(2, "0").repeat(20);

interface MockRun {
  id: number;
  number: number;
  /** The artifact list answers 401 for this run. */
  listFails?: boolean;
  /** No artifacts at all. */
  none?: boolean;
  conclusion?: string;
  /** Only an expired artifact. */
  expired?: boolean;
  /** Which fixture file the artifact zip holds (1 to 5). */
  fixture?: number;
}

// Newest first, like GitHub: an expired artifact, five good runs, and (oldest) one that answers 401,
// which is fatal: the fetch stops there, after the others.
const RUNS: MockRun[] = [
  { id: 7006, number: 106, expired: true },
  { id: 7005, number: 105, fixture: 5 },
  { id: 7004, number: 104, fixture: 4 },
  { id: 7003, number: 103, fixture: 3 },
  { id: 7002, number: 102, fixture: 2 },
  { id: 7001, number: 101, fixture: 1 },
  { id: 7007, number: 107, listFails: true },
];

interface Mock {
  apiRequests: { url: string; authorization: string | undefined }[];
  downloads: number;
  blobRequests: { url: string; authorization: string | undefined }[];
  /** While set, artifact downloads wait for `release()`. */
  hold(): void;
  release(): void;
}

async function mockGithub(
  page: Page,
  options: { badToken?: boolean; runs?: MockRun[] } = {},
): Promise<Mock> {
  const runs = options.runs ?? RUNS;
  const mock: Mock = {
    apiRequests: [],
    downloads: 0,
    blobRequests: [],
    hold: () => {
      gate = new Promise<void>((resolve) => {
        open_ = resolve;
      });
    },
    release: () => open_(),
  };
  let gate: Promise<void> | undefined;
  let open_: () => void = () => {};
  const json = (route: Route, body: unknown, status = 200) =>
    route.fulfill({
      status,
      contentType: "application/json",
      headers: { ...CORS, "x-ratelimit-remaining": "4321", "x-ratelimit-limit": "5000" },
      body: JSON.stringify(body),
    });

  await page.route(`${API}/**`, async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const url = new URL(request.url());
    mock.apiRequests.push({ url: request.url(), authorization: request.headers().authorization });
    if (options.badToken) return json(route, { message: "Bad credentials" }, 401);
    if (url.pathname === `/repos/${REPO}/actions/runs`) {
      expect(url.searchParams.get("status")).toBe("completed");
      const count = Number(url.searchParams.get("per_page"));
      return json(route, {
        workflow_runs: runs.slice(0, count).map((run) => ({
          id: run.id,
          run_number: run.number,
          display_title: `Commit ${run.number}`,
          head_branch: "main",
          head_sha: sha(run.number % 100),
          run_started_at: `2026-11-${String(run.number - 80).padStart(2, "0")}T10:00:00Z`,
          html_url: `https://github.com/${REPO}/actions/runs/${run.id}?x=1`,
          conclusion: run.conclusion ?? "failure",
        })),
      });
    }
    const list = /\/actions\/runs\/(\d+)\/artifacts$/.exec(url.pathname);
    if (list) {
      const run = runs.find((r) => r.id === Number(list[1]));
      if (run?.listFails) return json(route, { message: "Bad credentials" }, 401);
      if (run?.none) return json(route, { total_count: 0, artifacts: [] });
      return json(route, {
        artifacts: [
          {
            id: run?.id ? run.id * 10 : 0,
            name: "junit-results",
            size_in_bytes: 900,
            expired: run?.expired === true,
          },
          ...(run?.fixture === 1
            ? [{ id: 99_001, name: "coverage", size_in_bytes: 20, expired: false }]
            : []),
        ],
      });
    }
    const zip = /\/actions\/artifacts\/(\d+)\/zip$/.exec(url.pathname);
    if (zip) {
      mock.downloads += 1;
      // Real GitHub answers with a redirect to its storage host. Playwright cannot route the
      // target of a fulfilled redirect (it would reach the real host), so the zip is served here.
      // The storage host is covered by its own CSP test below.
      if (gate) await gate;
      const run = runs.find((r) => r.id * 10 === Number(zip[1]));
      const files: Record<string, Uint8Array> =
        run?.fixture === undefined
          ? { "notes.txt": new TextEncoder().encode("coverage") }
          : { "TEST-results.xml": readFileSync(retries(run.fixture)) };
      try {
        await route.fulfill({
          status: 200,
          headers: { ...CORS, "content-type": "application/zip" },
          body: Buffer.from(zipSync(files)),
        });
      } catch {
        // The page cancelled the request meanwhile.
      }
      return;
    }
    return json(route, { message: "Not Found" }, 404);
  });

  await page.route(`${BLOB}/**`, async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    mock.blobRequests.push({ url: request.url(), authorization: request.headers().authorization });
    await route.fulfill({ status: 200, headers: CORS, body: "stored" });
  });
  return mock;
}

async function openForm(page: Page) {
  await open(page);
  await page.getByTestId("github-fetch").locator("summary").click();
  await page.locator('[data-testid="github-body"][data-ready="true"]').waitFor();
}

async function fillForm(page: Page, options: { count?: string; remember?: boolean } = {}) {
  await page.getByTestId("gh-repo").fill(REPO);
  await page.getByTestId("gh-count").fill(options.count ?? "7");
  await page.getByTestId("gh-token").fill(TOKEN);
  if (options.remember) await page.getByTestId("gh-remember").check();
}

async function fetchAll(page: Page) {
  await fillForm(page);
  await page.getByTestId("gh-list").click();
  await expect(page.getByTestId("gh-runs").getByRole("checkbox")).toHaveCount(7);
  await page.getByTestId("gh-import").click();
  await expect(page.getByTestId("runs")).toHaveText("5", { timeout: 30_000 });
}

const dumpIndexedDb = (page: Page) =>
  page.evaluate(async () => {
    const out: unknown[] = [];
    for (const info of await indexedDB.databases()) {
      if (!info.name) continue;
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(info.name as string);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      for (const store of Array.from(db.objectStoreNames)) {
        const rows = await new Promise<unknown[]>((resolve, reject) => {
          const request = db.transaction(store).objectStore(store).getAll();
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        out.push({ db: info.name, store, rows });
      }
      db.close();
    }
    return JSON.stringify(out);
  });

test.describe("GitHub Actions fetch (FR-11)", () => {
  test("lists runs, imports the selected ones with commit and branch, names the failed runs", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL, ALLOWED);
    const mock = await mockGithub(page);
    await openForm(page);
    await fillForm(page);
    await page.getByTestId("gh-list").click();

    const boxes = page.getByTestId("gh-runs").getByRole("checkbox");
    await expect(boxes).toHaveCount(7);
    await expect(boxes.first()).toBeChecked();
    await expect(page.getByTestId("gh-runs")).toContainText("#101 Commit 101");
    await expect(page.getByTestId("gh-runs")).toContainText("main");
    await expect(page.getByTestId("gh-rate")).toContainText("4,321 left");

    await page.getByTestId("gh-import").click();
    await expect(page.getByTestId("runs")).toHaveText("5", { timeout: 30_000 });
    await expect(page.getByTestId("flaky")).toHaveText("2");

    // The bad runs are named, the others imported.
    const skipped = page.getByTestId("skipped");
    await expect(skipped).toContainText("2 files skipped");
    await expect(skipped).toContainText("run #107 (Commit 107)");
    await expect(skipped).toContainText("did not accept the token (401)");
    await expect(skipped).toContainText("run #106 (Commit 106): junit-results");
    await expect(skipped).toContainText("has expired");
    await expect(page.getByTestId("status")).toContainText("Analysis finished: 5 runs");

    // The runs carry the GitHub metadata.
    await page.getByTestId("open-report").click();
    await expect(page.getByTestId("run-line")).toContainText("commit known for every run");
    await page.getByRole("tab", { name: "Runs" }).click();
    const table = page.getByTestId("runs-table");
    await expect(table).toContainText("#101");
    await expect(table).toContainText("#105");
    await expect(table).toContainText(sha(1).slice(0, 7));
    await expect(table).toContainText("main");
    await expect(table).toContainText("GitHub Actions");

    // The token goes to api.github.com only and never into a URL.
    expect(mock.apiRequests.length).toBeGreaterThan(10);
    for (const request of mock.apiRequests) {
      expect(request.authorization).toBe(`Bearer ${TOKEN}`);
      expect(request.url).not.toContain(TOKEN);
    }
    expect(mock.downloads).toBe(6);
    check();
  });

  test("a fetch that finds no report says so, with the reasons and a tip", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL, ALLOWED);
    await mockGithub(page, {
      runs: [
        { id: 8001, number: 201, none: true },
        { id: 8002, number: 202, none: true },
      ],
    });
    await openForm(page);
    await fillForm(page, { count: "2" });
    await page.getByTestId("gh-list").click();
    await page.getByTestId("gh-import").click();
    await expect(page.getByTestId("gh-notice")).toContainText(
      "No test reports found in the selected runs",
    );
    await expect(page.getByTestId("gh-notice")).toContainText("workflow filter");
    const rows = page.getByTestId("skipped");
    await expect(rows).toContainText("run #201 (Commit 201)");
    await expect(rows).toContainText("run #202 (Commit 202)");
    await expect(rows).toContainText("no artifacts");
    check();
  });

  test("zips without any XML report give the same clear message on the page", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL, ALLOWED);
    await mockGithub(page, { runs: [{ id: 8003, number: 203 }] });
    await openForm(page);
    await fillForm(page, { count: "1" });
    await page.getByTestId("gh-list").click();
    await page.getByTestId("gh-import").click();
    await expect(page.getByText("No test reports found in the selected runs").first()).toBeVisible({
      timeout: 30_000,
    });
    check();
  });

  test("cancelled runs start unticked", async ({ page, baseURL }) => {
    const check = watch(page, baseURL, ALLOWED);
    await mockGithub(page, {
      runs: [
        { id: 8004, number: 204, conclusion: "cancelled" },
        { id: 8005, number: 205, fixture: 1 },
      ],
    });
    await openForm(page);
    await fillForm(page, { count: "2" });
    await page.getByTestId("gh-list").click();
    await expect(page.getByTestId("gh-run-8004")).not.toBeChecked();
    await expect(page.getByTestId("gh-run-8005")).toBeChecked();
    await expect(page.getByTestId("gh-import")).toHaveText("Import selected (1)");
    check();
  });

  test("unticked runs are not fetched", async ({ page, baseURL }) => {
    const check = watch(page, baseURL, ALLOWED);
    const mock = await mockGithub(page);
    await openForm(page);
    await fillForm(page, { count: "7" });
    await page.getByTestId("gh-list").click();
    await expect(page.getByTestId("gh-runs").getByRole("checkbox")).toHaveCount(7);
    await page.getByTestId("gh-run-7005").uncheck();
    await page.getByTestId("gh-run-7004").uncheck();
    await expect(page.getByTestId("gh-import")).toHaveText("Import selected (5)");
    await page.getByTestId("gh-import").click();
    await expect(page.getByTestId("runs")).toHaveText("3", { timeout: 30_000 });
    expect(mock.apiRequests.some((r) => r.url.includes("/runs/7005/"))).toBe(false);
    check();
  });

  test("Cancel stops the fetch and nothing is added", async ({ page, baseURL }) => {
    const check = watch(page, baseURL, ALLOWED);
    const mock = await mockGithub(page);
    mock.hold();
    await openForm(page);
    await fillForm(page);
    await page.getByTestId("gh-list").click();
    await expect(page.getByTestId("gh-runs").getByRole("checkbox")).toHaveCount(7);
    await page.getByTestId("gh-import").click();
    await expect(page.getByTestId("progress")).toBeVisible();
    await expect.poll(() => mock.downloads).toBeGreaterThan(0);
    await page.getByTestId("gh-cancel").click();
    await expect(page.getByTestId("gh-notice")).toContainText("Cancelled. Nothing was added.");
    mock.release();
    await page.waitForTimeout(300);
    await expect(page.getByTestId("summary")).toHaveCount(0);
    await expect(page.getByTestId("progress")).toHaveCount(0);
    await expect(page.getByTestId("gh-import")).toBeEnabled();
    check();
  });

  test("a bad token on the run list gives a clear error and keeps the form", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL, ALLOWED);
    await mockGithub(page, { badToken: true });
    await openForm(page);
    await fillForm(page);
    await page.getByTestId("gh-list").click();
    const problem = page.getByTestId("gh-problem");
    await expect(problem).toContainText("did not accept the token (401)");
    await expect(problem).not.toContainText(TOKEN);
    await expect(page.getByTestId("gh-repo")).toHaveValue(REPO);
    check();
  });

  test("checks the form before any request", async ({ page, baseURL }) => {
    const check = watch(page, baseURL, ALLOWED);
    const mock = await mockGithub(page);
    await openForm(page);
    const problem = page.getByTestId("gh-problem");
    await page.getByTestId("gh-repo").fill("not a repo");
    await page.getByTestId("gh-list").click();
    await expect(problem).toContainText("owner/repo");
    await page.getByTestId("gh-repo").fill(REPO);
    await page.getByTestId("gh-count").fill("51");
    await page.getByTestId("gh-list").click();
    await expect(problem).toContainText("1 to 50");
    await page.getByTestId("gh-count").fill("5");
    await page.getByTestId("gh-workflow").fill("../x");
    await page.getByTestId("gh-list").click();
    await expect(problem).toContainText("workflow");
    await page.getByTestId("gh-workflow").fill("");
    await page.getByTestId("gh-list").click();
    await expect(problem).toContainText("token");
    expect(mock.apiRequests).toEqual([]);
    check();
  });

  test("the token is nowhere: not in IndexedDB, the project file, the page text or any URL", async ({
    page,
    baseURL,
  }) => {
    const urls: string[] = [];
    page.on("request", (r) => urls.push(r.url(), r.postData() ?? ""));
    const check = watch(page, baseURL, ALLOWED);
    await mockGithub(page);
    await openForm(page);
    await fetchAll(page);

    expect(await dumpIndexedDb(page)).not.toContain(TOKEN);
    const text = await page.evaluate(() => {
      // biome-ignore lint/performance/useDomNodeTextContent: innerText is the text a visitor sees, which is what must not hold the token
      const seen = document.body.innerText;
      return `${seen}
${document.body.textContent}`;
    });
    expect(text).not.toContain(TOKEN);
    const storage = await page.evaluate(() => ({
      session: JSON.stringify({ ...sessionStorage }),
      local: JSON.stringify({ ...localStorage }),
    }));
    expect(storage.session).not.toContain(TOKEN);
    expect(storage.local).not.toContain(TOKEN);
    for (const url of urls) expect(url).not.toContain(TOKEN);

    await page.getByTestId("open-report").click();
    await expect(page.getByTestId("export-panel")).toBeVisible();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId("download-project").click(),
    ]);
    const file = readFileSync(await download.path(), "utf8");
    expect(file).not.toContain(TOKEN);
    expect(JSON.parse(file).runs[0].source).toBe("github");
    expect(file).toContain("https://github.com/acme/web-app/actions/runs/7001");
    expect(file).not.toContain("?x=1");
    check();
  });

  test("sessionStorage holds the token only with the checkbox, and Forget clears it", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL, ALLOWED);
    await mockGithub(page);
    await openForm(page);
    const stored = () => page.evaluate(() => JSON.stringify({ ...sessionStorage }));

    await page.getByTestId("gh-token").fill(TOKEN);
    expect(await stored()).not.toContain(TOKEN);

    await page.getByTestId("gh-remember").check();
    expect(await stored()).toContain(TOKEN);
    await page.reload();
    await page.locator('[data-testid="dropzone"][data-ready="true"]').waitFor();
    await page.getByTestId("github-fetch").locator("summary").click();
    await page.locator('[data-testid="github-body"][data-ready="true"]').waitFor();
    await expect(page.getByTestId("gh-token")).toHaveValue(TOKEN);
    await expect(page.getByTestId("gh-remember")).toBeChecked();
    expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain(TOKEN);

    await page.getByTestId("gh-remember").uncheck();
    expect(await stored()).not.toContain(TOKEN);
    await expect(page.getByTestId("gh-token")).toHaveValue(TOKEN);

    await page.getByTestId("gh-remember").check();
    await page.getByTestId("gh-forget").click();
    expect(await stored()).not.toContain(TOKEN);
    await expect(page.getByTestId("gh-token")).toHaveValue("");
    await expect(page.getByTestId("gh-remember")).not.toBeChecked();
    await page.reload();
    await page.locator('[data-testid="dropzone"][data-ready="true"]').waitFor();
    await page.getByTestId("github-fetch").locator("summary").click();
    await expect(page.getByTestId("gh-token")).toHaveValue("");
    check();
  });

  test("the storage host of artifact downloads passes the CSP, without any token header", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL, ALLOWED);
    const mock = await mockGithub(page);
    await open(page);
    const answer = await page.evaluate(async (url) => {
      const response = await fetch(url);
      return response.text();
    }, `${BLOB}/artifact/1?sig=x`);
    expect(answer).toBe("stored");
    expect(mock.blobRequests[0]?.authorization).toBeUndefined();
    // A host that only looks similar stays blocked.
    const blocked = await page.evaluate(() =>
      fetch("https://blob.core.windows.net.evil.example/x").then(
        () => false,
        () => true,
      ),
    );
    expect(blocked).toBe(true);
    expect((await page.context().cookies()).length).toBe(0);
    expect(() => check()).toThrow(); // the blocked fetch above is a CSP violation
  });

  test("the token field is a password field that browsers do not store", async ({ page }) => {
    await openForm(page);
    const field = page.getByTestId("gh-token");
    await expect(field).toHaveAttribute("type", "password");
    await expect(field).toHaveAttribute("autocomplete", "off");
  });

  test("the page without the GitHub section open makes no GitHub request", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await open(page);
    await page.getByTestId("file-input").setInputFiles([retries(1), retries(2), retries(3)]);
    await expect(page.getByTestId("runs")).toHaveText("3");
    check();
  });
});
