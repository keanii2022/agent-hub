// Draws the phone page's home-screen icons (step 61) from the village's own house
// sprite into phone/icons/*.png. The files are committed; run this again only
// when the house's look changes:
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./scripts/hub/find-typescript.ts scripts/hub/make-phone-icons.ts

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { createSurface, drawSprite, fillRect, type Surface } from "../../lib/village/engine";
import { BODY_HEIGHT, BODY_WIDTH, ROWS_ABOVE_ROOF, bodySprite } from "../../lib/village/houses";

const ICONS = { "apple-touch-icon": 180, "icon-192": 192, "icon-512": 512 };
/** The house is drawn on a square this many village pixels wide, then scaled up whole. */
const SIDE = 80;

function iconSurface(): Surface {
  const surface = createSurface(SIDE, SIDE);
  const height = BODY_HEIGHT + ROWS_ABOVE_ROOF;
  const ground = SIDE - Math.floor((SIDE - height) / 2);
  fillRect(surface, 0, 0, SIDE, ground, "night");
  fillRect(surface, 0, ground, SIDE, SIDE - ground, "moss");
  drawSprite(surface, bodySprite("brick office", false), Math.floor((SIDE - BODY_WIDTH) / 2), ground - height);
  return surface;
}

// PNG's CRC-32, as its spec gives it.
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Buffer): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** The surface scaled to `size` by nearest pixel, as an opaque RGB PNG. */
function pngOf(surface: Surface, size: number): Buffer {
  const rows = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y += 1) {
    const sourceY = Math.floor((y * surface.height) / size);
    rows[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x += 1) {
      const from = (sourceY * surface.width + Math.floor((x * surface.width) / size)) * 4;
      const to = y * (size * 3 + 1) + 1 + x * 3;
      rows[to] = surface.pixels[from];
      rows[to + 1] = surface.pixels[from + 1];
      rows[to + 2] = surface.pixels[from + 2];
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.writeUInt8(8, 8); // bit depth
  header.writeUInt8(2, 9); // RGB
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([signature, chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

const folder = join(process.cwd(), "phone", "icons");
mkdirSync(folder, { recursive: true });
const surface = iconSurface();
for (const [name, size] of Object.entries(ICONS)) writeFileSync(join(folder, `${name}.png`), pngOf(surface, size));
