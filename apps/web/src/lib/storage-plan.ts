import {
  combineMerges,
  type MergeResult,
  type Project,
  type Result,
  ResultSchema,
  type Run,
  RunSchema,
  type TestCase,
  TestCaseSchema,
} from "./core";

/** v1 has one project. The store layout already holds several (everything is keyed by project). */
export const DEFAULT_PROJECT_ID = "default";
export const DEFAULT_PROJECT_NAME = "My project";

/** Tests are only unique inside a project, so they carry its id in their key. */
export type StoredTest = TestCase & { projectId: string };

/** Storage v1 kept one record per result. Only the migration to v2 reads this shape. */
export type LegacyStoredResult = Result & { projectId: string };

/** Storage v2: all results of one run in one record (key `[projectId, runId]`). */
export interface RunResults {
  projectId: string;
  runId: string;
  results: Result[];
}

/** What IndexedDB holds for the project, as read: not yet checked, not yet in merge order. */
export interface SavedRecords {
  runs: Run[];
  tests: StoredTest[];
  /** Every result of every run, taken out of the per-run records by `flattenRunResults`. */
  results: Result[];
}

export interface SavePlan {
  runs: Run[];
  tests: StoredTest[];
  runResults: RunResults[];
  /** Runs of the import that were not saved before. */
  addedRuns: number;
}

/**
 * What to write for an import: only runs that are not stored yet (the same run id is the same
 * run, so a repeated import adds nothing), their results, and tests not stored yet.
 * Stored data is never overwritten.
 */
export function planSave(
  merge: MergeResult,
  projectId: string,
  existing: { runIds: ReadonlySet<string>; testIds: ReadonlySet<string> },
): SavePlan {
  const runs = merge.runs
    .filter((run) => !existing.runIds.has(run.id))
    .map((run) => ({ ...run, projectId }));
  const fresh = new Set(runs.map((run) => run.id));
  const byRun = new Map<string, Result[]>(runs.map((run) => [run.id, []]));
  for (const result of merge.results) byRun.get(result.runId)?.push(result);
  const runResults = runs.map((run) => ({
    projectId,
    runId: run.id,
    results: byRun.get(run.id) ?? [],
  }));
  const used = new Set(merge.results.filter((r) => fresh.has(r.runId)).map((r) => r.testId));
  const tests = merge.tests
    .filter((test) => used.has(test.id) && !existing.testIds.has(test.id))
    .map((test) => ({ ...test, projectId }));
  return { runs, tests, runResults, addedRuns: runs.length };
}

/** The project record after a save: same name and creation time, run ids = every stored run. */
export function nextProject(
  current: Project | undefined,
  runIds: readonly string[],
  now: () => string,
): Project {
  return {
    id: current?.id ?? DEFAULT_PROJECT_ID,
    name: current?.name ?? DEFAULT_PROJECT_NAME,
    createdAt: current?.createdAt ?? now(),
    runIds: [...runIds],
  };
}

export const DAMAGED_MESSAGE =
  "Saved data looks damaged and could not be read. You can delete it and import your reports again.";

/**
 * The per-run records of a project as one list of results. Every record must belong to the project
 * and every result to its record's run, and no more than `maxResults` may be held (the caller reads
 * in slices; this is the check that stops a damaged or foreign store from filling the tab).
 */
export function flattenRunResults(
  records: readonly RunResults[],
  projectId: string,
  maxResults: number,
): Result[] {
  const damaged = () => new StorageError("damaged", DAMAGED_MESSAGE);
  const all: Result[] = [];
  for (const record of records) {
    if (record.projectId !== projectId || !Array.isArray(record.results)) throw damaged();
    if (all.length + record.results.length > maxResults) throw damaged();
    for (const result of record.results) {
      if (typeof result !== "object" || result === null || result.runId !== record.runId) {
        throw damaged();
      }
      all.push(result);
    }
  }
  return all;
}

/** Storage v1 to v2: groups the old one-record-per-result list into one record per run. */
export function groupResultsByRun(old: readonly LegacyStoredResult[]): RunResults[] {
  const groups = new Map<string, RunResults>();
  for (const { projectId, ...result } of old) {
    const key = JSON.stringify([projectId, result.runId]);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { projectId, runId: result.runId, results: [result] });
    else group.results.push(result);
  }
  return [...groups.values()];
}

