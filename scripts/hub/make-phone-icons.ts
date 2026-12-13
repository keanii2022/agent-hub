// Draws the phone page's home-screen icons into phone/icons/*.png: the village's own house
// sprite on fire, with a crew member out front having a smoke about it (step 76). The files
// are committed; run this again only when the look changes:
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./scripts/hub/find-typescript.ts scripts/hub/make-phone-icons.ts [folder]

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { createSurface, drawSprite, fillRect, setPixel, type ColourName, type Surface } from "../../lib/village/engine";
import { AGENT_HEIGHT, AGENT_WIDTH, agentPicturesFor } from "../../lib/village/characters/agent/sprites";
import { BODY_HEIGHT, BODY_WIDTH, ROWS_ABOVE_ROOF, bodySprite } from "../../lib/village/houses";

const ICONS = { "apple-touch-icon": 180, "icon-192": 192, "icon-512": 512 };
/** The scene is drawn on a square this many village pixels wide, then scaled up. */
const SIDE = 96;
const ROOF_ROWS = 22;

// A fixed seed so the flames come out the same every run and the committed icons don't churn.
let seed = 76;
const random = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

/** One tongue of fire: hottest at the root, a white-yellow core, red at the tip. */
function flame(surface: Surface, x: number, bottom: number, height: number, width: number): void {
  for (let row = 0; row < height; row += 1) {
    const left = height - row;
    const half = Math.max(0, Math.round((width / 2) * Math.min(1, left / (height * 0.7))));
    const sway = Math.round(Math.sin(row * 0.55 + x) * (row / height) * 2);
    for (let dx = -half; dx <= half; dx += 1) {
      const edge = Math.abs(dx) / Math.max(1, half);
      const up = row / height;
      const colour: ColourName = up > 0.78 || edge > 0.85 ? "ember" : up > 0.5 || edge > 0.55 ? "sunset" : up > 0.22 || edge > 0.3 ? "lamp" : "cream";
      setPixel(surface, x + dx + sway, bottom - row, colour);
    }
  }
}

function smokePuff(surface: Surface, cx: number, cy: number, r: number, colour: ColourName): void {
  for (let y = -r; y <= r; y += 1) for (let x = -r; x <= r; x += 1) if (x * x + y * y <= r * r + r * 0.6) setPixel(surface, cx + x, cy + y, colour);
}

function iconSurface(): Surface {
  const surface = createSurface(SIDE, SIDE);
  const height = BODY_HEIGHT + ROWS_ABOVE_ROOF;
  const ground = SIDE - 14;
  const houseX = 4;
  const houseTop = ground - height;
  const roofTop = houseTop + ROWS_ABOVE_ROOF;

  // Night sky going red where the fire lights it.
  const bands: ColourName[] = ["ink", "ink", "night", "dusk", "plum", "mauve"];
  for (let y = 0; y < ground; y += 1) fillRect(surface, 0, y, SIDE, 1, bands[Math.min(bands.length - 1, Math.floor((y / ground) * bands.length))]);
  for (let i = 0; i < 18; i += 1) setPixel(surface, Math.floor(random() * SIDE), Math.floor(random() * 22), random() > 0.7 ? "cream" : "mist");

  // Black smoke rolling off to the top right.
  for (let i = 0; i < 26; i += 1) {
    const t = i / 26;
    smokePuff(surface, houseX + 20 + Math.round(t * 60 + random() * 6), roofTop - 6 - Math.round(t * 28 + random() * 4), 3 + Math.round(t * 5), random() > 0.5 ? "slate" : "dusk");
  }

  fillRect(surface, 0, ground, SIDE, SIDE - ground, "bark");
  fillRect(surface, 0, ground, SIDE, 1, "wood");
  drawSprite(surface, bodySprite("brick office", false), houseX, houseTop);

  // Flames along the roof line and licking out of the top.
  for (let x = houseX + 3; x < houseX + BODY_WIDTH - 3; x += 4 + Math.floor(random() * 2)) {
    const rise = Math.abs(x - (houseX + BODY_WIDTH / 2)) < 18 ? 0 : 6;
    flame(surface, x, roofTop + rise + 10, 14 + Math.floor(random() * 12), 5 + Math.floor(random() * 3));
  }
  // And out of the windows.
  for (const wx of [houseX + 12, houseX + BODY_WIDTH - 14]) flame(surface, wx, roofTop + ROOF_ROWS + 14, 10, 6);

  // Embers drifting up.
  for (let i = 0; i < 26; i += 1) setPixel(surface, houseX + Math.floor(random() * (BODY_WIDTH + 20)), Math.floor(random() * roofTop), random() > 0.5 ? "lamp" : "sunset");

  // The crew member, facing us, not bothered, cigarette in its mouth.
  const look = { stripe: "cyan", isWornOut: true, bulb: "lime", tiredness: undefined } as const;
  const agent = agentPicturesFor(look).emptyHanded.standing.down;
  const agentX = SIDE - AGENT_WIDTH - 1;
  const agentY = ground - AGENT_HEIGHT + 2;
  drawSprite(surface, agent, agentX, agentY);
  // The cigarette pokes out past the head's outline (x 13) so it reads as one: filter at the
  // mouth, white paper, a red-hot tip, all edged in ink so it doesn't melt into the sky.
  const cig: [number, number, ColourName][] = [
    [11, 8, "sunset"], [12, 8, "sunset"],
    [13, 8, "cream"], [14, 8, "cream"], [15, 8, "cream"], [16, 8, "cream"],
    [17, 8, "ember"], [17, 7, "lamp"],
    [14, 7, "ink"], [15, 7, "ink"], [16, 7, "ink"], [14, 9, "ink"], [15, 9, "ink"], [16, 9, "ink"], [17, 9, "ink"], [18, 8, "ink"],
  ];
  for (const [dx, dy, colour] of cig) setPixel(surface, agentX + dx, agentY + dy, colour);
  // Its own curl of smoke off the tip.
  for (const [dx, dy] of [[18, 6], [18, 5], [17, 4], [17, 3], [18, 2], [19, 1], [19, 0], [18, -1], [17, -2], [17, -3], [18, -4]]) setPixel(surface, agentX + dx, agentY + dy, "cloud");
  // The fire's glow on the ground.
  for (let x = houseX - 2; x < houseX + BODY_WIDTH + 6; x += 1) if ((x + ground) % 3 !== 0) setPixel(surface, x, ground + 1, "clay");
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

const folder = process.argv[2] ?? join(process.cwd(), "phone", "icons");
mkdirSync(folder, { recursive: true });
const surface = iconSurface();
for (const [name, size] of Object.entries(ICONS)) writeFileSync(join(folder, `${name}.png`), pngOf(surface, size));
