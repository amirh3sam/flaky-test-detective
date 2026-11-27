/**
 * Security headers for every route (privacy promise: report data never leaves the page).
 * Production scripts are allowed by hash, not by 'unsafe-inline': `scripts/csp-hashes.mjs` runs
 * after `next build` and swaps SCRIPT_HASH_MARKER for the real sha256 of every inline script.
 * See DECISIONS "Security headers (CSP)".
 */
export const SCRIPT_HASH_MARKER = "'sha256-FTD-HASHES-PENDING'";

export function contentSecurityPolicy(dev: boolean): string {
  const directives = [
    "default-src 'self'",
    // Dev: React refresh and Next's dev overlay need eval and inline scripts.
    dev
      ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
      : `script-src 'self' ${SCRIPT_HASH_MARKER}`,
    dev ? "style-src 'self' 'unsafe-inline'" : "style-src 'self'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    // GitHub fetch (FR-11): the API, and the storage host its artifact downloads redirect to.
    "connect-src 'self' https://api.github.com https://*.blob.core.windows.net",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  if (!dev) directives.push("upgrade-insecure-requests");
  return directives.join("; ");
}

export function securityHeaders(dev: boolean) {
  return [
    { key: "Content-Security-Policy", value: contentSecurityPolicy(dev) },
    { key: "Referrer-Policy", value: "no-referrer" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ];
}
