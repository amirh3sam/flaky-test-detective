import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

const fixtures = join(__dirname, "..", "..", "..", "packages", "core", "fixtures");
const retries = (n: number) =>
  join(fixtures, "playwright", "template-retries", `run${String(n).padStart(2, "0")}.xml`);

test("parses reports in a Web Worker with progress and skips bad files", async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL ?? "http://localhost").origin;
  const errors: string[] = [];
  const outside: string[] = [];
  // Registered before the page loads, so the egress check covers the whole test.
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    if (!r.url().startsWith(origin) && !r.url().startsWith("data:") && !r.url().startsWith("blob:"))
      outside.push(r.url());
  });

  await page.goto("/dev/worker");
  await page.getByLabel("Report files").setInputFiles([
    ...[1, 2, 3, 4, 5].map((n) => ({
      name: `run0${n}.xml`,
      mimeType: "text/xml",
      buffer: readFileSync(retries(n)),
    })),
    { name: "broken.xml", mimeType: "text/xml", buffer: Buffer.from("<testsuite><a></testsuite>") },
    { name: "empty.xml", mimeType: "text/xml", buffer: Buffer.from("") },
  ]);

  await expect(page.getByTestId("scope")).toHaveText("worker");
  await expect(page.getByTestId("runs")).toHaveText("5");
  await expect(page.getByTestId("tests")).toHaveText("8");
  await expect(page.getByTestId("skipped")).toContainText("broken.xml: Not valid XML");
  await expect(page.getByTestId("skipped")).toContainText("empty.xml: The file is empty");

  // Progress callbacks can land after the result; wait for the last one, then check the shape.
  await expect(page.getByTestId("progress")).toHaveText(/7\/7$/);
  const steps = (await page.getByTestId("progress").textContent())?.split(",") ?? [];
  expect(steps[0]).toBe("0/7");
  expect(steps.at(-1)).toBe("7/7");
  const done = steps.map((s) => Number(s.split("/")[0]));
  expect(done).toEqual([...done].sort((a, b) => a - b));
  expect(steps.every((s) => s.endsWith("/7"))).toBe(true);

  expect(errors).toEqual([]);
  // Report data never leaves the page: every request stayed on the app's own origin.
  expect(outside).toEqual([]);
});

test("12 Playwright retry runs show the two flaky-retry tests", async ({ page }) => {
  await page.goto("/dev/worker");
  await page
    .getByLabel("Report files")
    .setInputFiles(Array.from({ length: 12 }, (_, i) => retries(i + 1)));
  await expect(page.getByTestId("runs")).toHaveText("12");
  await expect(page.getByTestId("flaky")).toHaveText("2");
  await expect(page.getByTestId("skipped")).toHaveText("");
});
