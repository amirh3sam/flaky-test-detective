import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { zipSync } from "fflate";
import { fixtures, open, watch } from "./helpers";

const noRetries = (n: number) =>
  join(fixtures, "playwright", "template-no-retries", `run${String(n).padStart(2, "0")}.xml`);
const ten = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

function dbtZip() {
  const dir = join(fixtures, "pytest", "dbt-databricks-sql-endpoint");
  const entries: Record<string, Uint8Array> = {};
  for (const run of readdirSync(dir).filter((d) => d.startsWith("run"))) {
    entries[`${run}/junit.xml`] = new Uint8Array(readFileSync(join(dir, run, "junit-shard-1.xml")));
  }
  return { name: "dbt.zip", mimeType: "application/zip", buffer: Buffer.from(zipSync(entries)) };
}

const clusters = (page: Page) => page.getByTestId("cluster");
const statusLine = (page: Page) => page.getByTestId("clusters-status");

async function openClusters(page: Page, files: Parameters<Page["setInputFiles"]>[1]) {
  await open(page);
  await page.getByTestId("file-input").setInputFiles(files);
  await expect(page.getByTestId("summary")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("open-report").click();
  await expect(page.getByTestId("flaky-tab")).toBeVisible();
  await page.getByRole("tab", { name: "Clusters" }).click();
  await expect(page).toHaveURL(/\/project\?tab=clusters$/);
}

const failuresOf = async (card: ReturnType<typeof clusters>) =>
  Number.parseInt(
    (await card
      .getByText(/^\d+\s*failures?$/)
      .first()
      .textContent()) ?? "",
    10,
  );

test.describe("project overview, Clusters tab (FR-6)", () => {
  test("Playwright without retries: clusters with counts that match core", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await openClusters(page, ten.map(noRetries));
    // Core (DECISIONS "Failure clusters" #9): 22 failures in 4 clusters, most failures first.
    await expect(clusters(page)).toHaveCount(4);
    await expect(statusLine(page)).toContainText("4 clusters, 22 failures");
    const counts: number[] = [];
    for (const card of await clusters(page).all()) counts.push(await failuresOf(card));
    expect(counts.reduce((a, b) => a + b, 0)).toBe(22);
    expect(counts).toEqual([...counts].sort((a, b) => b - a));

    // The reqres 429 outage is a network cluster of 4 failures.
    const network = page.locator("[data-testid=cluster]", {
      has: page.locator("[data-kind=network]"),
    });
    await expect(network).toHaveCount(1);
    await expect(network).toContainText("4 failures");
    await expect(network.getByTestId("example")).toContainText("429");
    // Every card has kind, failures, tests, runs and passed-on-retry counts as text.
    for (const card of await clusters(page).all()) {
      await expect(card).toContainText(/\d+ failures?/);
      await expect(card).toContainText(/\d+ tests?/);
      await expect(card).toContainText(/\d+ runs?/);
      await expect(card).toContainText(/\d+ passed on retry/);
    }
    check();
  });

  test("opening a cluster lists every test and run, and the toggle works from the keyboard", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await openClusters(page, ten.map(noRetries));
    const network = page.locator("[data-testid=cluster]", {
      has: page.locator("[data-kind=network]"),
    });
    const toggle = network.getByTestId("toggle-members");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(network.getByTestId("members-table")).toHaveCount(0);

    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const table = network.getByTestId("members-table");
    await expect(table.locator("tbody tr")).toHaveCount(4);
    await expect(network.getByTestId("members-status")).toContainText("of 4 failures");
    for (const row of await table.locator("tbody tr").all()) {
      await expect(row.locator("th a")).toBeVisible();
      await expect(row.locator("td").nth(0)).toContainText(/run/i);
      await expect(row.locator("td").nth(2)).toContainText(/yes|no/);
    }
    await expect(toggle).toBeFocused();
    await page.keyboard.press("Space");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(table).toBeHidden();
    check();
  });

  test("kind filter, search and reset", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await openClusters(page, ten.map(noRetries));
    await expect(page.getByRole("checkbox", { name: /network/ })).toBeChecked();

    for (const box of await page.getByRole("checkbox").all()) await box.uncheck();
    await expect(page.getByTestId("clusters-no-match")).toContainText(
      "No clusters match these filters.",
    );
    await page.getByRole("checkbox", { name: /network/ }).check();
    await expect(clusters(page)).toHaveCount(1);
    await expect(clusters(page).locator("[data-kind=network]")).toBeVisible();

    await page.getByRole("button", { name: "Reset filters" }).first().click();
    await expect(clusters(page)).toHaveCount(4);

    const search = page.getByRole("searchbox", { name: "Search failures" });
    await search.fill("429");
    await expect(clusters(page)).toHaveCount(1);
    await search.fill("zzz-no-such-text");
    await expect(page.getByTestId("clusters-no-match")).toBeVisible();
    await search.fill("<img src=x onerror=1>");
    await expect(page.getByTestId("clusters-no-match")).toBeVisible();
    await search.fill("");
    await expect(clusters(page)).toHaveCount(4);
    check();
  });

  test("a test name links to the Flaky tab filtered to that test", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await openClusters(page, ten.map(noRetries));
    const network = page.locator("[data-testid=cluster]", {
      has: page.locator("[data-kind=network]"),
    });
    await network.getByTestId("toggle-members").click();
    const link = network.getByTestId("members-table").locator("tbody th a").first();
    const name = (await link.textContent()) ?? "";
    await link.click();
    await expect(page).toHaveURL(/\/project\?tab=flaky&q=/);
    await expect(page.getByRole("tab", { name: "Flaky" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("searchbox", { name: "Search tests" })).toHaveValue(name);
    // Every verdict is on, so a test that is not flaky still shows up.
    await expect(page.getByRole("checkbox", { name: /stable/ })).toBeChecked();
    await expect(page.getByTestId("flaky-table").locator("tbody th").first()).toContainText(name);
    check();
  });

  test("clusters keep their filters when you switch tabs", async ({ page }) => {
    await openClusters(page, ten.map(noRetries));
    const search = page.getByRole("searchbox", { name: "Search failures" });
    await search.fill("429");
    await page.getByRole("tab", { name: "Flaky" }).click();
    await expect(page.getByTestId("flaky-tab")).toBeVisible();
    await expect(page.getByTestId("clusters-tab")).toBeHidden();
    await page.getByRole("tab", { name: "Clusters" }).click();
    await expect(search).toHaveValue("429");
    await expect(clusters(page)).toHaveCount(1);
  });

  test("dbt: the Azure AD setup errors are one cluster of 7", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await openClusters(page, dbtZip());
    await page.getByRole("searchbox", { name: "Search failures" }).fill("AADSTS900023");
    await expect(clusters(page)).toHaveCount(1);
    const card = clusters(page).first();
    await expect(card).toContainText("7 failures");
    await expect(card.getByTestId("example")).toContainText("AADSTS900023");
    await card.getByTestId("toggle-members").click();
    await expect(card.getByTestId("members-table").locator("tbody tr")).toHaveCount(7);
    check();
  });

  test("a long example is cut and Show more reveals it", async ({ page }) => {
    await openClusters(page, dbtZip());
    const all = await clusters(page).all();
    let index = -1;
    for (const [i, candidate] of all.entries()) {
      if ((await candidate.getByRole("button", { name: "Show more of the message" }).count()) > 0) {
        index = i;
        break;
      }
    }
    expect(index).toBeGreaterThanOrEqual(0);
    const card = clusters(page).nth(index);
    const more = card.getByRole("button", { name: "Show more of the message" });
    const short = ((await card.getByTestId("example").textContent()) ?? "").length;
    expect(short).toBeLessThanOrEqual(301);
    await more.focus();
    await page.keyboard.press("Enter");
    await expect(card.getByRole("button", { name: "Show less of the message" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    const full = ((await card.getByTestId("example").textContent()) ?? "").length;
    expect(full).toBeGreaterThan(short);
  });

  test("fits at 1280 px without sideways scrolling", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openClusters(page, ten.map(noRetries));
    await clusters(page).first().getByTestId("toggle-members").click();
    const width = await page.evaluate(() => [
      document.documentElement.scrollWidth,
      document.documentElement.clientWidth,
    ]);
    expect(width[0]).toBeLessThanOrEqual(width[1] ?? 0);
    const table = clusters(page).first().getByTestId("members-table");
    const box = await table.boundingBox();
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(1280);
  });

  test("with no failures the tab says so", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    const passing = (n: number) => ({
      name: `ok${n}.xml`,
      mimeType: "text/xml",
      buffer: Buffer.from(
        `<testsuite name="s"><testcase classname="s" name="a" time="1"/></testsuite>`,
      ),
    });
    await openClusters(page, [passing(1), passing(2)]);
    await expect(page.getByTestId("clusters-empty")).toHaveText("No failures in these runs.");
    check();
  });
});
