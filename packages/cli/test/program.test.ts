import { describe, expect, it } from "vitest";
import { createProgram } from "../src/program";

describe("cli smoke", () => {
  it("prints the version", () => {
    let output = "";
    const program = createProgram()
      .exitOverride()
      .configureOutput({
        writeOut: (text) => {
          output += text;
        },
      });
    expect(() => program.parse(["--version"], { from: "user" })).toThrow();
    expect(output.trim()).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
