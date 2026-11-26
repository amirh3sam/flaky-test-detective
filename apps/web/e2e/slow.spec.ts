import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { zipSync } from "fflate";
import { fixtures, open, watch } from "./helpers";

/** Every run folder of a fixture set as one zip, keeping the folder per run. */
function fixtureZip(set: string, name: string) {
  const root = join(fixtures, set);
  const entries: Record<string, Uint8Array> = {};
  for (const run of readdirSync(root).filter((d) => d.startsWith("run"))) {
    for (const file of readdirSync(join(root, run)).filter((f) => f.endsWith(".xml"))) {
      entries[`${run}/${file}`] = new Uint8Array(readFileSync(join(root, run, file)));
    }
  }
  return { name, mimeType: "application/zip", buffer: Buffer.from(zipSync(entries)) };
}
const dbtZip = () => fixtureZip("pytest/dbt-databricks-sql-endpoint", "dbt.zip");
const kafkaZip = () => fixtureZip("gradle/kafka-flaky-jdk17", "kafka.zip");

const slowRows = (page: Page) => page.getByTestId("slowest-table").locator("tbody tr");
const variableRows = (page: Page) => page.getByTestId("variable-table").locator("tbody tr");

async function openSlow(page: Page, files: Parameters<Page["setInputFiles"]>[1]) {
  await open(page);
  await page.getByTestId("file-input").setInputFiles(files);
  await expect(page.getByTestId("summary")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("open-report").click();
  await expect(page.getByTestId("flaky-tab")).toBeVisible();
  await page.getByRole("tab", { name: "Slow & variable" }).click();
  await expect(page).toHaveURL(/\/project\?tab=slow$/);
  await expect(page.getByTestId("slow-tab")).toBeVisible();
}

test.describe("project overview, Slow & variable tab (FR-7)", () => {
  test("dbt: slowest and most variable lists match core, with a sparkline per run", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await openSlow(page, dbtZip());

    // Core's own answer for the 10 real dbt runs.
    await expect(slowRows(page)).toHaveCount(20);
    const first = slowRows(page).first();
    await expect(first.locator("th")).toContainText("test_full_lifecycle");
    await expect(first.locator("th")).toContainText("TestStreamingTableScheduleLifecycle");
    await expect(first.locator("td").nth(1)).toHaveText("9.3 min");
    await expect(first.locator("td").nth(2)).toContainText("0.15");
    await expect(first.locator("td").nth(2)).toContainText("steady");
    await expect(first.locator("td").nth(3)).toHaveText("10");

    await expect(variableRows(page)).toHaveCount(20);
    const top = variableRows(page).first();
    await expect(top.locator("th")).toContainText(
      "test_dropped_schema_named_drops_expected_schema",
    );
    await expect(top.locator("td").nth(1)).toHaveText("2.2 min");
    await expect(top.locator("td").nth(2)).toContainText("0.48");
    await expect(top.locator("td").nth(2)).toContainText("variable");

    // Sparkline: image role, spoken summary, one dot per run with a duration.
    const spark = first.getByTestId("sparkline");
    await expect(spark).toHaveAttribute("role", "img");
    await expect(spark).toHaveAttribute(
      "aria-label",
      /^Duration over 10 runs: min .*, median 9\.3 min, max /,
    );
    await expect(spark).toHaveAttribute("data-runs", "10");
    await expect(spark.locator("circle")).toHaveCount(10);
    await expect(spark.locator("title")).toHaveCount(1);

    await expect(page.getByTestId("variable-note")).toContainText(
      "Tests under 100 ms or with fewer than 3 runs are left out",
    );
    check();
  });

  test("suite filter applies to both lists, and Show 50 widens them", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await openSlow(page, dbtZip());
    const suite = page.getByRole("combobox", { name: "Suite" });
    const target =
      "tests.functional.adapter.streaming_tables.test_st_schedule_modes.TestStreamingTableScheduleLifecycle";
    await suite.selectOption(target);
    const count = await slowRows(page).count();
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThan(20);
    for (const row of await slowRows(page).all()) {
      await expect(row.locator("th")).toContainText(target);
    }
    for (const row of await variableRows(page).all()) {
      await expect(row.locator("th")).toContainText(target);
    }
    await page.getByRole("button", { name: "Reset filters" }).click();
    await expect(slowRows(page)).toHaveCount(20);

    await page.getByRole("combobox", { name: "Show" }).selectOption("50");
    await expect(slowRows(page)).toHaveCount(50);
    await expect(variableRows(page)).toHaveCount(50);
    check();
  });

  test("Kafka jdk17: every sparkline has one slot per run (12)", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await openSlow(page, kafkaZip());
    await expect(slowRows(page).first().locator("th")).toContainText(
      "testThrottledProducerConsumer",
    );
    await expect(slowRows(page).first().locator("td").nth(1)).toHaveText("42.5 s");
    for (const spark of await page.getByTestId("sparkline").all()) {
      await expect(spark).toHaveAttribute("data-runs", "12");
      await expect(spark).toHaveAttribute("aria-label", /^Duration over 12 runs: /);
    }
    const dots = await slowRows(page).first().locator("circle").count();
    expect(dots).toBeLessThanOrEqual(12);
    expect(dots).toBeGreaterThan(0);
    check();
  });

  test("a test name opens its detail view, and Back returns to this tab", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await openSlow(page, dbtZip());
    const suite = page.getByRole("combobox", { name: "Suite" });
    await suite.selectOption({ index: 1 });
    const chosen = await suite.inputValue();
    await slowRows(page).first().locator("th a").click();
    await expect(page).toHaveURL(/\/project\?test=.+&from=slow$/);
    await expect(page.getByTestId("detail-name")).toBeVisible();
    await expect(page.getByTestId("timeline")).toHaveAttribute("data-runs", "10");
    await page.getByTestId("detail-back").click();
    await expect(page).toHaveURL(/\/project\?tab=slow$/);
    await expect(page.getByTestId("slow-tab")).toBeVisible();
    await expect(suite).toHaveValue(chosen);
    check();
  });

  test("the filter survives a tab switch", async ({ page }) => {
    await openSlow(page, dbtZip());
    const suite = page.getByRole("combobox", { name: "Suite" });
    await suite.selectOption({ index: 1 });
    const chosen = await suite.inputValue();
    await page.getByRole("tab", { name: "Flaky" }).click();
    await expect(page.getByTestId("slow-tab")).toBeHidden();
    await page.getByRole("tab", { name: "Slow & variable" }).click();
    await expect(suite).toHaveValue(chosen);
  });

  test("fits at 1280 px without sideways scrolling", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openSlow(page, dbtZip());
    const widths = await page.evaluate(() => [
      document.documentElement.scrollWidth,
      document.documentElement.clientWidth,
    ]);
    expect(widths[0]).toBeLessThanOrEqual(widths[1] ?? 0);
    for (const id of ["slowest-table", "variable-table"]) {
      const table = page.getByTestId(id);
      const inner = await table.evaluate((el) => [
        el.parentElement?.scrollWidth ?? 0,
        el.parentElement?.clientWidth ?? 0,
      ]);
      expect(inner[0]).toBeLessThanOrEqual(inner[1] ?? 0);
      const header = await table.getByRole("columnheader", { name: "Per run" }).boundingBox();
      expect((header?.x ?? 0) + (header?.width ?? 0)).toBeLessThanOrEqual(1280);
    }
  });

  test("two runs are too few for the variable list, and it says why", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    const report = (name: string) => ({
      name,
      mimeType: "text/xml",
      buffer: Buffer.from(
        `<testsuite name="s"><testcase classname="s" name="a" time="5"/></testsuite>`,
      ),
    });
    await openSlow(page, [report("one.xml"), report("two.xml")]);
    await expect(slowRows(page)).toHaveCount(1);
    await expect(page.getByTestId("variable-none")).toContainText("No test qualifies");
    check();
  });
});
