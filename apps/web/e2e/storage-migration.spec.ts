import { expect, type Page, test } from "@playwright/test";
import { open, retries, watch } from "./helpers";

const runs = (numbers: number[]) => numbers.map(retries);

interface V1Data {
  projects: object[];
  runs: object[];
  tests: object[];
  /** One record per result, each with its `projectId` (the v1 layout). */
  results: { projectId: string; runId: string; testId: string }[];
}

/**
 * Reads what the app saved (storage v2) and deletes the database. The result is converted to the v1
 * layout by `seedV1`: the v1 database is built with the stores and indexes of `MIGRATIONS[0]` and one
 * record per result, which is what a browser that used the app before v2 holds.
 */
const takeV2AsV1Data = (page: Page) =>
  page.evaluate(async (): Promise<V1Data> => {
    const request = <T>(r: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
    const db = await request(indexedDB.open("ftd"));
    const getAll = (name: string) => request(db.transaction(name).objectStore(name).getAll());
    const projects = await getAll("projects");
    const runs = await getAll("runs");
    const tests = await getAll("tests");
    const runResults = (await getAll("runResults")) as {
      projectId: string;
      results: { runId: string; testId: string }[];
    }[];
    db.close();
    // The app steps aside (its `blocking` handler) so the delete can finish.
    await new Promise<void>((resolve, reject) => {
      const deleting = indexedDB.deleteDatabase("ftd");
      deleting.onsuccess = () => resolve();
      deleting.onerror = () => reject(deleting.error);
    });
    return {
      projects,
      runs,
      tests,
      results: runResults.flatMap((record) =>
        record.results.map((result) => ({ ...result, projectId: record.projectId })),
      ),
    };
  });

/** Creates a real v1 database holding `data` (and `extraRun`, a run record that fails validation). Returns the result count written. */
const seedV1 = (page: Page, data: V1Data, extraRun?: object) =>
  page.evaluate(
    async ({ data, bad }) => {
      const v1 = await new Promise<IDBDatabase>((resolve, reject) => {
        const opening = indexedDB.open("ftd", 1);
        opening.onupgradeneeded = () => {
          const upgrade = opening.result;
          upgrade.createObjectStore("projects", { keyPath: "id" });
          upgrade
            .createObjectStore("runs", { keyPath: "id" })
            .createIndex("projectId", "projectId");
          upgrade.createObjectStore("tests", { keyPath: ["projectId", "id"] });
          const results = upgrade.createObjectStore("results", {
            keyPath: ["projectId", "runId", "testId"],
          });
          results.createIndex("byTest", ["projectId", "testId"]);
          results.createIndex("byRun", ["projectId", "runId"]);
        };
        opening.onsuccess = () => resolve(opening.result);
        opening.onerror = () => reject(opening.error);
      });
      const tx = v1.transaction(["projects", "runs", "tests", "results"], "readwrite");
      for (const project of data.projects) tx.objectStore("projects").put(project);
      for (const run of data.runs) tx.objectStore("runs").put(run);
      if (bad) tx.objectStore("runs").put(bad);
      for (const test of data.tests) tx.objectStore("tests").put(test);
      for (const result of data.results) tx.objectStore("results").put(result);
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      v1.close();
      return data.results.length;
    },
    { data, bad: extraRun },
  );

/** What the app saved, as a v1 database; returns every result as it was before (no project id). */
const rewriteAsV1 = async (page: Page, extraRun?: object) => {
  const data = await takeV2AsV1Data(page);
  const written = await seedV1(page, data, extraRun);
  return { written, results: data.results.map(({ projectId: _, ...result }) => result) };
};

/** Synthetic v1 data: one run per entry of `sizes`, that many results each (not meant to be loaded by the page). */
const syntheticV1 = (sizes: number[]): V1Data => {
  const runs = sizes.map((_, i) => ({ id: `run-${i}`, projectId: "default", label: `run ${i}` }));
  return {
    projects: [
      {
        id: "default",
        name: "My project",
        createdAt: "2026-01-01T00:00:00.000Z",
        runIds: runs.map((r) => r.id),
      },
    ],
    runs,
    tests: [],
    results: sizes.flatMap((size, i) =>
      Array.from({ length: size }, (_, j) => ({
        projectId: "default",
        runId: `run-${i}`,
        testId: `test-${String(j).padStart(5, "0")}`,
        status: "passed",
        durationMs: j,
      })),
    ),
  };
};

/** Every result inside the `runResults` records, straight from IndexedDB. */
const migratedResults = (page: Page) =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open("ftd");
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error);
    });
    const records = await new Promise<{ runId: string; results: object[] }[]>((resolve, reject) => {
      const request = db.transaction("runResults").objectStore("runResults").getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return records;
  });

