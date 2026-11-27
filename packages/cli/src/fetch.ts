import nodePath from "node:path";
import {
  ARTIFACTS_PER_PAGE,
  artifactFileName,
  artifactSkipReason,
  type Bundle,
  type BundleMeta,
  describeRun,
  extractZip,
  GithubError,
  type GithubRun,
  JunitParseError,
  MAX_BUNDLE_CHARS,
  MAX_BUNDLE_FILES,
  MAX_TOTAL_DOWNLOAD_BYTES,
  parseJunit,
  type RepoRef,
  runHint,
  singleLine,
} from "@ftd/core";
import { dropUntilFits, FILE_OVERHEAD, RUN_OVERHEAD } from "./collect";
import type { NodeGithubClient } from "./github-node";

export interface FetchOptions {
  repo: RepoRef;
  runs: number;
  workflow?: string | undefined;
  branch?: string | undefined;
  /** Case-insensitive part of an artifact name; undefined keeps every artifact. */
  artifact?: string | undefined;
  output: string;
}

export interface FetchDeps {
  client: NodeGithubClient;
  cwd: string;
  /** Progress lines ("run #123: 2 artifacts, 14 reports"). */
  log: (line: string) => void;
  /** Problems that do not stop the fetch. */
  warn: (line: string) => void;
  /** Largest bundle text in characters (the app's limit); tests use a small one. */
  maxBundleChars?: number;
}

export interface FetchResult {
  /** Undefined when no usable report was found; nothing is written then. */
  bundle?: Bundle;
  outputPath: string;
  runs: number;
  files: number;
  skipped: number;
  /** Set when every further request would fail the same way; the bundle holds what came before. */
  fatal?: GithubError;
}

/** Runs that never produced reports worth reading. */
const UNFINISHED = new Set(["cancelled", "skipped", "startup_failure"]);

/** Text from GitHub or from inside a zip is untrusted: one plain line before it reaches a terminal. */
const plain = (text: string) => singleLine(text, 300);

function metaOf(run: GithubRun): BundleMeta {
  const { label, commit, branch, startedAt, ciRunUrl } = runHint(run);
  return {
    label,
    ...(commit === undefined ? {} : { commit }),
    ...(branch === undefined ? {} : { branch }),
    ...(startedAt === undefined ? {} : { startedAt }),
    ...(ciRunUrl === undefined ? {} : { ciRunUrl }),
  };
}

const byName = (a: { name: string }, b: { name: string }) =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : 0;

/**
 * Lists the newest finished runs, downloads every artifact of each (one request after the other),
 * keeps the `.xml` reports that parse as JUnit and returns one bundle run per GitHub run. A problem
 * with one run or artifact is a warning and the fetch goes on; a bad token, a rate limit or no
 * network ends it with what was fetched so far. An error while listing the runs is thrown.
 */
