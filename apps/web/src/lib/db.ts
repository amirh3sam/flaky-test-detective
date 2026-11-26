import {
  type DBSchema,
  deleteDB,
  type IDBPDatabase,
  type IDBPTransaction,
  openDB,
  type StoreNames,
} from "idb";
import type { MergeResult, Project, Run } from "./core";
import { editedRun, type RunEdit } from "./runs-view";
import {
  DAMAGED_MESSAGE,
  DEFAULT_PROJECT_ID,
  isNamed,
  mergeFromRecords,
  nextProject,
  planSave,
  StorageError,
  type StoredResult,
  type StoredTest,
  toStorageError,
  UNAVAILABLE_MESSAGE,
} from "./storage-plan";

export const DB_NAME = "ftd";
export const DB_VERSION = 1;

/**
 * Only parsed data is stored, never raw XML. Derived data (scores, clusters, durations) is
 * recomputed from these records on load, so there is one source of truth.
 */
interface FtdSchema extends DBSchema {
  projects: { key: string; value: Project };
  runs: { key: string; value: Run; indexes: { projectId: string } };
  tests: { key: [projectId: string, testId: string]; value: StoredTest };
  results: {
    key: [projectId: string, runId: string, testId: string];
    value: StoredResult;
    indexes: {
      byTest: [projectId: string, testId: string];
      byRun: [projectId: string, runId: string];
    };
  };
}

type Upgrade = (
  db: IDBPDatabase<FtdSchema>,
  tx: IDBPTransaction<FtdSchema, StoreNames<FtdSchema>[], "versionchange">,
) => void;

/** `MIGRATIONS[n]` upgrades the database from version n to n + 1. Add one entry per schema change. */
export const MIGRATIONS: Upgrade[] = [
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
];

let opened: Promise<IDBPDatabase<FtdSchema>> | undefined;

export const storageSupported = () => typeof indexedDB !== "undefined";

const unavailable = () => new StorageError("unavailable", UNAVAILABLE_MESSAGE);

function connect(): Promise<IDBPDatabase<FtdSchema>> {
  if (!storageSupported()) return Promise.reject(unavailable());
  opened ??= openDB<FtdSchema>(DB_NAME, DB_VERSION, {
    upgrade(db, oldVersion, newVersion, tx) {
      for (let from = oldVersion; from < (newVersion ?? DB_VERSION); from++) {
        MIGRATIONS[from]?.(db, tx);
      }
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
  }).catch((error: unknown) => {
    opened = undefined;
    throw toStorageError(error);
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

/** More than this is not a project we wrote; reading it all could freeze the tab. */
export const MAX_RUNS = 2_000;
export const MAX_RESULTS = 2_000_000;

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

/** The saved project, or `undefined` when nothing is saved. Throws `StorageError`. */
export async function loadSaved(): Promise<MergeResult | undefined> {
  if (!storageSupported()) throw unavailable();
  try {
    if (!(await databaseExists())) return undefined;
    return await withDb(async (db) => {
      const tx = db.transaction(["projects", "runs", "tests", "results"], "readonly");
      const range = projectRange(DEFAULT_PROJECT_ID);
      const [project, runCount, resultCount] = await Promise.all([
        tx.objectStore("projects").get(DEFAULT_PROJECT_ID),
        tx.objectStore("runs").index("projectId").count(DEFAULT_PROJECT_ID),
        tx.objectStore("results").count(range),
      ]);
      if (runCount > MAX_RUNS || resultCount > MAX_RESULTS) {
        throw new StorageError("damaged", DAMAGED_MESSAGE);
      }
      const [runs, tests, results] = await Promise.all([
        tx.objectStore("runs").index("projectId").getAll(DEFAULT_PROJECT_ID),
        tx.objectStore("tests").getAll(range),
        tx.objectStore("results").getAll(range),
        tx.done,
      ]);
      if (project === undefined || runs.length === 0) return undefined;
      return mergeFromRecords({ runs, tests, results });
    });
  } catch (error) {
    throw toStorageError(error);
  }
}

/**
 * Adds the runs of `merge` that are not saved yet to the default project. All or nothing: on any
 * failure (also a write that throws at once) the transaction is aborted, so nothing is half-saved.
 */
export async function saveImport(merge: MergeResult): Promise<{ addedRuns: number }> {
  try {
    return await withDb(async (db) => {
      const tx = db.transaction(["projects", "runs", "tests", "results"], "readwrite");
      const pending: Promise<unknown>[] = [];
      // A rejected write after an abort must not surface as an unhandled rejection.
      const write = (request: Promise<unknown>) => {
        request.catch(() => {});
        pending.push(request);
      };
      try {
        const runs = tx.objectStore("runs");
        const tests = tx.objectStore("tests");
        const results = tx.objectStore("results");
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
          for (const test of plan.tests) write(tests.put(test));
          for (const result of plan.results) write(results.put(result));
        }
        await Promise.all([...pending, tx.done]);
        return { addedRuns: plan.addedRuns };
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
