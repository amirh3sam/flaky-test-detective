import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import { fixtures, open, watch } from "./helpers";

const set = join(fixtures, "playwright-json", "template-retries");
const json = (n: number) => join(set, `run${String(n).padStart(2, "0")}.json`);
const run11Xml = join(set, "run11.junit.xml.txt");

/** A folder like `ci/run01/results.json`, the way a CI download of Playwright's JSON report looks. */
function jsonFolder(runs: number[], extra: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), "ftd-json-"));
  for (const n of runs) {
    const dir = join(root, "ci", `run${String(n).padStart(2, "0")}`);
    mkdirSync(dir, { recursive: true });
    cpSync(json(n), join(dir, "results.json"));
  }
  for (const [path, text] of Object.entries(extra)) {
    mkdirSync(join(root, "ci", path, ".."), { recursive: true });
    writeFileSync(join(root, "ci", path), text);
  }
  return join(root, "ci");
}

test.describe("Playwright JSON reports", () => {
  test("a folder of ten JSON runs shows the planted flaky tests and what the retries did", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await open(page);
    await page.getByTestId("folder-input").setInputFiles(
      // a package.json next to the reports is not ours and is left out with a count
      jsonFolder([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], { "notes/package.json": '{"name":"x"}' }),
    );
    await expect(page.getByTestId("runs")).toHaveText("10");
    await expect(page.getByTestId("tests")).toHaveText("8");
    await expect(page.getByTestId("flaky")).toHaveText("2");
    await expect(page.getByTestId("skipped")).toHaveCount(0);
    await expect(page.getByText("1 other file was ignored")).toBeVisible();
    const rows = page.getByTestId("top-flaky").getByRole("listitem");
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText("flaky (passed on retry)");

    await page.getByTestId("open-report").click();
    const table = page.getByTestId("flaky-table");
    await expect(table).toContainText("random failure ~30% of attempts");
    await expect(table).toContainText("race against a tight timeout");
    check();
  });

  test("a zip of JSON runs (an artifact download) shows the planted flaky tests", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    const entries: Record<string, Uint8Array> = {
      "notes/package.json": strToU8('{"name":"x"}'),
    };
    for (let n = 1; n <= 10; n++) {
      entries[`run${String(n).padStart(2, "0")}/results.json`] = readFileSync(json(n));
    }
    await open(page);
    await page.getByTestId("file-input").setInputFiles({
      name: "artifact.zip",
      mimeType: "application/zip",
      buffer: Buffer.from(zipSync(entries)),
    });
    await expect(page.getByTestId("runs")).toHaveText("10");
    await expect(page.getByTestId("tests")).toHaveText("8");
    await expect(page.getByTestId("flaky")).toHaveText("2");
    await expect(page.getByTestId("skipped")).toHaveCount(0);
    await expect(page.getByText("1 other file was ignored")).toBeVisible();
    check();
  });

  test("JSON and JUnit of the same run are one run with one result per test", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    const root = mkdtempSync(join(tmpdir(), "ftd-mixed-"));
    const dir = join(root, "ci", "run01");
    mkdirSync(dir, { recursive: true });
    cpSync(json(11), join(dir, "results.json"));
    cpSync(run11Xml, join(dir, "junit.xml"));
    await open(page);
    await page.getByTestId("folder-input").setInputFiles(join(root, "ci"));
    await expect(page.getByTestId("runs")).toHaveText("1");
    await expect(page.getByTestId("tests")).toHaveText("8");
    await expect(page.getByTestId("skipped")).toHaveCount(0);
    check();
  });

  test("a broken or foreign JSON report is listed with its reason, the good one still counts", async ({
    page,
  }) => {
    await open(page);
    await page.getByTestId("file-input").setInputFiles([
      { name: "results.json", mimeType: "application/json", buffer: readFileSync(json(2)) },
      { name: "broken.json", mimeType: "application/json", buffer: Buffer.from('{"config": {') },
      {
        name: "wrong.json",
        mimeType: "application/json",
        buffer: Buffer.from('{"config": {}, "suites": 5}'),
      },
    ]);
    await expect(page.getByTestId("runs")).toHaveText("1");
    const skipped = page.getByTestId("skipped");
    await expect(skipped).toContainText("broken.json");
    await expect(skipped).toContainText("Not valid JSON");
    await expect(skipped).toContainText("wrong.json");
    await expect(skipped).toContainText("Not a Playwright JSON report");
  });
});
