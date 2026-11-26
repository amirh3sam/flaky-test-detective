import type { z } from "zod";
import type {
  AdaptedReportSchema,
  AdaptedSuiteSchema,
  AttemptSchema,
  NormalizedCaseSchema,
  ParsedCaseSchema,
  ParsedReportSchema,
  ParsedSuiteSchema,
  ProducerSchema,
  StatusSchema,
} from "./schemas";

export type Status = z.infer<typeof StatusSchema>;
export type TestStatus = Status;
export type Attempt = z.infer<typeof AttemptSchema>;
export type ParsedCase = z.infer<typeof ParsedCaseSchema>;
export type ParsedSuite = z.infer<typeof ParsedSuiteSchema>;
export type ParsedReport = z.infer<typeof ParsedReportSchema>;
export type Producer = z.infer<typeof ProducerSchema>;
export type NormalizedCase = z.infer<typeof NormalizedCaseSchema>;
export type AdaptedSuite = z.infer<typeof AdaptedSuiteSchema>;
export type AdaptedReport = z.infer<typeof AdaptedReportSchema>;
