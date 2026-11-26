import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const src = join(__dirname, "..", "src");
const files = (readdirSync(src, { recursive: true }) as string[])
  .filter((f) => /\.tsx?$/.test(f))
  .map((f) => f.replaceAll("\\", "/"));

describe("@ftd/core in the browser app", () => {
  it("is only imported through src/lib/core.ts, which turns off zod's eval first", () => {
    const direct = files.filter(
      (f) => f !== "lib/core.ts" && /from\s+["']@ftd\/core|import\s+["']@ftd\/core/.test(read(f)),
    );
    expect(direct).toEqual([]);

    const lines = read("lib/core.ts")
      .split("\n")
      .filter((l) => l.startsWith("import") || l.startsWith("export"));
    expect(lines[0]).toBe('import "@ftd/core/strict-csp";');
    expect(lines).toContain('export * from "@ftd/core";');
  });
});

function read(file: string): string {
  return readFileSync(join(src, file), "utf8");
}
