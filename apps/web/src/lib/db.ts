import {
  type DBSchema,
  deleteDB,
  type IDBPDatabase,
  type IDBPObjectStore,
  type IDBPTransaction,
  openDB,
} from "idb";
import type { MergeResult, Project, Run } from "./core";
import { editedRun, type RunEdit } from "./runs-view";
import {
  DAMAGED_MESSAGE,
  DEFAULT_PROJECT_ID,
  flattenRunResults,
  groupResultsByRun,
  isNamed,
  type LegacyStoredResult,
  mergeFromRecords,
  nextProject,
  planSave,
  type RunResults,
  type SavedRecords,
  StorageError,
  type StoredTest,
  sliceByWeight,
  TOO_BIG_MESSAGE,
  toStorageError,
  UNAVAILABLE_MESSAGE,
  UPGRADE_BLOCKED_MESSAGE,
  UPGRADE_QUOTA_MESSAGE,
} from "./storage-plan";

export const DB_NAME = "ftd";
export const DB_VERSION = 2;

/**
 * Only parsed data is stored, never raw XML. Derived data (scores, clusters, durations) is
 * recomputed from these records on load, so there is one source of truth.
 */
interface FtdSchema extends DBSchema {
  projects: { key: string; value: Project };
  runs: { key: string; value: Run; indexes: { projectId: string } };
  tests: { key: [projectId: string, testId: string]; value: StoredTest };
  runResults: { key: [projectId: string, runId: string]; value: RunResults };
}

/**
 * Migrations also touch stores that the current schema no longer has, so they see the database
 * without types (the old shapes they read are named where they are used).
 */
type Upgrade = (
  db: IDBPDatabase<unknown>,
  tx: IDBPTransaction<unknown, string[], "versionchange">,
) => void | Promise<void>;

/** Records per request when the old store is read (v1 to v2). */
const LEGACY_SLICE = 500;

/** More than this is not a project we wrote; reading it all could freeze the tab. */
export const MAX_RUNS = 2_000;
export const MAX_RESULTS = 2_000_000;

/** Results per write or read request. A run's record is one clone, so requests carry about this many results. */
const RUN_RESULTS_SLICE = 2_000;

/** How long an upgrade may wait for other tabs before the page says what is wrong. */
const BLOCKED_AFTER_MS = 3_000;

/** `MIGRATIONS[n]` upgrades the database from version n to n + 1. Add one entry per schema change. */
export const MIGRATIONS: Upgrade[] = [
  // v1: one record per result.
  (db) => {
    db.createObjectStore("projects", { keyPath: "id" });
    db.createObjectStore("runs", { keyPath: "id" }).createIndex("projectId", "projectId");
    db.createObjectStore("tests", { keyPath: ["projectId", "id"] });
    const results = db.createObjectStore("results", {
      keyPath: ["projectId", "runId", "testId"],
    });
    results.createIndex("byTest", ["projectId", "testId"]);
    results.createIndex("byRun", ["projectId", "runId"]);
  },
  // v2: one record per run holding its results (30 records instead of 60,000); the old store and its
  // indexes are dropped. Runs inside the versionchange transaction, so a failure leaves v1 untouched.
  async (db, tx) => {
    const old = tx.objectStore("results");
    // The whole old store is counted (all projects), not just one project as a load does.
    if ((await old.count()) > MAX_RESULTS) throw new StorageError("tooBig", TOO_BIG_MESSAGE);
    const legacy: LegacyStoredResult[] = [];
    let range: IDBKeyRange | undefined;
    for (;;) {
      // Why the annotation: with no schema types idb hands back `any`; every value is checked on load.
      const slice: LegacyStoredResult[] = await old.getAll(range, LEGACY_SLICE);
      for (const record of slice) legacy.push(record);
      const last = slice.at(-1);
      if (slice.length < LEGACY_SLICE || last === undefined) break;
      range = IDBKeyRange.lowerBound([last.projectId, last.runId, last.testId], true);
    }
    const runResults = db.createObjectStore("runResults", { keyPath: ["projectId", "runId"] });
    for (const slice of sliceByWeight(
      groupResultsByRun(legacy),
      (group) => group.results.length,
      RUN_RESULTS_SLICE,
    )) {
      await Promise.all(slice.map((group) => runResults.put(group)));
    }
    db.deleteObjectStore("results");
  },
];