export async function fetchBundle(options: FetchOptions, deps: FetchDeps): Promise<FetchResult> {
  const { client, log } = deps;
  const warn = (line: string) => deps.warn(plain(line));
  const maxChars = deps.maxBundleChars ?? MAX_BUNDLE_CHARS;
  const outputPath = nodePath.resolve(deps.cwd, options.output);
  const filter = options.artifact?.trim().toLowerCase() ?? "";

  const listed = await client.listRuns({
    ...options.repo,
    workflow: options.workflow,
    branch: options.branch,
    count: options.runs,
  });
  const runs = listed.filter((run) => !UNFINISHED.has(run.conclusion ?? ""));
  if (runs.length < listed.length) {
    log(`Left out ${listed.length - runs.length} cancelled, skipped or never started runs.`);
  }
  log(`Found ${runs.length} finished ${runs.length === 1 ? "run" : "runs"}.`);

  const collected: { run: GithubRun; files: { name: string; text: string }[] }[] = [];
  let downloadedBytes = 0;
  let extractedBytes = 0;
  // Size of the JSON the app will read: escaped text, not raw bytes (quotes and newlines grow).
  let jsonChars = 0;
  let fileCount = 0;
  let skipped = 0;
  let fatal: GithubError | undefined;

  for (const [index, run] of runs.entries()) {
    const runName = describeRun(run);
    const files: { name: string; text: string }[] = [];
    const skip = (what: string, reason: string) => {
      warn(`${runName}: ${what}${reason}`);
      skipped += 1;
    };
    let artifactCount = 0;
    try {
      const { artifacts: all, truncated } = await client.listArtifacts(options.repo, run.id);
      const named = filter === "" ? all : all.filter((a) => a.name.toLowerCase().includes(filter));
      if (all.length === 0) warn(`${runName}: the run has no artifacts.`);
      else if (named.length === 0) warn(`${runName}: no artifact name contains "${filter}".`);
      if (truncated) {
        warn(
          `${runName}: more than ${ARTIFACTS_PER_PAGE} artifacts; only the first ${ARTIFACTS_PER_PAGE} were read.`,
        );
      }
      const taken = new Set<string>();
      for (const artifact of named) {
        const label = `artifact ${artifact.name}: `;
        const skipReason = artifactSkipReason(artifact, downloadedBytes);
        if (skipReason !== undefined) {
          skip(label, skipReason);
          continue;
        }
        try {
          const data = await client.downloadArtifact(options.repo, artifact.id);
          downloadedBytes += data.byteLength;
          const zipName = artifactFileName(artifact, taken);
          taken.add(zipName);
          artifactCount += 1;
          const extracted = extractZip(data, zipName.replace(/\.zip$/, ""), {
            maxTotalBytes: Math.max(0, MAX_TOTAL_DOWNLOAD_BYTES - extractedBytes),
          });
          extractedBytes += extracted.bytes;
          for (const refused of extracted.skipped) skip(`${refused.file}: `, refused.reason);
          for (const file of extracted.files) {
            const cost =
              JSON.stringify(file.text).length + JSON.stringify(file.path).length + FILE_OVERHEAD;
            const runCost = files.length === 0 ? RUN_OVERHEAD : 0;
            try {
              parseJunit(file.text, { fileName: file.path });
            } catch (error) {
              const why = error instanceof JunitParseError ? error.code : "unreadable";
              skip(`${file.path}: `, `not a usable JUnit report (${why}).`);
              continue;
            }
            if (fileCount >= MAX_BUNDLE_FILES) {
              skip(`${file.path}: `, `the bundle already has ${MAX_BUNDLE_FILES} files.`);
            } else if (jsonChars + runCost + cost > maxChars) {
              skip(
                `${file.path}: `,
                `the bundle would be over ${Math.round(maxChars / 1048576)} MB of JSON.`,
              );
            } else {
              files.push({ name: file.path, text: file.text });
              jsonChars += runCost + cost;
              fileCount += 1;
            }
          }
        } catch (error) {
          if (!(error instanceof GithubError)) throw error;
          skip(label, error.message);
          if (error.fatal) {
            fatal = error;
            break;
          }
        }
      }
    } catch (error) {
      if (!(error instanceof GithubError)) throw error;
      warn(`${runName}: ${error.message}`);
      skipped += 1;
      if (error.fatal) fatal = error;
    }
    log(
      `run #${run.runNumber}: ${artifactCount} ${artifactCount === 1 ? "artifact" : "artifacts"}, ${files.length} ${files.length === 1 ? "report" : "reports"}`,
    );
    if (files.length > 0) collected.push({ run, files });
    if (fatal !== undefined) {
      const left = runs.length - index - 1;
      if (left > 0) {
        warn(
          `Stopped early: ${left} more ${left === 1 ? "run was" : "runs were"} not fetched because every further request would fail the same way.`,
        );
      }
      break;
    }
  }

  if (collected.length === 0) {
    return { outputPath, runs: 0, files: 0, skipped, ...(fatal === undefined ? {} : { fatal }) };
  }
  const bundle: Bundle = {
    format: "ftd-bundle",
    version: 1,
    runs: collected
      .sort((a, b) => a.run.runNumber - b.run.runNumber)
      .map(({ run, files }) => ({
        meta: metaOf(run),
        files: files.sort(byName).map((file) => ({ name: file.name, content: file.text })),
      })),
  };
  for (const name of dropUntilFits(bundle, maxChars)) {
    warn(`${name}: dropped, the bundle would be over the size limit.`);
    skipped += 1;
  }
  const count = bundle.runs.reduce((sum, run) => sum + run.files.length, 0);
  if (count === 0) {
    return { outputPath, runs: 0, files: 0, skipped, ...(fatal === undefined ? {} : { fatal }) };
  }
  return {
    bundle,
    outputPath,
    runs: bundle.runs.length,
    files: count,
    skipped,
    ...(fatal === undefined ? {} : { fatal }),
  };
}
