import { splitBundleFiles } from "./bundle-import";
import { looksLikeCucumberJson, looksLikePlaywrightJson } from "./core";

const PROJECT_FORMAT_MARK = /"format"\s*:\s*"ftd-project"/;
const SNIFF_CHARS = 2048;
const PROJECT_EXTENSION = ".ftd-project.json";

export interface RoutedJson<T> {
  /** CLI bundles (`.ftd.json`). */
  bundleFiles: T[];
  /** Playwright JSON reports: they travel with the XML files and are grouped into runs with them. */
  playwrightFiles: T[];
  /** Cucumber JSON reports (an array of features): read and grouped into runs like the Playwright ones. */
  cucumberFiles: T[];
  /** Project files, and loose files that are not recognised (they get a clear reason). */
  projectFiles: T[];
  /** `.json` files inside folders that are none of the above (package.json, tsconfig, ...): left out silently. */
  ignored: number;
}

/**
 * Decides where each `.json` file goes. A bundle by name or format mark, then a Playwright report
 * (its first key is "config"), then a Cucumber report (an array of features, seen in its first
 * 2 KB), then a project file: by name, by its format mark, or any file that
 * was picked on its own (no folder in its path), so that foreign JSON still gets the reason
 * "Not a Flaky Test Detective project file". Any other `.json` found inside a folder is not ours
 * and is only counted.
 */
export function routeJsonFiles<T extends { path: string; text: string }>(
  files: readonly T[],
): RoutedJson<T> {
  const { bundleFiles, projectFiles: rest } = splitBundleFiles(files);
  const playwrightFiles: T[] = [];
  const cucumberFiles: T[] = [];
  const projectFiles: T[] = [];
  let ignored = 0;
  for (const file of rest) {
    if (looksLikePlaywrightJson(file.text)) playwrightFiles.push(file);
    else if (looksLikeCucumberJson(file.text)) cucumberFiles.push(file);
    else if (isProjectCandidate(file)) projectFiles.push(file);
    else ignored += 1;
  }
  return { bundleFiles, playwrightFiles, cucumberFiles, projectFiles, ignored };
}

function isProjectCandidate(file: { path: string; text: string }): boolean {
  return (
    !file.path.includes("/") ||
    file.path.toLowerCase().endsWith(PROJECT_EXTENSION) ||
    PROJECT_FORMAT_MARK.test(file.text.slice(0, SNIFF_CHARS))
  );
}
