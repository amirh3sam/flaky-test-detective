import type { TestStatus } from "./model/types";

export const CORE_VERSION = "0.0.0";

export function isFailingStatus(status: TestStatus): boolean {
  return status === "failed" || status === "error";
}

export type { CaseIdentity, IdentityContext } from "./identity";
export { identifyReport, testIdentity, UNNAMED } from "./identity";
export * from "./model/schemas";
export type * from "./model/types";
export { adaptReport, detectProducer } from "./parse/adapters";
export type { JunitParseErrorCode, ParseJunitOptions } from "./parse/junit";
export { flattenCases, JunitParseError, parseJunit } from "./parse/junit";
export { decodeXmlEntities } from "./parse/xml";