let opened: Promise<IDBPDatabase<FtdSchema>> | undefined;

export const storageSupported = () => typeof indexedDB !== "undefined";

const unavailable = () => new StorageError("unavailable", UNAVAILABLE_MESSAGE);

function connect(): Promise<IDBPDatabase<FtdSchema>> {
  if (!storageSupported()) return Promise.reject(unavailable());
  if (opened !== undefined) return opened;
  let migrationError: StorageError | undefined;
  // An old tab that does not step aside keeps the upgrade waiting; after a few seconds say so
  // instead of leaving the page loading forever. The upgrade still goes on if the tab closes later.
  let gaveUp = false;
  let giveUpTimer: ReturnType<typeof setTimeout> | undefined;
  let giveUp: (error: StorageError) => void = () => {};
  const stuck = new Promise<never>((_, reject) => {
    giveUp = reject;
  });
  stuck.catch(() => {});
  const opening = openDB<FtdSchema>(DB_NAME, DB_VERSION, {
    async upgrade(db, oldVersion, newVersion, tx) {
      try {
        for (let from = oldVersion; from < (newVersion ?? DB_VERSION); from++) {
          // Why the casts: migrations see the database as it is mid-upgrade, not as the current schema.
          const done = MIGRATIONS[from]?.(
            db as unknown as IDBPDatabase<unknown>,
            tx as unknown as IDBPTransaction<unknown, string[], "versionchange">,
          );
          if (done !== undefined) await done;
        }
      } catch (error) {
        // Aborting rolls the whole upgrade back: the database stays as it was. Data that cannot be
        // moved is reported like any damaged data (the page then offers "Delete all data").
        migrationError =
          error instanceof StorageError
            ? error
            : isNamed(error, "QuotaExceededError")
              ? new StorageError("quota", UPGRADE_QUOTA_MESSAGE)
              : new StorageError("damaged", DAMAGED_MESSAGE);
        // The abort rejects the transaction's `done`; nobody else waits on it here.
        tx.done.catch(() => {});
        try {
          tx.abort();
        } catch {
          // Already aborted.
        }
      }
    },
    blocked() {
      giveUpTimer ??= setTimeout(() => {
        gaveUp = true;
        giveUp(new StorageError("blocked", UPGRADE_BLOCKED_MESSAGE));
      }, BLOCKED_AFTER_MS);
    },
    // Another tab wants to upgrade or delete the database: step aside so it can.
    blocking() {
      const closing = opened;
      opened = undefined;
      closing?.then((db) => db.close()).catch(() => {});
    },
    terminated() {
      opened = undefined;
    },
  });
  opening.then(
    (db) => {
      clearTimeout(giveUpTimer);
      // The caller was already told it failed: do not keep a connection nobody uses.
      if (gaveUp) db.close();
    },
    () => clearTimeout(giveUpTimer),
  );
  opened = Promise.race([opening, stuck]).catch((error: unknown) => {
    opened = undefined;
    throw migrationError ?? toStorageError(error);
  });
  return opened;
}

async function databaseExists(): Promise<boolean> {
  // Opening would create an empty database, which "Delete all data" must leave gone.
  if (typeof indexedDB.databases !== "function") return true;
  try {
    return (await indexedDB.databases()).some((info) => info.name === DB_NAME);
  } catch {
    return true;
  }
}

/** One reconnect and retry when the browser closed the connection under us (InvalidStateError). */
async function withDb<T>(work: (db: IDBPDatabase<FtdSchema>) => Promise<T>): Promise<T> {
  try {
    return await work(await connect());
  } catch (error) {
    if (!isNamed(error, "InvalidStateError")) throw error;
    opened = undefined;
    return await work(await connect());
  }
}

const projectRange = (projectId: string) => IDBKeyRange.bound([projectId], [projectId, []]);

