import { expect, type Page, test } from "@playwright/test";
import { five, open, retries, watch } from "./helpers";

// FR-14. Runs in its own project (`pwa`, service workers allowed): every test gets a fresh browser
// context, so it really is a first visit.

/** First visit: waits until the worker has stored the app and controls this page. */
async function installed(page: Page) {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
}

const cachedPaths = (page: Page) =>
  page.evaluate(async () => {
    const paths: string[] = [];
    for (const name of await caches.keys()) {
      for (const request of await (await caches.open(name)).keys()) {
        paths.push(new URL(request.url).pathname);
      }
    }
    return paths.sort();
  });

test.describe("installable and offline (FR-14)", () => {
  test("has a web app manifest with icons and theme colours", async ({ page, request }) => {
    await open(page);
    const href = await page.locator('link[rel="manifest"]').getAttribute("href");
    expect(href).toBe("/manifest.webmanifest");
    const manifest = await (await request.get("/manifest.webmanifest")).json();
    expect(manifest).toMatchObject({
      name: "Flaky Test Detective",
      start_url: "/",
      display: "standalone",
      background_color: "#f4f2ec",
      theme_color: "#f4f2ec",
    });
    const sizes = manifest.icons.map((icon: { sizes: string }) => icon.sizes);
    expect(sizes).toEqual(expect.arrayContaining(["any", "192x192", "512x512"]));
    for (const icon of manifest.icons) {
      const response = await request.get(icon.src);
      expect(response.status(), icon.src).toBe(200);
      expect(response.headers()["content-type"]).toBe(icon.type);
    }
    await expect(page.locator('meta[name="theme-color"]')).toHaveCount(2);
  });

  test("works offline after the first visit: start page, sample, full report, 404", async ({
    page,
    context,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await open(page);
    await installed(page);

    await context.setOffline(true);
    await page.reload();
    await page.locator('[data-testid="dropzone"][data-ready="true"]').waitFor();

    // The stored page still carries its own CSP (its inline script hashes), so it hydrates.
    const policy = await page.evaluate(
      async () => (await caches.match("/"))?.headers.get("content-security-policy") ?? "",
    );
    expect(policy).toContain("script-src 'self' 'sha256-");

    // Sample zip from the stored copy, analysis in the worker.
    await page.getByTestId("sample-playwright").click();
    await expect(page.getByTestId("runs")).toHaveText("12", { timeout: 15_000 });
    await expect(page.getByTestId("flaky")).toHaveText("2");

    // Real files are analysed and saved offline too; the full report opens from the stored page.
    await page.getByTestId("file-input").setInputFiles(five.map(retries));
    await expect(page.getByTestId("flaky")).toHaveText("2", { timeout: 30_000 });
    await page.getByTestId("open-report").click();
    await expect(page).toHaveURL(/\/project$/);
    await expect(page.getByTestId("flaky-tab")).toBeVisible();

    await page.goto("/project?tab=runs");
    await expect(page.getByTestId("runs-tab")).toBeVisible();

    const missing = await page.goto("/no-such-page");
    expect(missing?.status()).toBe(404);
    await expect(page.getByRole("link", { name: /home|start|back/i }).first()).toBeVisible();

    // Back online: the same page keeps working.
    await context.setOffline(false);
    await page.goto("/");
    await page.locator('[data-testid="dropzone"][data-ready="true"]').waitFor();
    await page.getByTestId("sample-playwright-no-retries").click();
    await expect(page.getByTestId("runs")).toHaveText("10", { timeout: 15_000 });
    check();
  });

  test("serves /sw.js fresh, under the same security headers", async ({ request }) => {
    const response = await request.get("/sw.js");
    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toBe("no-cache");
    expect(response.headers()["content-security-policy"]).toContain("script-src 'self'");
    expect(response.headers()["content-type"]).toContain("javascript");
  });

  test("GitHub fetch says clearly that it is offline", async ({ page, context, baseURL }) => {
    const check = watch(page, baseURL, [/^https:\/\/api\.github\.com\//]);
    await open(page);
    await installed(page);
    await context.setOffline(true);
    await page.reload();
    await page.locator('[data-testid="dropzone"][data-ready="true"]').waitFor();

    await page.getByTestId("github-fetch").locator("summary").click();
    await page.locator('[data-testid="github-body"][data-ready="true"]').waitFor();
    await page.getByTestId("gh-repo").fill("acme/web-app");
    await page.getByTestId("gh-token").fill("github_pat_OFFLINE_TEST_ONLY");
    await page.getByTestId("gh-list").click();
    const problem = page.getByTestId("gh-problem");
    await expect(problem).toContainText("Could not reach GitHub");
    await expect(problem).not.toContainText("github_pat_");
    check();
  });

  test("keeps only the app's own static files, never report data or other origins", async ({
    page,
  }) => {
    await open(page);
    await installed(page);
    await page.getByTestId("sample-playwright").click();
    await expect(page.getByTestId("runs")).toHaveText("12", { timeout: 15_000 });

    const names = await page.evaluate(() => caches.keys());
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/^ftd-shell-/);
    const paths = await cachedPaths(page);
    expect(paths).toEqual(expect.arrayContaining(["/", "/project", "/404"]));
    expect(paths.some((p) => p.startsWith("/sample/") && p.endsWith(".zip"))).toBe(true);
    for (const path of paths) {
      expect(path, path).toMatch(
        /^(\/|\/project|\/404|\/manifest\.webmanifest|\/(_next\/static|sample|icons)\/.+)$/,
      );
    }
    // Importing a sample added nothing to the cache.
    expect(await cachedPaths(page)).toEqual(paths);
    const origins = await page.evaluate(async () => {
      const found = new Set<string>();
      for (const name of await caches.keys()) {
        for (const request of await (await caches.open(name)).keys()) {
          found.add(new URL(request.url).origin);
        }
      }
      return [...found];
    });
    expect(origins).toEqual([new URL(page.url()).origin]);
  });
});
