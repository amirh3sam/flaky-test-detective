import { defineConfig, devices } from "@playwright/test";

const port = 3100;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI
    ? [["list"], ["junit", { outputFile: "test-results/e2e-junit.xml" }]]
    : "list",
  use: { baseURL: `http://localhost:${port}`, trace: "retain-on-failure" },
  projects: [
    { name: "chromium", testIgnore: /sample-timing/, use: { ...devices["Desktop Chrome"] } },
    // The 3 s budget (FR-10) is measured alone: `test:e2e` runs this project in a second, separate step after
    // the parallel tests. Not a project dependency, because --repeat-each never repeats dependencies.
    {
      name: "timing",
      testMatch: /sample-timing/,
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: `npx next start -p ${port}`,
    url: `http://localhost:${port}`,
    reuseExistingServer: !process.env.CI,
  },
});
