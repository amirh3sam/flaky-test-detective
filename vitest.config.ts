import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "core", root: "packages/core", include: ["test/**/*.test.ts"] } },
      { test: { name: "web", root: "apps/web", include: ["test/**/*.test.ts"] } },
      { test: { name: "cli", root: "packages/cli", include: ["test/**/*.test.ts"] } },
      // Timing checks (NFR). Run alone with `npm run test:perf`; `npm test` leaves them out because a
      // loaded machine (all test files in parallel) makes any time limit flaky.
      { test: { name: "perf", root: "packages/core", include: ["test/**/*.perf.ts"] } },
    ],
    coverage: {
      provider: "v8",
      include: ["packages/core/src/**"],
      thresholds: { lines: 90, functions: 90, branches: 90, statements: 90 },
    },
  },
});
