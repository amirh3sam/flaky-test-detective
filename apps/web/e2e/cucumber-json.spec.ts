import { cpSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { fixtures, open, watch } from "./helpers";

const set = join(fixtures, "cucumber-json", "cucumber-java-framework");
const run05 = join(set, "run05-39758065455.json");
const run20 = join(set, "run20-42948283504.json");
const run21 = join(set, "run21-42948283504.json");

/** A folder like `ci/run01/cucumber.json`, the way a CI download of Cucumber's JSON report looks. */
function jsonFolder(files: string[]): string {
  const root = mkdtempSync(join(tmpdir(), "ftd-cucumber-"));
  files.forEach((file, i) => {
    const dir = join(root, "ci", `run${String(i + 1).padStart(2, "0")}`);
    mkdirSync(dir, { recursive: true });
    cpSync(file, join(dir, "cucumber.json"));
  });
  return join(root, "ci");
}

test.describe("Cucumber JSON reports", () => {
  test("a folder of three runs shows the 8 scenarios and the flips between runs", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await open(page);
    await page.getByTestId("folder-input").setInputFiles(jsonFolder([run05, run20, run21]));
    await expect(page.getByTestId("runs")).toHaveText("3");
    await expect(page.getByTestId("tests")).toHaveText("8");
    await expect(page.getByTestId("skipped")).toHaveCount(0);
    // run05 failed one scenario, run20 seven, run21 none: seven of them failed once and passed around it
    await expect(page.getByTestId("flaky")).toHaveText("7");
    await page.getByTestId("open-report").click();
    const table = page.getByTestId("flaky-table");
    await expect(table).toContainText("Search users by username and status");
    await expect(table).toContainText("Login is rejected when <reason> - #1.2");
    check();
  });

  test("single files dropped together are read; a broken one is listed with its reason", async ({
    page,
  }) => {
    await open(page);
    await page.getByTestId("file-input").setInputFiles([
      { name: "cucumber.json", mimeType: "application/json", buffer: readFileSync(run05) },
      {
        name: "wrong.json",
        mimeType: "application/json",
        buffer: Buffer.from('[{"elements":[{"keyword":"Scenario","steps":"nope"}]}]'),
      },
    ]);
    await expect(page.getByTestId("runs")).toHaveText("1");
    await expect(page.getByTestId("tests")).toHaveText("8");
    const skipped = page.getByTestId("skipped");
    await expect(skipped).toContainText("wrong.json");
    await expect(skipped).toContainText("Not a Cucumber JSON report");
  });
});
