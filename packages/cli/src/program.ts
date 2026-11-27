import {
  CORE_VERSION,
  GithubError,
  isValidWorkflow,
  MAX_RUNS,
  MIN_RUNS,
  normalizeCommit,
  normalizeTimestamp,
  parseRepo,
  parseRunCount,
} from "@ftd/core";
import { Command, CommanderError } from "commander";
import type { Env } from "./ci-env";
import {
  type CollectDeps,
  CollectError,
  type CollectOptions,
  collectBundle,
  type RunPer,
  writeBundle,
} from "./collect";
import { type FetchOptions, fetchBundle } from "./fetch";
import { createNodeGithubClient, type Fetcher, TokenFormatError } from "./github-node";

export const EXIT_NO_REPORTS = 1;
export const EXIT_USAGE = 2;
export const EXIT_IO = 3;
export const DEFAULT_OUTPUT = "bundle.ftd.json";
const MAX_SIZE_MB = 200;
const DEFAULT_FETCH_RUNS = 20;

export interface CliIo {
  env: Env;
  cwd: string;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  /** Tests replace disk access and the size limit. */
  collect?: Pick<CollectDeps, "readText" | "readEventFile" | "maxBundleChars">;
  /** Tests replace the network and the size limit. */
  fetch?: { fetcher?: Fetcher; maxBundleChars?: number };
}

const processIo = (): CliIo => ({
  env: process.env,
  cwd: process.cwd(),
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
});

interface CollectFlags {
  output: string;
  label?: string;
  commit?: string;
  branch?: string;
  startedAt?: string;
  runPer: string;
  maxSize: string;
}

/** Throws a `CommanderError` with exit code 2 and a plain message. */
function usage(command: Command, message: string): never {
  return command.error(`error: ${message}`, { exitCode: EXIT_USAGE, code: "ftd.usage" });
}

/** Fixed text plus the error code: a system message would carry a path. */
export function ioFailure(command: Command, what: string, error: unknown): never {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return command.error(`error: ${typeof code === "string" ? code : "ERROR"} ${what}`, {
    exitCode: EXIT_IO,
    code: "ftd.io",
  });
}

function checkedOptions(command: Command, patterns: string[], flags: CollectFlags): CollectOptions {
  if (!["dir", "file", "all"].includes(flags.runPer)) {
    usage(command, "--run-per must be dir, file or all");
  }
  const maxSizeMb = Number(flags.maxSize);
  if (!Number.isFinite(maxSizeMb) || maxSizeMb <= 0 || maxSizeMb > MAX_SIZE_MB) {
    usage(command, `--max-size must be a number of MB above 0 and up to ${MAX_SIZE_MB}`);
  }
  const commit = flags.commit === undefined ? undefined : normalizeCommit(flags.commit);
  if (flags.commit !== undefined && commit === undefined) {
    usage(command, "--commit must be 7 to 40 hex characters (or 64) with a digit and a letter a-f");
  }
  const startedAt = flags.startedAt === undefined ? undefined : normalizeTimestamp(flags.startedAt);
  if (flags.startedAt !== undefined && startedAt === undefined) {
    usage(command, "--started-at must be an ISO date and time, like 2026-11-26T10:00:00Z");
  }
  if (!flags.output.toLowerCase().endsWith(".json")) usage(command, "-o must be a .json file");
  if (flags.label !== undefined && flags.label.trim() === "") usage(command, "--label is empty");
  if (flags.branch !== undefined && flags.branch.trim() === "") {
    usage(command, "--branch is empty");
  }
  return {
    patterns,
    output: flags.output,
    label: flags.label?.trim(),
    commit,
    branch: flags.branch?.trim(),
    startedAt,
    runPer: flags.runPer as RunPer,
    maxSizeMb,
  };
}

interface FetchFlags {
  runs: string;
  workflow?: string;
  branch?: string;
  artifact?: string;
  output: string;
}

const tokenFrom = (env: Env): string | undefined => {
  for (const name of ["GITHUB_TOKEN", "GH_TOKEN"]) {
    const value = env[name]?.trim();
    if (value !== undefined && value !== "") return value;
  }
  return undefined;
};

function checkedFetchOptions(command: Command, repoText: string, flags: FetchFlags): FetchOptions {
  const repo = parseRepo(repoText);
  if (repo === undefined) usage(command, "the repository must look like owner/repo");
  const runs = parseRunCount(flags.runs);
  if (runs === undefined)
    usage(command, `--runs must be a whole number from ${MIN_RUNS} to ${MAX_RUNS}`);
  if (flags.workflow !== undefined && !isValidWorkflow(flags.workflow)) {
    usage(command, "--workflow must be a workflow file name (like ci.yml) or a numeric id");
  }
  if (flags.branch !== undefined && flags.branch.trim() === "") usage(command, "--branch is empty");
  if (flags.artifact !== undefined && flags.artifact.trim() === "") {
    usage(command, "--artifact is empty");
  }
  if (!flags.output.toLowerCase().endsWith(".json")) usage(command, "-o must be a .json file");
  return {
    repo,
    runs,
    workflow: flags.workflow?.trim(),
    branch: flags.branch?.trim(),
    artifact: flags.artifact?.trim(),
    output: flags.output,
  };
}

