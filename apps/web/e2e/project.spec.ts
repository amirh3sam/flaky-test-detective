import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { zipSync } from "fflate";
import { five, fixtures, open, retries, watch } from "./helpers";

const dbtDir = join(fixtures, "pytest", "dbt-databricks-sql-endpoint");

/** The 10 real dbt runs as one zip with a folder per run (239 tests). */
function dbtZip() {
  const entries: Record<string, Uint8Array> = {};
  for (const run of readdirSync(dbtDir).filter((d) => d.startsWith("run"))) {
    entries[`${run}/junit.xml`] = new Uint8Array(
      readFileSync(join(dbtDir, run, "junit-shard-1.xml")),
    );
  }
  return { name: "dbt.zip", mimeType: "application/zip", buffer: Buffer.from(zipSync(entries)) };
}

const rows = (page: Page) => page.getByTestId("flaky-table").locator("tbody tr");
const names = (page: Page) => rows(page).locator("th span:first-child").allTextContents();

async function openReport(page: Page, files: Parameters<Page["setInputFiles"]>[1]) {
  await open(page);
  await page.getByTestId("file-input").setInputFiles(files);
  await expect(page.getByTestId("summary")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("open-report").click();
  await expect(page).toHaveURL(/\/project$/);
  await expect(page.getByTestId("flaky-tab")).toBeVisible();
}

test.describe("project overview, Flaky tab (FR-5)", () => {
  test("Open full report shows the flaky tests, header line and badges", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await openReport(page, five.map(retries));
    await expect(page.getByRole("heading", { level: 1, name: "Project overview" })).toBeVisible();
    await expect(page.getByTestId("run-line")).toContainText("5 runs");
    await expect(page.getByTestId("run-line")).toContainText("commit unknown");
    await expect(page.getByTestId("run-line")).toContainText("never “same commit”");

    // Default view: the flaky verdicts only, in the core order. The Playwright template has 2 retry-passes.
    await expect(rows(page)).toHaveCount(2);
    for (const row of await rows(page).all()) {
      await expect(row).toContainText("flaky (passed on retry)");
      await expect(row.locator("svg[aria-hidden=true]").first()).toBeAttached();
    }
    await expect(rows(page).first().locator("td").first()).toHaveText("1");
    await expect(page.getByTestId("table-status")).toContainText("Showing 1 to 2 of 2 tests.");
    await expect(page.getByRole("checkbox", { name: /flaky \(passed on retry\)/ })).toBeChecked();
    await expect(
      page.getByTestId("flaky-tab").getByRole("checkbox", { name: /consistently failing/ }),
    ).not.toBeChecked();
    check();
  });

  test("ticking consistently failing adds the always-failing test", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await openReport(page, five.map(retries));
    await page
      .getByTestId("flaky-tab")
      .getByRole("checkbox", { name: /consistently failing/ })
      .check();
    await expect(rows(page)).toHaveCount(3);
    const failing = rows(page).filter({ hasText: "consistently failing" });
    await expect(failing).toHaveCount(1);
    await expect(failing.locator("[data-verdict=consistently-failing]")).toBeVisible();

    // Unticking every verdict shows the filter empty state with a way out.
    for (const box of await page.getByRole("checkbox").all()) await box.uncheck();
    await expect(page.getByTestId("empty")).toContainText("No tests match these filters.");
    await page.getByTestId("empty").getByRole("button", { name: "Reset filters" }).click();
    await expect(rows(page)).toHaveCount(2);
    check();
  });

  test("search and suite narrow the list, and an empty result says so", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await openReport(page, five.map(retries));
    await page.getByRole("checkbox", { name: /stable/ }).check();
    const all = await names(page);
    expect(all.length).toBeGreaterThan(2);

    const word = (all[0] ?? "").split(/\s+/)[0] ?? "";
    await page.getByRole("searchbox", { name: "Search tests" }).fill(word.toUpperCase());
    const found = await names(page);
    expect(found.length).toBeGreaterThan(0);
    for (const name of found) expect(name.toLowerCase()).toContain(word.toLowerCase());

    await page.getByRole("searchbox", { name: "Search tests" }).fill("zzz-no-such-test");
    await expect(page.getByTestId("empty")).toContainText("No tests match these filters.");
    await expect(page.getByTestId("flaky-table")).toHaveCount(0);

    // Text is matched literally and never rendered as HTML.
    await page.getByRole("searchbox", { name: "Search tests" }).fill("<img src=x onerror=1>");
    await expect(page.getByTestId("empty")).toBeVisible();
    await page.getByTestId("empty").getByRole("button", { name: "Reset filters" }).click();
    await expect(page.getByRole("searchbox", { name: "Search tests" })).toHaveValue("");
    await expect(rows(page)).toHaveCount(2);

    const suite = page.getByRole("combobox", { name: "Suite" });
    const options = await suite.locator("option").allTextContents();
    expect(options.length).toBeGreaterThan(1);
    await suite.selectOption({ index: 1 });
    expect(await rows(page).count()).toBeLessThanOrEqual(2);
    check();
  });

  test("sorting by name sets aria-sort, flips, then returns to the core order", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await openReport(page, five.map(retries));
    await page.getByRole("checkbox", { name: /stable/ }).check();
    const core = await names(page);
    const header = page.getByRole("columnheader", { name: /Test/ });
    await expect(header).toHaveAttribute("aria-sort", "none");

    await page.getByTestId("sort-name").click();
    await expect(header).toHaveAttribute("aria-sort", "ascending");
    expect(await names(page)).toEqual([...core].sort((a, b) => a.localeCompare(b)));
    await expect(page.getByTestId("table-status")).toContainText("Sorted by test name, ascending");
    await expect(page.getByTestId("sort-name")).toBeFocused();

    await page.keyboard.press("Enter");
    await expect(header).toHaveAttribute("aria-sort", "descending");
    expect(await names(page)).toEqual([...core].sort((a, b) => b.localeCompare(a)));

    await page.keyboard.press("Space");
    await expect(header).toHaveAttribute("aria-sort", "none");
    expect(await names(page)).toEqual(core);

    await page.getByTestId("sort-score").click();
    await expect(page.getByRole("columnheader", { name: /Score/ })).toHaveAttribute(
      "aria-sort",
      "descending",
    );
    check();
  });

  test("a large set is paginated and the controls work from the keyboard", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await openReport(page, dbtZip());
    await expect(page.getByTestId("run-line")).toContainText("10 runs");

    for (const box of await page.getByRole("checkbox").all()) await box.check();
    await expect(page.getByTestId("table-status")).toContainText("of 239 tests");
    await expect(rows(page)).toHaveCount(50);
    await expect(page.getByTestId("page-position")).toHaveText("Page 1 of 5");

    await page.getByRole("combobox", { name: "Rows per page" }).selectOption("25");
    await expect(rows(page)).toHaveCount(25);
    await expect(page.getByTestId("page-position")).toHaveText("Page 1 of 10");
    const first = await names(page);

    const next = page.getByRole("button", { name: "Next page" });
    const previous = page.getByRole("button", { name: "Previous page" });
    await expect(previous).toHaveAttribute("aria-disabled", "true");
    await next.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("page-position")).toHaveText("Page 2 of 10");
    await expect(page.getByTestId("table-status")).toContainText("Showing 26 to 50 of 239");
    expect(await names(page)).not.toEqual(first);
    await expect(next).toBeFocused();

    for (let i = 0; i < 8; i++) await next.click();
    await expect(page.getByTestId("page-position")).toHaveText("Page 10 of 10");
    await expect(rows(page)).toHaveCount(14);
    await expect(next).toHaveAttribute("aria-disabled", "true");
    await expect(next).toBeFocused();
    await next.click({ force: true });
    await expect(page.getByTestId("page-position")).toHaveText("Page 10 of 10");

    // A filter that shrinks the list goes back to page 1 and drops the pager.
    await page.getByRole("searchbox", { name: "Search tests" }).fill("zzz-no-such-test");
    await expect(page.getByTestId("page-position")).toHaveCount(0);
    await page.getByRole("searchbox", { name: "Search tests" }).fill("");
    await expect(page.getByTestId("page-position")).toHaveText("Page 1 of 10");
    check();
  });

  test("tabs follow the WAI-ARIA keyboard pattern and the URL", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await openReport(page, five.map(retries));
    const tab = (name: string) => page.getByRole("tab", { name });
    await expect(page.getByRole("tablist", { name: "Report sections" })).toBeVisible();
    await expect(page.getByRole("tab")).toHaveCount(5);
    await expect(tab("Flaky")).toHaveAttribute("aria-selected", "true");
    // Roving tabindex: only the selected tab is a tab stop.
    await expect(tab("Flaky")).toHaveAttribute("tabindex", "0");
    await expect(tab("Clusters")).toHaveAttribute("tabindex", "-1");

    await tab("Flaky").focus();
    await page.keyboard.press("ArrowRight");
    await expect(tab("Clusters")).toBeFocused();
    await expect(tab("Clusters")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("clusters-tab")).toBeVisible();
    await expect(page).toHaveURL(/\/project\?tab=clusters$/);
    await expect(page.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", "tab-clusters");

    await page.keyboard.press("End");
    await expect(tab("Runs")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(tab("Flaky")).toBeFocused();
    await expect(page.getByTestId("flaky-tab")).toBeVisible();
    await page.keyboard.press("ArrowLeft");
    await expect(tab("Runs")).toBeFocused();
    await page.keyboard.press("Home");
    await expect(tab("Flaky")).toBeFocused();
    await expect(page).toHaveURL(/\/project$/);

    // One Tab press leaves the tablist for the panel.
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Tab");
    await expect(tab("Clusters")).not.toBeFocused();

    // The tab in the URL survives a reload, and an unknown tab falls back to Flaky.
    await page.goto("/project?tab=slow");
    await expect(page.getByRole("tab", { name: "Slow & variable" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(page.getByTestId("slow-tab")).toBeVisible();
    await page.goto("/project?tab=nonsense");
    await expect(page.getByTestId("flaky-tab")).toBeVisible();
    check();
  });

  test("every column fits at 1280 px wide, with no sideways scrolling", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openReport(page, dbtZip());
    for (const box of await page.getByRole("checkbox").all()) await box.check();
    await expect(rows(page)).toHaveCount(50);
    const last = await page.getByRole("columnheader", { name: "Last result" }).boundingBox();
    expect(last).not.toBeNull();
    expect((last?.x ?? 0) + (last?.width ?? 0)).toBeLessThanOrEqual(1280);
    const table = page.getByTestId("flaky-table");
    const [client, scroll] = await table.evaluate((el) => [
      el.parentElement?.clientWidth ?? 0,
      el.parentElement?.scrollWidth ?? 0,
    ]);
    expect(scroll).toBeLessThanOrEqual(client);
  });

  test("the Flaky tab keeps its search and filters when you switch tabs", async ({ page }) => {
    await openReport(page, five.map(retries));
    const search = page.getByRole("searchbox", { name: "Search tests" });
    await search.fill("zzz-keep-me");
    await page.getByRole("tab", { name: "Runs" }).click();
    await expect(page.getByTestId("runs-tab")).toBeVisible();
    await expect(page.getByTestId("flaky-tab")).toBeHidden();
    await page.getByRole("tab", { name: "Flaky" }).click();
    await expect(search).toHaveValue("zzz-keep-me");
    await expect(page.getByTestId("empty")).toBeVisible();
    // Every tab points at the one panel.
    await expect(page.getByRole("tab", { name: "Runs" })).toHaveAttribute(
      "aria-controls",
      "report-panel",
    );
  });

  test("a reload of /project keeps the data", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await openReport(page, five.map(retries));
    await expect(rows(page)).toHaveCount(2);
    await page.reload();
    await expect(page.getByTestId("flaky-tab")).toBeVisible();
    await expect(rows(page)).toHaveCount(2);
    await expect(page.getByTestId("run-line")).toContainText("5 runs");
    await page.getByRole("link", { name: "Back to import" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("runs")).toHaveText("5");
    check();
  });

  test("with nothing saved, /project says to import first", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await page.goto("/project");
    await expect(page.getByTestId("project-empty")).toContainText("Import reports first");
    await page.getByRole("link", { name: "Go to the start page" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByText("Drop JUnit reports here")).toBeVisible();
    check();
  });

  test("where saving is blocked, the report still opens from the same tab", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await page.addInitScript(() => {
      const blocked = () => {
        throw new DOMException("denied", "SecurityError");
      };
      Object.defineProperty(window.indexedDB, "open", { value: blocked });
      Object.defineProperty(window.indexedDB, "databases", { value: blocked });
    });
    await openReport(page, five.map(retries));
    await expect(rows(page)).toHaveCount(2);

    // A reload loses the in-memory result and says why, instead of showing nothing.
    await page.reload();
    await expect(page.getByTestId("project-unavailable")).toContainText(
      "Saving is off in this browser",
    );
    check();
  });

  test("the start page shows no link until runs are loaded", async ({ page }) => {
    await open(page);
    await expect(page.getByTestId("open-report")).toHaveCount(0);
  });
});
