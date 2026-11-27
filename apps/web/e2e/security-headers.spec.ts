import { expect, test } from "@playwright/test";
import { five, open, retries, watch } from "./helpers";

/** Splits a CSP header into `directive -> sources`. */
function parseCsp(value: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const part of value.split(";")) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name) map.set(name, sources);
  }
  return map;
}

test.describe("security headers", () => {
  test("every response carries the privacy headers", async ({ request }) => {
    for (const path of ["/", "/no-such-page", "/_next/static/missing.js"]) {
      const headers = (await request.get(path)).headers();
      expect(headers["referrer-policy"], path).toBe("no-referrer");
      expect(headers["x-content-type-options"], path).toBe("nosniff");
      expect(headers["x-frame-options"], path).toBe("DENY");
      expect(headers["cross-origin-opener-policy"], path).toBe("same-origin");
      expect(headers["permissions-policy"], path).toBe(
        "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
      );
      expect(headers["content-security-policy"], path).toBeTruthy();
    }
  });

  test("the CSP keeps data on the device and scripts under hash control", async ({ request }) => {
    const csp = parseCsp((await request.get("/")).headers()["content-security-policy"] ?? "");
    expect(csp.get("default-src")).toEqual(["'self'"]);
    expect(csp.get("connect-src")).toEqual([
      "'self'",
      "https://api.github.com",
      "https://*.blob.core.windows.net",
    ]);
    expect(csp.get("worker-src")).toEqual(["'self'", "blob:"]);
    expect(csp.get("frame-ancestors")).toEqual(["'none'"]);
    expect(csp.get("object-src")).toEqual(["'none'"]);
    expect(csp.get("base-uri")).toEqual(["'none'"]);
    expect(csp.get("form-action")).toEqual(["'self'"]);
    expect(csp.get("font-src")).toEqual(["'self'"]);
    expect(csp.get("img-src")).toEqual(["'self'", "data:", "blob:"]);
    expect(csp.get("style-src")).toEqual(["'self'"]);
    expect(csp.has("upgrade-insecure-requests")).toBe(true);

    // No blanket script permission: only 'self' and sha256 hashes written by scripts/csp-hashes.mjs.
    const scripts = csp.get("script-src") ?? [];
    expect(scripts[0]).toBe("'self'");
    expect(scripts.length).toBeGreaterThan(1);
    for (const source of scripts.slice(1)) expect(source).toMatch(/^'sha256-[A-Za-z0-9+/]+=*'$/);
    expect(scripts).not.toContain("'sha256-FTD-HASHES-PENDING'");
    expect(scripts).not.toContain("'unsafe-inline'");
    expect(scripts).not.toContain("'unsafe-eval'");
    // Report data can only go to our origin, the GitHub API and GitHub artifact storage: no other host.
    for (const source of csp.get("connect-src") ?? [])
      expect(["'self'", "https://api.github.com", "https://*.blob.core.windows.net"]).toContain(
        source,
      );
  });

  test("a full import works with zero CSP violations and no outside request", async ({
    page,
    baseURL,
  }) => {
    const check = watch(page, baseURL);
    await open(page);
    await page.getByTestId("file-input").setInputFiles(five.map(retries));
    await expect(page.getByTestId("runs")).toHaveText("5");
    await expect(page.getByTestId("flaky")).toHaveText("2");
    await page.reload();
    await page.locator('[data-testid="dropzone"][data-ready="true"]').waitFor();
    await expect(page.getByTestId("flaky")).toHaveText("2");
    check();
  });

  test("the 404 page loads under the policy with zero violations", async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    const response = await page.goto("/no-such-page");
    expect(response?.status()).toBe(404);
    await expect(page.getByText("This page could not be found")).toBeVisible();
    await page.waitForLoadState("networkidle");
    check();
  });

  test("the policy is really enforced: inline script, outside fetch and framing are blocked", async ({
    page,
    baseURL,
  }) => {
    await open(page);
    const result = await page.evaluate(async () => {
      const blocked: string[] = [];
      document.addEventListener("securitypolicyviolation", (e) =>
        blocked.push(e.effectiveDirective),
      );
      (window as unknown as { __ran?: boolean }).__ran = false;
      const script = document.createElement("script");
      script.textContent = "window.__ran = true";
      document.body.append(script);
      let fetchFailed = false;
      await fetch("https://example.com/").catch(() => {
        fetchFailed = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      return { ran: (window as unknown as { __ran: boolean }).__ran, fetchFailed, blocked };
    });
    expect(result.ran).toBe(false);
    expect(result.fetchFailed).toBe(true);
    expect(result.blocked).toContain("script-src-elem");
    expect(result.blocked).toContain("connect-src");

    // Our own page refuses to be framed: the browser swaps the frame for its error page.
    await page.setContent(`<iframe src="${baseURL}/"></iframe>`);
    const frame = page.frames().find((f) => f !== page.mainFrame());
    await expect.poll(() => frame?.url()).toBe("chrome-error://chromewebdata/");
  });
});
