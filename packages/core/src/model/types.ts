import type { z } from "zod";
import type {
  AttemptSchema,
  ParsedCaseSchema,
  ParsedReportSchema,
  ParsedSuiteSchema,
  StatusSchema,
} from "./schemas";

export type Status = z.infer<typeof StatusSchema>;
export type TestStatus = Status;
export type Attempt = z.infer<typeof AttemptSchema>;
export type ParsedCase = z.infer<typeof ParsedCaseSchema>;
export type ParsedSuite = z.infer<typeof ParsedSuiteSchema>;
export type ParsedReport = z.infer<typeof ParsedReportSchema>;
