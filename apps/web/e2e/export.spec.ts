import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { five, open, retries, watch } from "./helpers";

const RANDOM = "random failure ~30% of attempts";
const RACE = "race against a tight timeout";
const ALWAYS = "always fails (not flaky, consistently failing)";

async function openReport(page: Page) {
  await open(page);
  await page.getByTestId("file-input").setInputFiles(five.map(retries));
  await expect(page.getByTestId("summary")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("open-report").click();
  await expect(page.getByTestId("export-panel")).toBeVisible();
}

const status = (page: Page) => page.getByTestId("export-status");

/** Windows turns line breaks on the clipboard into CRLF; compare with LF. */
const readClipboard = async (page: Page) =>
  (await page.evaluate(() => navigator.clipboard.readText())).replaceAll("\r\n", "\n");

async function downloadText(page: Page, button: string) {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId(button).click(),
  ]);
  const path = await download.path();
  return { name: download.suggestedFilename(), text: readFileSync(path, "utf8") };
}

/** Every table row of the Markdown has as many cells as its header (an unescaped pipe would add one). */
function expectConsistentTables(markdown: string) {
  const lines = markdown.split("\n");
  let tables = 0;
  for (let i = 0; i < lines.length; i++) {
    if (!/^\|(?: --- \|)+$/.test(lines[i] ?? "")) continue;
    tables++;
    const columns = (lines[i] ?? "").split("|").length - 2;
    for (let j = i - 1; j < lines.length && (lines[j] ?? "").startsWith("|"); j++) {
      // Report text sits in code spans and has no pipes (core turns them into U+2223).
      expect((lines[j] ?? "").split("|").length - 2, `row: ${lines[j]}`).toBe(columns);
    }
  }
  expect(tables).toBeGreaterThan(0);
}

