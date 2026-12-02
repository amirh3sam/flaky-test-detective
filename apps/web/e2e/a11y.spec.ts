import { expect, type Page, test } from "@playwright/test";
import { open, retries, watch } from "./helpers";

// Accessibility regression checks (WCAG 2.2 AA). Token contrast lives in test/contrast.test.ts (Vitest).
// Everything here reads the real page: the accessibility tree (ariaSnapshot) and computed styles.

const twelve = Array.from({ length: 12 }, (_, i) => retries(i + 1));

interface PageFacts {
  h1: number;
  mains: number;
  banners: number;
  headings: { level: number; text: string }[];
  positiveTabindex: string[];
  fixedOrSticky: string[];
  /** Visible controls smaller than 24 x 24 CSS px (WCAG 2.5.8), outside running text. */
  tooSmall: string[];
  /** Visible text with contrast under the AA minimum, measured from rendered colours. */
  lowContrast: string[];
  /** Form controls the browser reports without any label text. */
  unlabelled: string[];
}

/** Everything that can be measured inside the page in one pass. */
function collectFacts(page: Page): Promise<PageFacts> {
  return page.evaluate(() => {
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
    };
    const nameOf = (el: Element) => {
      const id = el.getAttribute("data-testid");
      const text = (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 30);
      return `${el.tagName.toLowerCase()}${id ? `[${id}]` : ""} "${text}"`;
    };
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;
    /** Any CSS colour (hex, oklab, color-mix) to [r, g, b, a] by painting one pixel. */
    const rgba = (css: string): [number, number, number, number] => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = "#000";
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      return [d[0] ?? 0, d[1] ?? 0, d[2] ?? 0, (d[3] ?? 0) / 255];
    };
    const over = (top: number[], below: number[]) => {
      const a = top[3] ?? 1;
      return [0, 1, 2].map((i) => (top[i] ?? 0) * a + (below[i] ?? 0) * (1 - a));
    };
    const lum = (c: number[]) => {
      const f = (v: number) => {
        const x = v / 255;
        return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(c[0] ?? 0) + 0.7152 * f(c[1] ?? 0) + 0.0722 * f(c[2] ?? 0);
    };
    const ratio = (a: number[], b: number[]) => {
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
      return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
    };
    const backdrop = (el: Element): number[] => {
      const layers: [number, number, number, number][] = [];
      for (let n: Element | null = el; n; n = n.parentElement) {
        const c = rgba(getComputedStyle(n).backgroundColor);
        if (c[3] > 0) layers.push(c);
        if (c[3] === 1) break;
      }
      let base = [255, 255, 255];
      for (const layer of layers.reverse()) base = over(layer, base);
      return base;
    };

    const headings = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6")]
      .filter(visible)
      .map((h) => ({
        level: Number(h.tagName[1]),
        text: (h.textContent ?? "").trim().slice(0, 40),
      }));

    const controls = [
      ...document.querySelectorAll(
        "button, a[href], input:not([type=hidden]), select, textarea, summary, [role=tab]",
      ),
    ].filter(visible);
    const tooSmall = controls
      .filter((el) => {
        const r = el.getBoundingClientRect();
        if (r.width >= 24 && r.height >= 24) return false;
        // Skip links are 1px until they take focus.
        if (el.closest(".sr-only")) return false;
        // Links inside a sentence are exempt (inline exception).
        const inline = el.tagName === "A" && getComputedStyle(el).display === "inline";
        return !inline;
      })
      .map(nameOf);

    const lowContrast: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set<Element>();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      if (!el || seen.has(el) || !(node.textContent ?? "").trim()) continue;
      seen.add(el);
      if (!visible(el) || el.closest("[disabled], [aria-disabled=true], .sr-only, svg, option"))
        continue;
      const s = getComputedStyle(el);
      const bg = backdrop(el);
      const text = over(rgba(s.color), bg);
      const size = Number.parseFloat(s.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700);
      const need = large ? 3 : 4.5;
      const got = ratio(text, bg);
      if (got < need) lowContrast.push(`${nameOf(el)} ${got.toFixed(2)} < ${need}`);
    }

    const unlabelled = [...document.querySelectorAll("input:not([type=hidden]), select, textarea")]
      .filter(visible)
      .filter((el) => {
        const labels = (el as HTMLInputElement).labels;
        return (
          !el.getAttribute("aria-label") &&
          !el.getAttribute("aria-labelledby") &&
          !(labels && [...labels].some((l) => (l.textContent ?? "").trim() !== ""))
        );
      })
      .map(nameOf);

    return {
      h1: headings.filter((h) => h.level === 1).length,
      // Next keeps the page you left in the DOM, hidden; only what is on screen counts.
      mains: [...document.querySelectorAll("main, [role=main]")].filter(visible).length,
      banners: [...document.querySelectorAll("body header, [role=banner]")].filter(visible).length,
      headings,
      positiveTabindex: [...document.querySelectorAll("[tabindex]")]
        .filter((el) => Number(el.getAttribute("tabindex")) > 0)
        .map(nameOf),
      fixedOrSticky: [...document.querySelectorAll("body *")]
        .filter((el) => ["fixed", "sticky"].includes(getComputedStyle(el).position))
        .map(nameOf),
      tooSmall,
      lowContrast,
      unlabelled,
    };
  });
}

