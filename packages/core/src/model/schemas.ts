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