type Keyed = { runId: string; testId: string };
const byKey = (results: Keyed[]) =>
  Object.fromEntries(results.map((r) => [`${r.runId}|${r.testId}`, r]));

/** Version, store names and record counts straight from IndexedDB, or null when there is no `ftd`. */
const shape = (page: Page) =>
  page.evaluate(async () => {
    const info = (await indexedDB.databases()).find((db) => db.name === "ftd");
    if (info === undefined) return null;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open("ftd");
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error);
    });
    const names = Array.from(db.objectStoreNames).sort();
    const count = (name: string) =>
      new Promise<number>((resolve, reject) => {
        const request = db.transaction(name).objectStore(name).count();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const counts: Record<string, number> = {};
    for (const name of names) counts[name] = await count(name);
    let results = 0;
    if (names.includes("runResults")) {
      const records = await new Promise<{ results: unknown[] }[]>((resolve, reject) => {
        const request = db.transaction("runResults").objectStore("runResults").getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      results = records.reduce((sum, record) => sum + record.results.length, 0);
    }
    const out = { version: db.version, names, counts, results };
    db.close();
    return out;
  });

/** Failures injected into the migration, switched on by `sessionStorage.failMigration` after the v1 seed is in place. */
const injectMigrationFailures = (page: Page) =>
  page.addInitScript(() => {
    const mode = () => sessionStorage.getItem("failMigration");
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args) {
      if (this.name === "runResults" && mode() === "throw") {
        throw new DOMException("cannot write", "DataError");
      }
      if (this.name === "runResults" && mode() === "request") {
        // The second add of one key fails later, as a request error (not at the call).
        this.add(...args);
        return this.add(...args);
      }
      return put.apply(this, args);
    };
    const count = IDBObjectStore.prototype.count;
    let capFaked = false;
    IDBObjectStore.prototype.count = function (this: IDBObjectStore, ...args) {
      const request = count.apply(this, args);
      if (this.name === "results" && mode() === "cap" && !capFaked) {
        // Only the migration's count (the first after a load); the test's own checks see the truth.
        capFaked = true;
        // More old results than the app accepts, without writing two million records.
        Object.defineProperty(request, "result", { get: () => 2_000_001 });
      }
      return request;
    };
  });

const deleteFromPanel = async (page: Page) => {
  await page.getByTestId("damaged-data").getByRole("button", { name: "Delete all data" }).click();
  await page.getByRole("button", { name: "Yes, delete everything" }).click();
  await expect(page.getByTestId("notice")).toHaveText(
    "All saved data was deleted from this browser.",
  );
  expect(await shape(page)).toBeNull();
};

test.describe("storage v1 to v2 (one record per run)", () => {
  test("a v1 database is migrated on first open: same data, old store gone, still usable", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await open(page);
    await page.getByTestId("file-input").setInputFiles(runs([1, 2, 3, 4, 5]));
    await expect(page.getByTestId("runs")).toHaveText("5");
    await expect(page.getByTestId("saved-data")).toContainText("Saved in this browser.");
    const summary = await page.getByTestId("summary").textContent();

    const before = await rewriteAsV1(page);
    expect(before.written).toBe(40);
    expect(await shape(page)).toMatchObject({
      version: 1,
      names: ["projects", "results", "runs", "tests"],
      counts: { results: 40 },
    });

    await page.reload();
    await expect(page.getByTestId("runs")).toHaveText("5");
    await expect(page.getByTestId("saved-data")).toContainText("5 runs kept on this device only");
    expect(await page.getByTestId("summary").textContent()).toBe(summary);
    expect(await shape(page)).toEqual({
      version: 2,
      names: ["projects", "runResults", "runs", "tests"],
      counts: { projects: 1, runs: 5, tests: 8, runResults: 5 },
      results: 40,
    });
    // Every result is there exactly once and unchanged (compared as a set keyed by run and test).
    const after = (await migratedResults(page)).flatMap((record) => record.results) as Keyed[];
    expect(after).toHaveLength(40);
    expect(byKey(after)).toEqual(byKey(before.results));

    // The migrated database takes new runs like any other.
    await page.getByTestId("file-input").setInputFiles(runs([6, 7, 8]));
    await expect(page.getByTestId("runs")).toHaveText("8");
    await expect(page.getByTestId("saved-data")).toContainText("Saved in this browser.");
    await page.reload();
    await expect(page.getByTestId("runs")).toHaveText("8");
    expect(await shape(page)).toMatchObject({ counts: { runs: 8, runResults: 8 }, results: 64 });
    check();
  });

  // Several read slices (500 old records each) and several write slices (about 2,000 results each).
  const bulk: [string, number[]][] = [
    ["3,001 results in 3 runs, one with 2,300 (several slices both ways)", [2300, 700, 1]],
    ["1,500 results in 3 runs: the count is an exact multiple of 500", [500, 500, 500]],
    ["1,000 results in 1 run: ends exactly on a slice border", [1000]],
    ["500 results in 1 run: exactly one slice", [500]],
  ];
  for (const [name, sizes] of bulk) {
    test(`migrates ${name} without losing or duplicating a result`, async ({ page }) => {
      await open(page);
      const data = syntheticV1(sizes);
      expect(await seedV1(page, data)).toBe(sizes.reduce((a, b) => a + b, 0));

      await page.reload();
      await page.locator('[data-testid="dropzone"][data-ready="true"]').waitFor();
      await expect.poll(async () => (await shape(page))?.version, { timeout: 30_000 }).toBe(2);

      const records = await migratedResults(page);
      expect(records.map((r) => r.results.length)).toEqual(sizes);
      const after = records.flatMap((record) => record.results) as Keyed[];
      expect(after).toHaveLength(data.results.length);
      const expected = data.results.map(({ projectId: _, ...result }) => result);
      expect(byKey(after)).toEqual(byKey(expected));
      expect((await shape(page))?.names).toEqual(["projects", "runResults", "runs", "tests"]);
    });
  }

  test("a damaged v1 database is migrated and then reported, and Delete all data works", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await open(page);
    await page.getByTestId("file-input").setInputFiles(runs([1, 2, 3]));
    await expect(page.getByTestId("saved-data")).toContainText("Saved in this browser.");
    await rewriteAsV1(page, { id: "bad", projectId: "default", label: "" });

    await page.reload();
    await page.locator('[data-testid="dropzone"][data-ready="true"]').waitFor();
    await expect(page.getByTestId("damaged-data")).toContainText("Saved data looks damaged");
    await expect(page.getByTestId("summary")).toHaveCount(0);
    await deleteFromPanel(page);
    check();
  });

  const failures: [string, string, string][] = [
    ["a write that throws at once", "throw", "Saved data looks damaged"],
    ["a request that fails later", "request", "Saved data looks damaged"],
    ["more old results than the cap", "cap", "Saved data is too big to upgrade"],
  ];
  for (const [name, mode, message] of failures) {
    test(`a migration with ${name} changes nothing: the database stays v1 and can be deleted`, async ({
      page,
      baseURL,
    }) => {
      const check = watch(page, baseURL);
      await injectMigrationFailures(page);
      await open(page);
      await page.getByTestId("file-input").setInputFiles(runs([1, 2, 3]));
      await expect(page.getByTestId("saved-data")).toContainText("Saved in this browser.");
      await rewriteAsV1(page);
      await page.evaluate((m) => sessionStorage.setItem("failMigration", m), mode);

      await page.reload();
      await page.locator('[data-testid="dropzone"][data-ready="true"]').waitFor();
      await expect(page.getByTestId("damaged-data")).toContainText(message);
      // The upgrade was rolled back as a whole: still version 1, all 24 results where they were.
      expect(await shape(page)).toMatchObject({
        version: 1,
        names: ["projects", "results", "runs", "tests"],
        counts: { runs: 3, results: 24 },
      });
      await deleteFromPanel(page);
      check();
    });
  }
});
