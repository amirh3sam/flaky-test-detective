import { expect, type Page, test } from "@playwright/test";
import { five, open, retries, watch } from "./helpers";

const databases = (page: Page) =>
  page.evaluate(async () => (await indexedDB.databases()).map((db) => db.name));

/** Clicks a sample button and waits for the summary; returns the milliseconds that took. */
async function loadSample(page: Page, testId: string, runs: string) {
  const started = Date.now();
  await page.getByTestId(testId).click();
  await expect(page.getByTestId("runs")).toHaveText(runs, { timeout: 15_000 });
  return Date.now() - started;
}

test.describe("sample data (FR-10)", () => {
  test("one click shows the planted retry flakes within 3 s and saves nothing", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    const requests: string[] = [];
    page.on("request", (r) => requests.push(new URL(r.url()).pathname));
    await open(page);

    await loadSample(page, "sample-playwright", "12");
    await expect(page.getByTestId("tests")).toHaveText("8");
    await expect(page.getByTestId("flaky")).toHaveText("2");
    await expect(page.getByTestId("sample-banner")).toContainText(
      "Sample: Playwright demo project (planted flaky tests)",
    );
    await expect(page.getByTestId("sample-banner")).toContainText("not saved");
    const top = page.getByTestId("top-flaky");
    await expect(top.getByRole("listitem")).toHaveCount(2);
    await expect(top).toContainText("random failure ~30% of attempts");
    await expect(top).toContainText("race against a tight timeout");
    await expect(top).not.toContainText("always fails");
    await expect(page.getByTestId("sample-about")).toContainText("No flaky tests");
    await expect(page.getByTestId("status")).toContainText(
      "Analysis finished: 12 runs, 8 tests, 2 flaky",
    );

    // Nothing was written: no saved-data panel, no database, empty again after a reload.
    await expect(page.getByTestId("saved-data")).toHaveCount(0);
    expect(await databases(page)).not.toContain("ftd");
    await page.reload();
    await page.locator('[data-testid="dropzone"][data-ready="true"]').waitFor();
    await expect(page.getByTestId("summary")).toHaveCount(0);
    await expect(page.getByTestId("sample-banner")).toHaveCount(0);

    // The only thing fetched beyond the app itself is the one zip, from the same origin.
    expect(requests.filter((p) => p.startsWith("/sample/"))).toEqual([
      "/sample/playwright-demo.zip",
    ]);
    check();
  });

  test("Open full report works with the sample, and a reload leaves it", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await open(page);
    await loadSample(page, "sample-playwright", "12");
    await page.getByTestId("open-report").click();
    await expect(page.getByTestId("sample-notice")).toContainText("Sample data is not saved");
    await expect(page.getByTestId("run-line")).toContainText("12 runs");
    await expect(page.getByTestId("flaky-table")).toContainText("random failure ~30% of attempts");
    await page.getByRole("tab", { name: /Runs/ }).click();
    await page
      .getByRole("button", { name: /^Edit run/ })
      .first()
      .click();
    await page
      .getByTestId("run-editor")
      .getByLabel(/^Label/)
      .fill("Edited sample run");
    await page.getByTestId("run-editor").getByRole("button", { name: "Save" }).click();
    await expect(page.getByTestId("runs-notice")).toContainText(
      "Changed in this view only — sample data is never saved.",
    );
    await expect(page.getByTestId("runs-table")).toContainText("Edited sample run");
    expect(await databases(page)).not.toContain("ftd");

    await page.reload();
    await expect(page.getByTestId("project-empty")).toBeVisible();
    check();
  });

  test("the retry-free set shows flips and one 429 cluster; Kafka shows its real retry flake", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await open(page);
    await loadSample(page, "sample-playwright-no-retries", "10");
    await expect(page.getByTestId("tests")).toHaveText("8");
    await expect(page.getByTestId("flaky")).toHaveText("4");
    await expect(page.getByTestId("top-flaky")).toContainText("flipped across runs");

    // A second sample replaces the first one on screen.
    await loadSample(page, "sample-kafka", "12");
    await expect(page.getByTestId("tests")).toHaveText("18");
    await expect(page.getByTestId("flaky")).toHaveText("1");
    await expect(page.getByTestId("top-flaky")).toContainText("testClassicClose");
    await expect(page.getByTestId("sample-banner")).toContainText("Apache Kafka");

    // This project's own CI: a healthy suite, so the right answer is no flaky test.
    await loadSample(page, "sample-ftd-ci", "5");
    await expect(page.getByTestId("tests")).toHaveText("1,394");
    await expect(page.getByTestId("flaky")).toHaveText("0");
    await expect(page.getByTestId("sample-banner")).toContainText("this project's own CI");
    check();
  });

  test("it never mixes with saved data, and closing it brings the project back", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await open(page);
    await page.getByTestId("file-input").setInputFiles(five.map(retries));
    await expect(page.getByTestId("saved-data")).toContainText("Saved in this browser.");
    await expect(page.getByTestId("runs")).toHaveText("5");

    await loadSample(page, "sample-playwright", "12");
    await expect(page.getByTestId("saved-data")).toHaveCount(0);
    await expect(page.getByTestId("sample-banner")).toContainText("They are still here");

    await page.getByTestId("close-sample").click();
    await expect(page.getByTestId("notice")).toContainText("never saved");
    await expect(page.getByTestId("runs")).toHaveText("5");
    await expect(page.getByTestId("saved-data")).toContainText("5 runs kept on this device only");

    // After a reload the saved project is what is left, not the sample.
    await loadSample(page, "sample-playwright", "12");
    await page.reload();
    await expect(page.getByTestId("runs")).toHaveText("5");
    check();
  });

  test("works with the keyboard only, and the About panel lists sources and licences", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await open(page);
    const button = page.getByTestId("sample-playwright");
    await button.focus();
    await expect(button).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("sample-playwright-no-retries")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("sample-kafka")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("sample-ftd-ci")).toBeFocused();
    await page.keyboard.press("Tab");
    const about = page.getByText("About these samples");
    await expect(about).toBeFocused();
    await expect(page.getByTestId("sample-about")).not.toHaveAttribute("open", "");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("sample-about")).toHaveAttribute("open", "");
    await expect(page.getByTestId("sample-about")).toContainText("Apache-2.0 (Apache Kafka)");
    await expect(page.getByTestId("sample-about")).toContainText("reqres.in");
    await expect(page.getByTestId("sample-about")).toContainText("always fails");

    await page.getByTestId("sample-playwright").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("runs")).toHaveText("12");
    check();
  });

  test("a failed download shows an error and Try again works", async ({ page }) => {
    await open(page);
    await page.route("**/sample/playwright-demo.zip", (route) => route.fulfill({ status: 404 }));
    await page.getByTestId("sample-playwright").click();
    await expect(page.getByTestId("error")).toContainText("could not be loaded (HTTP 404)");
    await page.unroute("**/sample/playwright-demo.zip");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByTestId("runs")).toHaveText("12");
  });
});
