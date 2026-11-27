/**
 * Pure helpers for the GitHub Actions fetch (FR-11): validation, URLs, mapping a workflow run to
 * run metadata, and readable errors. No network and no token in here.
 */

import { singleLine } from "../export/escape";

export const API_ORIGIN = "https://api.github.com";
export const ARTIFACTS_PER_PAGE = 100;
export const MIN_RUNS = 1;
export const MAX_RUNS = 50;
export const DEFAULT_RUNS = 15;
/** One artifact zip over this is skipped (its XML would be refused by the zip rules anyway). */
export const MAX_ARTIFACT_BYTES = 100 * 1024 * 1024;
/** Zip bytes taken from GitHub in one fetch; the import's own 200 MB cap applies to the contents. */
export const MAX_TOTAL_DOWNLOAD_BYTES = 200 * 1024 * 1024;

const REPO_PATTERN = /^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/;
const WORKFLOW_PATTERN = /^[A-Za-z0-9._-]+$/;

export interface RepoRef {
  owner: string;
  repo: string;
}

/** `owner/repo`, nothing else: it ends up in a URL path, so it must not be able to change it. */
export function parseRepo(input: string): RepoRef | undefined {
  const match = REPO_PATTERN.exec(input.trim());
  if (match === null) return undefined;
  const [, owner, repo] = match;
  if (owner === undefined || repo === undefined || repo === "." || repo === "..") return undefined;
  return { owner, repo };
}

/** A workflow file name (`ci.yml`) or numeric id. Empty means "all workflows". */
export const isValidWorkflow = (input: string): boolean => WORKFLOW_PATTERN.test(input.trim());

export function parseRunCount(input: string): number | undefined {
  const text = input.trim();
  if (!/^\d+$/.test(text)) return undefined;
  const count = Number(text);
  return count >= MIN_RUNS && count <= MAX_RUNS ? count : undefined;
}

export interface RunsQuery extends RepoRef {
  /** File name or id; empty or undefined lists the runs of every workflow. */
  workflow?: string | undefined;
  branch?: string | undefined;
  count: number;
}

