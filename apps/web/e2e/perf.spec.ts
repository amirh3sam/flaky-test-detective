import { expect, type Page, test } from "@playwright/test";
import { perfReports } from "../../../packages/core/test/perf-data";
import { open, watch } from "./helpers";

// NFR: 30 runs x 2,000 tests (60k results) in under 5 s, and the main thread never blocked over 100 ms.
// Runs alone (the "perf" project, a separate step of test:e2e). The data is generated here, not committed.
// Timings come from the page itself (performance.now), so Playwright's own round trips are not counted.

// Shared CI runners are slower than a laptop, so the limits double there (the NFR says "mid-range laptop").
const slack = process.env.CI ? 2 : 1;
/** NFR: parse and analyze 60k results. Measured from the file pick to the worker's answer. */
const ANALYZE_BUDGET_MS = 5000 * slack;
/** NFR: the main thread is never blocked longer than this while importing. */
const LONG_TASK_BUDGET_MS = 100 * slack;
/** NFR: the summary is on screen this long after the file pick. The save to IndexedDB goes on in the background. */
const SUMMARY_BUDGET_MS = 5000 * slack;
/** Regression ceiling for the file pick to "Saved" (about 3.3 s here, 0.3 s after the summary: 30 run records, storage v2). */
const SAVE_CEILING_MS = 6_000 * slack;
/** Regression guard for one interaction on the 2,000-test report (measured worst case: about 120 ms). */
const INTERACTION_CEILING_MS = 300 * slack;

interface Chromium {
  memory?: { usedJSHeapSize: number };
}

/** Records every main-thread long task (over 50 ms) and when a file pick and the summary happened. */
async function instrument(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as {
      __long: { start: number; ms: number }[];
      __t0?: number;
      __tSummary?: number;
    };
    w.__long = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        w.__long.push({ start: entry.startTime, ms: entry.duration });
      }
    }).observe({ type: "longtask", buffered: true });
    document.addEventListener(
      "change",
      (event) => {
        if ((event.target as HTMLElement | null)?.dataset?.testid === "file-input") {
          w.__t0 = performance.now();
        }
      },
      true,
    );
    new MutationObserver(() => {
      if (w.__t0 !== undefined && w.__tSummary === undefined) {
        if (document.querySelector('[data-testid="summary"]')) w.__tSummary = performance.now();
      }
    }).observe(document, { childList: true, subtree: true });
  });
}

const now = (page: Page) => page.evaluate(() => performance.now());

/** Long tasks that started after `since` (a performance.now() value). */
async function longTasks(page: Page, since: number) {
  return page.evaluate((from) => {
    const list = (window as unknown as { __long: { start: number; ms: number }[] }).__long.filter(
      (task) => task.start >= from,
    );
    return { count: list.length, max: Math.round(Math.max(0, ...list.map((t) => t.ms))) };
  }, since);
}

/** Every long task since `since`, as "offset+ms" (offset from `since`), for the log. */
const longTaskList = (page: Page, since: number) =>
  page.evaluate(
    (from) =>
      (window as unknown as { __long: { start: number; ms: number }[] }).__long
        .filter((task) => task.start >= from)
        .map((task) => `${Math.round(task.start - from)}+${Math.round(task.ms)}`)
        .join(" "),
    since,
  );

const heapMb = (page: Page) =>
  page.evaluate(() => {
    const memory = (performance as unknown as Chromium).memory;
    return memory ? Math.round((memory.usedJSHeapSize / 1048576) * 10) / 10 : -1;
  });

