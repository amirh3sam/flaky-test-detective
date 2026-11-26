import { describe, expect, it } from "vitest";
import { z } from "zod";

describe("strict-csp", () => {
  it("turns off zod's eval fast path and validation still works", async () => {
    await import("../src/strict-csp");
    expect(z.config().jitless).toBe(true);
    const schema = z.object({ n: z.number() });
    expect(schema.safeParse({ n: 1 }).success).toBe(true);
    expect(schema.safeParse({ n: "x" }).success).toBe(false);
  });
});
