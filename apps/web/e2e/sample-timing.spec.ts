import { expect, test } from "@playwright/test";
import { open, watch } from "./helpers";

// FR-10: results show within 3 seconds, with no setup. Runs alone (see the "timing" project).
test("a new visitor sees the sample results within 3 s of the click", async ({ page, baseURL }) => {
  const check = watch(page, baseURL);
  await open(page);
  const started = Date.now();
  await page.getByTestId("sample-playwright").click();
  await expect(page.getByTestId("summary")).toBeVisible({ timeout: 3000 });
  await expect(page.getByTestId("flaky")).toHaveText("2", { timeout: 3000 });
  const ms = Date.now() - started;
  test.info().annotations.push({ type: "click to results", description: `${ms} ms` });
  expect(ms).toBeLessThan(3000);
  check();
});
