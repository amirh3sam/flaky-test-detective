import type { Producer, RunMeta } from "../model/types";

interface MetaSuite {
  properties: Record<string, string>;
  timestamp?: string | undefined;
  suites: MetaSuite[];
}

/** Both ParsedReport and AdaptedReport fit; only what metadata needs is read. */
export interface MetaReport {
  properties: Record<string, string>;
  producer?: Producer | undefined;
  suites: MetaSuite[];
}

export interface RunFile {
  /** Path inside the upload or zip, folders included (`/` or `\`). */
  name: string;
  report: MetaReport;
}

/** The metadata of one run. Only `label` is always known. */
export type RunMetaGuess = RunMeta & { label: string };

const COMMIT_KEYS = new Set([
  "git commit",
  "git commit id",
  "git sha",
  "git revision",
  "commit",
  "commit sha",
  "commit id",
  "sha",
  "github sha",
  "ci commit sha",
  "build vcs number",
  "revision",
]);
const BRANCH_KEYS = new Set([
  "branch",
  "branch name",
  "git branch",
  "git branch name",
  "github ref name",
  "ci commit ref name",
  "build source branch name",
]);
const GITHUB_REF = "github ref";

// Keys differ only in case and separators (git.commit, GIT_COMMIT, git-commit).
const normalizeKey = (key: string) =>
  key
    .trim()
    .toLowerCase()
    .replace(/[._-]+/g, " ");

const FULL_SHA_LENGTHS = new Set([40, 64]);

/**
 * Is this path token a commit SHA? Names are noisy, so the rule is strict:
 * - only hex digits, 7 to 40 characters;
 * - a full 40 (or 64) character hex string is always accepted;
 * - a shorter one needs at least one digit AND one letter a-f. That rejects numeric ids such as
 *   CI run numbers (`45663980629`), words made of hex letters (`deadbeef`, `decade`, `facade`),
 *   and short words (`cafe`, under 7). A number like `1e10000` is rejected too.
 * Cost: a real short SHA that happens to be all digits or all letters (about 4% of 7-char SHAs)
 * is missed, and a hex-looking token with both digits and letters (`cafe1234`) is taken.
 * Missing a commit is safe; inventing one is not (FR-4).
 */
export function looksLikeSha(token: string): boolean {
  if (!/^[0-9a-f]{7,40}$/i.test(token)) return false;
  if (FULL_SHA_LENGTHS.has(token.length)) return true;
  if (/^\d+e\d+$/i.test(token)) return false;
  return /\d/.test(token) && /[a-f]/i.test(token);
}

/**
 * An explicit property value gets the same rule as a name token (hex, 40/64 long always, else a
 * digit and a letter), so `revision=1234567` (an SVN revision) is not a commit. Lowercased.
 */
export function normalizeCommit(value: string): string | undefined {
  const trimmed = value.trim();
  const ok = looksLikeSha(trimmed) || /^[0-9a-f]{64}$/i.test(trimmed);
  return ok ? trimmed.toLowerCase() : undefined;
}

const MAX_BRANCH = 256;

function branchFromProperty(key: string, value: string): string | undefined {
  const trimmed = value.trim();
  const prefix = "refs/heads/";
  const isHead = trimmed.startsWith(prefix);
  // GITHUB_REF can also be refs/pull/N/merge or a tag: not a branch.
  if (key === GITHUB_REF && !isHead) return undefined;
  const branch = (isHead ? trimmed.slice(prefix.length) : trimmed).slice(0, MAX_BRANCH);
  return branch === "" ? undefined : branch;
}

function* allProperties(report: MetaReport): Generator<[string, string]> {
  yield* Object.entries(report.properties);
  yield* suiteProperties(report.suites);
}

function* suiteProperties(suites: MetaSuite[]): Generator<[string, string]> {
  for (const suite of suites) {
    yield* Object.entries(suite.properties);
    yield* suiteProperties(suite.suites);
  }
}

function* allTimestamps(suites: MetaSuite[]): Generator<string> {
  for (const suite of suites) {
    if (suite.timestamp !== undefined) yield suite.timestamp;
    yield* allTimestamps(suite.suites);
  }
}

/** The value all candidates agree on; two different values mean the run cannot say. */
function consensus(values: string[]): string | undefined {
  const first = values[0];
  return first !== undefined && values.every((v) => v === first) ? first : undefined;
}

/** Rejects impossible values (Feb 30, hour 24, minute 60, month 13) instead of letting Date roll over. */
function isRealDateTime(date: string, time: string, zone: string): boolean {
  const [year = 0, month = 0, day = 0] = date.split("-").map(Number);
  const [hour = 0, minute = 0, second = 0] = time.split(":").map(Number);
  const probe = new Date(Date.UTC(year, month - 1, day));
  const dateOk =
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day;
  const zoneDigits = zone.replace(/\D/g, "");
  const zoneOk =
    zone.toUpperCase() === "Z" ||
    (Number(zoneDigits.slice(0, 2)) <= 23 && Number(zoneDigits.slice(2)) <= 59);
  return dateOk && hour <= 23 && minute <= 59 && second <= 59 && zoneOk;
}

/**
 * Timestamp to ISO-8601 UTC, or undefined. A timestamp without a zone (Surefire writes local time
 * with none) is read as UTC so the result never depends on the machine running the code.
 * Fractions are cut to milliseconds.
 */
