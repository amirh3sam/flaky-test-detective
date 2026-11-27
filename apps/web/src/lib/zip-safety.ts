// Moved to @ftd/core so the CLI opens zips with the same rules; this keeps the web import path.
export type { PathCheck, ZipExtract, ZipLimits } from "./core";
export { checkEntryPath, extractZip, ZIP_LIMITS } from "./core";
