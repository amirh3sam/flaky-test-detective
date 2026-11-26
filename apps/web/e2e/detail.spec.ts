import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { zipSync } from "fflate";
import { fixtures, open, retries, watch } from "./helpers";

const twelve = Array.from({ length: 12 }, (_, i) => retries(i + 1));
const noRetries = (n: number) =>
  join(fixtures, "playwright", "template-no-retries", `run${String(n).padStart(2, "0")}.xml`);
const ten = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(noRetries);

function kafkaZip() {
  const root = join(fixtures, "gradle", "kafka-flaky-jdk17");
  const entries: Record<string, Uint8Array> = {};
  for (const run of readdirSync(root).filter((d) => d.startsWith("run"))) {
    for (const file of readdirSync(join(root, run)).filter((f) => f.endsWith(".xml"))) {
      entries[`${run}/${file}`] = new Uint8Array(readFileSync(join(root, run, file)));
    }
  }
  return { name: "kafka.zip", mimeType: "application/zip", buffer: Buffer.from(zipSync(entries)) };
}

function dbtZip() {
  const dir = join(fixtures, "pytest", "dbt-databricks-sql-endpoint");
  const entries: Record<string, Uint8Array> = {};
  for (const run of readdirSync(dir).filter((d) => d.startsWith("run"))) {
    entries[`${run}/junit.xml`] = new Uint8Array(readFileSync(join(dir, run, "junit-shard-1.xml")));
  }
  return { name: "dbt.zip", mimeType: "application/zip", buffer: Buffer.from(zipSync(entries)) };
}

