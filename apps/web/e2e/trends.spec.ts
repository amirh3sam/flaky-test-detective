import { expect, type Locator, type Page, test } from "@playwright/test";
import { open, retries, watch } from "./helpers";

// Trends tab: pass rate, flips and retry-passes, flaky tests so far, one small SVG chart each.
// The Playwright retries set is 12 real runs; its retry-passes per run are 1,1,0,1,0,0,0,2,1,1,1,1.
const twelve = Array.from({ length: 12 }, (_, i) => retries(i + 1));
const RETRY_PASSES = [1, 1, 0, 1, 0, 0, 0, 2, 1, 1, 1, 1];

async function openReport(page: Page, files: Parameters<Page["setInputFiles"]>[1]) {
  await open(page);
  await page.getByTestId("file-input").setInputFiles(files);
  await expect(page.getByTestId("summary")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("open-report").click();
  await expect(page.getByTestId("flaky-tab")).toBeVisible();
}

async function openTrends(page: Page, files: Parameters<Page["setInputFiles"]>[1] = twelve) {
  await openReport(page, files);
  await page.getByRole("tab", { name: "Trends" }).click();
  await expect(page.locator("[data-testid=trends-tab], [data-testid=trends-empty]")).toBeVisible();
}

const chart = (page: Page, id: string) =>
  page.locator(`[data-testid=trend-chart][data-chart=${id}]`);

async function openData(figure: Locator) {
  const details = figure.getByTestId("trend-data");
  if ((await details.getAttribute("open")) === null) await details.locator("summary").click();
  // The table is built when the details open: wait for it before reading (slow CI machines lag).
  await expect(figure.locator("thead th").first()).toBeVisible();
  await expect(figure.locator("tbody tr").first()).toBeVisible();
  return figure.locator("tbody tr");
}

/** One table column as text, by header. */
async function column(figure: Locator, header: string): Promise<string[]> {
  const rows = await openData(figure);
  const heads = await figure.locator("thead th").allTextContents();
  const at = heads.indexOf(header);
  expect(at, `column ${header}`).toBeGreaterThan(-1);
  const out: string[] = [];
  for (const row of await rows.all()) {
    out.push((await row.locator("th, td").nth(at).textContent()) ?? "");
  }
  return out;
}

const bundleText = (labels: string[]) =>
  JSON.stringify({
    format: "ftd-bundle",
    version: 1,
    runs: labels.map((label, i) => ({
      meta: { label, startedAt: `2026-03-0${i + 1}T10:00:00Z` },
      files: [
        {
          name: "r.xml",
          content: `<testsuite name="s"><testcase classname="s" name="a"/><testcase classname="s" name="b">${i === 1 ? "<failure message='boom'>x</failure>" : ""}</testcase></testsuite>`,
        },
      ],
    })),
  });
const bundle = (labels: string[]) => ({
  name: "bundle.ftd.json",
  mimeType: "application/json",
  buffer: Buffer.from(bundleText(labels)),
});

test.describe("project overview, Trends tab", () => {
  test("opens by keyboard: five tabs, roving focus, URL, no CSP violations", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await openReport(page, twelve);
    const tab = (name: string) => page.getByRole("tab", { name });
    await expect(page.getByRole("tab")).toHaveCount(5);
    await tab("Flaky").focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect(tab("Trends")).toBeFocused();
    await expect(tab("Trends")).toHaveAttribute("aria-selected", "true");
    await expect(tab("Trends")).toHaveAttribute("tabindex", "0");
    await expect(tab("Slow & variable")).toHaveAttribute("tabindex", "-1");
    await expect(page).toHaveURL(/\/project\?tab=trends$/);
    await expect(page.getByTestId("trends-tab")).toBeVisible();
    await expect(page.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", "tab-trends");
    // Runs is still the last tab, one step on.
    await page.keyboard.press("ArrowRight");
    await expect(tab("Runs")).toBeFocused();
    await expect(page.getByTestId("runs-tab")).toBeVisible();
    await expect(page.getByTestId("trends-tab")).toBeHidden();

    // A direct link works and survives a reload.
    await page.goto("/project?tab=trends");
    await expect(page.getByTestId("trends-tab")).toBeVisible();
    await expect(tab("Trends")).toHaveAttribute("aria-selected", "true");
    check();
  });

  test("three charts, each an image with a spoken summary and a title heading in order", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await openTrends(page);
    await expect(page.getByTestId("trends-tab")).toHaveAttribute("data-runs", "12");
    await expect(page.getByTestId("trend-chart")).toHaveCount(3);
    for (const svg of await page.getByTestId("trend-svg").all()) {
      await expect(svg).toHaveAttribute("role", "img");
      await expect(svg).toHaveAttribute("data-runs", "12");
      await expect(svg.locator("title")).toHaveCount(1);
    }
    await expect(chart(page, "pass-rate").getByTestId("trend-svg")).toHaveAttribute(
      "aria-label",
      /^Pass rate per run, 12 runs\. first \d+(\.\d)?%, last \d+(\.\d)?%, lowest \d+(\.\d)?%, highest \d+(\.\d)?%\.$/,
    );
    await expect(chart(page, "flips").getByTestId("trend-svg")).toHaveAttribute(
      "aria-label",
      /^Flips and retry-passes per run, 12 runs\. Flips: first 0, last \d+, lowest 0, highest \d+\. Retry-passes: first 1, last 1, lowest 0, highest 2\.$/,
    );
    await expect(chart(page, "flaky-so-far").getByTestId("trend-svg")).toHaveAttribute(
      "aria-label",
      "Flaky tests so far, 12 runs. first 1, last 2, lowest 1, highest 2.",
    );

    // Headings: h1, then the hidden h2 of the tab, then one h3 per chart. Nothing is skipped.
    const levels = await page.evaluate(() =>
      [...document.querySelectorAll("h1, h2, h3, h4")]
        .filter((h) => h.closest("[hidden]") === null)
        .map((h) => [Number(h.tagName[1]), (h.textContent ?? "").trim()] as const),
    );
    for (let i = 1; i < levels.length; i++) {
      expect((levels[i]?.[0] ?? 0) - (levels[i - 1]?.[0] ?? 0)).toBeLessThanOrEqual(1);
    }
    const inTab = await page.getByTestId("trends-tab").locator("h3").allTextContents();
    expect(inTab).toEqual([
      "Pass rate per run",
      "Flips and retry-passes per run",
      "Flaky tests so far",
    ]);
    // How to read each chart, in plain words.
    await expect(chart(page, "flips")).toContainText("A failure that fixes itself counts twice");
    await expect(chart(page, "flaky-so-far")).toContainText("same rules as the Flaky tab");
    await expect(page.getByTestId("trends-caveat")).toContainText("fewer than 3 runs");
    check();
  });

  test("the data table of each chart matches the real numbers and its chart", async ({ page }) => {
    await openTrends(page);

    const flips = chart(page, "flips");
    await expect(flips.getByTestId("trend-data")).not.toHaveAttribute("open", "");
    await expect(flips.locator("table")).toHaveCount(0);
    await expect(await openData(flips)).toHaveCount(12);
    expect(await column(flips, "Retry-passes")).toEqual(RETRY_PASSES.map(String));
    // One hollow bar per run with a retry-pass, one solid bar per run with a flip.
    const hollow = RETRY_PASSES.filter((n) => n > 0).length;
    await expect(flips.getByTestId("trend-svg").locator("rect.fill-surface")).toHaveCount(hollow);
    const flipValues = (await column(flips, "Flips")).map(Number);
    await expect(flips.getByTestId("trend-svg").locator("rect.fill-warn")).toHaveCount(
      flipValues.filter((n) => n > 0).length,
    );
    // The legend names both shapes.
    await expect(flips.getByTestId("trend-legend")).toContainText("Flips");
    await expect(flips.getByTestId("trend-legend")).toContainText("Retry-passes");

    const pass = chart(page, "pass-rate");
    const rates = await column(pass, "Pass rate");
    expect(rates).toHaveLength(12);
    const tests = (await column(pass, "Tests run")).map(Number);
    const failed = (await column(pass, "Failed")).map(Number);
    rates.forEach((rate, i) => {
      const share = (((tests[i] ?? 0) - (failed[i] ?? 0)) / (tests[i] ?? 1)) * 100;
      expect(Number.parseFloat(rate)).toBeCloseTo(share, 0);
    });
    const label = (await pass.getByTestId("trend-svg").getAttribute("aria-label")) ?? "";
    expect(label).toContain(`first ${rates[0]}`);
    expect(label).toContain(`last ${rates.at(-1)}`);
    const numbers = rates.map(Number.parseFloat);
    expect(label).toContain(`highest ${Math.max(...numbers).toLocaleString("en-US")}%`);
    // One dot per run on the line (12 is under the 30-dot limit).
    await expect(pass.locator("svg circle")).toHaveCount(12);

    const flaky = chart(page, "flaky-so-far");
    const so = (await column(flaky, "Flaky so far")).map(Number);
    expect(so).toHaveLength(12);
    expect(so[0]).toBe(1);
    expect(so.at(-1)).toBe(2);
    for (let i = 1; i < so.length; i++) expect(so[i]).toBeGreaterThanOrEqual(so[i - 1] ?? 0);

    // Each table is a real table: caption, column headers, row headers.
    await expect(flaky.locator("caption")).toHaveText("Flaky tests so far, one row per run");
    await expect(flaky.locator("tbody th[scope=row]")).toHaveCount(12);
    await expect(flaky.locator("thead th[scope=col]")).toHaveCount(3);
    // The table is a keyboard-reachable, named scroll region.
    await expect(flaky.getByRole("region")).toHaveAttribute("tabindex", "0");
  });

  test("an open data table stays open when you switch tabs and come back", async ({ page }) => {
    await openTrends(page);
    const flips = chart(page, "flips");
    await openData(flips);
    await page.getByRole("tab", { name: "Flaky" }).click();
    await expect(page.getByTestId("trends-tab")).toBeHidden();
    await page.getByRole("tab", { name: "Trends" }).click();
    await expect(page.getByTestId("trends-tab")).toBeVisible();
    await expect(flips.getByTestId("trend-data")).toHaveAttribute("open", "");
    await expect(flips.locator("tbody tr")).toHaveCount(12);
  });

  test("the summary toggle works with the keyboard", async ({ page }) => {
    await openTrends(page);
    const summary = chart(page, "pass-rate").locator("summary");
    await summary.focus();
    await expect(summary).toHaveText("Show data (12 runs)");
    await page.keyboard.press("Enter");
    await expect(chart(page, "pass-rate").locator("tbody tr")).toHaveCount(12);
    await page.keyboard.press("Enter");
    await expect(chart(page, "pass-rate").locator("table")).toHaveCount(0);
  });

  test("run labels are text: markup in a label is shown, never run", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    const evil = '<img src=x onerror="window.__pwned=1">';
    await openTrends(page, bundle([evil, "run b", "run c"]));
    await expect(page.locator("[data-testid=trends-tab] img")).toHaveCount(0);
    const figure = chart(page, "pass-rate");
    await expect(figure.locator("svg text.fill-ink").first()).toHaveText("<img src=x on…");
    await openData(figure);
    await expect(figure.locator("tbody th").first()).toHaveText(evil);
    expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBe(
      undefined,
    );
    // Dates under the first and last label.
    await expect(figure.locator("svg text").filter({ hasText: "2026-03-01" })).toHaveCount(1);
    await expect(figure.locator("svg text").filter({ hasText: "2026-03-03" })).toHaveCount(1);
    // Hand numbers: 2 tests per run, 1 fails in run 2 -> 100%, 50%, 100%; flips 0, 1, 1.
    expect(await column(figure, "Pass rate")).toEqual(["100%", "50%", "100%"]);
    expect(await column(chart(page, "flips"), "Flips")).toEqual(["0", "1", "1"]);
    // Three runs are enough to stop the early-days warning.
    await expect(page.getByTestId("trends-few")).toHaveCount(0);
    check();
  });

  test("a long series has no dots, except a run alone between two gaps", async ({ page }) => {
    const runs = Array.from({ length: 35 }, (_, i) => ({
      meta: { label: `r${i + 1}`, startedAt: `2026-03-01T${String(i).padStart(2, "0")}:00:00Z` },
      files: [
        {
          name: "r.xml",
          content:
            i === 9 || i === 11
              ? '<testsuite name="s"><testcase classname="s" name="a"><skipped/></testcase></testsuite>'
              : '<testsuite name="s"><testcase classname="s" name="a"/></testsuite>',
        },
      ],
    }));
    await openTrends(page, {
      name: "bundle.ftd.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ format: "ftd-bundle", version: 1, runs })),
    });
    const pass = chart(page, "pass-rate");
    await expect(pass.getByTestId("trend-svg")).toHaveAttribute("data-runs", "35");
    // Runs 10 and 12 have no judged test: the line breaks, and run 11 stands alone.
    await expect(pass.locator("svg circle")).toHaveCount(1);
    await expect(pass.locator("svg path")).toHaveCount(2);
  });

  test("two runs: the charts, and a plain warning that it is too early", async ({ page }) => {
    await openTrends(page, [retries(1), retries(2)]);
    await expect(page.getByTestId("trend-chart")).toHaveCount(3);
    await expect(page.getByTestId("trends-few")).toContainText("Only 2 runs");
  });

  test("one run shows the empty state", async ({ page }) => {
    await openTrends(page, [retries(1)]);
    await expect(page.getByTestId("trends-empty")).toContainText("Trends need at least 2 runs");
    await expect(page.getByTestId("trends-empty")).toContainText("This project has 1 run.");
    await expect(page.getByTestId("trend-chart")).toHaveCount(0);
    await expect(page.getByTestId("trends-empty").getByRole("link")).toHaveAttribute("href", "/");
  });

  test("every chart fits the screen at 360 px, with no sideways scroll, and stays readable", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await openTrends(page);
    await openData(chart(page, "pass-rate"));
    const facts = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      inner: window.innerWidth,
      charts: [...document.querySelectorAll("[data-testid=trend-svg]")].map((el) => {
        const box = el.getBoundingClientRect();
        // The size one SVG unit has on screen: text of 12 units must stay near 11 px or more.
        return { right: box.right, scale: box.width / 360 };
      }),
    }));
    expect(facts.scroll).toBeLessThanOrEqual(facts.inner);
    for (const c of facts.charts) {
      expect(c.right).toBeLessThanOrEqual(facts.inner);
      expect(c.scale * 12).toBeGreaterThan(9.5);
    }
  });

  test("at 1280 px the three charts sit in one row", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openTrends(page);
    const tops = await page
      .getByTestId("trend-chart")
      .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
    expect(new Set(tops).size).toBe(1);
  });

  test("respects dark mode and reduced motion: charts draw from theme colours and nothing animates", async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await openTrends(page);
    const stroke = await chart(page, "pass-rate")
      .locator("svg path")
      .first()
      .evaluate((el) => getComputedStyle(el).stroke);
    // The accent in the dark theme is #5fd6bb.
    expect(stroke.replace(/\s/g, "")).toBe("rgb(95,214,187)");
    const animated = await page
      .getByTestId("trends-tab")
      .evaluate(
        (el) =>
          el.getAnimations({ subtree: true }).length +
          [...el.querySelectorAll("*")].filter((n) => getComputedStyle(n).animationName !== "none")
            .length,
      );
    expect(animated).toBe(0);
  });
});
