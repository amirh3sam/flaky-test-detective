import { describe, expect, it } from "vitest";
import { CORE_VERSION, isFailingStatus } from "../src/index";

describe("core smoke", () => {
  it("exports a version", () => {
    expect(CORE_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("treats failed and error as failing, passed and skipped as not", () => {
    expect(isFailingStatus("failed")).toBe(true);
    expect(isFailingStatus("error")).toBe(true);
    expect(isFailingStatus("passed")).toBe(false);
    expect(isFailingStatus("skipped")).toBe(false);
  });
});
