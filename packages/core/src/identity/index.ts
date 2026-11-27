import type {
  AdaptedReport,
  AdaptedSuite,
  IdentifiedCase,
  NormalizedCase,
  Producer,
} from "../model/types";
import {
  cucumberFamilyTitle,
  junitFamilyTitle,
  pytestFamilyTitle,
  SUREFIRE_CUCUMBER_ROW,
} from "./families";
import { collapse, normalizeTitleSeparators, stripTag, toPosixPath } from "./text";

export interface IdentityContext {
  producer: Producer;
  suite: AdaptedSuite;
  /** Names of the suites from the top of the report down to `suite`. */
  suitePath: string[];
}

export interface CaseIdentity {
  /** `producer:location::title`, see `docs/ARCHITECTURE.md` section 6. */
  id: string;
  /** Same shape as `id` with the parameter / outline row / project part removed. */
  family?: string;
  suite: string;
  /** Display name: whitespace-collapsed, parameters and project kept. */
  name: string;
  file?: string;
}

/** Used when a case has no name at all (Surefire writes name="" when a suite finds no tests). */
export const UNNAMED = "(unnamed)";

interface Parts {
  location: string;
  title: string;
  /** Title without its variant part. */
  familyTitle?: string | undefined;
  /** Label for `suite`; defaults to the location. */
  suite?: string;
  file?: string | undefined;
  /** Display name; defaults to the title. */
  name?: string;
}

/**
 * The stable identity of one case. Pure: it depends only on the case, the producer and the suite
 * it sits in, never on other cases or runs. Two cases of one file that get the same id are told
 * apart by `identifyReport`.
 */
export function testIdentity(c: NormalizedCase, ctx: IdentityContext): CaseIdentity {
  const parts = partsFor(c, ctx);
  const title = parts.title === "" ? UNNAMED : parts.title;
  const prefix = `${ctx.producer}:${parts.location}::`;
  const familyTitle = parts.familyTitle;
  const hasFamily = familyTitle !== undefined && familyTitle !== "" && familyTitle !== title;
  return {
    id: prefix + title,
    ...(hasFamily ? { family: prefix + familyTitle } : {}),
    suite: parts.suite ?? parts.location,
    name: parts.name ?? title,
    ...(parts.file ? { file: parts.file } : {}),
  };
}

function partsFor(c: NormalizedCase, { producer, suite, suitePath }: IdentityContext): Parts {
  const classname = collapse(c.classname ?? "");
  switch (producer) {
    case "jest-junit": {
      // classname is the describe path; only the suite name (a file path) says where the test lives.
      const file = toPosixPath(suite.name);
      // With jest-junit's default templates ("{classname} {title}") name already starts with the
      // describe path, so joining again would repeat it.
      const describe = normalizeTitleSeparators(c.classname ?? "");
      const own = normalizeTitleSeparators(c.name);
      const repeats = describe !== "" && (own === describe || own.startsWith(`${describe} `));
      const title = repeats
        ? own
        : normalizeTitleSeparators([describe, own].filter(Boolean).join(" › "));
      return { location: file, title, file };
    }
    case "pytest": {
      // classname is "" for a module-level skip; the module is then the name, and stays the id.
      const title = collapse(c.name);
      return {
        location: classname,
        title,
        familyTitle: pytestFamilyTitle(title),
        file: c.file ? toPosixPath(c.file) : undefined,
      };
    }
    case "playwright": {
      const file = toPosixPath(c.classname || suite.name);
      const project = collapse(suite.hostname ?? "");
      const test = normalizeTitleSeparators(c.name);
      return {
        location: file,
        title: project === "" ? test : `${project} › ${test}`,
        familyTitle: project === "" ? undefined : test,
        file,
      };
    }
    case "cucumber": {
      const title = stripTag(collapse(c.name));
      return {
        location: stripTag(classname),
        title,
        familyTitle: cucumberFamilyTitle(title),
        name: collapse(c.name),
        suite: classname,
      };
    }
    default: {
      // surefire, gradle, unknown (Vitest reports land here: classname is the file, name the describe path)
      const location = classname || suitePath.map(collapse).filter(Boolean).join("/");
      const title = collapse(c.name);
      const file = c.file ?? suite.file;
      const base = { title, file: file ? toPosixPath(file) : undefined };
      if (SUREFIRE_CUCUMBER_ROW.test(title)) {
        // The engine names every outline row "Example #n.m" under the examples name, so two
        // runners would collide: the runner class joins the id (no "/" when it has no name).
        const runner = collapse(suite.name);
        return {
          ...base,
          location: runner === "" ? location : `${runner}/${location}`,
          familyTitle: "Example",
          suite: location,
        };
      }
      return { ...base, location, familyTitle: junitFamilyTitle(title) };
    }
  }
}

/**
 * Identities for every case of one report, in document order (nested suites depth-first). Cases
 * that share an id inside the report (jest repeats titles, outlines can repeat names) are kept
 * apart by appending `#2`, `#3`, ... in document order; the first keeps the plain id, so ids stay
 * stable as long as the producer writes cases in a stable order.
 */
export function identifyReport(
  report: AdaptedReport,
  producer: Producer = report.producer ?? "unknown",
): IdentifiedCase[] {
  const seen = new Map<string, number>();
  const taken = new Set<string>();
  const result: IdentifiedCase[] = [];
  const visit = (suite: AdaptedSuite, parents: string[]) => {
    const suitePath = [...parents, suite.name];
    for (const c of suite.cases) {
      const identity = testIdentity(c, { producer, suite, suitePath });
      // `seen` counts only plain-id repeats and is not touched in the while loop below: the loop
      // only dodges an id a real name already took (a case literally named "a#2").
      let count = (seen.get(identity.id) ?? 0) + 1;
      seen.set(identity.id, count);
      let id = count === 1 ? identity.id : `${identity.id}#${count}`;
      while (taken.has(id)) id = `${identity.id}#${++count}`;
      taken.add(id);
      result.push({ ...c, identity: { ...identity, id, producer } });
    }
    for (const child of suite.suites) visit(child, suitePath);
  };
  for (const suite of report.suites) visit(suite, []);
  return result;
}
