import { defineConfig } from "tsup";

// Bundle @ftd/core in: it is a private workspace package shipped as TS source, not published on its own.
export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  platform: "node",
  target: "node24",
  clean: true,
  noExternal: ["@ftd/core"],
});
