import type { z } from "zod";
import type {
  AdaptedReportSchema,
  AdaptedSuiteSchema,
  AttemptSchema,
  ClusterKindSchema,
  ClusterMemberSchema,
  ClusterSchema,
  DurationRowSchema,
  IdentifiedCaseSchema,
  MergeResultSchema,
  NormalizedCaseSchema,
  ParsedCaseSchema,
  ParsedReportSchema,
  ParsedSuiteSchema,
  ProducerSchema,
  ProjectSchema,
  ResultAttemptSchema,
  ResultSchema,
  RunMetaSchema,
  RunSchema,
  RunSourceSchema,
  StatusSchema,
  TestCaseSchema,
  TestIdentitySchema,
  TestStatsSchema,
  VerdictSchema,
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
export type TestIdentity = z.infer<typeof TestIdentitySchema>;
export type IdentifiedCase = z.infer<typeof IdentifiedCaseSchema>;
export type RunSource = z.infer<typeof RunSourceSchema>;
export type RunMeta = z.infer<typeof RunMetaSchema>;
export type Run = z.infer<typeof RunSchema>;
export type TestCase = z.infer<typeof TestCaseSchema>;
export type ResultAttempt = z.infer<typeof ResultAttemptSchema>;
export type Result = z.infer<typeof ResultSchema>;
export type Project = z.infer<typeof ProjectSchema>;
export type MergeResult = z.infer<typeof MergeResultSchema>;
export type Verdict = z.infer<typeof VerdictSchema>;
export type TestStats = z.infer<typeof TestStatsSchema>;
export type ClusterKind = z.infer<typeof ClusterKindSchema>;
export type ClusterMember = z.infer<typeof ClusterMemberSchema>;
export type Cluster = z.infer<typeof ClusterSchema>;
export type DurationRow = z.infer<typeof DurationRowSchema>;
