// Writes public/icons/*. Run `node scripts/make-icons.mjs` after changing the logo or the colours,
// and commit the result (test/icons.test.ts fails when the files are out of date).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { encodePng, ICON_FILES, iconSvg, rasterize } from "./icons.mjs";

const out = join(import.meta.dirname, "..", "public", "icons");
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "icon.svg"), iconSvg());
for (const { name, size } of ICON_FILES)
  writeFileSync(join(out, name), encodePng(size, rasterize(size)));
console.log(`make-icons: wrote icon.svg and ${ICON_FILES.map((f) => f.name).join(", ")}`);
