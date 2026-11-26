import { z } from "zod";

/**
 * Importing this module turns off zod's `new Function` fast path. It is only a speed-up, but a
 * strict Content Security Policy (no 'unsafe-eval') reports its probe as a violation. Browser
 * entry points import `@ftd/core/strict-csp` FIRST, before anything that builds a schema; the CLI
 * does not, so Node keeps the fast path.
 */
z.config({ jitless: true });
