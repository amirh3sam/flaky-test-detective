import { join } from "node:path";
import { expect, type Page } from "@playwright/test";

export const fixtures = join(__dirname, "..", "..", "..", "packages", "core", "fixtures");
export const retries = (n: number) =>
  join(fixtures, "playwright", "template-retries", `run${String(n).padStart(2, "0")}.xml`);
export const five = [1, 2, 3, 4, 5];

/**
 * Fails the test on page errors, on any request that leaves the app's own origin and on any
 * Content Security Policy violation. Call it before `open`, and call the result at the end.
 */
export function watch(
  page: Page,
  baseURL: string | undefined,
  /** Outside URLs that are expected in this spec (the GitHub spec lists exactly its two hosts). */
  allowed: RegExp[] = [],
) {
  const origin = new URL(baseURL ?? "http://localhost").origin;
  const errors: string[] = [];
  const outside: string[] = [];
  const violations: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (/content security policy/i.test(m.text())) violations.push(`console: ${m.text()}`);
  });
  page.on("request", (r) => {
    if (
      !r.url().startsWith(origin) &&
      !r.url().startsWith("data:") &&
      !r.url().startsWith("blob:") &&
      !allowed.some((pattern) => pattern.test(r.url()))
    )
      outside.push(r.url());
  });
  // Violations inside pages and dedicated workers both reach the console; this also catches the page's own.
  page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      console.error(
        `Content Security Policy violation: ${e.effectiveDirective} blocked ${e.blockedURI} @${e.sourceFile}:${e.lineNumber}:${e.columnNumber} ${e.sample}`,
      );
    });
  });
  return () => {
    expect(errors).toEqual([]);
    expect(violations).toEqual([]);
    // Report data never leaves the page: every request stayed on the app's own origin.
    expect(outside).toEqual([]);
  };
}

// Wait for hydration: a drop or file pick before React attaches its handlers is lost.
export async function open(page: Page) {
  await page.goto("/");
  await page.locator('[data-testid="dropzone"][data-ready="true"]').waitFor();
}
