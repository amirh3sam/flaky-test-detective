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
