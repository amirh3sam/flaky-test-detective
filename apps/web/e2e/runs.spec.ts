import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { fixtures, open, watch } from "./helpers";

const noRetries = (n: number) =>
  join(fixtures, "playwright", "template-no-retries", `run${String(n).padStart(2, "0")}.xml`);
const ten = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(noRetries);
const SHA = "abc1234def5678";

async function openRuns(page: Page) {
  await open(page);
  await page.getByTestId("file-input").setInputFiles(ten);
  await expect(page.getByTestId("summary")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("open-report").click();
  await expect(page.getByTestId("flaky-tab")).toBeVisible();
  await page.getByRole("tab", { name: "Runs" }).click();
  await expect(page.getByTestId("runs-tab")).toBeVisible();
}

const rows = (page: Page) => page.getByTestId("runs-table").locator("tbody tr[data-run-id]");
const editButton = (page: Page, index: number) =>
  rows(page)
    .nth(index)
    .getByRole("button", { name: /^Edit run/ });
const editor = (page: Page) => page.getByTestId("run-editor");

/** Open the editor of one row, fill the fields that are given and press Save. */
async function edit(
  page: Page,
  index: number,
  values: { label?: string; commit?: string; branch?: string },
) {
  await editButton(page, index).click();
  await expect(editor(page)).toBeVisible();
  if (values.label !== undefined)
    await editor(page)
      .getByLabel(/^Label/)
      .fill(values.label);
  if (values.commit !== undefined)
    await editor(page)
      .getByLabel(/^Commit/)
      .fill(values.commit);
  if (values.branch !== undefined)
    await editor(page)
      .getByLabel(/^Branch/)
      .fill(values.branch);
  await editor(page).getByRole("button", { name: "Save" }).click();
}

/** Run ids and records straight from IndexedDB. */
const storedRuns = (page: Page) =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("ftd");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const all = <T>(name: string) =>
      new Promise<T[]>((resolve, reject) => {
        const request = db.transaction(name).objectStore(name).getAll();
        request.onsuccess = () => resolve(request.result as T[]);
        request.onerror = () => reject(request.error);
      });
    const runs = await all<{ id: string; label: string; commit?: string; branch?: string }>("runs");
    const runResults = await all<{ runId: string; results: { runId: string }[] }>("runResults");
    db.close();
    return {
      runs: runs.sort((a, b) => a.id.localeCompare(b.id)),
      resultRunIds: [
        ...new Set(runResults.flatMap((record) => record.results.map((r) => r.runId))),
      ].sort(),
    };
  });

const randomRow = (page: Page) =>
  page.getByTestId("flaky-table").locator("tbody tr").filter({ hasText: "random failure" });

