import { describe, expect, it } from "vitest";
import { DB_NAME, DB_VERSION, MIGRATIONS, storageSupported } from "../src/lib/db";

describe("db schema", () => {
  it("has exactly one migration per version, so v2 needs one more entry and a version bump", () => {
    expect(DB_NAME).toBe("ftd");
    expect(DB_VERSION).toBe(1);
    expect(MIGRATIONS).toHaveLength(DB_VERSION);
  });

  it("reports no storage where there is no IndexedDB (Node)", () => {
    expect(storageSupported()).toBe(false);
  });
});
