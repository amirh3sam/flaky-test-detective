import {
  ARTIFACT_TOO_BIG,
  artifactsUrl,
  artifactZipUrl,
  describeHttpFailure,
  type GithubArtifact,
  GithubError,
  type GithubRun,
  isRateLimited,
  MAX_ARTIFACT_BYTES,
  NETWORK_FAILURE,
  parseArtifacts,
  parseRuns,
  type RepoRef,
  type RunsQuery,
  readRateLimit,
  readRetryAfter,
  runsUrl,
} from "@ftd/core";

export type Fetcher = typeof fetch;

export interface NodeGithubClient {
  listRuns(query: RunsQuery): Promise<GithubRun[]>;
  listArtifacts(
    repo: RepoRef,
    runId: number,
  ): Promise<{ artifacts: GithubArtifact[]; truncated: boolean }>;
  /** The zip bytes. GitHub answers with a redirect to its storage host, which fetch follows. */
  downloadArtifact(repo: RepoRef, artifactId: number): Promise<Uint8Array>;
}

/** Connect plus response headers, and the longest silence while a body is read. */
export interface Timeouts {
  headersMs: number;
  idleMs: number;
}
const DEFAULT_TIMEOUTS: Timeouts = { headersMs: 60_000, idleMs: 60_000 };
const MAX_JSON_BYTES = 16 * 1024 * 1024;

/** The token cannot be sent as a header value (a space or a line break inside it, for example). */
export class TokenFormatError extends Error {
  constructor() {
    super("The token contains characters that are not allowed");
    this.name = "TokenFormatError";
  }
}

/**
 * Reads the body, but stops as soon as it is over `max` bytes (so a huge download never fills
 * memory) or when no bytes arrive for `idleMs` (so a slow but moving download still finishes).
 */
async function readCapped(response: Response, max: number, idleMs: number): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  if (reader === undefined) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const idle = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("idle")), idleMs);
    });
    let step: Awaited<ReturnType<typeof reader.read>>;
    try {
      step = await Promise.race([reader.read(), idle]);
    } catch (error) {
      await reader.cancel().catch(() => {});
      throw error;
    } finally {
      clearTimeout(timer);
    }
    if (step.done) break;
    total += step.value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      throw new GithubError(ARTIFACT_TOO_BIG);
    }
    chunks.push(step.value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * The only code that sends the token, and only as a header to api.github.com (the artifact
 * download is redirected to GitHub's storage host; fetch drops the Authorization header on a
 * redirect to another origin, which a test checks). The token is never put in a URL, an error or
 * a log: error texts come from core and are built from the HTTP status only.
 */
export function createNodeGithubClient(
  token: string,
  fetcher: Fetcher = fetch,
  timeouts: Timeouts = DEFAULT_TIMEOUTS,
): NodeGithubClient {
  const secret = token.trim();

  async function send(url: string, what: "runs" | "artifacts" | "download"): Promise<Response> {
    let headers: Headers;
    try {
      headers = new Headers({
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${secret}`,
        "User-Agent": "flaky-test-detective-cli",
        "X-GitHub-Api-Version": "2022-11-28",
      });
    } catch {
      throw new TokenFormatError();
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeouts.headersMs);
    let response: Response;
    try {
      response = await fetcher(url, { method: "GET", headers, signal: controller.signal });
    } catch {
      throw new GithubError(NETWORK_FAILURE, undefined, true);
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      const rate = readRateLimit(response.headers);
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
      const bytes = await readCapped(response, MAX_JSON_BYTES, timeouts.idleMs);
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw new GithubError("GitHub sent an answer that could not be read.");
    }
  };

  return {
    async listRuns(query) {
      return parseRuns(await json(await send(runsUrl(query), "runs")));
    },
    async listArtifacts(repo, runId) {
      return parseArtifacts(await json(await send(artifactsUrl(repo, runId), "artifacts")));
    },
    async downloadArtifact(repo, artifactId) {
      const response = await send(artifactZipUrl(repo, artifactId), "download");
      const declared = response.headers.get("content-length");
      if (declared !== null && Number(declared) > MAX_ARTIFACT_BYTES) {
        await response.body?.cancel().catch(() => {});
        throw new GithubError(ARTIFACT_TOO_BIG);
      }
      try {
        return await readCapped(response, MAX_ARTIFACT_BYTES, timeouts.idleMs);
      } catch (error) {
        if (error instanceof GithubError) throw error;
        throw new GithubError("The download was interrupted.");
      }
    },
  };
}
