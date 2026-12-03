import { z } from "zod";

export const StatusSchema = z.enum(["passed", "failed", "error", "skipped"]);

const DurationMsSchema = z.number().int().nonnegative();
const PropertiesSchema = z.record(z.string(), z.string());

/** One run of a test. "extra" is a second failure/error element in the same run (not a retry). */
export const AttemptSchema = z.object({
  status: StatusSchema,
  kind: z.enum(["primary", "flaky", "rerun", "extra"]),
  message: z.string().optional(),
  type: z.string().optional(),
  stack: z.string().optional(),
  systemOut: z.string().optional(),
  systemErr: z.string().optional(),
  durationMs: DurationMsSchema.optional(),
});

/**
 * attempts are in run order: flaky attempts (failed tries before an eventual pass), then the
 * primary attempt (the testcase's own result, which sets status), then extra, then rerun attempts.
 * Exception: the pytest adapter puts the earlier failed tries (kind "rerun") before the primary
 * attempt, because they happened first.
 * failure is a convenience copy of the primary attempt's details when it failed or errored.
 */
export const ParsedCaseSchema = z.object({
  name: z.string(),
  classname: z.string().optional(),
  file: z.string().optional(),
  durationMs: DurationMsSchema.optional(),
  status: StatusSchema,
  attempts: z.array(AttemptSchema).min(1),
  failure: z
    .object({
      message: z.string().optional(),
      type: z.string().optional(),
      stack: z.string().optional(),
    })
    .optional(),
  systemOut: z.string().optional(),
  systemErr: z.string().optional(),
  properties: PropertiesSchema.optional(),
});

export const ParsedSuiteSchema = z.object({
  name: z.string(),
  file: z.string().optional(),
  timestamp: z.string().optional(),
  hostname: z.string().optional(),
  durationMs: DurationMsSchema.optional(),
  properties: PropertiesSchema,
  systemOut: z.string().optional(),
  systemErr: z.string().optional(),
  cases: z.array(ParsedCaseSchema),
  get suites() {
    return z.array(ParsedSuiteSchema);
  },
});

export const ParsedReportSchema = z.object({
  format: z.literal("junit"),
  /** The root <testsuites name> when present and not empty (jest-junit and pytest set it). */
  name: z.string().optional(),
  suites: z.array(ParsedSuiteSchema),
  properties: PropertiesSchema,
  totals: z
    .object({
      tests: z.number().int().nonnegative().optional(),
      failures: z.number().int().nonnegative().optional(),
      errors: z.number().int().nonnegative().optional(),
      skipped: z.number().int().nonnegative().optional(),
      durationMs: DurationMsSchema.optional(),
    })
    .optional(),
});

export const ProducerSchema = z.enum([
  "surefire",
  "gradle",
  "jest-junit",
  "pytest",
  "playwright",
  "cucumber",
  "vitest",
  "unknown",
]);

/** A parsed case plus what the producer adapter learned about retries. status stays the final outcome. */
export const NormalizedCaseSchema = ParsedCaseSchema.extend({
  passedOnRetry: z.boolean(),
  /** Number of non-final attempts of kind "flaky" or "rerun". */
  retryCount: z.number().int().nonnegative(),
});

export const AdaptedSuiteSchema = ParsedSuiteSchema.omit({ cases: true, suites: true }).extend({
  cases: z.array(NormalizedCaseSchema),
  get suites() {
    return z.array(AdaptedSuiteSchema);
  },
});

export const AdaptedReportSchema = ParsedReportSchema.extend({
  suites: z.array(AdaptedSuiteSchema),
  /** The producer the adapter used (set by adaptReport); identity rules depend on it. */
  producer: ProducerSchema.optional(),
});

/** Who a test is: the stable ID, its parameter family and where it lives (the TestCase row). */
export const TestIdentitySchema = z.object({
  /** `producer:location::title`; an in-report repeat gets `#2`, `#3`. Never empty. */
  id: z.string().min(1),
  /** Same shape as id without the parameter / outline row / project part. Only when there is one. */
  family: z.string().min(1).optional(),
  suite: z.string(),
  name: z.string().min(1),
  file: z.string().optional(),
  producer: ProducerSchema,
});

