import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { open, retries, watch } from "./helpers";

// Automated accessibility scan (axe-core) of every view. The hand-written checks stay in a11y.spec.ts.
// Rules: WCAG 2.0/2.1 A and AA plus 2.2 AA. Any violation fails the test.
// Best-practice rules (landmarks, region, ...) are scanned too but only printed, never failing: they are advice,
// not WCAG criteria (DECISIONS "Axe run"). No rule and no element is excluded.

const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const twelve = Array.from({ length: 12 }, (_, i) => retries(i + 1));

async function scan(page: Page, where: string) {
  // Let transitions and focus moves settle so colours are the final ones.
  await page.waitForTimeout(150);
  const results = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  const advice = await new AxeBuilder({ page }).withTags(["best-practice"]).analyze();
  if (advice.violations.length)
    console.log(`[axe advice] ${where}:\n${summarise(advice.violations)}`);
  expect(results.violations.length ? summarise(results.violations) : "", `axe: ${where}`).toBe("");
}

function summarise(violations: Awaited<ReturnType<AxeBuilder["analyze"]>>["violations"]) {
  return violations
    .map(
      (v) =>
        `  ${v.id} (${v.impact}) ${v.help}\n` +
        v.nodes
          .slice(0, 5)
          .map(
            (n) =>
              `    ${n.target.join(" ")}\n      ${n.failureSummary?.split("\n").slice(1).join(" ")}`,
          )
          .join("\n"),
    )
    .join("\n");
}

async function loadTwelve(page: Page) {
  await open(page);
  await page.getByTestId("file-input").setInputFiles(twelve);
  await expect(page.getByTestId("summary")).toBeVisible({ timeout: 30_000 });
}

async function openReport(page: Page, tab?: string) {
  await loadTwelve(page);
  await page.getByTestId("open-report").click();
  await expect(page.getByTestId("flaky-tab")).toBeVisible();
  if (tab) {
    await page.getByRole("tab", { name: tab }).click();
  }
}

// Full matrix (both themes, both widths) for the views with the most going on.
const configs = [
  { scheme: "light", width: 1280, height: 900 },
  { scheme: "dark", width: 1280, height: 900 },
  { scheme: "light", width: 360, height: 740 },
  { scheme: "dark", width: 360, height: 740 },
] as const;

for (const config of configs) {
  test.describe(`axe key views ${config.scheme} ${config.width}px`, () => {
    test.use({
      colorScheme: config.scheme,
      viewport: { width: config.width, height: config.height },
    });
    const at = (name: string) => `${name} (${config.scheme} ${config.width})`;

    test("start page", async ({ page, baseURL }) => {
      test.setTimeout(90_000); // many scans on a busy machine
      const check = watch(page, baseURL);
      await open(page);
      await scan(page, at("start empty"));

      await page.getByTestId("sample-about").locator("summary").click();
      await scan(page, at("start about samples open"));

      await page.getByTestId("github-fetch").locator("summary").click();
      await scan(page, at("start github section open"));
      await page.getByTestId("gh-list").click();
      await expect(page.getByTestId("gh-problem")).toBeVisible();
      await scan(page, at("start github error"));

      const broken = (n: number) => ({
        name: `broken-${n}.xml`,
        mimeType: "text/xml",
        buffer: Buffer.from("<testsuite><oops"),
      });
      await page.getByTestId("file-input").setInputFiles([broken(1)]);
      await expect(page.getByTestId("skipped")).toBeVisible({ timeout: 15_000 });
      await scan(page, at("start skipped list (rows shown)"));
      // Six or more skipped files collapse behind "Show the list".
      await page.getByTestId("file-input").setInputFiles([2, 3, 4, 5, 6, 7, 8].map(broken));
      await page.getByTestId("skipped").locator("summary").click();
      await scan(page, at("start skipped list open"));

      await page.getByTestId("file-input").setInputFiles(twelve);
      await expect(page.getByTestId("saved-data")).toBeVisible({ timeout: 30_000 });
      await scan(page, at("start summary and saved data"));
      await page.getByRole("button", { name: "Delete all data" }).click();
      await expect(page.getByTestId("confirm-delete")).toBeVisible();
      await scan(page, at("start delete confirm"));
      check();
    });

    test("report tabs and detail", async ({ page, baseURL }) => {
      test.setTimeout(90_000); // many scans on a busy machine
      const check = watch(page, baseURL);
      await openReport(page);
      await scan(page, at("flaky"));

      await page.getByRole("tab", { name: "Clusters" }).click();
      await expect(page.getByTestId("clusters-tab")).toBeVisible();
      await page
        .getByTestId("cluster")
        .first()
        .getByRole("button", { name: /^Show \d+/ })
        .click();
      await scan(page, at("clusters, one opened"));

      await page.getByRole("tab", { name: "Trends" }).click();
      await expect(page.getByTestId("trends-tab")).toBeVisible();
      await page.getByTestId("trend-data").first().locator("summary").click();
      await scan(page, at("trends, data table open"));

      await page.getByRole("tab", { name: "Flaky" }).click();
      await page
        .getByTestId("flaky-table")
        .getByRole("link", { name: /random failure|race against/ })
        .first()
        .click();
      await expect(page.getByTestId("test-detail")).toBeVisible();
      await scan(page, at("test detail"));
      check();
    });
  });
}

// One theme and width is enough for the rest: the colours are checked by the key views above and by the
// token contrast unit test.
test.describe("axe other views (light 1280)", () => {
  test.use({ colorScheme: "light", viewport: { width: 1280, height: 900 } });

  test("sample loaded, slow tab, runs tab with edit form", async ({ page, baseURL }) => {
    test.setTimeout(90_000); // many scans on a busy machine
    const check = watch(page, baseURL);
    await open(page);
    await page.getByTestId("sample-playwright").click();
    await expect(page.getByTestId("summary")).toBeVisible({ timeout: 30_000 });
    await scan(page, "start sample loaded");

    await page.getByTestId("open-report").click();
    await expect(page.getByTestId("flaky-tab")).toBeVisible();
    await page.getByRole("tab", { name: "Slow & variable" }).click();
    await expect(page.getByTestId("slow-tab")).toBeVisible();
    await scan(page, "slow & variable");

    await page.getByRole("tab", { name: "Runs" }).click();
    await expect(page.getByTestId("runs-tab")).toBeVisible();
    await page
      .getByRole("button", { name: /^Edit run/ })
      .first()
      .click();
    await expect(page.getByTestId("run-editor")).toBeVisible();
    await scan(page, "runs, edit form open");
    check();
  });

  test("export panel and its manual-copy fallback", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    });
    await openReport(page);
    await expect(page.getByTestId("export-panel")).toBeVisible();
    await scan(page, "export panel");
    await page.getByTestId("copy-markdown").click();
    await expect(page.getByTestId("manual-copy-text")).toBeVisible();
    await scan(page, "export manual copy");
    check();
  });

  test("404 page", async ({ page }) => {
    await page.goto("/no-such-page");
    await scan(page, "404");
  });
});

// Canary: proves axe really runs on the page (under the CSP) and reports a violation when there is one.
test("axe finds a planted violation", async ({ page, baseURL }) => {
  const check = watch(page, baseURL);
  await open(page);
  await page.evaluate(() => {
    document
      .querySelector("main")
      ?.insertAdjacentHTML("beforeend", "<img src='data:,' id='canary'>");
  });
  const results = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  expect(results.violations.map((v) => v.id)).toContain("image-alt");
  check();
});