const repoPath = ({ owner, repo }: RepoRef) =>
  `${API_ORIGIN}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

/** `encodeURIComponent` throws on a lone surrogate; `URLSearchParams` turned it into U+FFFD, so does this. */
const withoutLoneSurrogates = (value: string): string =>
  value.replace(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
    "\uFFFD",
  );

/** Same output as `URLSearchParams`: space is `+`, and `!'()~` are escaped. (core has no DOM types.) */
const formEncode = (value: string): string =>
  encodeURIComponent(withoutLoneSurrogates(value))
    .replace(/%20/g, "+")
    .replace(/[!'()~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export function runsUrl(query: RunsQuery): string {
  const workflow = query.workflow?.trim();
  const base =
    workflow === undefined || workflow === ""
      ? `${repoPath(query)}/actions/runs`
      : `${repoPath(query)}/actions/workflows/${encodeURIComponent(workflow)}/runs`;
  const params = [`per_page=${query.count}`, "status=completed"];
  const branch = query.branch?.trim();
  if (branch) params.push(`branch=${formEncode(branch)}`);
  return `${base}?${params.join("&")}`;
}

export const artifactsUrl = (repo: RepoRef, runId: number): string =>
  `${repoPath(repo)}/actions/runs/${runId}/artifacts?per_page=${ARTIFACTS_PER_PAGE}`;

export const artifactZipUrl = (repo: RepoRef, artifactId: number): string =>
  `${repoPath(repo)}/actions/artifacts/${artifactId}/zip`;

export interface GithubRun {
  id: number;
  runNumber: number;
  title: string;
  branch: string | undefined;
  commit: string | undefined;
  startedAt: string | undefined;
  url: string | undefined;
  conclusion: string | undefined;
}

export interface GithubArtifact {
  id: number;
  name: string;
  /** Undefined when GitHub sent no valid size. */
  sizeBytes: number | undefined;
  expired: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const MAX_TITLE = 200;
const MAX_BRANCH = 255;
const shortText = (value: string | undefined, max: number) =>
  value === undefined ? undefined : singleLine(value, max) || undefined;
const text = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;
const id = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;

/** The answer comes from the network, so every field is checked. Rows without an id are dropped. */
export function parseRuns(json: unknown): GithubRun[] {
  if (!isRecord(json) || !Array.isArray(json.workflow_runs)) {
    throw new Error("GitHub sent an answer this app does not understand (no list of runs).");
  }
  const runs: GithubRun[] = [];
  for (const raw of json.workflow_runs as unknown[]) {
    if (!isRecord(raw)) continue;
    const runId = id(raw.id);
    if (runId === undefined) continue;
    runs.push({
      id: runId,
      runNumber: id(raw.run_number) ?? runId,
      title: singleLine(text(raw.display_title) ?? text(raw.name) ?? `Run ${runId}`, MAX_TITLE),
      branch: shortText(text(raw.head_branch), MAX_BRANCH),
      commit: text(raw.head_sha),
      startedAt: text(raw.run_started_at) ?? text(raw.created_at),
      url: text(raw.html_url),
      conclusion: text(raw.conclusion),
    });
  }
  return runs;
}

/** `truncated` is true when GitHub has more artifacts than the one page of 100 that is read. */
export function parseArtifacts(json: unknown): { artifacts: GithubArtifact[]; truncated: boolean } {
  if (!isRecord(json) || !Array.isArray(json.artifacts)) {
    throw new Error("GitHub sent an answer this app does not understand (no list of artifacts).");
  }
  const artifacts: GithubArtifact[] = [];
  for (const raw of json.artifacts as unknown[]) {
    if (!isRecord(raw)) continue;
    const artifactId = id(raw.id);
    if (artifactId === undefined) continue;
    artifacts.push({
      id: artifactId,
      name: shortText(text(raw.name), MAX_TITLE) ?? `artifact-${artifactId}`,
      sizeBytes:
        typeof raw.size_in_bytes === "number" &&
        Number.isSafeInteger(raw.size_in_bytes) &&
        raw.size_in_bytes >= 0
          ? raw.size_in_bytes
          : undefined,
      expired: raw.expired === true,
    });
  }
  const total = typeof json.total_count === "number" ? json.total_count : artifacts.length;
  return { artifacts, truncated: total > ARTIFACTS_PER_PAGE };
}

const GITHUB_PAGE =
  /^https:\/\/(?:[^\s/?#@]*@)?github\.com(?::\d{1,5})?(\/[^\s?#]*)?(?:[?#]\S*)?$/i;

/** Only the plain run page on github.com: https, no credentials, no query, no fragment. (core has no `URL` type.) */
export function sanitizeCiRunUrl(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const match = GITHUB_PAGE.exec(raw.trim());
  if (match === null) return undefined;
  const path = match[1] ?? "";
  // A dot segment could be spelled %2e%2e too; none is kept.
  if (path.toLowerCase().replaceAll("%2e", ".").split("/").includes("..")) return undefined;
  return `https://github.com${path}`;
}

const HEX_SHA = /^[0-9a-f]{7,64}$/i;

/** Metadata hints for one run; keys follow `AnalyzeRun.name`. */
export interface RunHint {
  label: string;
  source: "github";
  commit?: string;
  branch?: string;
  startedAt?: string;
  ciRunUrl?: string;
}

/**
 * Every file of a run is put under this folder name. It matches the `run-<n>` folder rule of
 * the grouping (FR-1), so one GitHub run becomes one run, whatever its artifacts are called.
 */
export const runFolder = (run: GithubRun): string => `run-${run.id}`;

export function runHint(run: GithubRun): RunHint {
  const ciRunUrl = sanitizeCiRunUrl(run.url);
  return {
    label: `#${run.runNumber}`,
    source: "github",
    ...(run.commit !== undefined && HEX_SHA.test(run.commit)
      ? { commit: run.commit.toLowerCase() }
      : {}),
    ...(run.branch === undefined ? {} : { branch: run.branch }),
    ...(run.startedAt === undefined || Number.isNaN(Date.parse(run.startedAt))
      ? {}
      : { startedAt: new Date(run.startedAt).toISOString() }),
    ...(ciRunUrl === undefined ? {} : { ciRunUrl }),
  };
}

/** Name used in messages: "run #123 (Fix login)". Cut and on one line, since it comes from GitHub. */
export function describeRun(run: GithubRun): string {
  const title = run.title.replace(/\s+/g, " ").trim();
  const short = title.length > 60 ? `${title.slice(0, 59)}…` : title;
  return `run #${run.runNumber} (${short})`;
}

export function shortSha(commit: string | undefined): string {
  return commit === undefined ? "unknown" : commit.slice(0, 7);
}

/** An artifact becomes `<run folder>/<this>.zip`; the name is made safe for a path. */
export function artifactFileName(artifact: GithubArtifact, taken: ReadonlySet<string>): string {
  const safe = artifact.name.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 80) || "artifact";
  const name = `${safe}.zip`;
  return taken.has(name) ? `${safe}-${artifact.id}.zip` : name;
}

export interface RateLimit {
  remaining: number;
  limit: number;
  /** Seconds since 1970, from `x-ratelimit-reset`. */
  resetsAt: number | undefined;
}

export function readRateLimit(headers: {
  get(name: string): string | null;
}): RateLimit | undefined {
  const remaining = Number(headers.get("x-ratelimit-remaining"));
  const limit = Number(headers.get("x-ratelimit-limit"));
  if (headers.get("x-ratelimit-remaining") === null || Number.isNaN(remaining)) return undefined;
  const reset = Number(headers.get("x-ratelimit-reset"));
  return {
    remaining,
    limit: Number.isNaN(limit) ? remaining : limit,
    resetsAt: headers.get("x-ratelimit-reset") === null || Number.isNaN(reset) ? undefined : reset,
  };
}

export const describeRateLimit = (rate: RateLimit): string =>
  `GitHub allows ${rate.limit.toLocaleString("en-US")} requests an hour for this token; ${rate.remaining.toLocaleString("en-US")} left.`;

/** A readable reason for a failed GitHub answer. Never includes the token or the request headers. */
export const readRetryAfter = (headers: {
  get(name: string): string | null;
}): number | undefined => {
  const raw = headers.get("retry-after");
  const seconds = raw === null ? Number.NaN : Number(raw);
  return Number.isFinite(seconds) && seconds >= 0 ? Math.ceil(seconds) : undefined;
};

/** Primary limit (none left), secondary limit (`retry-after`) or too many requests (429). */
export const isRateLimited = (
  status: number,
  rate: RateLimit | undefined,
  retryAfter: number | undefined,
): boolean =>
  status === 429 ||
  (status === 403 && ((rate !== undefined && rate.remaining === 0) || retryAfter !== undefined));

export function describeHttpFailure(
  status: number,
  rate: RateLimit | undefined,
  what: "runs" | "artifacts" | "download",
  retryAfter?: number,
): string {
  if (isRateLimited(status, rate, retryAfter) && !(rate !== undefined && rate.remaining === 0)) {
    return retryAfter === undefined
      ? "GitHub's rate limit stopped the request (429). Wait a minute and try again."
      : `GitHub is limiting requests (secondary rate limit). Wait ${retryAfter} seconds and try again.`;
  }
  if (isRateLimited(status, rate, retryAfter)) {
    const when =
      rate?.resetsAt === undefined
        ? "later"
        : `after ${new Date(rate.resetsAt * 1000).toISOString().slice(11, 16)} UTC`;
    return `GitHub's rate limit is used up (0 requests left). Try again ${when}.`;
  }
  switch (status) {
    case 401:
      return "GitHub did not accept the token (401). Check that it is typed in full, has not expired and was not revoked.";
    case 403:
      return "GitHub refused access (403). The token needs read access to Actions (Metadata read is added automatically), and an organization may require approval of the token.";
    case 404:
      return what === "download"
        ? "Not found (404). The artifact was deleted, or the token cannot see this repository."
        : "Not found (404). Check the owner, repository, workflow and branch, and that the token can see a private repository.";
    case 410:
      return "The artifact has expired (410) and is no longer on GitHub.";
    default:
      return `GitHub answered with HTTP ${status}.`;
  }
}

export const ARTIFACT_TOO_BIG = "Skipped: the artifact is over the 100 MB limit.";

const sizeMb = (bytes: number) => `${Math.max(1, Math.round(bytes / 1048576))} MB`;

/**
 * Why an artifact is not downloaded, or undefined when it should be. `downloadedBytes` is what
 * the fetch has taken so far (the 200 MB total cap).
 */
export function artifactSkipReason(
  artifact: GithubArtifact,
  downloadedBytes: number,
): string | undefined {
  if (artifact.expired) return "The artifact has expired and is no longer on GitHub.";
  if (artifact.sizeBytes === undefined) {
    return "Skipped: GitHub did not report a valid size for the artifact.";
  }
  if (artifact.sizeBytes > MAX_ARTIFACT_BYTES) {
    return `Skipped: the artifact is ${sizeMb(artifact.sizeBytes)}, over the 100 MB limit.`;
  }
  if (downloadedBytes + artifact.sizeBytes > MAX_TOTAL_DOWNLOAD_BYTES) {
    return "Skipped: the fetch is over 200 MB in total.";
  }
  return undefined;
}

export const NETWORK_FAILURE =
  "Could not reach GitHub. Check your connection, and that no extension or firewall blocks api.github.com.";

export class GithubError extends Error {
  readonly status: number | undefined;
  /** True when every further request would fail the same way (bad token, rate limit, no network). */
  readonly fatal: boolean;
  constructor(message: string, status?: number, fatal = false) {
    super(message);
    this.name = "GithubError";
    this.status = status;
    this.fatal = fatal;
  }
}
