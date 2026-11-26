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

/** Real fixture set -> runs: every `runNN…` folder (or `runNN.xml` file) is one run, files sorted. */
export function fixtureRuns(set: string): { name: string; xml: string }[][] {
  const root = join(FIXTURES, set);
  const byRun = new Map<string, { name: string; xml: string }[]>();
  for (const path of xmlFiles(root)) {
    const name = relative(FIXTURES, path).split(sep).join("/");
    const run =
      relative(root, path)
        .split(sep)[0]
        ?.replace(/\.xml$/, "") ?? "";
    byRun.set(run, [...(byRun.get(run) ?? []), { name, xml: read(path) }]);
  }
  return [...byRun.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, files]) => files);
}
