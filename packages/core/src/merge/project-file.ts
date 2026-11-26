import { z } from "zod";
import { ResultAttemptSchema, ResultSchema, RunSchema, TestCaseSchema } from "../model/schemas";
import type { MergeResult } from "../model/types";
import { combineMerges } from "./combine";

export const PROJECT_FILE_FORMAT = "ftd-project";
export const PROJECT_FILE_VERSION = 1;
export const PROJECT_FILE_EXTENSION = ".ftd-project.json";
/** Same limits as saved data in the browser. */
export const MAX_PROJECT_RUNS = 2_000;
export const MAX_PROJECT_RESULTS = 2_000_000;

export const MAX_PROJECT_FILE_CHARS = 100 * 1024 * 1024;
/** Limits for file-only strings and lists; the in-memory schemas stay as they are. */
const MAX_SHORT_TEXT = 4096;
const MAX_ID_TEXT = 16_384;
const MAX_PROJECT_NAME = 200;
const MAX_ATTEMPTS = 100;

const short = z.string().max(MAX_SHORT_TEXT);
const FileRunSchema = RunSchema.extend({
  id: z.string().min(1).max(MAX_SHORT_TEXT),
  projectId: z.string().min(1).max(MAX_SHORT_TEXT),
  label: z.string().min(1).max(MAX_SHORT_TEXT),
  commit: z.string().min(1).max(MAX_SHORT_TEXT).optional(),
  branch: z.string().min(1).max(MAX_SHORT_TEXT).optional(),
  ciRunUrl: short.optional(),
});
const FileTestSchema = TestCaseSchema.extend({
  id: z.string().min(1).max(MAX_ID_TEXT),
  family: z.string().min(1).max(MAX_ID_TEXT).optional(),
  suite: z.string().max(MAX_ID_TEXT),
  name: z.string().min(1).max(MAX_ID_TEXT),
  file: z.string().max(MAX_ID_TEXT).optional(),
});
const FileResultSchema = ResultSchema.extend({
  runId: z.string().min(1).max(MAX_SHORT_TEXT),
  testId: z.string().min(1).max(MAX_ID_TEXT),
  attempts: z.array(ResultAttemptSchema).min(1).max(MAX_ATTEMPTS),
});

/** Parsed data only (what IndexedDB holds): no raw XML, no tokens. */
export const ProjectFileSchema = z.object({
  format: z.literal(PROJECT_FILE_FORMAT),
  version: z.literal(PROJECT_FILE_VERSION),
  exportedFrom: z.literal("flaky-test-detective").optional(),
  project: z.object({ name: z.string().max(MAX_PROJECT_NAME) }),
  runs: z.array(FileRunSchema),
  tests: z.array(FileTestSchema),
  results: z.array(FileResultSchema),
});

export type ProjectFile = z.infer<typeof ProjectFileSchema>;

/** The message is safe to show to a person; it never contains file content. */
export class ProjectFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProjectFileError";
  }
}

const NOT_A_PROJECT_FILE = "Not a Flaky Test Detective project file";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Canonical order: runs, tests and results as `combineMerges` orders them. Pure. */
export function toProjectFile(merge: MergeResult, name: string): ProjectFile {
  const ordered = combineMerges({ runs: [], tests: [], results: [] }, merge);
  return {
    format: PROJECT_FILE_FORMAT,
    version: PROJECT_FILE_VERSION,
    exportedFrom: "flaky-test-detective",
    project: { name },
    runs: ordered.runs,
    tests: ordered.tests,
    results: ordered.results,
  };
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (isRecord(value)) {
    // No prototype, so a "__proto__" key is an ordinary own key and cannot change the object.
    const sorted: Record<string, unknown> = Object.create(null);
    for (const key of Object.keys(value).sort()) sorted[key] = sortKeys(value[key]);
    return sorted;
  }
  return value;
}

/** Same data, same bytes: object keys are sorted and the output is indented. */
export function projectFileText(file: ProjectFile): string {
  return `${JSON.stringify(sortKeys(file), null, 1)}\n`;
}

function firstDuplicate(ids: Iterable<string>): string | undefined {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) return id;
    seen.add(id);
  }
  return undefined;
}

/**
 * Checks an untrusted value (already JSON-parsed) and returns its merge. Throws `ProjectFileError`
 * with a plain reason. The value is only read as data, never evaluated.
 */
export function fromProjectFile(json: unknown): MergeResult {
  if (!isRecord(json) || json.format !== PROJECT_FILE_FORMAT) {
    throw new ProjectFileError(NOT_A_PROJECT_FILE);
  }
  if (json.version !== PROJECT_FILE_VERSION) {
    throw new ProjectFileError(
      typeof json.version === "number" && json.version > PROJECT_FILE_VERSION
        ? `This project file is version ${json.version}, from a newer app. This app reads version ${PROJECT_FILE_VERSION}. Update the app and try again.`
        : "Unknown project file version",
    );
  }
  const count = (key: string) => (Array.isArray(json[key]) ? json[key].length : 0);
  if (count("runs") > MAX_PROJECT_RUNS) {
    throw new ProjectFileError(`The project file has more than ${MAX_PROJECT_RUNS} runs`);
  }
  if (count("results") > MAX_PROJECT_RESULTS || count("tests") > MAX_PROJECT_RESULTS) {
    throw new ProjectFileError(
      `The project file has more than ${MAX_PROJECT_RESULTS.toLocaleString("en-US")} results`,
    );
  }
  const parsed = ProjectFileSchema.safeParse(json);
  if (!parsed.success) throw new ProjectFileError("The project file is damaged or incomplete");
  const { runs, tests, results } = parsed.data;

  if (firstDuplicate(runs.map((run) => run.id)) !== undefined) {
    throw new ProjectFileError("The project file lists the same run twice");
  }
  if (firstDuplicate(tests.map((test) => test.id)) !== undefined) {
    throw new ProjectFileError("The project file lists the same test twice");
  }
  if (firstDuplicate(results.map((r) => JSON.stringify([r.runId, r.testId]))) !== undefined) {
    throw new ProjectFileError("The project file has two results for the same test in one run");
  }
  const runIds = new Set(runs.map((run) => run.id));
  const testIds = new Set(tests.map((test) => test.id));
  if (results.some((r) => !runIds.has(r.runId) || !testIds.has(r.testId))) {
    throw new ProjectFileError("The project file has results for a run or test it does not list");
  }
  return combineMerges({ runs: [], tests: [], results: [] }, { runs, tests, results });
}

/** Text of a `.ftd-project.json` file to a merge. Throws `ProjectFileError`. */
export function parseProjectFileText(
  text: string,
  maxChars: number = MAX_PROJECT_FILE_CHARS,
): MergeResult {
  if (text.length > maxChars) {
    throw new ProjectFileError(`Project file is over ${Math.round(maxChars / 1048576)} MB`);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ProjectFileError("Not valid JSON");
  }
  return fromProjectFile(json);
}
