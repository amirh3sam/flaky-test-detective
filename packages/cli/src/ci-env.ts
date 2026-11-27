import { type BundleMeta, cleanCiRunUrl, normalizeCommit } from "@ftd/core";

export type Env = Record<string, string | undefined>;

export interface CiMetadata {
  provider: string;
  meta: BundleMeta;
  /** Plain sentences; they name variables, never print their values. */
  warnings: string[];
}

const read = (env: Env, name: string): string | undefined => {
  const value = env[name]?.trim();
  return value === undefined || value === "" ? undefined : value;
};

const firstOf = (env: Env, names: string[]): { name: string; value: string } | undefined => {
  for (const name of names) {
    const value = read(env, name);
    if (value !== undefined) return { name, value };
  }
  return undefined;
};

/** Reads a file the CI names (GitHub's event payload); undefined when it cannot. */
export type ReadEvent = (path: string) => string | undefined;

interface CommitSource {
  name: string;
  value?: string | undefined;
  /** Why no commit is used, when the CI's own variable would be misleading. */
  warning?: string;
}

const plain =
  (names: string[]) =>
  (env: Env): CommitSource =>
    firstOf(env, names) ?? { name: names[0] ?? "commit" };

/** On pull_request events GITHUB_SHA is a synthetic merge commit nobody can check out from the PR; the head SHA is in the event payload. */
function githubCommit(env: Env, readEvent: ReadEvent): CommitSource {
  const name = "GITHUB_SHA";
  if (!(read(env, "GITHUB_EVENT_NAME") ?? "").startsWith("pull_request")) {
    return firstOf(env, [name]) ?? { name };
  }
  const path = read(env, "GITHUB_EVENT_PATH");
  const text = path === undefined ? undefined : readEvent(path);
  try {
    const head: unknown =
      text === undefined ? undefined : JSON.parse(text)?.pull_request?.head?.sha;
    if (typeof head === "string" && head !== "")
      return { name: "the pull request head SHA", value: head };
  } catch {
    // fall through to the warning
  }
  return {
    name,
    warning:
      "Ignored GITHUB_SHA on a pull request (it is a merge commit) and found no head SHA in GITHUB_EVENT_PATH.",
  };
}

interface Provider {
  name: string;
  /** Set when this CI runs the job. */
  markers: string[];
  /** Where the commit comes from; `value` is raw and checked by the caller. */
  commit: (env: Env, readEvent: ReadEvent) => CommitSource;
  branch: string[];
  /** Build number: shown as `#<number>`. */
  number: string[];
  url: (env: Env) => string | undefined;
}

const PROVIDERS: Provider[] = [
  {
    name: "GitHub Actions",
    markers: ["GITHUB_ACTIONS", "GITHUB_SHA"],
    commit: githubCommit,
    // On pull requests GITHUB_REF_NAME is "<n>/merge"; the head branch is the useful one.
    branch: ["GITHUB_HEAD_REF", "GITHUB_REF_NAME"],
    number: ["GITHUB_RUN_NUMBER", "GITHUB_RUN_ID"],
    url: (env) => {
      const server = read(env, "GITHUB_SERVER_URL");
      const repository = read(env, "GITHUB_REPOSITORY");
      const id = read(env, "GITHUB_RUN_ID");
      return server && repository && id ? `${server}/${repository}/actions/runs/${id}` : undefined;
    },
  },
  {
    name: "GitLab CI",
    markers: ["GITLAB_CI", "CI_COMMIT_SHA"],
    commit: plain(["CI_COMMIT_SHA"]),
    branch: ["CI_COMMIT_REF_NAME"],
    number: ["CI_PIPELINE_IID", "CI_PIPELINE_ID"],
    url: (env) => read(env, "CI_PIPELINE_URL"),
  },
  {
    name: "CircleCI",
    markers: ["CIRCLECI", "CIRCLE_SHA1"],
    commit: plain(["CIRCLE_SHA1"]),
    branch: ["CIRCLE_BRANCH"],
    number: ["CIRCLE_BUILD_NUM"],
    url: (env) => read(env, "CIRCLE_BUILD_URL"),
  },
  {
    name: "Jenkins",
    // Only JENKINS_URL: BUILD_URL and GIT_COMMIT also appear in other tools. On a PR job
    // BRANCH_NAME is "PR-123"; it is kept as the branch label as is.
    markers: ["JENKINS_URL"],
    commit: plain(["GIT_COMMIT"]),
    branch: ["BRANCH_NAME", "GIT_BRANCH"],
    number: ["BUILD_NUMBER"],
    url: (env) => read(env, "BUILD_URL"),
  },
  {
    name: "Azure DevOps",
    markers: ["TF_BUILD", "BUILD_SOURCEVERSION"],
    // On PR builds BUILD_SOURCEVERSION is a merge commit; the PR's own commit is separate.
    commit: plain(["SYSTEM_PULLREQUEST_SOURCECOMMITID", "BUILD_SOURCEVERSION"]),
    branch: ["SYSTEM_PULLREQUEST_SOURCEBRANCH", "BUILD_SOURCEBRANCH", "BUILD_SOURCEBRANCHNAME"],
    number: ["BUILD_BUILDNUMBER"],
    url: () => undefined,
  },
];

/** Jenkins reports `origin/main` and Azure `refs/heads/main`; the branch is `main`. */
const plainBranch = (branch: string): string =>
  branch.replace(/^refs\/heads\//, "").replace(/^origin\//, "");

/**
 * Run metadata from the environment of a known CI (first one found wins). Values that do not
 * pass the same rules as the app (commit: 7 to 40 hex, or 64) are dropped with a warning.
 */
export function ciMetadata(
  env: Env,
  readEvent: ReadEvent = () => undefined,
): CiMetadata | undefined {
  const provider = PROVIDERS.find((p) => p.markers.some((name) => read(env, name) !== undefined));
  if (provider === undefined) return undefined;
  const meta: BundleMeta = {};
  const warnings: string[] = [];

  const commit = provider.commit(env, readEvent);
  if (commit.warning !== undefined) warnings.push(commit.warning);
  else if (commit.value !== undefined) {
    const valid = normalizeCommit(commit.value);
    if (valid === undefined) warnings.push(`Ignored ${commit.name}: not a valid commit SHA.`);
    else meta.commit = valid;
  }
  const branch = firstOf(env, provider.branch);
  if (branch !== undefined) meta.branch = plainBranch(branch.value);
  const number = firstOf(env, provider.number);
  if (number !== undefined) meta.label = `#${number.value}`;
  const rawUrl = provider.url(env);
  if (rawUrl !== undefined) {
    const url = cleanCiRunUrl(rawUrl);
    if (url === undefined) warnings.push("Ignored the CI run URL: it is not a plain https link.");
    else meta.ciRunUrl = url;
  }
  return { provider: provider.name, meta, warnings };
}
