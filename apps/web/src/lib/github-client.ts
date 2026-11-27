import type { Collected } from "./collect";
import {
  ARTIFACTS_PER_PAGE,
  artifactFileName,
  artifactsUrl,
  artifactZipUrl,
  describeHttpFailure,
  describeRun,
  type GithubArtifact,
  GithubError,
  type GithubRun,
  isRateLimited,
  MAX_ARTIFACT_BYTES,
  MAX_TOTAL_DOWNLOAD_BYTES,
  NETWORK_FAILURE,
  parseArtifacts,
  parseRuns,
  type RateLimit,
  type RepoRef,
  type RunHint,
  type RunsQuery,
  readRateLimit,
  readRetryAfter,
  runFolder,
  runHint,
  runsUrl,
} from "./github";

type Fetcher = typeof fetch;

export interface GithubClient {
  listRuns(query: RunsQuery, signal?: AbortSignal): Promise<GithubRun[]>;
  listArtifacts(
    repo: RepoRef,
    runId: number,
    signal?: AbortSignal,
  ): Promise<{ artifacts: GithubArtifact[]; truncated: boolean }>;
  /** The zip bytes. GitHub answers with a redirect to its storage host, which fetch follows. */
  downloadArtifact(repo: RepoRef, artifactId: number, signal?: AbortSignal): Promise<ArrayBuffer>;
}

/**
 * The only code that sends the token, and only to api.github.com. The browser drops the
 * Authorization header when the download is redirected to another origin (Fetch standard, step
 * "HTTP-redirect fetch"), so the storage host never sees it. The token is read from `getToken`
 * for each request and is never put in a URL, an error or a log.
 */