/** Items in groups whose weights add up to at most `limit` (a lone heavier item gets its own group). */
export function sliceByWeight<T>(
  items: readonly T[],
  weight: (item: T) => number,
  limit: number,
): T[][] {
  const slices: T[][] = [];
  let current: T[] = [];
  let used = 0;
  for (const item of items) {
    const w = weight(item);
    if (current.length > 0 && used + w > limit) {
      slices.push(current);
      current = [];
      used = 0;
    }
    current.push(item);
    used += w;
  }
  if (current.length > 0) slices.push(current);
  return slices;
}

/** Saved data is read from the user's disk, so every record is checked before it is used. */
function checkRecords(
  records: { runs: Run[]; tests: StoredTest[]; results: Result[] },
  projectId: string,
): void {
  const damaged = () => new StorageError("damaged", DAMAGED_MESSAGE);
  for (const run of records.runs) {
    if (!RunSchema.safeParse(run).success || run.projectId !== projectId) throw damaged();
  }
  for (const test of records.tests) {
    if (!TestCaseSchema.safeParse(test).success || test.projectId !== projectId) throw damaged();
  }
  for (const result of records.results) {
    if (!ResultSchema.safeParse(result).success) throw damaged();
  }
}

const withoutProject = <T extends { projectId: string }>({ projectId: _, ...rest }: T) => rest;

/**
 * Rebuilds a merge from stored records. IndexedDB returns them in key order, so runs, tests and
 * results are put back in the canonical merge order (the function that combines imports does it).
 */
export function mergeFromRecords(
  records: SavedRecords,
  projectId: string = DEFAULT_PROJECT_ID,
): MergeResult {
  checkRecords(records, projectId);
  return combineMerges(
    { runs: [], tests: [], results: [] },
    {
      runs: records.runs,
      tests: records.tests.map(withoutProject),
      results: records.results,
    },
  );
}

export type StorageProblem =
  | "unavailable"
  | "quota"
  | "damaged"
  | "tooBig"
  | "newerVersion"
  | "blocked"
  | "other";

export class StorageError extends Error {
  readonly problem: StorageProblem;

  constructor(problem: StorageProblem, message: string) {
    super(message);
    this.name = "StorageError";
    this.problem = problem;
  }
}

export const UNAVAILABLE_MESSAGE =
  "This browser does not allow saving here (private mode or blocked site data). The analysis works, but it is lost when you close the page.";

export const TOO_BIG_MESSAGE =
  "Saved data is too big to upgrade to the new storage format. You can delete it and import your reports again.";

export const UPGRADE_QUOTA_MESSAGE =
  "This browser has no space left to upgrade the saved data to the new storage format. Your saved data is unchanged. Free some space and reload this page.";

export const NEWER_VERSION_MESSAGE =
  "A newer version is open in another tab. Reload this page to use it.";

export const UPGRADE_BLOCKED_MESSAGE =
  "Close other tabs of this app to finish the upgrade of the saved data.";

/**
 * What the page shows in its "saved data" panel for a failed read. Storage problems with their own
 * wording keep it; anything else is reported as damaged data.
 */
export const panelMessage = (error: unknown): string =>
  error instanceof StorageError &&
  (error.problem === "tooBig" ||
    error.problem === "newerVersion" ||
    error.problem === "blocked" ||
    error.problem === "quota")
    ? error.message
    : DAMAGED_MESSAGE;

export const isNamed = (error: unknown, ...names: string[]) =>
  typeof error === "object" &&
  error !== null &&
  "name" in error &&
  names.includes(String((error as { name: unknown }).name));

/** Turns whatever IndexedDB threw into a message a person can act on. Never includes report data. */
export function toStorageError(error: unknown): StorageError {
  if (error instanceof StorageError) return error;
  if (isNamed(error, "QuotaExceededError")) {
    return new StorageError(
      "quota",
      "This browser has no space left to save these runs. The analysis is shown, but it was not saved. Free some space or delete saved data, then import again.",
    );
  }
  if (isNamed(error, "VersionError")) {
    return new StorageError("newerVersion", NEWER_VERSION_MESSAGE);
  }
  if (isNamed(error, "SecurityError")) {
    return new StorageError("unavailable", UNAVAILABLE_MESSAGE);
  }
  return new StorageError(
    "other",
    "Saving in this browser failed. The analysis is shown, but it was not saved.",
  );
}