/**
 * Records per request. One `getAll` or burst of `put` calls over 60,000 results blocks the page for
 * seconds, so both work in slices and wait for each slice, which hands the thread back to the browser.
 * The transaction stays open meanwhile because every wait is on one of its own requests.
 */
const SLICE = 500;

/** Every run's results of a project in key order, a few runs per request (about `RUN_RESULTS_SLICE` results). */
async function readRunResults(
  store: IDBPObjectStore<
    FtdSchema,
    ["projects", "runs", "tests", "runResults"],
    "runResults",
    "readonly"
  >,
  projectId: string,
): Promise<RunResults[]> {
  const all: RunResults[] = [];
  let range = projectRange(projectId);
  let count = 4;
  for (;;) {
    const slice = await store.getAll(range, count);
    let weight = 0;
    for (const record of slice) {
      all.push(record);
      weight += Array.isArray(record.results) ? record.results.length : 0;
    }
    const last = slice.at(-1);
    if (slice.length < count || last === undefined) return all;
    // Aim for about RUN_RESULTS_SLICE results per request, whatever size the runs are.
    count = Math.max(
      1,
      Math.min(200, Math.floor((RUN_RESULTS_SLICE * slice.length) / Math.max(weight, 1))),
    );
    range = IDBKeyRange.bound([last.projectId, last.runId], [projectId, []], true);
  }
}

/**
 * The write in progress, if any. A save runs in the background after the summary is shown, so every
 * other use of saved data (a second import, a read, a run edit, "Delete all data") waits for it:
 * nobody sees half of it, and a delete never races it. A reload mid-write aborts the transaction, so
 * either all of it is there afterwards or none.
 */
let saving: Promise<unknown> = Promise.resolve();
const afterSave = () => saving;

/**
 * The saved records exactly as stored, or `undefined` when nothing is saved. Checking them and
 * putting them in merge order (`mergeFromRecords`) is left to the caller, so it can happen in the
 * worker: for 60,000 results that work takes a few hundred milliseconds. Throws `StorageError`.
 */
export async function loadSavedRecords(): Promise<SavedRecords | undefined> {
  if (!storageSupported()) throw unavailable();
  try {
    await afterSave();
    if (!(await databaseExists())) return undefined;
    return await withDb(async (db) => {
      const tx = db.transaction(["projects", "runs", "tests", "runResults"], "readonly");
      const range = projectRange(DEFAULT_PROJECT_ID);
      const [project, runCount, resultRecordCount] = await Promise.all([
        tx.objectStore("projects").get(DEFAULT_PROJECT_ID),
        tx.objectStore("runs").index("projectId").count(DEFAULT_PROJECT_ID),
        tx.objectStore("runResults").count(range),
      ]);
      if (runCount > MAX_RUNS || resultRecordCount > MAX_RUNS) {
        throw new StorageError("damaged", DAMAGED_MESSAGE);
      }
      const [runs, tests, runResults] = await Promise.all([
        tx.objectStore("runs").index("projectId").getAll(DEFAULT_PROJECT_ID),
        tx.objectStore("tests").getAll(range),
        readRunResults(tx.objectStore("runResults"), DEFAULT_PROJECT_ID),
        tx.done,
      ]);
      if (project === undefined || runs.length === 0) return undefined;
      const results = flattenRunResults(runResults, DEFAULT_PROJECT_ID, MAX_RESULTS);
      return { runs, tests, results };
    });
  } catch (error) {
    throw toStorageError(error);
  }
}

/** The saved project, checked and in merge order, or `undefined` when nothing is saved. Throws `StorageError`. */
export async function loadSaved(): Promise<MergeResult | undefined> {
  const records = await loadSavedRecords();
  try {
    return records === undefined ? undefined : mergeFromRecords(records);
  } catch (error) {
    throw toStorageError(error);
  }
}

/**
 * Adds the runs of `merge` that are not saved yet to the default project. All or nothing: on any
 * failure (also a write that throws at once) the transaction is aborted, so nothing is half-saved.
 */
export function saveImport(
  merge: MergeResult,
): Promise<{ addedRuns: number; savedBefore: number }> {
  const run = saving.then(() => writeImport(merge));
  saving = run.catch(() => {});
  return run;
}