/** Controls the accessibility tree gives no name: they show as `- button:` or `- link [..]:` with no quoted text. */
async function unnamedInTree(page: Page): Promise<string[]> {
  const tree = await page.locator("body").ariaSnapshot();
  const roles = "button|link|textbox|checkbox|combobox|tab|searchbox|spinbutton|radio|switch";
  const control = new RegExp(`^- (${roles})\\b`);
  return tree
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => control.test(line) && !/^- \w+ "/.test(line));
}

/** Heading levels may go down one at a time (h2 to h3) but never skip going down (h2 to h4). */
function skippedLevels(headings: PageFacts["headings"]): string[] {
  const bad: string[] = [];
  let previous = 0;
  for (const h of headings) {
    if (previous > 0 && h.level > previous + 1) bad.push(`h${previous} -> h${h.level} "${h.text}"`);
    previous = h.level;
  }
  return bad;
}

/** Tabs through the page; every stop must show a focus indicator. Returns the stops that do not. */
async function focusProblems(page: Page, maxStops: number): Promise<string[]> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const bad: string[] = [];
  for (let i = 0; i < maxStops; i++) {
    await page.keyboard.press("Tab");
    const result = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return { done: true, ok: true, name: "" };
      const s = getComputedStyle(el);
      const outline = s.outlineStyle !== "none" && Number.parseFloat(s.outlineWidth) >= 2;
      const shadow = s.boxShadow !== "none";
      // SVG timeline markers draw their ring on a child rectangle.
      const marker = el.matches("a[data-testid=marker]")
        ? getComputedStyle(el.querySelector("rect") as Element).stroke !== "rgba(0, 0, 0, 0)"
        : false;
      const label = (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 30);
      return {
        done: false,
        ok: outline || shadow || marker,
        name: `${el.tagName.toLowerCase()} "${label}"`,
      };
    });
    if (result.done) break;
    if (!result.ok) bad.push(result.name);
  }
  return bad;
}

async function expectPageSound(page: Page, where: string, opts: { focusStops?: number } = {}) {
  const facts = await collectFacts(page);
  expect.soft(facts.h1, `${where}: exactly one h1`).toBe(1);
  expect.soft(facts.mains, `${where}: exactly one main landmark`).toBe(1);
  expect.soft(facts.banners, `${where}: one banner`).toBe(1);
  expect.soft(skippedLevels(facts.headings), `${where}: heading levels`).toEqual([]);
  expect.soft(facts.positiveTabindex, `${where}: positive tabindex`).toEqual([]);
  expect.soft(facts.fixedOrSticky, `${where}: fixed/sticky can hide focus (2.4.11)`).toEqual([]);
  expect.soft(facts.unlabelled, `${where}: form controls without a label`).toEqual([]);
  expect.soft(await unnamedInTree(page), `${where}: controls with no accessible name`).toEqual([]);
  expect.soft(facts.tooSmall, `${where}: targets under 24px (2.5.8)`).toEqual([]);
  expect.soft(facts.lowContrast, `${where}: text contrast`).toEqual([]);
  if (opts.focusStops)
    expect
      .soft(await focusProblems(page, opts.focusStops), `${where}: focus indicator`)
      .toEqual([]);
}

const configs = [
  { scheme: "light", width: 1280, height: 900 },
  { scheme: "dark", width: 1280, height: 900 },
  { scheme: "light", width: 360, height: 740 },
  { scheme: "dark", width: 360, height: 740 },
] as const;

