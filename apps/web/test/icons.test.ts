import { readFileSync } from "node:fs";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { encodePng, ICON_FILES, INK, iconSvg, PAPER, rasterize } from "../scripts/icons.mjs";

const icons = join(__dirname, "..", "public", "icons");

describe("PWA icons", () => {
  it("the committed files match the generator (run scripts/make-icons.mjs)", () => {
    expect(readFileSync(join(icons, "icon.svg"), "utf8")).toBe(iconSvg());
    for (const { name, size } of ICON_FILES) {
      expect(readFileSync(join(icons, name)).equals(encodePng(size, rasterize(size))), name).toBe(
        true,
      );
    }
  });

  it("writes a valid PNG of the asked size with the paper and ink colours", () => {
    const png = encodePng(48, rasterize(48));
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(png.readUInt32BE(16)).toBe(48);
    expect(png.readUInt32BE(20)).toBe(48);
    const idatLength = png.readUInt32BE(33);
    const raw = inflateSync(png.subarray(41, 41 + idatLength));
    expect(raw).toHaveLength((48 * 3 + 1) * 48);
    const hex = (i: number) =>
      `#${[0, 1, 2].map((c) => raw[i + c]?.toString(16).padStart(2, "0")).join("")}`;
    expect(hex(1)).toBe(PAPER); // top-left corner is background
    const colours = new Set<string>();
    for (let row = 0; row < 48; row++)
      for (let col = 0; col < 48; col++) colours.add(hex(row * 145 + 1 + col * 3));
    expect(colours.has(INK)).toBe(true);
  });

  it("keeps the logo inside the maskable safe zone", () => {
    const size = 96;
    const pixels = rasterize(size);
    const paper = [0xf4, 0xf2, 0xec];
    const centre = size / 2;
    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size; col++) {
        const inside = Math.hypot(col + 0.5 - centre, row + 0.5 - centre) <= size * 0.4;
        const isPaper = [0, 1, 2].every((c) => pixels[(row * size + col) * 3 + c] === paper[c]);
        if (!inside) expect(isPaper, `${col},${row}`).toBe(true);
      }
    }
  });
});