async function openReport(page: Page, files: Parameters<Page["setInputFiles"]>[1]) {
  await open(page);
  await page.getByTestId("file-input").setInputFiles(files);
  await expect(page.getByTestId("summary")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("open-report").click();
  await expect(page.getByTestId("flaky-tab")).toBeVisible();
}

/** Search the Flaky tab (all verdicts) and open the first test whose name matches. */
async function openDetail(page: Page, name: string) {
  for (const box of await page.getByRole("checkbox").all()) await box.check();
  await page.getByRole("searchbox", { name: "Search tests" }).fill(name);
  await page.getByTestId("flaky-table").getByRole("link", { name }).first().click();
  await expect(page.getByTestId("test-detail")).toBeVisible();
}

const markers = (page: Page) => page.getByTestId("marker");
const marker = (page: Page, outcome: string) =>
  page.locator(`[data-testid=marker][data-outcome=${outcome}]`);
const rows = (page: Page) => page.getByTestId("run-row");
const stat = async (page: Page, label: string) => {
  const text = (await page.getByTestId("detail-stats").textContent()) ?? "";
  const match = new RegExp(`${label}\\s*(\\d+)`).exec(text);
  return Number.parseInt(match?.[1] ?? "NaN", 10);
};

test.describe("test detail with SVG timeline (FR-8)", () => {
  test("a planted flaky test: 12 runs, header, retry-pass markers and accessible names", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await openReport(page, twelve);
    await page
      .getByTestId("flaky-table")
      .getByRole("link", { name: /random failure|race against/ })
      .first()
      .click();
    await expect(page).toHaveURL(/\/project\?test=.+&from=flaky$/);
    await expect(page.getByTestId("detail-name")).toBeFocused();
    await expect(page.getByTestId("detail-name")).toContainText(/random failure|race against/);
    await expect(page.getByRole("tablist")).toBeHidden();

    // Header: verdict badge with text, score, fails/runs, flips, retries passed, median time.
    const stats = page.getByTestId("detail-stats");
    await expect(stats.locator("[data-verdict]")).toBeVisible();
    await expect(stats).toContainText(/Score\s*\d+\/100/);
    await expect(stats).toContainText(/Fails \/ runs\s*\d+\/12/);
    await expect(stats).toContainText(/Median time/);

    // One marker and one row per run, oldest first.
    await expect(page.getByTestId("timeline")).toHaveAttribute("data-runs", "12");
    await expect(markers(page)).toHaveCount(12);
    await expect(rows(page)).toHaveCount(12);
    await expect(page.getByTestId("timeline-summary")).toContainText("Timeline of 12 runs");
    const retried = await marker(page, "retry-passed").count();
    expect(retried).toBeGreaterThan(0);
    expect(retried).toBe(await stat(page, "Retries passed"));
    await expect(page.locator("[data-testid=run-row][data-outcome=retry-passed]")).toHaveCount(
      retried,
    );
    await expect(
      page
        .locator("[data-testid=run-row][data-outcome=retry-passed]")
        .first()
        .getByText("failed → passed"),
    ).toBeVisible();

    // Every marker names its run, date and outcome (colour is never the only signal).
    for (const m of await markers(page).all()) {
      await expect(m).toHaveAttribute(
        "aria-label",
        /^.+, \d{4}-\d{2}-\d{2}: (passed|passed on retry|failed|error|skipped|not run)/,
      );
    }
    // The legend names every shape; the picture has a text fallback in the table below.
    await expect(page.getByTestId("legend")).toContainText("passed on retry");
    await expect(page.getByTestId("runs-table")).toBeVisible();
    // The duration sparkline is reused from the Slow tab.
    await expect(page.getByTestId("test-detail").getByTestId("sparkline")).toHaveAttribute(
      "data-runs",
      "12",
    );
    check();
  });

  test("flips are slanted orange segments with a tick, and match the Flips number", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await openReport(page, ten);
    await openDetail(page, "random failure");
    // Core: F......F.F has 4 flips.
    expect(await stat(page, "Flips")).toBe(4);
    await expect(page.locator("[data-testid=marker][data-flip=true]")).toHaveCount(4);
    await expect(page.locator("line[data-flip=true]")).toHaveCount(4);
    await expect(page.getByTestId("timeline-summary")).toContainText("4 flips");
    await expect(page.getByTestId("run-row").filter({ hasText: "flip" }).first()).toBeVisible();
    // Failures: 3 failed markers in the failed lane, each a cross, not just a colour.
    await expect(marker(page, "failed")).toHaveCount(3);
    await expect(marker(page, "failed").first().locator("path")).toHaveCount(1);
    await expect(marker(page, "passed").first().locator("circle")).toHaveCount(1);
    check();
  });

  test("clicking a failed marker focuses its row, which shows the message", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await openReport(page, twelve);
    await openDetail(page, "always fails");
    await expect(marker(page, "failed")).toHaveCount(12);

    await marker(page, "failed").nth(5).click();
    const row = page.locator("#run-row-5");
    await expect(row).toBeFocused();
    await expect(row).toBeInViewport();
    await expect(row).toHaveAttribute("data-outcome", "failed");
    await expect(row.getByTestId("message")).not.toHaveText("");
    await expect(row.getByTestId("message")).not.toContainText("(no message)");
    await expect(row).toContainText("failed");

    // The rest of the message and the stack sit behind a button; untrusted text stays text.
    const more = row.getByRole("button", { name: /^Show more/ });
    await more.focus();
    await page.keyboard.press("Enter");
    await expect(row.getByRole("button", { name: /^Show less/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(row.locator("pre").first()).toBeVisible();
    await expect(row.locator("img, script")).toHaveCount(0);
    check();
  });

  test("keyboard: Tab to a marker, Enter jumps to its row", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await openReport(page, twelve);
    await openDetail(page, "always fails");

    // One tab stop in the picture: back link, skip link, then the first marker.
    await page.getByTestId("detail-back").focus();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: /Skip the timeline/ })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(markers(page).first()).toBeFocused();
    await expect(page.locator("[data-testid=marker][tabindex='0']")).toHaveCount(1);
    // A focus ring shows on the marker itself, and the whole ring is inside the picture.
    await expect(markers(page).first().locator("rect").first()).toHaveCSS(
      "stroke",
      /rgb\(\d+, \d+, \d+\)/,
    );
    const ring = await markers(page).first().locator("rect").first().boundingBox();
    const picture = await page.getByTestId("timeline").boundingBox();
    expect(ring?.x ?? 0).toBeGreaterThanOrEqual(picture?.x ?? 0);
    expect(ring?.y ?? 0).toBeGreaterThanOrEqual(picture?.y ?? 0);

    // Arrows, Home and End move between markers; Tab leaves the picture.
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect(markers(page).nth(2)).toBeFocused();
    await expect(markers(page).nth(2)).toHaveAttribute("aria-label", /: failed/);
    await page.keyboard.press("End");
    await expect(markers(page).last()).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(markers(page).last()).toBeFocused();
    await page.keyboard.press("Home");
    await expect(markers(page).first()).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await expect(page.locator("#run-row-2")).toBeFocused();
    await expect(page.locator("#run-row-2")).toContainText("failed");

    // Shift+Tab then Tab comes back to the marker last used.
    await markers(page).nth(4).focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(markers(page).nth(4)).toBeFocused();

    // The skip link jumps past the picture to the runs table.
    await page.getByRole("link", { name: /Skip the timeline/ }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Runs", level: 3 })).toBeFocused();
    check();
  });

  test("Kafka ConsumerBounceTest passed on retry in exactly 2 of 12 runs", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await openReport(page, kafkaZip());
    await page.getByRole("searchbox", { name: "Search tests" }).fill("ConsumerBounceTest");
    await page.getByTestId("flaky-table").getByRole("link").first().click();
    await expect(page.getByTestId("test-detail")).toBeVisible();
    await expect(page.getByTestId("detail-name")).toContainText("testClassicClose");
    await expect(page.getByTestId("detail-stats")).toContainText("Family");
    await expect(page.getByTestId("timeline")).toHaveAttribute("data-runs", "12");
    await expect(marker(page, "retry-passed")).toHaveCount(2);
    await expect(marker(page, "passed")).toHaveCount(10);
    await expect(page.locator("[data-testid=run-row][data-outcome=retry-passed]")).toHaveCount(2);
    expect(await stat(page, "Retries passed")).toBe(2);
    expect(await stat(page, "Flips")).toBe(0);
    await expect(page.getByText("failed → passed")).toHaveCount(2);
    // The failed first try of a retry-pass has its message and a cluster link.
    const retry = page.locator("[data-testid=run-row][data-outcome=retry-passed]").first();
    await expect(retry.getByTestId("message")).toContainText("Earlier try failed");
    await expect(retry.getByRole("link", { name: /Open cluster/ })).toBeVisible();
    await expect(page.getByTestId("detail-cluster").first()).toBeVisible();
    check();
  });

  test("the cluster link opens that one cluster, and Show all brings the rest back", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await openReport(page, ten);
    await openDetail(page, "always fails");
    await expect(page.getByTestId("detail-cluster")).toHaveCount(1);
    await expect(page.getByTestId("detail-cluster")).toContainText(
      "10 failures of this test in 10 runs",
    );

    await rows(page)
      .nth(3)
      .getByRole("link", { name: /Open cluster/ })
      .click();
    await expect(page).toHaveURL(/\/project\?tab=clusters&cluster=/);
    await expect(page.getByRole("tab", { name: "Clusters" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(page.getByTestId("cluster")).toHaveCount(1);
    await expect(page.getByTestId("cluster-focus")).toBeVisible();
    await expect(page.getByTestId("toggle-members")).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByTestId("members-table").locator("tbody tr")).toHaveCount(10);

    // Open a test from the focused cluster and come back: still that one cluster.
    await page.getByTestId("members-table").locator("tbody th a").first().click();
    await expect(page.getByTestId("test-detail")).toBeVisible();
    await page.getByTestId("detail-back").click();
    await expect(page).toHaveURL(/\/project\?tab=clusters&cluster=/);
    await expect(page.getByTestId("cluster")).toHaveCount(1);
    await expect(page.getByTestId("cluster-focus")).toBeVisible();
    // A tab switch keeps it too.
    await page.getByRole("tab", { name: "Flaky" }).click();
    await page.getByRole("tab", { name: "Clusters" }).click();
    await expect(page.getByTestId("cluster")).toHaveCount(1);

    await page.getByRole("button", { name: "Show all clusters" }).click();
    await expect(page.getByTestId("cluster")).toHaveCount(4);
    check();
  });

  test("Back returns to the tab it came from with its filters and focus", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await openReport(page, twelve);
    await page.getByRole("checkbox", { name: /stable/ }).check();
    const link = page.getByTestId("flaky-table").getByRole("link").first();
    await link.click();
    await expect(page.getByTestId("test-detail")).toBeVisible();
    await expect(page.getByTestId("flaky-tab")).toBeHidden();

    await page.getByTestId("detail-back").click();
    await expect(page).toHaveURL(/\/project$/);
    await expect(page.getByTestId("test-detail")).toHaveCount(0);
    await expect(page.getByTestId("flaky-tab")).toBeVisible();
    await expect(page.getByRole("checkbox", { name: /stable/ })).toBeChecked();
    // Focus returns to the very link that was used.
    await expect(link).toBeFocused();

    // From the Clusters tab it goes back there, search kept.
    await page.getByRole("tab", { name: "Clusters" }).click();
    await page.getByRole("searchbox", { name: "Search failures" }).fill("expect");
    await page.getByTestId("toggle-members").first().click();
    await page.getByTestId("members-table").locator("tbody th a").first().click();
    await expect(page).toHaveURL(/from=clusters$/);
    await expect(page.getByTestId("detail-back")).toHaveText("Back to Clusters");
    await page.getByTestId("detail-back").click();
    await expect(page).toHaveURL(/\/project\?tab=clusters$/);
    await expect(page.getByRole("searchbox", { name: "Search failures" })).toHaveValue("expect");
    check();
  });

  test("Back keeps the scroll position of a long list", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await openReport(page, dbtZip());
    for (const box of await page.getByRole("checkbox").all()) await box.check();
    await expect(page.getByTestId("flaky-table").locator("tbody tr")).toHaveCount(50);
    await page.evaluate(() => window.scrollTo(0, 900));
    const link = page.getByTestId("flaky-table").getByRole("link").nth(14);
    await link.focus();
    const before = await page.evaluate(() => window.scrollY);
    expect(before).toBeGreaterThan(300);
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("test-detail")).toBeVisible();
    await page.getByTestId("detail-back").click();
    await expect(page.getByTestId("flaky-tab")).toBeVisible();
    await expect(link).toBeFocused();
    await expect
      .poll(async () => Math.abs((await page.evaluate(() => window.scrollY)) - before))
      .toBeLessThan(40);
    check();
  });

  test("suite and file are shown once when they are the same, and the picture is announced once", async ({
    page,
  }) => {
    await openReport(page, ten);
    await openDetail(page, "random failure");
    const where =
      (await page
        .getByTestId("detail-name")
        .locator("xpath=following-sibling::p[1]")
        .textContent()) ?? "";
    expect(where.trim()).toBe("planted/flaky.spec.ts");
    const label = (await page.getByTestId("timeline").getAttribute("aria-label")) ?? "";
    expect(label).not.toContain("passed");
    await expect(page.getByTestId("timeline-summary")).toContainText("Timeline of 10 runs");
  });

  test("a 5,000 character test name gets a short URL that still opens it", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    const name = `long_${"x".repeat(5000)}`;
    const report = (n: number) => ({
      name: `r${n}.xml`,
      mimeType: "text/xml",
      buffer: Buffer.from(
        `<testsuite name="s" timestamp="2026-11-0${n}T10:00:00Z"><testcase classname="s" name="${name}">${n === 2 ? `<failure message="boom"/>` : ""}</testcase></testsuite>`,
      ),
    });
    await openReport(page, [report(1), report(2), report(3)]);
    await page.getByTestId("flaky-table").getByRole("link").first().click();
    await expect(page.getByTestId("test-detail")).toBeVisible();
    expect(page.url().length).toBeLessThan(300);
    expect(page.url()).toMatch(/test=%7E/);
    await page.reload();
    await expect(page.getByTestId("test-detail")).toBeVisible();
    await expect(markers(page)).toHaveCount(3);
    check();
  });

  test("an unknown test id says so and links back", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await openReport(page, twelve);
    await page.goto(`/project?test=${encodeURIComponent("junit:nope::<img src=x onerror=1>")}`);
    const missing = page.getByTestId("test-not-found");
    await expect(missing).toBeVisible();
    await expect(missing).toContainText("Test not found");
    // Untrusted text is shown as text only.
    await expect(missing).toContainText("<img src=x onerror=1>");
    await expect(missing.locator("img")).toHaveCount(0);
    await missing.getByRole("link", { name: "Back to Flaky tests" }).click();
    await expect(page.getByTestId("flaky-tab")).toBeVisible();
    check();
  });

  test("fits at 1280 px without sideways scrolling", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openReport(page, twelve);
    await openDetail(page, "always fails");
    const widths = await page.evaluate(() => [
      document.documentElement.scrollWidth,
      document.documentElement.clientWidth,
    ]);
    expect(widths[0]).toBeLessThanOrEqual(widths[1] ?? 0);
    const scroll = await page
      .getByTestId("timeline-scroll")
      .evaluate((el) => [el.scrollWidth, el.clientWidth]);
    expect(scroll[0]).toBeLessThanOrEqual(scroll[1] ?? 0);
    const table = page.getByTestId("runs-table");
    const inner = await table.evaluate((el) => [
      el.parentElement?.scrollWidth ?? 0,
      el.parentElement?.clientWidth ?? 0,
    ]);
    expect(inner[0]).toBeLessThanOrEqual(inner[1] ?? 0);
    const header = await table.getByRole("columnheader", { name: "Cluster" }).boundingBox();
    expect((header?.x ?? 0) + (header?.width ?? 0)).toBeLessThanOrEqual(1280);
  });

  test("a test with 220 runs stays one scrolling row and every marker still works", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    const files = Array.from({ length: 220 }, (_, i) => {
      const day = new Date(Date.UTC(2026, 0, 1 + i)).toISOString();
      const body =
        i % 2 === 0
          ? `<testcase classname="s" name="t" time="1"/>`
          : `<testcase classname="s" name="t" time="1"><failure message="boom ${i}"/></testcase>`;
      return {
        name: `r${String(i).padStart(3, "0")}.xml`,
        mimeType: "text/xml",
        buffer: Buffer.from(`<testsuite name="s" timestamp="${day}">${body}</testsuite>`),
      };
    });
    await openReport(page, files);
    await page
      .getByTestId("flaky-table")
      .getByRole("link", { name: "t", exact: true })
      .first()
      .click();
    await expect(markers(page)).toHaveCount(220);
    await expect(rows(page)).toHaveCount(220);
    const sizes = await page
      .getByTestId("timeline-scroll")
      .evaluate((el) => [el.scrollWidth, el.clientWidth]);
    expect(sizes[0]).toBeGreaterThan(sizes[1] ?? 0);
    const page$ = await page.evaluate(() => [
      document.documentElement.scrollWidth,
      document.documentElement.clientWidth,
    ]);
    expect(page$[0]).toBeLessThanOrEqual(page$[1] ?? 0);
    // The scroll region is a keyboard stop, and the newest marker still jumps to its row.
    await expect(page.locator("[data-testid=marker][tabindex='0']")).toHaveCount(1);
    await markers(page).last().focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#run-row-219")).toBeFocused();
    await expect(page.locator("#run-row-219")).toBeInViewport();
    await expect(page.getByTestId("timeline-summary")).toContainText("Timeline of 220 runs");
    check();
  });
});
