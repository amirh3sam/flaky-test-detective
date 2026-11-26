import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";

const fixtures = join(__dirname, "..", "..", "..", "packages", "core", "fixtures");
const retries = (n: number) =>
  join(fixtures, "playwright", "template-retries", `run${String(n).padStart(2, "0")}.xml`);
const runs = (numbers: number[]) => numbers.map(retries);

/** Fails the test on page errors and on any request that leaves the app's own origin. */
function watch(page: Page, baseURL: string | undefined) {
  const origin = new URL(baseURL ?? "http://localhost").origin;
  const errors: string[] = [];
  const outside: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    if (!r.url().startsWith(origin) && !r.url().startsWith("data:") && !r.url().startsWith("blob:"))
      outside.push(r.url());
  });
  return () => {
    expect(errors).toEqual([]);
    // Report data never leaves the page: every request stayed on the app's own origin.
    expect(outside).toEqual([]);
  };
}

// Wait for hydration: a drop or file pick before React attaches its handlers is lost.
async function open(page: Page) {
  await page.goto("/");
  await page.locator('[data-testid="dropzone"][data-ready="true"]').waitFor();
}

const databases = (page: Page) =>
  page.evaluate(async () => (await indexedDB.databases()).map((db) => db.name));

/** Record counts straight from IndexedDB, or null when there is no `ftd` database. */
const stored = (page: Page) =>
  page.evaluate(async () => {
    if (!(await indexedDB.databases()).some((db) => db.name === "ftd")) return null;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("ftd");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const count = (name: string) =>
      new Promise<number>((resolve, reject) => {
        const request = db.transaction(name).objectStore(name).count();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const counts = {
      projects: await count("projects"),
      runs: await count("runs"),
      tests: await count("tests"),
      results: await count("results"),
    };
    db.close();
    return counts;
  });

test.describe("saved data (FR-13)", () => {
  test("an import is still there after a reload", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await open(page);
    await expect(page.getByTestId("saved-data")).toHaveCount(0);
    await page.getByTestId("file-input").setInputFiles(runs([1, 2, 3, 4, 5]));
    await expect(page.getByTestId("runs")).toHaveText("5");
    await expect(page.getByTestId("flaky")).toHaveText("2");
    await expect(page.getByTestId("saved-data")).toContainText("Saved in this browser.");
    expect(await databases(page)).toContain("ftd");

    await page.reload();
    await expect(page.getByTestId("runs")).toHaveText("5");
    await expect(page.getByTestId("tests")).toHaveText("8");
    await expect(page.getByTestId("flaky")).toHaveText("2");
    await expect(page.getByTestId("top-flaky").getByRole("listitem")).toHaveCount(2);
    await expect(page.getByTestId("saved-data")).toContainText("5 runs kept on this device only");
    await expect(page.getByTestId("status")).toContainText("Loaded saved data: 5 runs.");
    check();
  });

  test("more runs added later join the saved ones, and a repeat adds nothing", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await open(page);
    await page.getByTestId("file-input").setInputFiles(runs([1, 2, 3, 4, 5]));
    await expect(page.getByTestId("runs")).toHaveText("5");

    await page.reload();
    await expect(page.getByTestId("runs")).toHaveText("5");
    await page.getByTestId("file-input").setInputFiles(runs([6, 7, 8]));
    await expect(page.getByTestId("runs")).toHaveText("8");
    await expect(page.getByTestId("status")).toContainText("Analysis finished: 8 runs");
    await expect(page.getByTestId("saved-data")).toContainText("8 runs kept");

    // The same runs again (some saved earlier, some just now): nothing is added twice.
    await page.getByTestId("file-input").setInputFiles(runs([1, 2, 3]));
    await expect(
      page.getByText("These runs are already saved, so nothing was added."),
    ).toBeVisible();
    await expect(page.getByTestId("runs")).toHaveText("8");

    await page.getByTestId("file-input").setInputFiles(runs([7, 8, 9]));
    await expect(page.getByText("2 runs were already saved and skipped.")).toBeVisible();
    await expect(page.getByTestId("runs")).toHaveText("9");

    await page.reload();
    await expect(page.getByTestId("runs")).toHaveText("9");
    check();
  });

  test("the saved summary matches a fresh analysis of the same files", async ({ page }) => {
    await open(page);
    await page.getByTestId("file-input").setInputFiles(runs([1, 2, 3, 4, 5, 6, 7, 8]));
    await expect(page.getByTestId("runs")).toHaveText("8");
    const fresh = await page.getByTestId("summary").textContent();
    await page.reload();
    await expect(page.getByTestId("runs")).toHaveText("8");
    expect(await page.getByTestId("summary").textContent()).toBe(fresh);
  });

  test("Delete all data asks first, then leaves nothing in the browser", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await open(page);
    await page.getByTestId("file-input").setInputFiles(runs([1, 2, 3, 4, 5]));
    await expect(page.getByTestId("runs")).toHaveText("5");

    // The confirm step is inside the page and starts on the safe choice.
    let dialogs = 0;
    page.on("dialog", (dialog) => {
      dialogs += 1;
      void dialog.dismiss();
    });
    await page.getByRole("button", { name: "Delete all data" }).click();
    const confirm = page.getByTestId("confirm-delete");
    await expect(confirm).toContainText("Delete all saved data?");
    await expect(confirm.getByRole("button", { name: "Keep my data" })).toBeFocused();

    await page.keyboard.press("Enter");
    await expect(confirm).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Delete all data" })).toBeFocused();
    await expect(page.getByTestId("runs")).toHaveText("5");
    expect(await databases(page)).toContain("ftd");

    await page.getByRole("button", { name: "Delete all data" }).click();
    await confirm.getByRole("button", { name: "Yes, delete everything" }).click();
    await expect(page.getByTestId("notice")).toHaveText(
      "All saved data was deleted from this browser.",
    );
    await expect(page.getByTestId("notice")).toBeFocused();
    await expect(page.getByTestId("summary")).toHaveCount(0);
    await expect(page.getByTestId("saved-data")).toHaveCount(0);
    await expect(page.getByText("Drop JUnit reports here")).toBeVisible();
    expect(await databases(page)).not.toContain("ftd");

    await page.reload();
    await page.locator('[data-testid="dropzone"][data-ready="true"]').waitFor();
    await expect(page.getByTestId("summary")).toHaveCount(0);
    await expect(page.getByTestId("saved-data")).toHaveCount(0);
    expect(await databases(page)).not.toContain("ftd");

    // It works again from scratch.
    await page.getByTestId("file-input").setInputFiles(runs([1, 2]));
    await expect(page.getByTestId("runs")).toHaveText("2");
    expect(dialogs).toBe(0);
    check();
  });

  test("without IndexedDB the analysis still works and says it is not saved", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await page.addInitScript(() => {
      // What a browser with blocked site data does: opening the database fails.
      const blocked = () => {
        throw new DOMException("denied", "SecurityError");
      };
      Object.defineProperty(window.indexedDB, "open", { value: blocked });
      Object.defineProperty(window.indexedDB, "databases", { value: blocked });
    });
    await open(page);
    await page.getByTestId("file-input").setInputFiles(runs([1, 2, 3, 4, 5]));
    await expect(page.getByTestId("runs")).toHaveText("5");
    await expect(page.getByTestId("flaky")).toHaveText("2");
    await expect(page.getByText("This browser does not allow saving here")).toBeVisible();
    await expect(page.getByTestId("saved-data")).toHaveCount(0);
    check();
  });

  test("a full disk is reported and the analysis stays visible", async ({ page }) => {
    await page.addInitScript(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args) {
        if (this.name === "results") throw new DOMException("full", "QuotaExceededError");
        return put.apply(this, args);
      };
    });
    await open(page);
    await page.getByTestId("file-input").setInputFiles(runs([1, 2, 3]));
    await expect(page.getByTestId("runs")).toHaveText("3");
    await expect(page.getByText("no space left to save these runs")).toBeVisible();
    await expect(page.getByTestId("saved-data")).toHaveCount(0);

    // The failed save is rolled back as a whole, although projects, runs and tests were already
    // queued when a result write threw at once: nothing is half-saved.
    const counts = await stored(page);
    expect(counts === null || Object.values(counts).every((n) => n === 0)).toBe(true);
    await page.reload();
    await page.locator('[data-testid="dropzone"][data-ready="true"]').waitFor();
    await expect(page.getByTestId("summary")).toHaveCount(0);
    await expect(page.getByTestId("saved-data")).toHaveCount(0);
    await expect(page.getByTestId("damaged-data")).toHaveCount(0);
    await expect(page.getByText("Drop JUnit reports here")).toBeVisible();
    const after = await stored(page);
    expect(after === null || Object.values(after).every((n) => n === 0)).toBe(true);
  });

  test("damaged saved data is reported with a Delete all data button that works", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await open(page);
    await page.getByTestId("file-input").setInputFiles(runs([1, 2, 3]));
    await expect(page.getByTestId("runs")).toHaveText("3");

    // Corrupt one run record behind the app's back: no label (the schema requires one).
    await page.evaluate(
      () =>
        new Promise<void>((resolve, reject) => {
          const open = indexedDB.open("ftd");
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result;
            const tx = db.transaction("runs", "readwrite");
            tx.objectStore("runs").put({ id: "bad", projectId: "default", label: "" });
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onerror = () => reject(tx.error);
          };
        }),
    );

    await page.reload();
    await page.locator('[data-testid="dropzone"][data-ready="true"]').waitFor();
    const panel = page.getByTestId("damaged-data");
    await expect(panel).toContainText("Saved data looks damaged");
    await expect(page.getByTestId("summary")).toHaveCount(0);

    await panel.getByRole("button", { name: "Delete all data" }).click();
    await page.getByRole("button", { name: "Yes, delete everything" }).click();
    await expect(page.getByTestId("notice")).toHaveText(
      "All saved data was deleted from this browser.",
    );
    await expect(page.getByTestId("damaged-data")).toHaveCount(0);
    expect(await stored(page)).toBeNull();

    await page.reload();
    await page.locator('[data-testid="dropzone"][data-ready="true"]').waitFor();
    await expect(page.getByTestId("damaged-data")).toHaveCount(0);
    expect(await stored(page)).toBeNull();
    check();
  });

  test("only parsed records are stored: 5 runs, 8 tests, 40 results", async ({
    page,
  }) => {
    await open(page);
    await page.getByTestId("file-input").setInputFiles(runs([1, 2, 3, 4, 5]));
    await expect(page.getByTestId("runs")).toHaveText("5");
    const counts = await stored(page);
    expect(counts).toEqual({ projects: 1, runs: 5, tests: 8, results: 40 });
  });
});
