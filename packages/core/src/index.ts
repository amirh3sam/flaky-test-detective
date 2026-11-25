export const CORE_VERSION = "0.0.0";

export type TestStatus = "passed" | "failed" | "error" | "skipped";

export function isFailingStatus(status: TestStatus): boolean {
  return status === "failed" || status === "error";
}
