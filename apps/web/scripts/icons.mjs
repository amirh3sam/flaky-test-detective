// App icons for the PWA manifest, drawn from the same logo as the site header (site-header.tsx),
// with no image dependency: a tiny anti-aliased rasterizer and PNG writer. `make-icons.mjs` writes
// the files into public/icons (committed); a unit test checks they still match this code.
import { crc32, deflateSync } from "node:zlib";

export const PAPER = "#f4f2ec"; // --bg of the light theme
export const INK = "#0a6b5d"; // --accent of the light theme

const STROKE = 2.6;
const CIRCLE = { cx: 17, cy: 17, r: 10 };
const HANDLE = [
  [25, 25],
  [35, 35],
];
const PULSE = [
  [11, 17],
  [14, 17],
  [16, 13],
  [19, 21],
  [21, 17],
  [23, 17],
];
// Centre of the drawn logo (its bounding box is about 7..36.3 in both directions) and the share of
// the icon it fills. 56% keeps even the handle inside the 80%-wide safe circle that maskable icons are cut to.
const LOGO_CENTRE = 21.65;
const LOGO_SIZE = 29.3;
const FILL = 0.56;

const toRgb = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));

/** The icon as SVG, in a 40 x 40 box. */
export function iconSvg() {
  const scale = (40 * FILL) / LOGO_SIZE;
  const pulse = PULSE.map(([x, y]) => `${x} ${y}`).join(" L");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" width="512" height="512">
  <title>Flaky Test Detective</title>
  <rect width="40" height="40" fill="${PAPER}"/>
  <g transform="translate(20 20) scale(${scale.toFixed(4)}) translate(-${LOGO_CENTRE} -${LOGO_CENTRE})" fill="none" stroke="${INK}" stroke-width="${STROKE}" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="${CIRCLE.cx}" cy="${CIRCLE.cy}" r="${CIRCLE.r}"/>
    <path d="m${HANDLE[0][0]} ${HANDLE[0][1]} 10 10"/>
    <path d="M${pulse}"/>
  </g>
</svg>
`;
}

function distanceToSegment(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** True when the point (in logo coordinates) lies on the logo's strokes. */
function onLogo(x, y) {
  const half = STROKE / 2;
  if (Math.abs(Math.hypot(x - CIRCLE.cx, y - CIRCLE.cy) - CIRCLE.r) <= half) return true;
  if (distanceToSegment(x, y, HANDLE[0], HANDLE[1]) <= half) return true;
  for (let i = 1; i < PULSE.length; i++) {
    if (distanceToSegment(x, y, PULSE[i - 1], PULSE[i]) <= half) return true;
  }
  return false;
}

/** RGB pixels (3 bytes each, row by row) of the icon at `size` x `size`, 4 x 4 samples per pixel. */
export function rasterize(size) {
  const paper = toRgb(PAPER);
  const ink = toRgb(INK);
  const scale = (40 * FILL) / LOGO_SIZE;
  const samples = 4;
  const pixels = Buffer.alloc(size * size * 3);
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      let covered = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const ux = ((col + (sx + 0.5) / samples) / size) * 40;
          const uy = ((row + (sy + 0.5) / samples) / size) * 40;
          if (onLogo((ux - 20) / scale + LOGO_CENTRE, (uy - 20) / scale + LOGO_CENTRE)) covered++;
        }
      }
      const share = covered / (samples * samples);
      for (let channel = 0; channel < 3; channel++) {
        pixels[(row * size + col) * 3 + channel] = Math.round(
          paper[channel] + (ink[channel] - paper[channel]) * share,
        );
      }
    }
  }
  return pixels;
}

/** Encodes RGB pixels as a PNG file. */
export function encodePng(size, rgb) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // colour type: RGB
  const stride = size * 3;
  const scanlines = Buffer.alloc((stride + 1) * size); // filter byte 0 (none) before every row
  for (let row = 0; row < size; row++) {
    rgb.copy(scanlines, row * (stride + 1) + 1, row * stride, (row + 1) * stride);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(scanlines, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export const ICON_FILES = [
  { name: "icon-192.png", size: 192 },
  { name: "icon-512.png", size: 512 },
];