test.describe("Runs tab (FR-4)", () => {
  test("lists every run in order with unknown commits and honest counts", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await openRuns(page);
    await expect(page).toHaveURL(/\/project\?tab=runs$/);
    // The tab in the URL survives a reload (the runs come back from saved data).
    await page.reload();
    await expect(page.getByTestId("runs-table")).toBeVisible();
    await expect(page.getByRole("tab", { name: "Runs" })).toHaveAttribute("aria-selected", "true");
    await expect(rows(page)).toHaveCount(10);
    await expect(page.getByTestId("runs-tab")).toContainText("10 runs, oldest first.");
    await expect(page.getByTestId("runs-tab")).toContainText("No run has a commit");

    const headers = await page.getByTestId("runs-table").locator("thead th").allTextContents();
    expect(headers.join("|")).toContain("Started");
    for (const name of ["Commit", "Branch", "Producer", "Tests", "Failed", "Passed on retry"]) {
      await expect(page.getByRole("columnheader", { name })).toBeVisible();
    }
    const first = rows(page).first().locator("td");
    await expect(first.nth(0)).toHaveText("1");
    await expect(rows(page).first().locator("th")).toHaveText("run01");
    await expect(first.nth(1)).toHaveText(/^2026-11-\d\d \d\d:\d\d UTC$/);
    await expect(first.nth(2)).toHaveText("unknown");
    await expect(first.nth(4)).toHaveText("playwright");
    await expect(first.nth(5)).toHaveText("8");
    await expect(first.nth(6)).toHaveText("2");
    await expect(first.nth(7)).toHaveText("0");
    await expect(first.nth(8)).toHaveText("File");
    for (let i = 0; i < 10; i++) {
      await expect(rows(page).nth(i).locator("td").nth(2)).toHaveText("unknown");
    }
    await expect(page.getByTestId("run-line")).toContainText("commit unknown");
    check();
  });

  test("importing the same files again after an edit adds nothing and keeps the edit", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await openRuns(page);
    await edit(page, 0, { label: "Edited label", commit: SHA });
    await expect(rows(page).first().locator("th")).toHaveText("Edited label");
    await page.getByRole("link", { name: "Back to import" }).click();
    await expect(page.getByTestId("runs")).toHaveText("10");
    await page.getByTestId("file-input").setInputFiles(ten);
    await expect(
      page.getByText("These runs are already saved, so nothing was added."),
    ).toBeVisible();
    await expect(page.getByTestId("runs")).toHaveText("10");
    await page.getByTestId("open-report").click();
    await page.getByRole("tab", { name: "Runs" }).click();
    await expect(rows(page)).toHaveCount(10);
    await expect(rows(page).first().locator("th")).toHaveText("Edited label");
    await expect(rows(page).first().locator("td").nth(2)).toHaveText("abc1234");
    check();
  });

  test("fits at 1280 px with no sideways scrolling", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openRuns(page);
    const [client, scroll] = await page
      .getByTestId("runs-table")
      .evaluate((el) => [el.parentElement?.clientWidth ?? 0, el.parentElement?.scrollWidth ?? 0]);
    expect(scroll).toBeLessThanOrEqual(client);
    await editButton(page, 0).click();
    const [client2, scroll2] = await page
      .getByTestId("runs-table")
      .evaluate((el) => [el.parentElement?.clientWidth ?? 0, el.parentElement?.scrollWidth ?? 0]);
    expect(scroll2).toBeLessThanOrEqual(client2);
  });

  test("edits a label and keeps it after a reload, with the run ids unchanged", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await openRuns(page);
    const before = await storedRuns(page);

    await edit(page, 0, { label: "  Nightly build 1  ", branch: "release/1.0" });
    await expect(editor(page)).toHaveCount(0);
    await expect(rows(page).first().locator("th")).toHaveText("Nightly build 1");
    await expect(rows(page).first().locator("td").nth(3)).toHaveText("release/1.0");
    await expect(page.getByTestId("runs-status")).toContainText("Saved run “Nightly build 1”.");
    await expect(page.getByTestId("runs-notice")).toHaveCount(0);
    await expect(editButton(page, 0)).toBeFocused();

    const after = await storedRuns(page);
    expect(after.runs.map((run) => run.id)).toEqual(before.runs.map((run) => run.id));
    expect(after.resultRunIds).toEqual(before.resultRunIds);
    expect(after.runs.find((run) => run.label === "Nightly build 1")?.branch).toBe("release/1.0");

    await page.reload();
    await expect(rows(page)).toHaveCount(10);
    await expect(rows(page).first().locator("th")).toHaveText("Nightly build 1");
    await expect(rows(page).first().locator("td").nth(3)).toHaveText("release/1.0");
    check();
  });

  test("the same commit on two runs makes a flipped test flaky (same commit); clearing reverts", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await openRuns(page);
    await page.getByRole("tab", { name: "Flaky" }).click();
    // The planted test failed in run 1 and passed in run 2, with no commit known.
    await expect(randomRow(page)).toContainText("flipped across runs");
    await expect(randomRow(page)).not.toContainText("same commit");
    await expect(page.getByTestId("run-line")).toContainText("commit unknown");
    const ids = (await storedRuns(page)).runs.map((run) => run.id);

    await page.getByRole("tab", { name: "Runs" }).click();
    await edit(page, 0, { commit: SHA.toUpperCase() });
    await expect(rows(page).first().locator("td").nth(2)).toHaveText("abc1234");
    await expect(page.getByTestId("run-line")).toContainText("commit known for 1 of 10 runs");
    // One commit alone proves nothing.
    await page.getByRole("tab", { name: "Flaky" }).click();
    await expect(randomRow(page)).not.toContainText("same commit");

    await page.getByRole("tab", { name: "Runs" }).click();
    await edit(page, 1, { commit: SHA });
    await expect(page.getByTestId("runs-status")).toContainText(
      "Tests that are “flaky (same commit)”: 2 (was 0).",
    );
    await expect(page.getByTestId("run-line")).toContainText("commit known for 2 of 10 runs");
    await expect(page.getByTestId("run-line")).not.toContainText("never “same commit”");
    await page.getByRole("tab", { name: "Flaky" }).click();
    await expect(randomRow(page)).toContainText("flaky (same commit)");
    await expect(randomRow(page).locator("[data-verdict=flaky-same-commit]")).toBeVisible();

    // The edits are saved; the ids are the same ones.
    await page.reload();
    await page.getByRole("tab", { name: "Flaky" }).click();
    await expect(randomRow(page)).toContainText("flaky (same commit)");
    await expect(page.getByTestId("run-line")).toContainText("commit known for 2 of 10 runs");
    expect((await storedRuns(page)).runs.map((run) => run.id)).toEqual(ids);

    // Clearing the commit goes back to "flipped across runs".
    await page.getByRole("tab", { name: "Runs" }).click();
    await edit(page, 1, { commit: "" });
    await expect(rows(page).nth(1).locator("td").nth(2)).toHaveText("unknown");
    await expect(page.getByTestId("run-line")).toContainText("commit known for 1 of 10 runs");
    await page.getByRole("tab", { name: "Flaky" }).click();
    await expect(randomRow(page)).toContainText("flipped across runs");
    await expect(randomRow(page)).not.toContainText("same commit");
    const stored = await storedRuns(page);
    expect(stored.runs.map((run) => run.id)).toEqual(ids);
    expect(stored.runs.filter((run) => run.commit !== undefined)).toHaveLength(1);
    expect(stored.runs.some((run) => "commit" in run && run.commit === "")).toBe(false);
    check();
  });

  test("a bad commit shows an error, keeps the form open and saves nothing", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await openRuns(page);
    await editButton(page, 2).click();
    const commit = editor(page).getByLabel(/^Commit/);
    await commit.fill("not-a-sha");
    await editor(page)
      .getByLabel(/^Label/)
      .fill("");
    await editor(page).getByRole("button", { name: "Save" }).click();

    // Both fields are named in the status; focus goes to the first bad one.
    await expect(editor(page).getByLabel(/^Label/)).toBeFocused();
    await expect(editor(page).getByLabel(/^Label/)).toHaveAttribute("aria-invalid", "true");
    await expect(commit).toHaveAttribute("aria-invalid", "true");
    await expect(editor(page).getByText("Enter a label.")).toBeVisible();
    await expect(editor(page).getByText("Use 7 to 40 hex digits")).toBeVisible();
    await expect(commit).toHaveAccessibleDescription(/Use 7 to 40 hex digits/);
    await expect(page.getByTestId("runs-status")).toContainText("Not saved.");

    await editor(page)
      .getByLabel(/^Label/)
      .fill("x".repeat(101));
    await editor(page).getByRole("button", { name: "Save" }).click();
    await expect(editor(page).getByText("Use at most 100 characters.")).toBeVisible();

    const stored = await storedRuns(page);
    expect(stored.runs.some((run) => run.commit !== undefined || run.label.startsWith("xxx"))).toBe(
      false,
    );
    await expect(rows(page).nth(2).locator("td").nth(2)).toHaveText("unknown");

    // Fixing it saves; typing clears that field's error first.
    await editor(page)
      .getByLabel(/^Label/)
      .fill("Fixed");
    await expect(editor(page).getByText("Use at most 100 characters.")).toHaveCount(0);
    await commit.fill("1234567");
    await editor(page).getByRole("button", { name: "Save" }).click();
    await expect(editor(page)).toHaveCount(0);
    await expect(rows(page).nth(2).locator("th")).toHaveText("Fixed");
    await expect(rows(page).nth(2).locator("td").nth(2)).toHaveText("1234567");
    check();
  });

  test("works from the keyboard: Esc cancels and the Edit button gets focus back", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await openRuns(page);
    await editButton(page, 3).focus();
    await page.keyboard.press("Enter");
    await expect(editor(page).getByLabel(/^Label/)).toBeFocused();
    await expect(editButton(page, 3)).toHaveAttribute("aria-expanded", "true");

    await page.keyboard.type(" changed");
    await page.keyboard.press("Tab");
    await expect(editor(page).getByLabel(/^Commit/)).toBeFocused();
    await page.keyboard.type(SHA);
    await page.keyboard.press("Escape");
    await expect(editor(page)).toHaveCount(0);
    await expect(editButton(page, 3)).toBeFocused();
    await expect(editButton(page, 3)).toHaveAttribute("aria-expanded", "false");
    await expect(rows(page).nth(3).locator("th")).toHaveText("run04");
    await expect(rows(page).nth(3).locator("td").nth(2)).toHaveText("unknown");

    // Cancel button, then a full keyboard save with Enter in a field.
    await page.keyboard.press("Enter");
    await editor(page).getByRole("button", { name: "Cancel" }).click();
    await expect(editButton(page, 3)).toBeFocused();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await page.keyboard.type(SHA);
    await page.keyboard.press("Enter");
    await expect(editor(page)).toHaveCount(0);
    await expect(rows(page).nth(3).locator("td").nth(2)).toHaveText("abc1234");
    await expect(editButton(page, 3)).toBeFocused();
    check();
  });

  test("a label that moves the run keeps focus on its Edit button", async ({ page }) => {
    await openRuns(page);
    // All ten runs have dates, so order stays by time; the label change must not lose focus.
    await edit(page, 0, { label: "zzz last alphabetically" });
    await expect(rows(page).first().locator("th")).toHaveText("zzz last alphabetically");
    await expect(editButton(page, 0)).toBeFocused();
  });

  test("where saving is blocked, edits apply to this page only and say so", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await page.addInitScript(() => {
      const blocked = () => {
        throw new DOMException("denied", "SecurityError");
      };
      Object.defineProperty(window.indexedDB, "open", { value: blocked });
      Object.defineProperty(window.indexedDB, "databases", { value: blocked });
    });
    await openRuns(page);
    await edit(page, 0, { commit: SHA });
    await expect(page.getByTestId("runs-notice")).toContainText("does not allow saving");
    await expect(page.getByTestId("runs-notice")).toContainText("this page only");
    await expect(page.getByTestId("runs-status")).toContainText("Changed, not saved,");
    await edit(page, 1, { commit: SHA });
    await expect(page.getByTestId("run-line")).toContainText("commit known for 2 of 10 runs");
    await page.getByRole("tab", { name: "Flaky" }).click();
    await expect(randomRow(page)).toContainText("flaky (same commit)");

    await page.reload();
    await expect(page.getByTestId("project-unavailable")).toBeVisible();
    check();
  });
});
