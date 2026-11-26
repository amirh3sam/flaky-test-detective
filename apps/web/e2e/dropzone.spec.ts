import { cpSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { strToU8, zipSync } from "fflate";

const fixtures = join(__dirname, "..", "..", "..", "packages", "core", "fixtures");
const retries = (n: number) =>
  join(fixtures, "playwright", "template-retries", `run${String(n).padStart(2, "0")}.xml`);
const five = [1, 2, 3, 4, 5];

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

/** A folder like `ci/run01/report.xml`, as a CI download would give. */
// Wait for hydration: a drop or file pick before React attaches its handlers is lost.
async function open(page: Page) {
  await page.goto("/");
  await page.locator('[data-testid="dropzone"][data-ready="true"]').waitFor();
}

function runFolder(): string {
  const root = mkdtempSync(join(tmpdir(), "ftd-"));
  for (const n of five) {
    const dir = join(root, "ci", `run0${n}`);
    mkdirSync(dir, { recursive: true });
    cpSync(retries(n), join(dir, "report.xml"));
  }
  return join(root, "ci");
}

function runZip(name = "ci-runs.zip") {
  const entries = Object.fromEntries(
    five.map((n) => [`run0${n}/report.xml`, new Uint8Array(readFileSync(retries(n)))]),
  );
  return { name, mimeType: "application/zip", buffer: Buffer.from(zipSync(entries)) };
}

test.describe("dropzone", () => {
  test("empty state explains what to drop and is keyboard reachable", async ({ page }) => {
    await open(page);
    await expect(
      page.getByRole("heading", { level: 1, name: "Flaky Test Detective" }),
    ).toBeVisible();
    await expect(page.getByText("Files stay in your browser. Nothing is uploaded.")).toBeVisible();
    await expect(page.getByText("Drop JUnit reports here")).toBeVisible();
    await expect(page.getByRole("region", { name: "Import reports" })).toBeVisible();
    await expect(page.getByRole("status")).toBeAttached();

    // The first two tab stops are the two buttons, in reading order, with a visible focus ring.
    await page.keyboard.press("Tab");
    const files = page.getByRole("button", { name: "Choose files" });
    await expect(files).toBeFocused();
    expect(await files.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe("none");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Choose folder" })).toBeFocused();
  });

  test("Enter on Choose files opens the file picker", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "Choose files" }).focus();
    const chooser = page.waitForEvent("filechooser");
    await page.keyboard.press("Enter");
    expect((await chooser).isMultiple()).toBe(true);
  });

  test("a folder of runs: progress, worker, then flaky-retry tests", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    // Records every progress bar that ever appears (the real bar can vanish within a frame).
    await page.addInitScript(() => {
      const seen: string[] = [];
      (window as unknown as { __bars: string[] }).__bars = seen;
      new MutationObserver(() => {
        for (const bar of document.querySelectorAll('[role="progressbar"]')) {
          const label = `${bar.getAttribute("aria-label")}|${bar.getAttribute("aria-valuetext")}`;
          if (seen.at(-1) !== label) seen.push(label);
        }
      }).observe(document, { subtree: true, childList: true, attributes: true });
    });
    await open(page);
    const workerStarted = page.waitForEvent("worker");
    await page.getByTestId("folder-input").setInputFiles(runFolder());

    // The analysis really runs in a dedicated Web Worker, not on the page thread.
    const worker = await workerStarted;
    expect(await worker.evaluate(() => self.constructor.name)).toBe("DedicatedWorkerGlobalScope");

    await expect(page.getByTestId("runs")).toHaveText("5");
    await expect(page.getByTestId("tests")).toHaveText("8");
    await expect(page.getByTestId("flaky")).toHaveText("2");
    const rows = page.getByTestId("top-flaky").getByRole("listitem");
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText("flaky (passed on retry)");
    await expect(rows.first()).toContainText("/100");
    await expect(page.getByTestId("skipped")).toHaveCount(0);
    await expect(page.getByTestId("status")).toContainText("Analysis finished: 5 runs, 8 tests");

    const bars = await page.evaluate(() => (window as unknown as { __bars: string[] }).__bars);
    expect(bars.some((b) => b.startsWith("Analyzing reports|"))).toBe(true);
    check();
  });

  test("a .zip of runs gives the same result", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await open(page);
    await page.getByTestId("file-input").setInputFiles(runZip());
    await expect(page.getByTestId("runs")).toHaveText("5");
    await expect(page.getByTestId("flaky")).toHaveText("2");
    await expect(page.getByTestId("skipped")).toHaveCount(0);
    check();
  });

  test("two zips with the same run folders stay separate runs", async ({ page }) => {
    await open(page);
    await page.getByTestId("file-input").setInputFiles([runZip("a.zip"), runZip("b.zip")]);
    await expect(page.getByTestId("runs")).toHaveText("10");
  });

  test("an unsafe or nested zip entry is listed, the safe ones still load", async ({ page }) => {
    const xml = new Uint8Array(readFileSync(retries(1)));
    const zip = zipSync({
      "../evil.xml": xml,
      "C:\\evil.xml": xml,
      "inner.zip": strToU8("PK"),
      "run01/ok.xml": xml,
      "notes.txt": strToU8("ignored"),
    });
    await open(page);
    await page
      .getByTestId("file-input")
      .setInputFiles({ name: "mixed.zip", mimeType: "application/zip", buffer: Buffer.from(zip) });
    await expect(page.getByTestId("runs")).toHaveText("1");
    const skipped = page.getByTestId("skipped");
    await expect(skipped.getByRole("heading", { name: "3 files skipped" })).toBeVisible();
    await expect(skipped).toContainText("mixed.zip/../evil.xml");
    await expect(skipped).toContainText("unsafe path (contains ..)");
    await expect(skipped).toContainText("unsafe path (drive letter)");
    await expect(skipped).toContainText("nested zip files are not opened");
    await expect(page.getByText("1 other file was ignored")).toBeVisible();
  });

  test("a broken and an empty file are listed with reasons, the rest load", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await open(page);
    await page.getByTestId("file-input").setInputFiles([
      ...five.map((n) => ({
        name: `run0${n}.xml`,
        mimeType: "text/xml",
        buffer: readFileSync(retries(n)),
      })),
      {
        name: "broken.xml",
        mimeType: "text/xml",
        buffer: Buffer.from("<testsuite><a></testsuite>"),
      },
      { name: "empty.xml", mimeType: "text/xml", buffer: Buffer.from("") },
    ]);
    await expect(page.getByTestId("runs")).toHaveText("5");
    await expect(page.getByTestId("flaky")).toHaveText("2");
    const skipped = page.getByTestId("skipped");
    await expect(skipped.getByRole("heading", { name: "2 files skipped" })).toBeVisible();
    await expect(skipped).toContainText("broken.xml");
    await expect(skipped).toContainText("Not valid XML");
    await expect(skipped).toContainText("empty.xml");
    await expect(skipped).toContainText("The file is empty");
    check();
  });

  test("a long error list is collapsed and file names stay text", async ({ page }) => {
    await open(page);
    const evil = '<img src=x onerror="window.__pwned=1">.xml';
    await page.getByTestId("file-input").setInputFiles([
      { name: evil, mimeType: "text/xml", buffer: Buffer.from("nope") },
      ...[1, 2, 3, 4, 5].map((n) => ({
        name: `bad${n}.xml`,
        mimeType: "text/xml",
        buffer: Buffer.from("nope"),
      })),
    ]);
    const skipped = page.getByTestId("skipped");
    await expect(skipped.getByRole("heading", { name: "6 files skipped" })).toBeVisible();
    await expect(page.getByText("No reports could be read")).toBeVisible();
    await expect(skipped.getByRole("listitem")).toHaveCount(0);
    await skipped.getByText("Show the list").click();
    await expect(skipped.getByRole("listitem")).toHaveCount(6);
    await expect(skipped).toContainText("<img src=x onerror=");
    expect(await page.locator("main img").count()).toBe(0);
    expect(await page.evaluate(() => "__pwned" in window)).toBe(false);
  });

  test("dropping files on the zone works like choosing them", async ({ page }) => {
    await open(page);
    const files = five.map((n) => ({
      name: `run0${n}.xml`,
      text: readFileSync(retries(n), "utf8"),
    }));
    await page.evaluate((list) => {
      const data = new DataTransfer();
      for (const f of list) data.items.add(new File([f.text], f.name, { type: "text/xml" }));
      const zone = document.querySelector('[data-testid="dropzone"]') as HTMLElement;
      zone.dispatchEvent(new DragEvent("dragenter", { dataTransfer: data, bubbles: true }));
      zone.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true }));
    }, files);
    await expect(page.getByTestId("runs")).toHaveText("5");
    await expect(page.getByTestId("flaky")).toHaveText("2");
  });

  test("a zip with nothing to read says so", async ({ page }) => {
    await open(page);
    await page.getByTestId("file-input").setInputFiles({
      name: "nothing.zip",
      mimeType: "application/zip",
      buffer: Buffer.from(zipSync({ "a.txt": strToU8("x") })),
    });
    await expect(page.getByTestId("runs")).toHaveCount(0);
    await expect(page.getByText("No reports could be read")).toBeVisible();
    await expect(page.getByText("1 other file was ignored")).toBeVisible();
  });

  test("Cancel during work returns to idle with a notice, and a later import is clean", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const Real = window.Worker;
      let created = 0;
      // The first worker never answers, so the analysis stays in progress until cancelled.
      window.Worker = new Proxy(Real, {
        construct(target, args, newTarget) {
          if (created++ > 0) return Reflect.construct(target, args, newTarget);
          return Object.assign(new EventTarget(), { postMessage() {}, terminate() {} });
        },
      });
    });
    await open(page);
    await page.getByTestId("file-input").setInputFiles(retries(1));
    await expect(page.getByRole("progressbar")).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.locator("p.text-warn")).toHaveText("Cancelled. Nothing was kept.");
    await expect(page.getByRole("progressbar")).toHaveCount(0);
    await expect(page.getByTestId("error")).toHaveCount(0);
    await expect(page.getByTestId("summary")).toHaveCount(0);

    // Nothing from the cancelled job shows up later, and a new import works.
    await page.getByTestId("file-input").setInputFiles([retries(1), retries(2)]);
    await expect(page.getByTestId("runs")).toHaveText("2");
    await expect(page.locator("p.text-warn")).toHaveCount(0);
    await expect(page.getByTestId("error")).toHaveCount(0);
  });

  test("a worker crash shows a clear message and Try again recovers", async ({ page }) => {
    await page.addInitScript(() => {
      const Real = window.Worker;
      let created = 0;
      // The first worker dies on load; later ones are real.
      window.Worker = new Proxy(Real, {
        construct(target, args, newTarget) {
          if (created++ > 0) return Reflect.construct(target, args, newTarget);
          const dead = Object.assign(new EventTarget(), { postMessage() {}, terminate() {} });
          setTimeout(() => {
            const event = new Event("error");
            Object.assign(event, { message: "boom" });
            dead.dispatchEvent(event);
          });
          return dead;
        },
      });
    });
    await open(page);
    await page.getByTestId("file-input").setInputFiles(retries(1));
    const alert = page.getByTestId("error");
    await expect(alert).toContainText("The analysis stopped");
    await expect(alert).toContainText("The analysis worker failed: boom");
    await alert.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByTestId("runs")).toHaveText("1");
    await expect(page.getByTestId("error")).toHaveCount(0);
  });
});
