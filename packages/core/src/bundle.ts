import { z } from "zod";
import type { AnalyzeRun } from "./analyze";
import { normalizeCommit, normalizeTimestamp } from "./merge";
import { isRecord, sortKeys } from "./merge/stable-json";
import type { RunMeta } from "./model/types";

export const BUNDLE_FORMAT = "ftd-bundle";
export const BUNDLE_VERSION = 1;
export const BUNDLE_EXTENSION = ".ftd.json";
/** Same limits as the project file and the import budget. */
export const MAX_BUNDLE_RUNS = 2_000;
export const MAX_BUNDLE_FILES = 20_000;
export const MAX_BUNDLE_FILE_CHARS = 50 * 1024 * 1024;
export const MAX_BUNDLE_CHARS = 200 * 1024 * 1024;
const MAX_SHORT_TEXT = 4096;
const MAX_FILE_NAME = 1024;
const MAX_URL = 2048;

const BundleMetaSchema = z.object({
  label: z.string().min(1).max(MAX_SHORT_TEXT).optional(),
  commit: z.string().min(1).max(MAX_SHORT_TEXT).optional(),
  branch: z.string().min(1).max(MAX_SHORT_TEXT).optional(),
  startedAt: z.string().min(1).max(MAX_SHORT_TEXT).optional(),
  ciRunUrl: z.string().min(1).max(MAX_URL).optional(),
});

const BundleFileSchema = z.object({
  /** Relative path with `/` separators. */
  name: z.string().min(1).max(MAX_FILE_NAME),
  content: z.string().max(MAX_BUNDLE_FILE_CHARS),
});

export const BundleSchema = z.object({
  format: z.literal(BUNDLE_FORMAT),
  version: z.literal(BUNDLE_VERSION),
  runs: z
    .array(
      z.object({
        meta: BundleMetaSchema,
        files: z.array(BundleFileSchema).min(1).max(MAX_BUNDLE_FILES),
      }),
    )
    .max(MAX_BUNDLE_RUNS),
});

export type Bundle = z.infer<typeof BundleSchema>;
export type BundleMeta = z.infer<typeof BundleMetaSchema>;

/** The message is safe to show to a person; it never contains file content. */
export class BundleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BundleError";
  }
}

const NOT_A_BUNDLE = "Not a Flaky Test Detective bundle";

const countOf = (value: unknown): number => (Array.isArray(value) ? value.length : 0);

/** Same data, same bytes: object keys are sorted and the output is indented. */
export function bundleText(bundle: Bundle): string {
  return `${JSON.stringify(sortKeys(bundle), null, 1)}\n`;
}

/**
 * Text of a `.ftd.json` file to a checked bundle. Throws `BundleError`. The text is only
 * `JSON.parse`d and validated, never evaluated.
 */
export function parseBundleText(text: string, maxChars: number = MAX_BUNDLE_CHARS): Bundle {
  if (text.length > maxChars) {
    throw new BundleError(`Bundle is over ${Math.round(maxChars / 1048576)} MB`);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new BundleError("Not valid JSON");
  }
  if (!isRecord(json) || json.format !== BUNDLE_FORMAT) throw new BundleError(NOT_A_BUNDLE);
  if (json.version !== BUNDLE_VERSION) {
    throw new BundleError(
      typeof json.version === "number" && json.version > BUNDLE_VERSION
        ? `This bundle is version ${json.version}, from a newer tool. This app reads version ${BUNDLE_VERSION}. Update and try again.`
        : "Unknown bundle version",
    );
  }
  const runs = Array.isArray(json.runs) ? json.runs : [];
  if (runs.length > MAX_BUNDLE_RUNS) {
    throw new BundleError(
      `The bundle has more than ${MAX_BUNDLE_RUNS.toLocaleString("en-US")} runs`,
    );
  }
  const files = runs.reduce<number>(
    (sum, run) => sum + (isRecord(run) ? countOf(run.files) : 0),
    0,
  );
  if (files > MAX_BUNDLE_FILES) {
    throw new BundleError(
      `The bundle has more than ${MAX_BUNDLE_FILES.toLocaleString("en-US")} files`,
    );
  }
  const parsed = BundleSchema.safeParse(json);
  if (!parsed.success) throw new BundleError("The bundle is damaged or incomplete");
  return parsed.data;
}

/**
 * Only the plain run page: https, a host name, no credentials, no query, no fragment. Anything
 * else (http, javascript:, user@host, spaces) is dropped rather than repaired.
 */
export function cleanCiRunUrl(raw: string | undefined): string | undefined {
  if (raw === undefined || raw.length > MAX_URL) return undefined;
  const match =
    /^https:\/\/([A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?(?::\d{1,5})?)(\/[^\s?#]*)?(?:[?#]\S*)?$/.exec(
      raw.trim(),
    );
  return match ? `https://${match[1]}${match[2] ?? ""}` : undefined;
}

const toPosix = (name: string): string =>
  name.replaceAll("\\", "/").replace(/^\/+/, "") || "report.xml";

/** Metadata a bundle claims for one run, with every value checked; a bad one is dropped (FR-4: never guess). */
export function bundleRunHint(meta: BundleMeta): Partial<RunMeta> {
  const commit = meta.commit === undefined ? undefined : normalizeCommit(meta.commit);
  const startedAt = meta.startedAt === undefined ? undefined : normalizeTimestamp(meta.startedAt);
  const ciRunUrl = cleanCiRunUrl(meta.ciRunUrl);
  return {
    source: "bundle",
    ...(meta.label === undefined ? {} : { label: meta.label }),
    ...(commit === undefined ? {} : { commit }),
    ...(meta.branch === undefined ? {} : { branch: meta.branch }),
    ...(startedAt === undefined ? {} : { startedAt }),
    ...(ciRunUrl === undefined ? {} : { ciRunUrl }),
  };
}

/**
 * Bundle runs as analyzer input plus their hints. Run names are `<source>#<n>` so they cannot
 * collide with runs from other files of the same import.
 */
export function bundleToRuns(
  bundle: Bundle,
  source: string,
): { runs: AnalyzeRun[]; hints: Record<string, Partial<RunMeta>> } {
  const runs: AnalyzeRun[] = [];
  const hints: Record<string, Partial<RunMeta>> = {};
  for (const [index, run] of bundle.runs.entries()) {
    const name = `${source}#${index + 1}`;
    runs.push({
      name,
      files: run.files.map((file) => ({ name: toPosix(file.name), text: file.content })),
    });
    hints[name] = bundleRunHint(run.meta);
  }
  return { runs, hints };
}