test.describe("performance (NFR): 30 runs x 2,000 tests", () => {
  test.setTimeout(240_000);

  test("analysis under 5 s and no long task over 100 ms while importing; then the report stays responsive", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    const report: Record<string, string> = {};
    const note = (key: string, value: string) => {
      report[key] = value;
      test.info().annotations.push({ type: key, description: value });
    };

    await instrument(page);
    await open(page);
    const files = perfReports().map((file) => ({
      name: file.name,
      mimeType: "text/xml",
      buffer: Buffer.from(file.xml),
    }));
    const megabytes = files.reduce((sum, file) => sum + file.buffer.length, 0) / 1048576;
    note("input", `${files.length} files, ${megabytes.toFixed(1)} MB XML, 60,000 results`);

    // --- Import: from the file pick to the summary on screen (analysis included); the save to IndexedDB follows in the background. ---
    await page.getByTestId("file-input").setInputFiles(files);
    await expect(page.getByTestId("summary")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("status")).toContainText("30 runs, 2000 tests");
    // The save runs after the summary is shown: wait for it, so everything below sees saved data.
    await expect(page.getByTestId("saved-data")).toContainText("Saved in this browser.", {
      timeout: 60_000,
    });
    await expect(page.getByTestId("saving")).toHaveCount(0);
    const importTimes = await page.evaluate(() => {
      const w = window as unknown as { __t0: number; __tSummary: number };
      const at = (name: string) =>
        Math.round(performance.getEntriesByName(name)[0]?.startTime ?? 0);
      const t0 = w.__t0;
      return {
        t0,
        total: Math.round(w.__tSummary - t0),
        read: at("ftd:read") - Math.round(t0),
        analyzed: at("ftd:analyzed") - at("ftd:read"),
        // From the file pick to the end of the background save.
        saveDone: at("ftd:saved") - Math.round(t0),
      };
    });
    const importLong = await longTasks(page, importTimes.t0);
    console.log(
      await page.evaluate(() => {
        const w = window as unknown as { __long: { start: number; ms: number }[]; __t0: number };
        const marks = performance
          .getEntriesByType("mark")
          .map((m) => `${m.name}@${Math.round(m.startTime - w.__t0)}`);
        const tasks = w.__long.map((t) => `${Math.round(t.start - w.__t0)}+${Math.round(t.ms)}`);
        return `[perf] marks ${marks.join(" ")}
[perf] long tasks (offset+ms) ${tasks.join(" ")}`;
      }),
    );
    note("import: file pick to summary", `${importTimes.total} ms`);
    note("import: file pick to saved (background save done)", `${importTimes.saveDone} ms`);
    note(
      "import: phases (ms)",
      `read ${importTimes.read}, analyze in worker ${importTimes.analyzed}`,
    );
    note(
      "import + background save: long tasks",
      `${importLong.count} over 50 ms, longest ${importLong.max} ms`,
    );
    note("heap after import (main thread)", `${await heapMb(page)} MB`);

    // --- Interactions. Actions run inside the page and waits poll once per frame, so what is measured is
    // the app's own work, not Playwright's element scans of a 2,000-row page. ---
    const interactions: Record<string, { count: number; max: number }> = {};
    const step = async (name: string, action: () => Promise<void>) => {
      const since = await now(page);
      await action();
      // One frame later, so work scheduled by the action has run too.
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(null))));
      interactions[name] = await longTasks(page, since);
    };
    const click = (selector: string) =>
      page.evaluate((css) => (document.querySelector(css) as HTMLElement).click(), selector);
    // The table's "Showing 1 to 50 of 2,000 tests." line, waited on until it contains `text` (or not).
    const statusHas = (text: string, present = true) =>
      page.waitForFunction(
        ([wanted, want]) =>
          (document.querySelector('[data-testid="table-status"]')?.textContent ?? "").includes(
            wanted as string,
          ) === want,
        [text, present],
        { polling: "raf", timeout: 60_000 },
      );
    const until = (condition: () => boolean) =>
      page.waitForFunction(condition, undefined, { polling: "raf", timeout: 60_000 });

    await step("open report (Flaky tab)", async () => {
      await click('[data-testid="open-report"]');
      await statusHas(" of ");
    });
    await step("show all verdicts (2,000 tests)", async () => {
      await page.evaluate(() => {
        for (const box of document.querySelectorAll<HTMLInputElement>(
          '[data-testid="flaky-tab"] input[type="checkbox"]',
        )) {
          if (!box.checked) box.click();
        }
      });
      await statusHas("of 2,000 tests");
    });
    await step("sort by name", async () => {
      await click('[data-testid="sort-name"]');
      await until(
        () =>
          document
            .querySelector('[data-testid="sort-name"]')
            ?.closest("th")
            ?.getAttribute("aria-sort") !== "none",
      );
    });
    await step("250 rows per page", async () => {
      await page.evaluate(() => {
        const select = [...document.querySelectorAll("select")].find((el) =>
          [...el.options].some((o) => o.value === "250"),
        ) as HTMLSelectElement;
        const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
        set?.call(select, "250");
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await until(
        () => document.querySelectorAll('[data-testid="flaky-table"] tbody tr').length === 250,
      );
    });
    await step("type in search (8 keys)", async () => {
      await page.getByLabel("Search tests").focus();
      await page.keyboard.type("payments");
      await statusHas("of 2,000 tests", false);
    });
    await step("clear search", async () => {
      await page.keyboard.press("Control+A");
      await page.keyboard.press("Backspace");
      await statusHas("of 2,000 tests");
    });
    for (const [name, id] of [
      ["Clusters tab", "clusters"],
      ["Slow & variable tab", "slow"],
      ["Runs tab", "runs"],
      ["back to Flaky tab", "flaky"],
    ] as const) {
      await step(name, async () => {
        await click(`#tab-${id}`);
        await page.waitForFunction(
          (tabId) =>
            document.getElementById(`tab-${tabId}`)?.getAttribute("aria-selected") === "true",
          id,
          { polling: "raf" },
        );
      });
    }
    await step("open a test (detail with 30-run timeline)", async () => {
      await click('[data-testid="flaky-table"] a[data-test-link]');
      await until(() => location.search.includes("test="));
    });
    for (const [name, value] of Object.entries(interactions)) {
      note(`interaction: ${name}`, `${value.count} long tasks, longest ${value.max} ms`);
    }
    note("heap after interactions (main thread)", `${await heapMb(page)} MB`);

    // --- Reload: saved data read back and the report rebuilt from IndexedDB alone. ---
    const rawRead = await page.evaluate(
      () =>
        new Promise<{ ms: number; results: number }>((resolve, reject) => {
          const started = performance.now();
          const request = indexedDB.open("ftd");
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const db = request.result;
            const get = db.transaction("runResults", "readonly").objectStore("runResults").getAll();
            get.onsuccess = () =>
              resolve({
                ms: Math.round(performance.now() - started),
                results: (get.result as { results: unknown[] }[]).reduce(
                  (sum, record) => sum + record.results.length,
                  0,
                ),
              });
            get.onerror = () => reject(get.error);
          };
        }),
    );
    expect(rawRead.results).toBe(60_000);
    note("IndexedDB: raw getAll of the 30 run records (60,000 results)", `${rawRead.ms} ms`);

    const reloadStarted = Date.now();
    await page.goto("/project");
    await expect(page.getByTestId("flaky-tab")).toBeVisible({ timeout: 60_000 });
    // Everything written in slices came back: all 30 runs, and the 60,000 results counted above.
    await expect(page.getByTestId("run-line")).toContainText("30 runs");
    note(
      "reload /project from IndexedDB to table visible (wall clock)",
      `${Date.now() - reloadStarted} ms`,
    );
    const reloadLong = await longTasks(page, 0);
    note("reload: long tasks", `${reloadLong.count} over 50 ms, longest ${reloadLong.max} ms`);
    note("reload: long tasks (offset+ms)", await longTaskList(page, 0));
    note("heap after reload (main thread)", `${await heapMb(page)} MB`);

    // --- A second 60k import onto the 60k saved results (120k in total). Its main-thread tasks are held to the same 100 ms; the reload's first render is only reported. ---
    await page.goto("/");
    await page.locator('[data-testid="dropzone"][data-ready="true"]').waitFor();
    await expect(page.getByTestId("runs")).toHaveText("30", { timeout: 60_000 });
    const more = perfReports({ dayOffset: 100 }).map((file) => ({
      name: `more-${file.name}`,
      mimeType: "text/xml",
      buffer: Buffer.from(file.xml),
    }));
    await page.getByTestId("file-input").setInputFiles(more);
    const secondDone = await page.waitForFunction(
      () =>
        (document.querySelector('[data-testid="status"]')?.textContent ?? "").includes(
          "Analysis finished: 60 runs",
        )
          ? performance.now()
          : false,
      undefined,
      { polling: "raf", timeout: 120_000 },
    );
    const second = await page.evaluate(
      (done) => ({
        t0: (window as unknown as { __t0: number }).__t0,
        ms: Math.round(done - (window as unknown as { __t0: number }).__t0),
      }),
      (await secondDone.jsonValue()) as number,
    );
    await expect(page.getByTestId("saved-data")).toContainText("60 runs kept", {
      timeout: 120_000,
    });
    const secondSaved = await page.evaluate(() =>
      Math.round(performance.now() - (window as unknown as { __t0: number }).__t0),
    );
    const secondLong = await longTasks(page, second.t0);
    note("second import (60k onto 60k saved): file pick to summary", `${second.ms} ms`);
    note("second import: file pick to saved (checked after the wait)", `at most ${secondSaved} ms`);
    console.log(
      `[perf] second import long tasks (offset+ms) ${await longTaskList(page, second.t0)}`,
    );
    note(
      "second import: long tasks",
      `${secondLong.count} over 50 ms, longest ${secondLong.max} ms`,
    );

    console.log(`\n[perf] ${JSON.stringify(report, null, 2)}\n`);

    // NFR gates first, then regression ceilings. All numbers are in the annotations and the log above.
    expect(importTimes.read + importTimes.analyzed).toBeLessThan(ANALYZE_BUDGET_MS);
    expect(importTimes.total).toBeLessThan(SUMMARY_BUDGET_MS);
    expect(importLong.max).toBeLessThanOrEqual(LONG_TASK_BUDGET_MS);
    expect(importTimes.saveDone).toBeLessThan(SAVE_CEILING_MS);
    for (const value of Object.values(interactions)) {
      expect(value.max).toBeLessThan(INTERACTION_CEILING_MS);
    }
    expect(reloadLong.max).toBeLessThan(INTERACTION_CEILING_MS);
    // The saved results and the new ones go to the worker, and the answer comes back, in slices.
    expect(secondLong.max).toBeLessThanOrEqual(LONG_TASK_BUDGET_MS);
    // Regression guard on the time: 120k results.
    expect(second.ms).toBeLessThan(30_000 * slack);
    check();
  });
});
