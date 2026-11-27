import { expect, test } from "@playwright/test";
import { five, open, retries } from "./helpers";

test("home page shows the app name", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Flaky Test Detective" })).toBeVisible();
});

test("exactly one main landmark is exposed on / and on /project, also after client navigation", async ({
  page,
}) => {
  await open(page);
  await expect(page.getByRole("main")).toHaveCount(1);
  await page.getByTestId("file-input").setInputFiles(five.map(retries));
  await page.getByTestId("open-report").click();
  await expect(page.getByTestId("flaky-tab")).toBeVisible();
  // Next keeps the previous route in the DOM under display:none (not in the accessibility tree), so
  // a raw `main` count is 2 here; the landmarks a screen reader can reach are what matters.
  await expect(page.getByRole("main")).toHaveCount(1);
  await page.goto("/project");
  await expect(page.getByRole("main")).toHaveCount(1);
  await expect(page.locator("main")).toHaveCount(1);
});
