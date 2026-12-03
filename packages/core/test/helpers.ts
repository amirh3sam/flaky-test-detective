import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

export const FIXTURES = join(import.meta.dirname, "..", "fixtures");

export function filesEndingWith(dir: string, suffix: string): string[] {
  // readdirSync order differs by OS (Windows sorts case-insensitively, Linux not at all), so sort by
  // code unit: "the first file of a set" must be the same file on every machine.
  const names = readdirSync(dir).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return names.flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return filesEndingWith(path, suffix);
    return path.endsWith(suffix) ? [path] : [];
  });
}

export const xmlFiles = (dir: string): string[] => filesEndingWith(dir, ".xml");
export const jsonFiles = (dir: string): string[] => filesEndingWith(dir, ".json");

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