export function createProgram(io: CliIo = processIo()): Command {
  const program = new Command()
    .name("flaky-test-detective")
    .description("Collect CI test reports into a bundle for Flaky Test Detective.")
    .version(CORE_VERSION)
    // Commander's own usage errors exit 1; here 1 means "no reports found", so they become 2.
    .exitOverride((error) => {
      throw error.exitCode === 0 || error.code.startsWith("ftd.")
        ? error
        : new CommanderError(EXIT_USAGE, error.code, error.message);
    })
    .configureOutput({ writeOut: io.stdout, writeErr: io.stderr });

  const collect = program
    .command("collect")
    .description("Pack JUnit XML reports into one .ftd.json bundle you can drop into the app")
    .argument("<patterns...>", "files, folders or glob patterns (quote them)")
    .option("-o, --output <file>", "bundle file to write", DEFAULT_OUTPUT)
    .option("--label <text>", "run label (one run only)")
    .option("--commit <sha>", "commit SHA of the runs")
    .option("--branch <name>", "branch of the runs")
    .option("--started-at <iso>", "start time of the runs, ISO 8601")
    .option("--run-per <mode>", "dir (run folders as the app groups them), file or all", "dir")
    .option("--max-size <mb>", `most report data to pack, in MB (up to ${MAX_SIZE_MB})`, "200");
  collect.action(async (patterns: string[], flags: CollectFlags) => {
    const options = checkedOptions(collect, patterns, flags);
    const result = await collectBundle(options, { env: io.env, cwd: io.cwd, ...io.collect }).catch(
      (error: unknown) =>
        error instanceof CollectError
          ? usage(collect, error.message)
          : ioFailure(collect, "could not read the reports", error),
    );
    for (const warning of result.warnings) io.stderr(`warning: ${warning}\n`);
    if (result.bundle === undefined) {
      collect.error("error: no JUnit reports found", {
        exitCode: EXIT_NO_REPORTS,
        code: "ftd.noReports",
      });
      return;
    }
    await writeBundle(result.outputPath, result.bundle).catch((error: unknown) =>
      ioFailure(collect, "could not write the output file", error),
    );
    const shown = options.output;
    const megabytes = (result.bytes / 1048576).toFixed(1);
    io.stderr(
      `Wrote ${shown}: ${result.runs} ${result.runs === 1 ? "run" : "runs"}, ${result.files} ${result.files === 1 ? "file" : "files"} (${megabytes} MB), ${result.skipped} skipped.\n`,
    );
  });

  const fetchCommand = program
    .command("fetch")
    .description("Download test reports from GitHub Actions runs into one .ftd.json bundle")
    .argument("<repo>", "owner/repo on github.com")
    .option(
      "--runs <n>",
      `how many of the newest finished runs to read (${MIN_RUNS} to ${MAX_RUNS})`,
      String(DEFAULT_FETCH_RUNS),
    )
    .option("--workflow <file|id>", "only runs of this workflow, like ci.yml")
    .option("--branch <name>", "only runs of this branch")
    .option("--artifact <text>", "only artifacts whose name contains this text")
    .option("-o, --output <file>", "bundle file to write", DEFAULT_OUTPUT)
    .addHelpText(
      "after",
      "\nThe token is read from the environment variable GITHUB_TOKEN or GH_TOKEN (never a flag, so it stays out of shell history). It needs Actions: read; public repositories need one too.",
    );
  fetchCommand.action(async (repoText: string, flags: FetchFlags) => {
    const options = checkedFetchOptions(fetchCommand, repoText, flags);
    const token = tokenFrom(io.env);
    if (token === undefined) {
      usage(
        fetchCommand,
        "no GitHub token. Set GITHUB_TOKEN or GH_TOKEN (read access to Actions; public repositories need one too)",
      );
    }
    const client = createNodeGithubClient(token, io.fetch?.fetcher);
    const result = await fetchBundle(options, {
      client,
      cwd: io.cwd,
      log: (line) => io.stderr(`${line}\n`),
      warn: (line) => io.stderr(`warning: ${line}\n`),
      ...(io.fetch?.maxBundleChars === undefined
        ? {}
        : { maxBundleChars: io.fetch.maxBundleChars }),
    }).catch((error: unknown) => {
      if (error instanceof TokenFormatError) return usage(fetchCommand, error.message);
      if (!(error instanceof GithubError)) {
        return ioFailure(fetchCommand, "unexpected failure while fetching", error);
      }
      // A bad token or a repository the token cannot see is fixed in the command (2); a rate
      // limit, a network failure or a GitHub error is not (3).
      const fixable =
        error.status === 401 || (!error.fatal && (error.status === 403 || error.status === 404));
      return fetchCommand.error(`error: ${error.message}`, {
        exitCode: fixable ? EXIT_USAGE : EXIT_IO,
        code: fixable ? "ftd.usage" : "ftd.io",
      });
    });
    if (result.bundle !== undefined) {
      await writeBundle(result.outputPath, result.bundle).catch((error: unknown) =>
        ioFailure(fetchCommand, "could not write the output file", error),
      );
      io.stderr(
        `Wrote ${options.output}: ${result.runs} ${result.runs === 1 ? "run" : "runs"}, ${result.files} ${result.files === 1 ? "file" : "files"}, ${result.skipped} skipped.\n`,
      );
    }
    if (result.fatal !== undefined) {
      fetchCommand.error(`error: ${result.fatal.message}`, { exitCode: EXIT_IO, code: "ftd.io" });
      return;
    }
    if (result.bundle === undefined) {
      fetchCommand.error(
        "error: no JUnit reports found in the selected runs. Tip: set --workflow (for example ci.yml) or --artifact",
        { exitCode: EXIT_NO_REPORTS, code: "ftd.noReports" },
      );
    }
  });
  return program;
}
