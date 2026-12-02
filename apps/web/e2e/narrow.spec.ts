import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { zipSync } from "fflate";
import { fixtures, open, retries, watch } from "./helpers";

const twelve = Array.from({ length: 12 }, (_, i) => retries(i + 1));

function dbtZip() {
  const dir = join(fixtures, "pytest", "dbt-databricks-sql-endpoint");
  const entries: Record<string, Uint8Array> = {};
  for (const run of readdirSync(dir).filter((d) => d.startsWith("run"))) {
    entries[`${run}/junit.xml`] = new Uint8Array(readFileSync(join(dir, run, "junit-shard-1.xml")));
  }
  return { name: "dbt.zip", mimeType: "application/zip", buffer: Buffer.from(zipSync(entries)) };
}

/**
 * WCAG 1.4.10 reflow: the page itself never scrolls sideways. Anything inside that does scroll
 * sideways must be a labelled, keyboard-focusable region (data tables and the timeline).
 */
async function expectReflow(page: Page, where: string) {
  const report = await page.evaluate(() => {
    const doc = document.documentElement;
    const scrollers = [...document.querySelectorAll<HTMLElement>("body *")]
      .filter((el) => {
        const overflow = getComputedStyle(el).overflowX;
        return (
          (overflow === "auto" || overflow === "scroll") && el.scrollWidth > el.clientWidth + 1
        );
      })
      .map((el) => ({
        tag: el.tagName.toLowerCase(),
        label: el.getAttribute("aria-label") ?? "",
        tabindex: el.getAttribute("tabindex"),
        // Tab strip and timeline hold focusable children, so the keyboard can scroll them by focus.
        hasFocusable: el.querySelector("a[href], button:not([disabled]), [tabindex='0']") !== null,
        role: el.getAttribute("role"),
        testid: el.getAttribute("data-testid") ?? "",
      }));
    // Offenders: elements poking out of the viewport that are not inside a scroll container.
    const wide: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>("body *")) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.right <= window.innerWidth + 1) continue;
      let clipped = false;
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const o = getComputedStyle(p).overflowX;
        if (o === "auto" || o === "scroll" || o === "hidden") clipped = true;
      }
      if (!clipped)
        wide.push(
          `${el.tagName.toLowerCase()}[${el.getAttribute("data-testid") ?? el.className.toString().slice(0, 40)}]`,
        );
    }
    return { scrollWidth: doc.scrollWidth, innerWidth: window.innerWidth, scrollers, wide };
  });
  expect(report.wide, `${where}: elements wider than the viewport`).toEqual([]);
  expect(report.scrollWidth, `${where}: page scrolls sideways`).toBeLessThanOrEqual(
    report.innerWidth + 1,
  );
  for (const s of report.scrollers) {
    expect(
      s.tabindex === "0" || s.hasFocusable,
      `${where}: scroll region ${s.tag} ${s.testid} needs tabindex=0`,
    ).toBe(true);
    expect(s.label, `${where}: scroll region ${s.tag} ${s.testid} needs a label`).not.toBe("");
  }
}

async function openReport(page: Page, files: Parameters<Page["setInputFiles"]>[1]) {
  await open(page);
  await page.getByTestId("file-input").setInputFiles(files);
  await expect(page.getByTestId("summary")).toBeVisible({ timeout: 30_000 });
  await expectReflow(page, "summary");
  await page.getByTestId("open-report").click();
  await expect(page.getByTestId("flaky-tab")).toBeVisible();
}

async function goTab(page: Page, name: string, testId: string) {
  await page.getByRole("tab", { name }).click();
  await expect(page.getByTestId(testId)).toBeVisible();
}

const sizes = [
  { width: 360, height: 740 },
  { width: 320, height: 640 },
];

for (const size of sizes) {
  test.describe(`narrow screen ${size.width}x${size.height} (reflow, WCAG 1.4.10)`, () => {
    test.use({ viewport: size });

    test("start page: header, dropzone, sample buttons", async ({ page, baseURL }) => {
      const check = watch(page, baseURL);
      await open(page);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.getByTestId("dropzone")).toBeVisible();
      await expect(page.getByTestId("sample-playwright")).toBeVisible();
      await expectReflow(page, "start page");
      check();
    });

    test("start page after the sample loads: summary and error list", async ({ page, baseURL }) => {
      const check = watch(page, baseURL);
      await open(page);
      await page.getByTestId("sample-playwright").click();
      await expect(page.getByTestId("summary")).toBeVisible({ timeout: 30_000 });
      await expectReflow(page, "start page with summary");
      await expect(page.getByTestId("open-report")).toBeVisible();
      check();
    });

    test("every project tab and the test detail (Playwright retries fixture)", async ({
      page,
      baseURL,
    }) => {
      const check = watch(page, baseURL);
      await openReport(page, twelve);
      await expectReflow(page, "flaky tab");
      await expect(page.getByRole("searchbox", { name: "Search tests" })).toBeVisible();
      await expect(page.getByTestId("flaky-table")).toBeVisible();

      await goTab(page, "Clusters", "clusters-tab");
      await expectReflow(page, "clusters tab");
      await goTab(page, "Slow & variable", "slow-tab");
      await expectReflow(page, "slow tab");
      await goTab(page, "Trends", "trends-tab");
      await expectReflow(page, "trends tab");
      await page.getByTestId("trend-data").first().locator("summary").click();
      await expectReflow(page, "trends tab with a data table open");
      await goTab(page, "Runs", "runs-tab");
      await expectReflow(page, "runs tab");
      await expect(page.getByTestId("export-panel")).toBeVisible();
      await expect(page.getByTestId("download-md")).toBeVisible();

      await page.getByRole("tab", { name: "Flaky" }).click();
      await page
        .getByTestId("flaky-table")
        .getByRole("link", { name: /random failure|race against/ })
        .first()
        .click();
      await expect(page.getByTestId("test-detail")).toBeVisible();
      await expect(page.getByTestId("detail-name")).toBeVisible();
      await expect(page.getByTestId("timeline-scroll")).toBeVisible();
      await expectReflow(page, "test detail");
      check();
    });

    test("dbt zip: very long test names do not widen the page", async ({ page, baseURL }) => {
      const check = watch(page, baseURL);
      await openReport(page, dbtZip());
      await expectReflow(page, "dbt flaky");
      await goTab(page, "Clusters", "clusters-tab");
      await page.getByTestId("toggle-members").first().click();
      await expectReflow(page, "dbt clusters");
      await goTab(page, "Slow & variable", "slow-tab");
      await expectReflow(page, "dbt slow");
      await goTab(page, "Runs", "runs-tab");
      await expectReflow(page, "dbt runs");
      await page.getByRole("tab", { name: "Flaky" }).click();
      await page.getByTestId("flaky-table").getByRole("link").first().click();
      await expect(page.getByTestId("test-detail")).toBeVisible();
      await expectReflow(page, "dbt detail");
      check();
    });
  });
}
