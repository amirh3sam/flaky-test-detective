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

/** Tests and results are only unique inside a project, so they carry its id in their key. */
export type StoredTest = TestCase & { projectId: string };
export type StoredResult = Result & { projectId: string };

/** What IndexedDB holds for the project, as read: not yet checked, not yet in merge order. */
export interface SavedRecords {
  runs: Run[];
  tests: StoredTest[];
  results: StoredResult[];
}

export interface SavePlan {
  runs: Run[];
  tests: StoredTest[];
  results: StoredResult[];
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
  const results = merge.results
    .filter((result) => fresh.has(result.runId))
    .map((result) => ({ ...result, projectId }));
  const used = new Set(results.map((result) => result.testId));
  const tests = merge.tests
    .filter((test) => used.has(test.id) && !existing.testIds.has(test.id))
    .map((test) => ({ ...test, projectId }));
  return { runs, tests, results, addedRuns: runs.length };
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

/** Saved data is read from the user's disk, so every record is checked before it is used. */
function checkRecords(
  records: { runs: Run[]; tests: StoredTest[]; results: StoredResult[] },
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
    if (!ResultSchema.safeParse(result).success || result.projectId !== projectId) throw damaged();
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
      results: records.results.map(withoutProject),
    },
  );
}

export type StorageProblem = "unavailable" | "quota" | "damaged" | "other";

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
  if (isNamed(error, "SecurityError")) {
    return new StorageError("unavailable", UNAVAILABLE_MESSAGE);
  }
  return new StorageError(
    "other",
    "Saving in this browser failed. The analysis is shown, but it was not saved.",
  );
}