async function writeImport(
  merge: MergeResult,
): Promise<{ addedRuns: number; savedBefore: number }> {
  try {
    return await withDb(async (db) => {
      const tx = db.transaction(["projects", "runs", "tests", "runResults"], "readwrite");
      const pending: Promise<unknown>[] = [];
      // A rejected write after an abort must not surface as an unhandled rejection.
      const write = (request: Promise<unknown>) => {
        request.catch(() => {});
        pending.push(request);
      };
      try {
        const runs = tx.objectStore("runs");
        const tests = tx.objectStore("tests");
        const runResults = tx.objectStore("runResults");
        const projects = tx.objectStore("projects");
        const [runIds, testKeys, project] = await Promise.all([
          runs.index("projectId").getAllKeys(DEFAULT_PROJECT_ID),
          tests.getAllKeys(projectRange(DEFAULT_PROJECT_ID)),
          projects.get(DEFAULT_PROJECT_ID),
        ]);
        const plan = planSave(merge, DEFAULT_PROJECT_ID, {
          runIds: new Set(runIds),
          testIds: new Set(testKeys.map(([, testId]) => testId)),
        });
        if (plan.addedRuns > 0) {
          write(
            projects.put(
              nextProject(project, [...runIds, ...plan.runs.map((run) => run.id)], () =>
                new Date().toISOString(),
              ),
            ),
          );
          for (const run of plan.runs) write(runs.put(run));
          // Wait for the slice before the one just issued: the browser keeps writing while we hand it the next.
          let before: Promise<unknown> | undefined;
          const putSliced = async <T>(put: (record: T) => Promise<unknown>, slices: T[][]) => {
            for (const slice of slices) {
              let last: Promise<unknown> | undefined;
              for (const record of slice) {
                last = put(record);
                write(last);
              }
              await before;
              before = last;
            }
          };
          await putSliced(
            (test) => tests.put(test),
            sliceByWeight(plan.tests, () => 1, SLICE),
          );
          await putSliced(
            (record) => runResults.put(record),
            sliceByWeight(plan.runResults, (record) => record.results.length, RUN_RESULTS_SLICE),
          );
        }
        await Promise.all([...pending, tx.done]);
        return { addedRuns: plan.addedRuns, savedBefore: runIds.length };
      } catch (error) {
        try {
          tx.abort();
        } catch {
          // Already finished or aborted.
        }
        await tx.done.catch(() => {});
        throw error;
      }
    });
  } catch (error) {
    throw toStorageError(error);
  }
}

/**
 * Saves an edit of one run's label, commit and branch (FR-4). Only the Run record is written, under
 * the same id: results, tests and the project record point at that id, so nothing is re-keyed.
 * Returns false when this browser has no such run saved (nothing is written then).
 */
export async function updateRun(runId: string, edit: RunEdit): Promise<boolean> {
  if (!storageSupported()) throw unavailable();
  try {
    await afterSave();
    // Opening would create an empty database for a run that was never saved.
    if (!(await databaseExists())) return false;
    return await withDb(async (db) => {
      const tx = db.transaction("runs", "readwrite");
      try {
        const current = await tx.store.get(runId);
        if (current === undefined || current.projectId !== DEFAULT_PROJECT_ID) {
          await tx.done;
          return false;
        }
        await Promise.all([tx.store.put(editedRun(current, edit)), tx.done]);
        return true;
      } catch (error) {
        try {
          tx.abort();
        } catch {
          // Already finished or aborted.
        }
        await tx.done.catch(() => {});
        throw error;
      }
    });
  } catch (error) {
    throw toStorageError(error);
  }
}

/** Removes the whole database, so nothing of ours is left in this browser. */
export async function deleteAll(): Promise<void> {
  if (!storageSupported()) return;
  try {
    await afterSave();
    const pending = opened;
    opened = undefined;
    if (pending !== undefined) (await pending.catch(() => undefined))?.close();
    await deleteDB(DB_NAME, {
      // Another tab holds a connection; its `blocking` handler closes it and the delete goes on.
      blocked() {},
    });
  } catch (error) {
    throw toStorageError(error);
  }
}
