import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { open, retries, watch } from "./helpers";

const cli = join(__dirname, "..", "..", "..", "packages", "cli", "dist", "index.js");
const json = (name: string, text: string) => ({
  name,
  mimeType: "application/json",
  buffer: Buffer.from(text),
});

async function openRuns(page: Page) {
  await page.getByTestId("open-report").click();
  await page.getByRole("tab", { name: "Runs" }).click();
  await expect(page.getByTestId("runs-tab")).toBeVisible();
}

test.describe("CLI bundle import (FR-12)", () => {
  test("a bundle from the real CLI imports as N runs", async ({ page, baseURL }) => {
    const dir = mkdtempSync(join(tmpdir(), "ftd-e2e-"));
    try {
      for (const n of [1, 2, 3, 4]) {
        mkdirSync(join(dir, "reports", `run0${n}`), { recursive: true });
        cpSync(retries(n), join(dir, "reports", `run0${n}`, "r.xml"));
      }
      const made = spawnSync(process.execPath, [cli, "collect", "reports/**/*.xml"], { cwd: dir });
      expect(made.status).toBe(0);
      expect(made.stderr.toString()).toContain("Wrote bundle.ftd.json: 4 runs");
      const text = readFileSync(join(dir, "bundle.ftd.json"), "utf8");
      expect(text).not.toContain(dir.replaceAll("\\", "\\\\"));

      const check = watch(page, baseURL);
      await open(page);
      await page.getByTestId("file-input").setInputFiles(json("bundle.ftd.json", text));
      await expect(page.getByTestId("runs")).toHaveText("4");
      await expect(page.getByTestId("skipped")).toHaveCount(0);
      await expect(page.getByTestId("saved-data")).toContainText("4 runs kept");
      check();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("bundle metadata shows in the Runs tab", async ({ page, baseURL }) => {
    const xml = readFileSync(retries(1), "utf8");
    const bundle = {
      format: "ftd-bundle",
      version: 1,
      runs: [
        {
          meta: { label: "#41", commit: "abc1234def5678", branch: "main" },
          files: [{ name: "a.xml", content: xml }],
        },
        {
          meta: { label: "#42", commit: "abc1234def5678", branch: "main" },
          files: [{ name: "b.xml", content: xml }],
        },
        {
          meta: { label: "#43", commit: "0123456789abcdef" },
          files: [{ name: "c.xml", content: xml }],
        },
      ],
    };
    const check = watch(page, baseURL);
    await open(page);
    await page.getByTestId("file-input").setInputFiles(json("ci.ftd.json", JSON.stringify(bundle)));
    await expect(page.getByTestId("runs")).toHaveText("3");
    await openRuns(page);
    const commits = page.getByTestId("runs-table").locator("[data-commit]");
    await expect(commits).toHaveCount(3);
    await expect(page.locator('[data-commit="abc1234def5678"]')).toHaveCount(2);
    await expect(page.getByTestId("runs-table")).toContainText("#42");
    check();
  });

  test("malformed and foreign files are skipped with a reason", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await open(page);
    await page
      .getByTestId("file-input")
      .setInputFiles([
        json("broken.ftd.json", '{"format":"ftd-bundle","version":1,"runs":[{"meta":{}}]}'),
        json("future.ftd.json", '{"format":"ftd-bundle","version":9,"runs":[]}'),
        json("foreign.json", '{"hello":"world"}'),
        { name: "run01.xml", mimeType: "text/xml", buffer: readFileSync(retries(1)) },
      ]);
    await expect(page.getByTestId("runs")).toHaveText("1");
    const skipped = page.getByTestId("skipped");
    await expect(skipped).toContainText("3 files skipped");
    await expect(skipped).toContainText("The bundle is damaged or incomplete");
    await expect(skipped).toContainText("from a newer tool");
    await expect(skipped).toContainText("Not a Flaky Test Detective project file");
    check();
  });
});
