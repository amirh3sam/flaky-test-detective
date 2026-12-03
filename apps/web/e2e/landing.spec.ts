import { expect, test } from "@playwright/test";
import { open, watch } from "./helpers";

// FR-15: the landing sections under the importer. Wording rules: DECISIONS "Landing content (FR-15)".

const TOOLS = [
  "Flaky Test Detective",
  "Flakiness.io",
  "Trunk Flaky Tests",
  "Allure Report 3",
  "flakemap",
  "CI built-ins",
];

test("the sections are there, with h2 headings under the one h1", async ({ page, baseURL }) => {
  const done = watch(page, baseURL);
  await open(page);
  await expect(page.locator("h1")).toHaveCount(1);
  const landing = page.getByTestId("landing");
  await expect(landing.locator("h2")).toHaveText([
    "What is a flaky test?",
    "How it works",
    "How it compares",
    "Questions",
  ]);
  // The importer stays the hero: the dropzone comes before every landing section.
  const order = await page.evaluate(() => {
    const drop = document.querySelector('[data-testid="dropzone"]');
    const land = document.querySelector('[data-testid="landing"]');
    return drop && land ? drop.compareDocumentPosition(land) : 0;
  });
  expect(order & 4 /* DOCUMENT_POSITION_FOLLOWING */).toBeTruthy();
  await expect(page.getByTestId("landing-privacy")).toHaveText(
    "Nothing is uploaded. Your reports stay in your browser.",
  );
  await expect(page.getByTestId("landing-how").locator("ol > li")).toHaveCount(3);
  await expect(page.getByTestId("landing-else")).toContainText("Flakiness.io or Trunk");
  await expect(page.getByTestId("landing-else")).toContainText("flakemap");
  done();
});

test("the comparison table lists the six tools, is dated and sits in a labelled scroll region", async ({
  page,
  baseURL,
}) => {
  const done = watch(page, baseURL);
  await open(page);
  const table = page.getByTestId("compare-table");
  await expect(table.locator("tbody th[scope=row]")).toHaveCount(6);
  for (const name of TOOLS)
    await expect(table.locator("tbody th").filter({ hasText: name })).toHaveCount(1);
  await expect(table.locator("thead th")).toHaveText([
    "Tool",
    "Where it runs",
    "Account or upload needed",
    "Uses your existing CI history",
    "Retry-aware across runs",
    "Free option",
    "Notes",
  ]);
  await expect(page.getByTestId("landing-compare")).toContainText("Checked 2026-11-27");
  // Wording from COMPETITORS.md.
  await expect(table).toContainText(
    "Its Flaky mark ignores retry-pass flakes (0 of 3 on real Kafka data) and it doesn't track retries across runs",
  );
  await expect(table).toContainText("Not across runs");
  // Unknowns are marked and footnoted.
  await expect(table).toContainText("Not checked");
  await expect(page.getByTestId("landing-compare")).toContainText("we did not verify it");
  const region = page.getByRole("region", { name: /Comparison of flaky test tools/ });
  await expect(region).toHaveAttribute("tabindex", "0");
  done();
});

test("every source link opens safely and no page text claims to be the only tool", async ({
  page,
  baseURL,
}) => {
  const done = watch(page, baseURL);
  await open(page);
  const links = page.getByTestId("compare-sources").locator("a");
  expect(await links.count()).toBeGreaterThanOrEqual(6);
  for (const link of await links.all()) {
    await expect(link).toHaveAttribute("href", /^https:\/\//);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  }
  // Every external link in the landing section, not just the sources.
  const bad = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLAnchorElement>("[data-testid=landing] a[href^='http']")]
      .filter((a) => new URL(a.href).origin !== location.origin)
      .filter((a) => !(a.rel.includes("noopener") && a.rel.includes("noreferrer")))
      .map((a) => a.href),
  );
  expect(bad).toEqual([]);
  const text = ((await page.locator("body").textContent()) ?? "").toLowerCase();
  expect(text).not.toContain("the only");
  expect(text).not.toMatch(/\b(better|best|most accurate) (detection|detector)/);
  done();
});

test("the FAQ is honest about formats, offline and the CLI", async ({ page, baseURL }) => {
  const done = watch(page, baseURL);
  await open(page);
  const faq = page.getByTestId("landing-faq");
  await expect(faq.locator("details")).toHaveCount(4);
  const text = await faq.evaluate((el) => el.textContent ?? "");
  for (const word of [
    "Surefire",
    "Failsafe",
    "Gradle",
    "jest-junit",
    "Vitest",
    "pytest",
    "Playwright",
    "Cucumber",
  ])
    expect(text).toContain(word);
  expect(text).toContain("Playwright's JSON report");
  expect(text).toContain("Cucumber's JSON report");
  expect(text).toContain("Both JSON reports are also read inside a .zip");
  expect(text).not.toContain("not read yet: unzip");
  expect(text).toContain("bundle runs on your machine with the CLI");
  expect(text).toContain("not on npm: run it from a clone");
  // Keyboard: a question opens with Enter.
  const first = faq.locator("summary").first();
  await first.focus();
  await page.keyboard.press("Enter");
  await expect(faq.locator("details").first()).toHaveAttribute("open", "");
  done();
});

test("the page is still static, its text is in the served HTML", async ({ request }) => {
  const res = await request.get("/");
  expect(res.status()).toBe(200);
  const html = await res.text();
  expect(html).toContain("What is a flaky test?");
  expect(html).toContain("Checked");
  // Prerendered, so a CDN may cache it (a dynamic page says no-store or private).
  expect(res.headers()["cache-control"] ?? "").not.toMatch(/no-store|private/);
  // Inline styles are blocked by the CSP: the landing markup has none.
  expect(html).not.toMatch(/<section[^>]*\sstyle=/);
});

test("the section is readable and does not scroll the page sideways at 360 px", async ({
  page,
  baseURL,
}) => {
  const done = watch(page, baseURL);
  await page.setViewportSize({ width: 360, height: 740 });
  await open(page);
  await page.getByTestId("landing").scrollIntoViewIfNeeded();
  const widths = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth,
    view: window.innerWidth,
    table:
      document.querySelector('[data-testid="compare-table"]')?.getBoundingClientRect().width ?? 0,
  }));
  expect(widths.page).toBeLessThanOrEqual(widths.view + 1);
  expect(widths.table).toBeGreaterThan(widths.view);
  done();
});
