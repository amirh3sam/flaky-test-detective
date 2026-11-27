import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Reads the theme tokens straight from globals.css, so a colour edit that breaks WCAG 2.2 AA fails here.
const css = readFileSync(join(__dirname, "..", "src", "app", "globals.css"), "utf8");

function block(source: string, start: RegExp): string {
  const at = source.search(start);
  if (at < 0) throw new Error(`block not found: ${start}`);
  const open = source.indexOf("{", at);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "{") depth++;
    if (source[i] === "}" && --depth === 0) return source.slice(open + 1, i);
  }
  throw new Error("unbalanced braces");
}

function tokens(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/--([a-z-]+):\s*(#[0-9a-fA-F]{6})\s*;/g))
    out[m[1] as string] = m[2] as string;
  return out;
}

const light = tokens(block(css, /:root\s*\{/));
const dark = {
  ...light,
  ...tokens(block(block(css, /@media \(prefers-color-scheme: dark\)/), /:root\s*\{/)),
};

function channel(hex: string, i: number): number {
  const v = Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}
function luminance(hex: string): number {
  return 0.2126 * channel(hex, 0) + 0.7152 * channel(hex, 1) + 0.0722 * channel(hex, 2);
}
function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const surfaces = ["bg", "surface", "sunken"];
// Text colour on the backgrounds it is actually drawn on (4.5:1, SC 1.4.3).
const textPairs: [string, string[]][] = [
  ["ink", [...surfaces, "accent-soft", "danger-soft", "warn-soft"]],
  ["muted", [...surfaces, "accent-soft", "warn-soft"]],
  ["accent", [...surfaces, "accent-soft"]],
  ["danger", [...surfaces, "danger-soft"]],
  ["warn", [...surfaces, "warn-soft"]],
  ["ok", surfaces],
  ["accent-ink", ["accent"]],
];
// Meaningful non-text pieces (3:1, SC 1.4.11): control borders, focus ring, badge/score/sparkline/timeline marks.
const graphicPairs: [string, string[]][] = [
  ["line-strong", surfaces],
  ["accent", [...surfaces, "accent-soft"]],
  ["danger", [...surfaces, "danger-soft"]],
  ["warn", [...surfaces, "warn-soft"]],
  ["ok", surfaces],
  ["muted", surfaces],
];

for (const [name, theme] of [
  ["light", light],
  ["dark", dark],
] as const) {
  describe(`${name} theme contrast`, () => {
    for (const [fg, bgs] of textPairs)
      for (const bg of bgs)
        it(`text ${fg} on ${bg} is at least 4.5:1`, () => {
          expect(ratio(theme[fg] as string, theme[bg] as string)).toBeGreaterThanOrEqual(4.5);
        });
    for (const [fg, bgs] of graphicPairs)
      for (const bg of bgs)
        it(`graphic ${fg} on ${bg} is at least 3:1`, () => {
          expect(ratio(theme[fg] as string, theme[bg] as string)).toBeGreaterThanOrEqual(3);
        });
  });
}