export function normalizeTimestamp(raw: string): string | undefined {
  const match =
    /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)(?:\.(\d+))?\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(
      raw.trim(),
    );
  if (!match) return undefined;
  const [, date = "", time = "", fraction = "", zone = "Z"] = match;
  if (!isRealDateTime(date, time, zone)) return undefined;
  const clock = time.length === 5 ? `${time}:00` : time;
  const millis = fraction.slice(0, 3).padEnd(3, "0");
  const zoneText = /^[+-]\d{4}$/.test(zone)
    ? `${zone.slice(0, 3)}:${zone.slice(3)}`
    : zone.toUpperCase();
  const ms = Date.parse(`${date}T${clock}.${millis}${zoneText}`);
  return Number.isNaN(ms) ? undefined : new Date(ms).toISOString();
}

// A UUID (8-4-4-4-12) is made of hex groups; none of them is a commit.
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

const RUN_FOLDER = /^(run[-_ ]?\d+)(?:[-_. ]|$)/i;

const splitPath = (name: string) => name.split(/[\\/]+/).filter((part) => part !== "");

const stripExtension = (file: string) => file.replace(/\.[A-Za-z0-9]{1,5}$/, "");

/** Folders every file shares, from the top. */
function sharedFolders(files: RunFile[]): string[] {
  const folderLists = files.map((f) => splitPath(f.name).slice(0, -1));
  const [first, ...rest] = folderLists;
  if (!first) return [];
  const shared: string[] = [];
  for (const [index, folder] of first.entries()) {
    if (!rest.every((list) => list[index] === folder)) break;
    shared.push(folder);
  }
  return shared;
}

/** Parts of the path that describe the run: shared folders, plus the file name of a lone file. */
function nameSegments(files: RunFile[]): string[] {
  const folders = sharedFolders(files);
  const only = files.length === 1 ? splitPath(files[0]?.name ?? "").at(-1) : undefined;
  return only === undefined ? folders : [...folders, stripExtension(only)];
}

function shaFromNames(segments: string[]): string | undefined {
  const found = segments
    .map((segment) => segment.replace(UUID, " "))
    .flatMap((segment) => segment.split(/[^0-9A-Za-z]+/))
    .filter(looksLikeSha)
    .map((token) => token.toLowerCase());
  return consensus(found);
}

/**
 * Label: the deepest segment that looks like `run-<n>` / `run<NN>` / `run<NN>-<id>` (the id part
 * is dropped), else the deepest shared folder, else the lone file's name, else "run".
 */
function labelFromNames(segments: string[], files: RunFile[]): string {
  for (const segment of [...segments].reverse()) {
    const run = RUN_FOLDER.exec(segment)?.[1];
    if (run) return run;
  }
  const folder = sharedFolders(files).at(-1);
  if (folder) return folder;
  const only = segments.at(-1);
  return only !== undefined && only !== "" ? only : "run";
}

/**
 * Metadata of one run from its files, field by field, strongest source first:
 * 1. `hints` (GitHub, CLI bundle, or the user);
 * 2. report properties: commit from git.commit / commit / sha / GIT_COMMIT / GITHUB_SHA ... (hex
 *    only), branch from branch / git.branch / GITHUB_REF_NAME ... or GITHUB_REF `refs/heads/x`;
 * 3. folder and file names: `run-<n>`, `run<NN>-<id>` for the label, a `looksLikeSha` token for
 *    the commit;
 * 4. suite timestamps: `startedAt` is the earliest (read as UTC when it has no zone).
 * If files disagree (two commits in one run), that field stays undefined. None of the real
 * fixtures carry a commit or branch property, so for them commit and branch are undefined.
 */
export function runMetaFromFiles(files: RunFile[], hints: Partial<RunMeta> = {}): RunMetaGuess {
  // Sorted copy: the result must not depend on the order a file picker or zip lists files.
  const ordered = [...files].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const commits: string[] = [];
  const branches: string[] = [];
  for (const { report } of ordered) {
    for (const [rawKey, value] of allProperties(report)) {
      const key = normalizeKey(rawKey);
      if (COMMIT_KEYS.has(key)) {
        const commit = normalizeCommit(value);
        if (commit) commits.push(commit);
      } else if (BRANCH_KEYS.has(key) || key === GITHUB_REF) {
        const branch = branchFromProperty(key, value);
        if (branch) branches.push(branch);
      }
    }
  }
  const segments = nameSegments(ordered);
  const startedAt = ordered
    .flatMap(({ report }) => [...allTimestamps(report.suites)])
    .map(normalizeTimestamp)
    .filter((iso): iso is string => iso !== undefined)
    .sort()[0];
  const producers = new Set(ordered.flatMap((f) => (f.report.producer ? [f.report.producer] : [])));
  const producer = producers.size === 1 ? [...producers][0] : undefined;

  const meta: RunMetaGuess = { ...hints, label: hints.label ?? labelFromNames(segments, ordered) };
  const commit = hints.commit ?? consensus(commits) ?? shaFromNames(segments);
  const branch = hints.branch ?? consensus(branches);
  const started = hints.startedAt ?? startedAt;
  const resolvedProducer = hints.producer ?? producer;
  if (commit !== undefined) meta.commit = commit;
  if (branch !== undefined) meta.branch = branch;
  if (started !== undefined) meta.startedAt = started;
  if (resolvedProducer !== undefined) meta.producer = resolvedProducer;
  return meta;
}
