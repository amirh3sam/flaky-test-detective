import { z } from "zod";
import { VerdictSchema } from "../model/schemas";
import type { TestCase, TestStats, Verdict } from "../model/types";
import { LINE_BREAKS, MAX_NAME, singleLine } from "./escape";

/** Tests worth quarantining: the three "flaky" verdicts. Consistently failing is broken, not flaky. */
export const DEFAULT_QUARANTINE_VERDICTS: Verdict[] = [
  "flaky-same-commit",
  "flaky-retry",
  "flipped",
];

export const QuarantineSchema = z.object({
  format: z.literal("ftd-quarantine"),
  version: z.literal(1),
  tests: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string(),
      verdict: VerdictSchema,
      score: z.number().int().min(0).max(100),
    }),
  ),
});
export type Quarantine = z.infer<typeof QuarantineSchema>;

export interface QuarantineOptions {
  /** Default: flaky-same-commit, flaky-retry, flipped. */
  verdicts?: Verdict[];
  /** Keep only tests with at least this score. */
  minScore?: number;
  /** `merge.tests`, to put the readable name in the JSON; without it the name is the id. */
  tests?: TestCase[];
}

/**
 * `text`: one test id per line, sorted. `json`: the same tests with name, verdict and score,
 * pretty-printed and valid for `QuarantineSchema`. Test ids are exact in `json`; in `text` a
 * line break (CR, LF, NEL, U+2028/2029) becomes a space so one id stays one line, and a
 * whitespace-only id is left out. `name` is cleaned like report text.
 */
export function quarantineList(
  stats: TestStats[],
  options: QuarantineOptions = {},
): { text: string; json: string } {
  const verdicts = new Set(options.verdicts ?? DEFAULT_QUARANTINE_VERDICTS);
  const minScore = options.minScore ?? 0;
  const names = new Map((options.tests ?? []).map((t) => [t.id, t.name]));
  const picked = stats
    .filter((s) => verdicts.has(s.verdict) && s.score >= minScore)
    .sort((a, b) => (a.testId < b.testId ? -1 : a.testId > b.testId ? 1 : 0));
  const document: Quarantine = {
    format: "ftd-quarantine",
    version: 1,
    tests: picked.map((s) => ({
      id: s.testId,
      name: singleLine(names.get(s.testId) ?? s.testId, MAX_NAME),
      verdict: s.verdict,
      score: s.score,
    })),
  };
  const text = picked
    .map((s) => s.testId.replace(LINE_BREAKS, " "))
    .filter((line) => line.trim() !== "")
    .map((line) => `${line}\n`)
    .join("");
  return { text, json: `${JSON.stringify(document, null, 2)}\n` };
}
