import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

export const FIXTURES = join(import.meta.dirname, "..", "fixtures");

export function xmlFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return xmlFiles(path);
    return path.endsWith(".xml") ? [path] : [];
  });
}

export const read = (path: string) => readFileSync(path, "utf8");
export const pathParts = (path: string) => relative(FIXTURES, path).split(sep);
