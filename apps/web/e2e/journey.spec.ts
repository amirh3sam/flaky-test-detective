import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bundleText } from "@ftd/core";
import { expect, type Page, test } from "@playwright/test";
import { fixtures, open, retries, watch } from "./helpers";

// One walk through the whole product, as a smoke of the integrated app. The focused specs cover the details.
test.use({ permissions: ["clipboard-read", "clipboard-write"] });

// Playwright runs without retries: a test that fails in one run and passes in the next is a flip, which is
// what the "same commit" verdict needs. (The retries set only has passed-on-retry flakes.)
const noRetries = (n: number) =>
  join(fixtures, "playwright", "template-no-retries", `run${String(n).padStart(2, "0")}.xml`);
const ten = Array.from({ length: 10 }, (_, i) => noRetries(i + 1));
const SHA = "abc1234def5678";
const planted = /random failure|race against/;

const text = (page: Page, testId: string) => page.getByTestId(testId).textContent();

async function editRun(page: Page, index: number, commit: string) {
  await page
    .getByTestId("runs-table")
    .locator("tbody tr[data-run-id]")
    .nth(index)
    .getByRole("button", { name: /^Edit run/ })
    .click();
  const editor = page.getByTestId("run-editor");
  await editor.getByLabel(/^Commit/).fill(commit);
  await editor.getByRole("button", { name: "Save" }).click();
  await expect(editor).toHaveCount(0);
}

/** A CLI-style bundle (same format `collect` writes), built from three real Playwright runs with retries. */
function bundleFile() {
  const run = (n: number) => ({
    meta: { label: `#${n}`, commit: "0123456789abcdef", branch: "main" },
    files: [{ name: `run${n}/results.xml`, content: readFileSync(retries(n), "utf8") }],
  });
  return {
    name: "journey.ftd.json",
    mimeType: "application/json",
    buffer: Buffer.from(bundleText({ format: "ftd-bundle", version: 1, runs: [1, 2, 3].map(run) })),
  };
}

test("journey: sample, report, exports, real files, reload, edits, project file, delete, bundle", async ({
  page,
  baseURL,
}) => {
  const check = watch(page, baseURL);
  await open(page);

  // 1. Sample data -> full report -> the planted flaky tests.
  await page.getByTestId("sample-playwright").click();
  await expect(page.getByTestId("runs")).toHaveText("12", { timeout: 15_000 });
  await expect(page.getByTestId("flaky")).toHaveText("2");
  await page.getByTestId("open-report").click();
  await expect(page.getByTestId("sample-notice")).toBeVisible();
  const table = page.getByTestId("flaky-table");
  await expect(table).toContainText("random failure ~30% of attempts");
  await expect(table).toContainText("race against a tight timeout");

  // 2. One test's detail, then back to the list.
  const link = table.getByRole("link", { name: planted }).first();
  await link.click();
  await expect(page.getByTestId("test-detail")).toBeVisible();
  await expect(page.getByTestId("timeline")).toHaveAttribute("data-runs", "12");
  await page.getByTestId("detail-back").click();
  await expect(page.getByTestId("flaky-tab")).toBeVisible();

  // 3. Clusters tab.
  await page.getByRole("tab", { name: "Clusters" }).click();
  await expect(page.getByTestId("clusters-tab")).toBeVisible();
  await expect(page.getByTestId("clusters-status")).toContainText(/\d+ clusters?, \d+ failures?/);

  // 4. Exports: Markdown to the clipboard, quarantine list as a download.
  await expect(page.getByTestId("export-panel")).toBeVisible();
  await page.getByTestId("copy-markdown").click();
  await expect(page.getByTestId("export-status")).toContainText("Copied");
  const markdown = await page.evaluate(() => navigator.clipboard.readText());
  expect(markdown).toContain("Top flaky");
  expect(markdown).toContain("random failure ~30% of attempts");
  const [quarantine] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId("download-json").click(),
  ]);
  expect(quarantine.suggestedFilename()).toMatch(/^flaky-quarantine-.*\.json$/);
  const list = JSON.parse(readFileSync(await quarantine.path(), "utf8"));
  expect(list.format).toBe("ftd-quarantine");
  expect(list.tests).toHaveLength(2);

  // 5. Close the sample, drop real files: summary, saved, still there after a reload.
  await page.getByRole("link", { name: "Back to import" }).click();
  await page.getByTestId("close-sample").click();
  await expect(page.getByTestId("summary")).toHaveCount(0);
  await page.getByTestId("file-input").setInputFiles(ten);
  await expect(page.getByTestId("runs")).toHaveText("10");
  await expect(page.getByTestId("saved-data")).toContainText("Saved in this browser.");
  const tests = await text(page, "tests");
  const flaky = await text(page, "flaky");
  await page.reload();
  await expect(page.getByTestId("runs")).toHaveText("10");
  await expect(page.getByTestId("tests")).toHaveText(tests ?? "");
  await expect(page.getByTestId("flaky")).toHaveText(flaky ?? "");

  // 6. Same commit on two runs gives the "same commit" verdict.
  await page.getByTestId("open-report").click();
  await page.getByRole("tab", { name: "Runs" }).click();
  await editRun(page, 0, SHA);
  await editRun(page, 1, SHA);
  await page.getByRole("tab", { name: "Flaky" }).click();
  await expect(page.getByTestId("flaky-table")).toContainText("flaky (same commit)");

  // 7. Project file out, everything deleted, project file back in: same counts.
  const [projectFile] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId("download-project").click(),
  ]);
  const projectText = readFileSync(await projectFile.path(), "utf8");
  expect(JSON.parse(projectText).format).toBe("ftd-project");
  await page.getByRole("link", { name: "Back to import" }).click();
  await expect(page.getByTestId("runs")).toHaveText("10");
  await page.getByRole("button", { name: "Delete all data" }).click();
  await page
    .getByTestId("confirm-delete")
    .getByRole("button", { name: "Yes, delete everything" })
    .click();
  await expect(page.getByTestId("summary")).toHaveCount(0);
  await page.getByTestId("file-input").setInputFiles({
    name: projectFile.suggestedFilename(),
    mimeType: "application/json",
    buffer: Buffer.from(projectText),
  });
  await expect(page.getByTestId("runs")).toHaveText("10");
  await expect(page.getByTestId("tests")).toHaveText(tests ?? "");

  // 8. A CLI-style bundle adds its runs to the saved ones.
  await page.getByTestId("file-input").setInputFiles(bundleFile());
  await expect(page.getByTestId("runs")).toHaveText("13");
  await expect(page.getByTestId("saved-data")).toContainText("13 runs kept");
  check();
});
