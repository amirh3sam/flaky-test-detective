// Builds the app with the e2e-only probe page switched on (cross-platform, no extra dependency).
import { spawnSync } from "node:child_process";

const result = spawnSync("npx", ["next", "build"], {
  stdio: "inherit",
  shell: true,
  env: { ...process.env, NEXT_PUBLIC_E2E: "1" },
});
process.exit(result.status ?? 1);
