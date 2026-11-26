import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { five, open, retries, watch } from "./helpers";

async function importFive(page: Page) {
  await open(page);
  await page.getByTestId("file-input").setInputFiles(five.map(retries));
  await expect(page.getByTestId("runs")).toHaveText("5");
}

async function downloadProjectFile(page: Page) {
  await page.getByTestId("open-report").click();
  await expect(page.getByTestId("export-panel")).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId("download-project").click(),
  ]);
  const text = readFileSync(await download.path(), "utf8");
  return { name: download.suggestedFilename(), text };
}

async function deleteAllData(page: Page) {
  await page.getByRole("button", { name: "Delete all data" }).click();
  await page
    .getByTestId("confirm-delete")
    .getByRole("button", { name: "Yes, delete everything" })
    .click();
  await expect(page.getByTestId("summary")).toHaveCount(0);
}

const file = (name: string, text: string) => ({
  name,
  mimeType: "application/json",
  buffer: Buffer.from(text),
});

test.describe("project file (FR-13)", () => {
  test("export, delete everything, import the file: same data, and it survives a reload", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await importFive(page);
    const flaky = await page.getByTestId("flaky").textContent();
    const tests = await page.getByTestId("tests").textContent();

    const { name, text } = await downloadProjectFile(page);
    expect(name).toMatch(/^flaky-project-\d{4}-\d{2}-\d{2}\.ftd-project\.json$/);
    const json = JSON.parse(text);
    expect(json.format).toBe("ftd-project");
    expect(json.version).toBe(1);
    expect(json.runs).toHaveLength(5);
    expect(text).not.toContain("<testcase");

    await page.goto("/");
    await page.locator('[data-testid="dropzone"][data-ready="true"]').waitFor();
    await deleteAllData(page);

    await page.getByTestId("file-input").setInputFiles(file(name, text));
    await expect(page.getByTestId("runs")).toHaveText("5");
    await expect(page.getByTestId("tests")).toHaveText(tests ?? "");
    await expect(page.getByTestId("flaky")).toHaveText(flaky ?? "");
    await expect(page.getByTestId("saved-data")).toContainText("5 runs kept");
    await expect(page.getByTestId("skipped")).toHaveCount(0);

    await page.reload();
    await expect(page.getByTestId("runs")).toHaveText("5");
    await expect(page.getByTestId("tests")).toHaveText(tests ?? "");
    await expect(page.getByTestId("flaky")).toHaveText(flaky ?? "");
    check();
  });

  test("importing the same file twice says the runs are already saved", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await importFive(page);
    const { name, text } = await downloadProjectFile(page);
    await page.goto("/");
    await page.locator('[data-testid="dropzone"][data-ready="true"]').waitFor();
    await expect(page.getByTestId("runs")).toHaveText("5");

    await page.getByTestId("file-input").setInputFiles(file(name, text));
    await expect(
      page.getByText("These runs are already saved, so nothing was added."),
    ).toBeVisible();
    await expect(page.getByTestId("runs")).toHaveText("5");
    check();
  });

  test("a broken or wrong project file is skipped with a reason", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await open(page);
    const input = page.getByTestId("file-input");
    await input.setInputFiles([
      file("broken.ftd-project.json", "{ not json"),
      file("future.ftd-project.json", JSON.stringify({ format: "ftd-project", version: 2 })),
      file("other.json", '{"hello":"world"}'),
    ]);
    const skipped = page.getByTestId("skipped");
    await expect(skipped).toContainText("3 files skipped");
    await expect(skipped).toContainText("broken.ftd-project.json");
    await expect(skipped).toContainText("Not valid JSON");
    await expect(skipped).toContainText("from a newer app");
    await expect(skipped).toContainText("Not a Flaky Test Detective project file");
    await expect(page.getByTestId("saved-data")).toHaveCount(0);
    check();
  });

  test("a sample can be exported and says sample in its name", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await open(page);
    await page.getByTestId("sample-playwright").click();
    await expect(page.getByTestId("runs")).toHaveText("12", { timeout: 15_000 });
    const { name, text } = await downloadProjectFile(page);
    expect(name).toContain("-sample-");
    expect(JSON.parse(text).project.name).toMatch(/sample/i);
    check();
  });
});
