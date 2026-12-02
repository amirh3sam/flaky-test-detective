import type { TestStatus } from "./model/types";

export const CORE_VERSION = "0.0.0";

export function isFailingStatus(status: TestStatus): boolean {
  return status === "failed" || status === "error";
}

export type {
  AnalysisResult,
  AnalyzeFile,
  AnalyzeOptions,
  AnalyzeProgress,
  AnalyzeRun,
  SkippedFile,
} from "./analyze";
export {
  analyzeMerge,
  analyzeRuns,
  DEFAULT_MAX_FILES,
  DEFAULT_MAX_TOTAL_CHARS,
  groupFilesIntoRuns,
  MAX_SKIP_TEXT,
} from "./analyze";
export type { Bundle, BundleMeta } from "./bundle";
export {
  BUNDLE_EXTENSION,
  BUNDLE_FORMAT,
  BUNDLE_VERSION,
  BundleError,
  BundleSchema,
  bundleRunHint,
  bundleText,
  bundleToRuns,
  cleanCiRunUrl,
  MAX_BUNDLE_CHARS,
  MAX_BUNDLE_FILE_CHARS,
  MAX_BUNDLE_FILES,
  MAX_BUNDLE_RUNS,
  parseBundleText,
} from "./bundle";
export type { ClusterReport, FailureFingerprint } from "./cluster";
export {
  clusterFailures,
  errorKind,
  errorSignature,
  failureExample,
  KIND_RULES,
  NO_MESSAGE_SIGNATURE,
  resultKey,
  stripAnsi,
  withSignatures,
} from "./cluster";
export type { ListOptions, VariableOptions } from "./durations";
export {
  DEFAULT_LIMIT,
  DEFAULT_MIN_MEDIAN_MS,
  DEFAULT_MIN_SAMPLES,
  durationStats,
  mostVariableTests,
  slowestTests,
  suites,
} from "./durations";
export type { MarkdownInput, MarkdownOptions, Quarantine, QuarantineOptions } from "./export";
export {
  DEFAULT_QUARANTINE_VERDICTS,
  FOOTER,
  formatDuration,
  markdownReport,
  QuarantineSchema,
  quarantineList,
  VERDICT_LABELS,
} from "./export";
export { singleLine } from "./export/escape";
export type {
  GithubArtifact,
  GithubRun,
  RateLimit,
  RepoRef,
  RunHint,
  RunsQuery,
} from "./github";
export {
  API_ORIGIN,
  ARTIFACT_TOO_BIG,
  ARTIFACTS_PER_PAGE,
  artifactFileName,
  artifactSkipReason,
  artifactsUrl,
  artifactZipUrl,
  DEFAULT_RUNS,
  describeHttpFailure,
  describeRateLimit,
  describeRun,
  GithubError,
  isRateLimited,
  isValidWorkflow,
  MAX_ARTIFACT_BYTES,
  MAX_RUNS,
  MAX_TOTAL_DOWNLOAD_BYTES,
  MIN_RUNS,
  NETWORK_FAILURE,
  parseArtifacts,
  parseRepo,
  parseRunCount,
  parseRuns,
  readRateLimit,
  readRetryAfter,
  runFolder,
  runHint,
  runsUrl,
  sanitizeCiRunUrl,
  shortSha,
} from "./github";
export type { CaseIdentity, IdentityContext } from "./identity";
export { identifyReport, testIdentity, UNNAMED } from "./identity";
export type {
  MergeOptions,
  MetaReport,
  ProjectFile,
  RunFile,
  RunInput,
  RunMetaGuess,
} from "./merge";
export {
  combineMerges,
  fromProjectFile,
  looksLikeSha,
  MAX_PROJECT_FILE_CHARS,
  MAX_PROJECT_RESULTS,
  MAX_PROJECT_RUNS,
  mergeRuns,
  normalizeCommit,
  normalizeTimestamp,
  PROJECT_FILE_EXTENSION,
  PROJECT_FILE_FORMAT,
  PROJECT_FILE_VERSION,
  ProjectFileError,
  ProjectFileSchema,
  parseProjectFileText,
  projectFileText,
  runMetaFromFiles,
  toProjectFile,
} from "./merge";
export * from "./model/schemas";
export type * from "./model/types";
export { adaptReport, detectProducer } from "./parse/adapters";
export type {
  CucumberJsonParseErrorCode,
  ParseCucumberJsonOptions,
} from "./parse/cucumber-json";
export {
  CucumberJsonParseError,
  looksLikeCucumberJson,
  MAX_CUCUMBER_ATTEMPTS,
  MAX_CUCUMBER_CASES,
  parseCucumberJson,
} from "./parse/cucumber-json";
export type { JunitParseErrorCode, ParseJunitOptions } from "./parse/junit";
export { flattenCases, JunitParseError, parseJunit } from "./parse/junit";
export type {
  ParsePlaywrightJsonOptions,
  PlaywrightJsonParseErrorCode,
} from "./parse/playwright-json";
export {
  looksLikePlaywrightJson,
  MAX_PLAYWRIGHT_CASES,
  MAX_PLAYWRIGHT_RESULTS,
  PlaywrightJsonParseError,
  parsePlaywrightJson,
} from "./parse/playwright-json";
export { decodeXmlEntities } from "./parse/xml";
export type { Observation, ScoreOptions, ScoreWeights } from "./score";
export {
  DEFAULT_MIN_RUNS,
  DEFAULT_WEIGHTS,
  RECENCY_WINDOW,
  scoreSeries,
  scoreTests,
} from "./score";
export type { TrendOptions, TrendPoint } from "./trend";
export { trendSeries } from "./trend";
export type { PathCheck, ZipExtract, ZipLimits } from "./zip";
export { checkEntryPath, extractZip, ZIP_LIMITS } from "./zip";