export const IdentifiedCaseSchema = NormalizedCaseSchema.extend({ identity: TestIdentitySchema });

export const RunSourceSchema = z.enum(["file", "bundle", "github"]);

/** What is known about one run before merging; every field is optional and may come from a hint. */
export const RunMetaSchema = z.object({
  /** Fixed id (a bundle or the web app's saved run); otherwise mergeRuns derives one. */
  id: z.string().min(1).optional(),
  label: z.string().min(1).optional(),
  startedAt: z.string().optional(),
  commit: z.string().min(1).optional(),
  branch: z.string().min(1).optional(),
  producer: ProducerSchema.optional(),
  source: RunSourceSchema.optional(),
  ciRunUrl: z.string().optional(),
});

/** A run row. `commit` stays absent when the data does not say (FR-4: never guess). */
export const RunSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  label: z.string().min(1),
  startedAt: z.string().optional(),
  commit: z.string().min(1).optional(),
  branch: z.string().min(1).optional(),
  source: RunSourceSchema,
  producer: ProducerSchema.optional(),
  ciRunUrl: z.string().optional(),
});

export const TestCaseSchema = TestIdentitySchema;

export const ResultAttemptSchema = z.object({
  status: StatusSchema,
  message: z.string().optional(),
  stack: z.string().optional(),
});

/** One test in one run. `status` is the final outcome; `attempts` are the tries in run order. */
export const ResultSchema = z.object({
  runId: z.string().min(1),
  testId: z.string().min(1),
  status: StatusSchema,
  durationMs: DurationMsSchema.optional(),
  attempts: z.array(ResultAttemptSchema).min(1),
  passedOnRetry: z.boolean(),
  /** Message of the primary failure; absent for passed and skipped results. */
  message: z.string().optional(),
  signature: z.string().optional(),
});

export const ProjectSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  createdAt: z.string(),
  runIds: z.array(z.string()),
});

/** Output of mergeRuns: runs in order, one TestCase per id, one Result per (run, test). */
export const MergeResultSchema = z.object({
  runs: z.array(RunSchema),
  tests: z.array(TestCaseSchema),
  results: z.array(ResultSchema),
});

export const VerdictSchema = z.enum([
  "flaky-same-commit",
  "flaky-retry",
  "flipped",
  "consistently-failing",
  "stable",
  "insufficient",
]);

/** Per-test statistics over all runs (FR-5). Skipped results are not counted anywhere. */
export const TestStatsSchema = z.object({
  testId: z.string().min(1),
  runs: z.number().int().nonnegative(),
  fails: z.number().int().nonnegative(),
  flips: z.number().int().nonnegative(),
  retriesPassed: z.number().int().nonnegative(),
  sameCommitFlake: z.boolean(),
  score: z.number().int().min(0).max(100),
  verdict: VerdictSchema,
  medianMs: z.number().nonnegative().optional(),
  cv: z.number().nonnegative().optional(),
});

/** One test in the slow / variable lists (FR-7). `series` is per run, null = no usable duration. */
export const DurationRowSchema = z.object({
  testId: z.string().min(1),
  suite: z.string(),
  name: z.string().min(1),
  medianMs: z.number().nonnegative(),
  cv: z.number().nonnegative().optional(),
  samples: z.number().int().positive(),
  series: z.array(z.number().nonnegative().nullable()),
});

export const ClusterKindSchema = z.enum(["timeout", "locator", "network", "assertion", "other"]);

/** One failing (run, test) inside a cluster. `recovered`: the result passed on a retry. */
export const ClusterMemberSchema = z.object({
  runId: z.string().min(1),
  testId: z.string().min(1),
  recovered: z.boolean(),
});

/** Failures that share one normalized error signature (FR-6). */
export const ClusterSchema = z.object({
  signature: z.string().min(1),
  example: z.string(),
  kind: ClusterKindSchema,
  testIds: z.array(z.string()),
  resultCount: z.number().int().positive(),
  members: z.array(ClusterMemberSchema),
});