for (const config of configs) {
  test.describe(`a11y ${config.scheme} ${config.width}px`, () => {
    test.use({
      colorScheme: config.scheme,
      viewport: { width: config.width, height: config.height },
    });

    test("start page states", async ({ page, baseURL }) => {
      const check = watch(page, baseURL);
      await open(page);
      await expectPageSound(page, "start (empty)", { focusStops: 12 });

      // GitHub form open, submitted empty: the error message is announced and the form stays labelled.
      await page.getByTestId("github-fetch").locator("summary").click();
      await page.getByTestId("gh-list").click();
      await expect(page.getByTestId("gh-problem")).toBeVisible();
      await expectPageSound(page, "start (github form with error)");

      // A file that is not a report: skipped list.
      await page.getByTestId("file-input").setInputFiles({
        name: "broken.xml",
        mimeType: "text/xml",
        buffer: Buffer.from("<testsuite><oops"),
      });
      await expect(page.getByTestId("skipped")).toBeVisible({ timeout: 15_000 });
      await expectPageSound(page, "start (skipped list)");

      // Saved data, then the delete confirmation.
      await page.getByTestId("file-input").setInputFiles(twelve);
      await expect(page.getByTestId("saved-data")).toBeVisible({ timeout: 30_000 });
      await expectPageSound(page, "start (saved data)", { focusStops: 20 });
      await page.getByRole("button", { name: "Delete all data" }).click();
      await expect(page.getByTestId("confirm-delete")).toBeVisible();
      await expectPageSound(page, "start (delete confirm)");
      check();
    });

    test("project tabs and test detail", async ({ page, baseURL }) => {
      const check = watch(page, baseURL);
      await open(page);
      await page.getByTestId("file-input").setInputFiles(twelve);
      await expect(page.getByTestId("summary")).toBeVisible({ timeout: 30_000 });
      await page.getByTestId("open-report").click();
      await expect(page.getByTestId("flaky-tab")).toBeVisible();
      await expectPageSound(page, "project flaky", { focusStops: 25 });

      for (const [name, testId] of [
        ["Clusters", "clusters-tab"],
        ["Slow & variable", "slow-tab"],
        ["Trends", "trends-tab"],
        ["Runs", "runs-tab"],
      ] as const) {
        await page.getByRole("tab", { name }).click();
        await expect(page.getByTestId(testId)).toBeVisible();
        await expectPageSound(page, `project ${name}`, { focusStops: 25 });
      }

      await page
        .getByRole("button", { name: /^Edit run/ })
        .first()
        .click();
      await expect(page.getByTestId("run-editor")).toBeVisible();
      await expectPageSound(page, "project runs (edit form)");
      await page.getByTestId("run-editor").getByRole("button", { name: "Cancel" }).click();

      await page.getByRole("tab", { name: "Flaky" }).click();
      await page
        .getByTestId("flaky-table")
        .getByRole("link", { name: /random failure|race against/ })
        .first()
        .click();
      await expect(page.getByTestId("test-detail")).toBeVisible();
      await expectPageSound(page, "test detail", { focusStops: 30 });
      check();
    });

    test("404 page", async ({ page }) => {
      await page.goto("/no-such-page");
      await expectPageSound(page, "404");
    });
  });
}

test.describe("keyboard, forms and motion", () => {
  test("the file picker opens from the keyboard (2.5.7 alternative to dragging)", async ({
    page,
  }) => {
    await open(page);
    await page.getByRole("button", { name: "Choose files" }).focus();
    const chooser = page.waitForEvent("filechooser");
    await page.keyboard.press("Enter");
    expect((await chooser).isMultiple()).toBe(true);
    const folder = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Choose folder" }).focus();
    await page.keyboard.press("Space");
    await folder;
  });

  test("a form error marks its field, links the message and moves focus there (3.3.1)", async ({
    page,
  }) => {
    await open(page);
    await page.getByTestId("github-fetch").locator("summary").click();
    await page.getByTestId("gh-list").click();
    const problem = page.getByTestId("gh-problem");
    await expect(problem).toBeVisible();
    const repo = page.getByTestId("gh-repo");
    await expect(repo).toBeFocused();
    await expect(repo).toHaveAttribute("aria-invalid", "true");
    const problemId = await problem.getAttribute("id");
    expect(await repo.getAttribute("aria-describedby")).toContain(problemId);
    await expect(problem).toHaveAttribute("role", "alert");
  });

  test("the token field allows paste and is a labelled password field (3.3.8)", async ({
    page,
  }) => {
    await open(page);
    await page.getByTestId("github-fetch").locator("summary").click();
    const token = page.getByLabel("GitHub token");
    await expect(token).toHaveAttribute("type", "password");
    const notCancelled = await token.evaluate((el) =>
      el.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true })),
    );
    expect(notCancelled, "a paste handler must not cancel the paste").toBe(true);
    await token.focus();
    await page.keyboard.insertText("ghp_pasted");
    await expect(token).toHaveValue("ghp_pasted");
  });

  test("reduced motion stops the indeterminate progress animation (2.3.3)", async ({ page }) => {
    await open(page);
    const animationOf = () =>
      page.evaluate(() => {
        const bar = document.createElement("div");
        bar.className = "ftd-indeterminate";
        document.body.append(bar);
        const name = getComputedStyle(bar).animationName;
        bar.remove();
        return name;
      });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    expect(await animationOf()).toBe("ftd-slide");
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await animationOf()).toBe("none");
  });

  test("tabs expose selected state and one tab stop (4.1.2)", async ({ page }) => {
    await open(page);
    await page.getByTestId("file-input").setInputFiles(twelve);
    await page.getByTestId("open-report").click();
    const tabs = page.getByRole("tab");
    await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
    await expect(page.locator('[role=tab][tabindex="0"]')).toHaveCount(1);
    await tabs.first().focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("tab", { name: "Clusters" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(page.getByRole("tab", { name: "Clusters" })).toBeFocused();
  });
});