export function createGithubClient(
  getToken: () => string,
  onRate?: (rate: RateLimit) => void,
  fetcher: Fetcher = fetch,
): GithubClient {
  async function send(
    url: string,
    what: "runs" | "artifacts" | "download",
    signal: AbortSignal | undefined,
  ): Promise<Response> {
    let response: Response;
    try {
      response = await fetcher(url, {
        method: "GET",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${getToken().trim()}`,
          "X-GitHub-Api-Version": "2022-11-28",
        },
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: signal ?? null,
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new GithubError(NETWORK_FAILURE, undefined, true);
    }
    const rate = readRateLimit(response.headers);
    if (rate !== undefined) onRate?.(rate);
    if (!response.ok) {
      const retryAfter = readRetryAfter(response.headers);
      throw new GithubError(
        describeHttpFailure(response.status, rate, what, retryAfter),
        response.status,
        response.status === 401 || isRateLimited(response.status, rate, retryAfter),
      );
    }
    return response;
  }

  const json = async (response: Response): Promise<unknown> => {
    try {
      return await response.json();
    } catch {
      throw new GithubError("GitHub sent an answer that could not be read.");
    }
  };

  return {
    async listRuns(query, signal) {
      return parseRuns(await json(await send(runsUrl(query), "runs", signal)));
    },
    async listArtifacts(repo, runId, signal) {
      return parseArtifacts(await json(await send(artifactsUrl(repo, runId), "artifacts", signal)));
    },
    async downloadArtifact(repo, artifactId, signal) {
      const response = await send(artifactZipUrl(repo, artifactId), "download", signal);
      const declared = Number(response.headers.get("content-length"));
      if (response.headers.get("content-length") !== null && declared > MAX_ARTIFACT_BYTES) {
        await response.body?.cancel().catch(() => {});
        throw new GithubError(TOO_BIG);
      }
      try {
        const data = await response.arrayBuffer();
        if (data.byteLength > MAX_ARTIFACT_BYTES) throw new GithubError(TOO_BIG);
        return data;
      } catch (error) {
        if (error instanceof GithubError || signal?.aborted) throw error;
        throw new GithubError("The download was interrupted.");
      }
    },
  };
}

export interface FetchProgress {
  label: string;
  done: number;
  total: number;
}

export interface FetchedRuns extends Collected {
  /** Metadata per run folder name, for the analyzer. */
  hints: Record<string, RunHint>;
  /** Runs for which at least one artifact zip was downloaded. */
  downloadedRuns: number;
}

/** Shown when a fetch ends with nothing to import (also by the importer when the zips held no report). */
export const NO_REPORTS =
  "No test reports found in the selected runs. Tip: set the workflow filter (for example ci.yml) or the artifact name.";

const TOO_BIG = "Skipped: the artifact is over the 100 MB limit.";
const SIZE_MB = (bytes: number) => `${Math.max(1, Math.round(bytes / 1048576))} MB`;

/**
 * Downloads every artifact of the chosen runs, one run after the other, and shapes the result like
 * a drop: each zip is a file `run-<id>/<artifact>.zip`, so the normal import path unzips it in the
 * worker (with all zip safety rules) and groups the XML into one run per GitHub run. A problem
 * with one run or artifact is listed with the run named and the others go on. Aborting rejects.
 */
export async function fetchRunArtifacts(
  client: GithubClient,
  repo: RepoRef,
  runs: GithubRun[],
  options: {
    /** Case-insensitive part of an artifact name; empty keeps every artifact. */
    nameFilter?: string;
    signal?: AbortSignal;
    onProgress?: (progress: FetchProgress) => void;
  } = {},
): Promise<FetchedRuns> {
  const out: FetchedRuns = {
    files: [],
    ignored: 0,
    notes: [],
    unreadable: [],
    hints: {},
    downloadedRuns: 0,
  };
  const filter = options.nameFilter?.trim().toLowerCase() ?? "";
  let totalBytes = 0;
  let done = 0;
  const report = (label: string) => options.onProgress?.({ label, done, total: runs.length });

  for (const run of runs) {
    const runName = describeRun(run);
    report(`Fetching ${runName}`);
    const fail = (reason: string, file = runName) => out.unreadable.push({ file, reason });
    let downloaded = 0;
    let fatal: GithubError | undefined;
    try {
      const { artifacts: all, truncated } = await client.listArtifacts(
        repo,
        run.id,
        options.signal,
      );
      const named = filter === "" ? all : all.filter((a) => a.name.toLowerCase().includes(filter));
      if (all.length === 0) {
        fail("The run has no artifacts, so there are no test reports to read.");
      } else if (named.length === 0) {
        fail(`No artifact name contains "${options.nameFilter?.trim()}".`);
      }
      if (truncated) {
        fail(
          `More than ${ARTIFACTS_PER_PAGE} artifacts; only the first ${ARTIFACTS_PER_PAGE} were read.`,
        );
      }
      const taken = new Set<string>();
      for (const artifact of named) {
        const label = `${runName}: ${artifact.name}`;
        if (artifact.expired) {
          fail("The artifact has expired and is no longer on GitHub.", label);
          continue;
        }
        if (artifact.sizeBytes === undefined) {
          fail("Skipped: GitHub did not report a valid size for the artifact.", label);
          continue;
        }
        if (artifact.sizeBytes > MAX_ARTIFACT_BYTES) {
          fail(
            `Skipped: the artifact is ${SIZE_MB(artifact.sizeBytes)}, over the 100 MB limit.`,
            label,
          );
          continue;
        }
        if (totalBytes + artifact.sizeBytes > MAX_TOTAL_DOWNLOAD_BYTES) {
          fail("Skipped: the fetch is over 200 MB in total.", label);
          continue;
        }
        report(`Downloading ${label}`);
        try {
          const data = await client.downloadArtifact(repo, artifact.id, options.signal);
          totalBytes += data.byteLength;
          const name = artifactFileName(artifact, taken);
          taken.add(name);
          const path = `${runFolder(run)}/${name}`;
          out.files.push({ file: new File([data], name, { type: "application/zip" }), path });
          downloaded += 1;
        } catch (error) {
          if (options.signal?.aborted || !(error instanceof GithubError)) throw error;
          fail(error.message, label);
          if (error.fatal) {
            fatal = error;
            break;
          }
        }
      }
    } catch (error) {
      if (options.signal?.aborted || !(error instanceof GithubError)) throw error;
      fail(error.message);
      if (error.fatal) fatal = error;
    }
    if (downloaded > 0) {
      out.hints[runFolder(run)] = runHint(run);
      out.downloadedRuns += 1;
    }
    if (fatal !== undefined) {
      const left = runs.length - done - 1;
      if (left > 0) {
        out.notes.push(
          `Stopped early: ${left} more ${left === 1 ? "run was" : "runs were"} not fetched because every further request would fail the same way.`,
        );
      }
      break;
    }
    done += 1;
    report(`Fetched ${runName}`);
  }
  return out;
}