test.describe("export buttons (FR-9)", () => {
  test.use({ permissions: ["clipboard-read", "clipboard-write"] });

  test("Copy Markdown puts a valid GFM report on the clipboard", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await openReport(page);
    await page.getByTestId("export-title").fill("Nightly <b>suite</b> report");
    await page.getByTestId("copy-markdown").click();

    const markdown = await readClipboard(page);
    await expect(status(page)).toHaveText(
      `Copied ${markdown.length.toLocaleString("en-US")} characters`,
    );
    expect(markdown.startsWith("# ")).toBe(true);
    expect(markdown.split("\n")[0]).toContain("Nightly");
    expect(markdown).not.toContain("<b>");
    expect(markdown).toContain("Top flaky");
    expect(markdown).toContain(RANDOM);
    expect(markdown).toContain(RACE);
    expect(markdown).toContain("flaky (passed on retry)");
    expectConsistentTables(markdown);
    await expect(page.getByTestId("manual-copy")).toHaveCount(0);
    check();
  });

  test("the top-N option is applied", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await openReport(page);
    await page.getByTestId("export-topn").selectOption("50");
    await expect(page.getByTestId("export-topn")).toHaveValue("50");
    await page.getByTestId("copy-markdown").click();
    await expect(status(page)).toContainText("Copied");
    const markdown = await readClipboard(page);
    expectConsistentTables(markdown);
    check();
  });

  test("downloads: .md, .txt and .json named with the date of the newest run", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await openReport(page);

    const md = await downloadText(page, "download-md");
    expect(md.name).toMatch(/^flaky-report-\d{4}-\d{2}-\d{2}\.md$/);
    expect(md.text.startsWith("# ")).toBe(true);
    expect(md.text).toContain(RANDOM);
    await expect(status(page)).toHaveText(`Downloaded ${md.name}`);

    const txt = await downloadText(page, "download-txt");
    expect(txt.name).toMatch(/^flaky-quarantine-\d{4}-\d{2}-\d{2}\.txt$/);
    const lines = txt.text.trimEnd().split("\n");
    expect(lines).toHaveLength(2);
    expect(txt.text.endsWith("\n")).toBe(true);
    expect(txt.text).toContain(RANDOM);
    expect(txt.text).toContain(RACE);
    expect(txt.text).not.toContain(ALWAYS);
    await expect(status(page)).toHaveText(`Downloaded ${txt.name}`);

    const json = await downloadText(page, "download-json");
    expect(json.name).toMatch(/^flaky-quarantine-\d{4}-\d{2}-\d{2}\.json$/);
    const parsed = JSON.parse(json.text);
    expect(parsed.format).toBe("ftd-quarantine");
    expect(parsed.version).toBe(1);
    expect(parsed.tests).toHaveLength(2);
    // The date comes from the runs, not from the clock: all three files carry the same one.
    const date = (name: string) => name.match(/\d{4}-\d{2}-\d{2}/)?.[0];
    expect(date(md.name)).toBe(date(txt.name));
    expect(date(md.name)).toBe(date(json.name));
    check();
  });

  test("Include consistently failing adds the always-failing test", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await openReport(page);
    await expect(page.getByTestId("quarantine-count")).toHaveText("2 tests");
    await page.getByTestId("include-failing").check();
    await expect(page.getByTestId("quarantine-count")).toHaveText("3 tests");

    const txt = await downloadText(page, "download-txt");
    expect(txt.text.trimEnd().split("\n")).toHaveLength(3);
    expect(txt.text).toContain(ALWAYS);
    const json = JSON.parse((await downloadText(page, "download-json")).text);
    expect(json.tests).toHaveLength(3);

    await page.getByTestId("copy-ids").click();
    await expect(status(page)).toContainText("Copied");
    expect(await readClipboard(page)).toBe(txt.text);

    await page.getByTestId("include-failing").uncheck();
    await page.getByTestId("copy-ids").click();
    expect((await readClipboard(page)).trimEnd().split("\n")).toHaveLength(2);
    check();
  });

  test("the same message twice is announced again with a count", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await openReport(page);
    await page.getByTestId("copy-ids").click();
    await expect(status(page)).toHaveText(/^Copied \d+ characters$/);
    await page.getByTestId("copy-ids").click();
    await expect(status(page)).toHaveText(/^Copied \d+ characters \(2\)$/);
    await expect(page.getByTestId("copy-ids")).toBeFocused();
    check();
  });

  test("keyboard: controls are in order and buttons work with Enter", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await openReport(page);
    await page.getByTestId("export-title").focus();
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("export-topn")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("copy-markdown")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(status(page)).toContainText("Copied");
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("download-md")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("include-failing")).toBeFocused();
    await page.keyboard.press("Space");
    await expect(page.getByTestId("include-failing")).toBeChecked();
    check();
  });

  test("the panel fits at 1280 px and at 360 px without sideways scroll", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await openReport(page);
    for (const width of [1280, 360]) {
      await page.setViewportSize({ width, height: 800 });
      const overflow = await page.getByTestId("export-panel").evaluate((panel) => {
        const limit = panel.getBoundingClientRect().right + 0.5;
        return [panel, ...panel.querySelectorAll("*")].filter(
          (el) => el.getBoundingClientRect().right > limit,
        ).length;
      });
      expect(overflow, `width ${width}`).toBe(0);
      const rect = await page.getByTestId("export-panel").boundingBox();
      expect((rect?.x ?? 0) + (rect?.width ?? 0), `width ${width}`).toBeLessThanOrEqual(width);
      await expect(page.getByTestId("copy-markdown")).toBeVisible();
      await expect(page.getByTestId("download-json")).toBeVisible();
    }
    check();
  });
});

test.describe("export without clipboard access", () => {
  test("a refused clipboard shows the text to copy by hand", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: () => Promise.reject(new DOMException("denied", "NotAllowedError")) },
      });
    });
    await openReport(page);
    await page.getByTestId("copy-markdown").click();
    const box = page.getByTestId("manual-copy-text");
    await expect(box).toBeVisible();
    await expect(box).toHaveAttribute("readonly", "");
    await expect(box).toHaveValue(/^# /);
    await expect(box).toBeFocused();
    await expect(status(page)).toContainText("blocked");
    await expect(status(page)).not.toContainText("Copied");

    await page.getByTestId("manual-select-all").click();
    const selected = await box.evaluate((el: HTMLTextAreaElement) =>
      el.value.slice(el.selectionStart, el.selectionEnd),
    );
    expect(selected).toBe(await box.inputValue());

    // Close gives focus back to the button that opened the box.
    await page.getByRole("button", { name: "Close" }).click();
    await expect(box).toHaveCount(0);
    await expect(page.getByTestId("copy-markdown")).toBeFocused();

    // Test IDs fall back the same way.
    await page.getByTestId("copy-ids").click();
    await expect(box).toHaveValue(/random failure/);
    check();
  });

  test("no clipboard API at all gives the same fallback", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    });
    await openReport(page);
    await page.getByTestId("copy-ids").click();
    await expect(page.getByTestId("manual-copy-text")).toBeVisible();
    check();
  });
});
