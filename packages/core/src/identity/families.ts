/**
 * A family groups the variants of one test. Each function returns the title without its variant
 * part, or undefined when the title has none.
 */

// JUnit 5 "[{index}] {arguments}" display names and the legacy "method(Type)[2]" form, with or
// without a space before the bracket: "add[1]", "add(String)[2]", "add [1] a, b".
const JUNIT_INDEXED = /^([\w$]+)(?:\([^)]*\))?\s?\[\d+\](?:\s.*)?$/s;
// JUnit 4 Parameterized with a custom name: "add[a, b]" (the brackets may nest).
const JUNIT_BRACKETED = /^([\w$]+)\[.*\]$/s;
// Gradle/JUnit 5 "method(Types).display name", as in Kafka's "test(boolean).hasRack = false".
const JUNIT_DISPLAY = /^([\w$]+)\([^)]*\)\.\S/s;

export function junitFamilyTitle(title: string): string | undefined {
  return (JUNIT_INDEXED.exec(title) ??
    JUNIT_BRACKETED.exec(title) ??
    JUNIT_DISPLAY.exec(title))?.[1];
}

/** pytest parametrize ids are one bracket group at the end, and may contain brackets themselves. */
export function pytestFamilyTitle(title: string): string | undefined {
  const open = title.indexOf("[");
  return open > 0 && title.endsWith("]") ? title.slice(0, open) : undefined;
}

// Cucumber outline rows: "Outline - #1.2" or "Outline - #1.2: pickle name".
const OUTLINE_ROW = /^(.*?) - #\d+\.\d+(?:: .*)?$/s;

export function cucumberFamilyTitle(title: string): string | undefined {
  const base = OUTLINE_ROW.exec(title)?.[1];
  return base === undefined || base === "" ? undefined : base;
}

/** The Cucumber JUnit Platform engine under Surefire names rows "Example #1.2" (no scenario name). */
export const SUREFIRE_CUCUMBER_ROW = /^Example #\d+\.\d+$/;
