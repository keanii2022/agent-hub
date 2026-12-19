import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync, inflateSync } from "node:zlib";
import { AGENT_FRAMES_FOLDER, CREW_AGENTS } from "../../lib/hub/object-build";

// npm run hub:agent-frames: each agent's best idle frame, cropped and upscaled, for Meshy's image to 3D (step 152).
const SHEETS_FOLDER = join(import.meta.dirname, "..", "..", "phone", "versions", "home");
const FRAME_WIDTH = 256;
const TARGET_HEIGHT = 1024;
const PADDING = 0.05;
const SOLID_ALPHA = 250;

export type Picture = { width: number; height: number; pixels: Uint8Array };

// ---- PNG, just the RGBA 8-bit kind sips writes ----

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = Array.from({ length: 256 }, (_, start) => {
  let value = start;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function crc32(bytes: Buffer): number {
  let value = 0xffffffff;
  for (const byte of bytes) value = CRC_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

function paeth(left: number, up: number, upLeft: number): number {
  const guess = left + up - upLeft;
  const toLeft = Math.abs(guess - left);
  const toUp = Math.abs(guess - up);
  const toUpLeft = Math.abs(guess - upLeft);
  return toLeft <= toUp && toLeft <= toUpLeft ? left : toUp <= toUpLeft ? up : upLeft;
}

export function decodePng(file: Buffer): Picture {
  if (!file.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error("Not a PNG.");
  let width = 0;
  let height = 0;
  const data: Buffer[] = [];
  for (let at = 8; at < file.length; ) {
    const length = file.readUInt32BE(at);
    const type = file.toString("latin1", at + 4, at + 8);
    const body = file.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      if (body[8] !== 8 || body[9] !== 6 || body[12] !== 0) throw new Error("Only 8-bit RGBA PNGs without interlacing are read.");
    }
    if (type === "IDAT") data.push(body);
    at += length + 12;
  }
  const rows = inflateSync(Buffer.concat(data));
  const stride = width * 4;
  const pixels = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = rows[y * (stride + 1)];
    const line = rows.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const left = x >= 4 ? pixels[y * stride + x - 4] : 0;
      const up = y > 0 ? pixels[(y - 1) * stride + x] : 0;
      const upLeft = x >= 4 && y > 0 ? pixels[(y - 1) * stride + x - 4] : 0;
      const guess = [0, left, up, (left + up) >> 1, paeth(left, up, upLeft)][filter];
      if (guess === undefined) throw new Error(`Unknown PNG row filter ${filter}.`);
      pixels[y * stride + x] = (line[x] + guess) & 0xff;
    }
  }
  return { width, height, pixels };
}

function chunk(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, "latin1");
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
  return Buffer.concat([head, body, tail]);
}

/** Each row takes whichever filter leaves the smallest bytes, the usual trick for keeping a PNG small. */
export function encodePng({ width, height, pixels }: Picture): Buffer {
  const stride = width * 4;
  const rows = Buffer.alloc((stride + 1) * height);
  const trial = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    let bestCost = Infinity;
    for (let filter = 0; filter <= 4; filter++) {
      let cost = 0;
      for (let x = 0; x < stride; x++) {
        const left = x >= 4 ? pixels[y * stride + x - 4] : 0;
        const up = y > 0 ? pixels[(y - 1) * stride + x] : 0;
        const upLeft = x >= 4 && y > 0 ? pixels[(y - 1) * stride + x - 4] : 0;
        const guess = [0, left, up, (left + up) >> 1, paeth(left, up, upLeft)][filter];
        const value = (pixels[y * stride + x] - guess) & 0xff;
        trial[x] = value;
        cost += value < 128 ? value : 256 - value;
      }
      if (cost < bestCost) {
        bestCost = cost;
        rows[y * (stride + 1)] = filter;
        trial.copy(rows, y * (stride + 1) + 1);
      }
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([PNG_SIGNATURE, chunk("IHDR", header), chunk("IDAT", deflateSync(rows, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

// ---- Picking, cropping, upscaling ----

function alphaAt(sheet: Picture, x: number, y: number): number {
  return sheet.pixels[(y * sheet.width + x) * 4 + 3];
}

/**
 * The frame whose solid silhouette is biggest and most mirror-like wins: motion blur turns solid pixels see-through,
 * and a figure turned away from the camera stops matching its own mirror image. Score = solid pixels x symmetry.
 */
export function pickFrame(sheet: Picture, frameWidth: number = FRAME_WIDTH): number {
  const frames = Math.floor(sheet.width / frameWidth);
  if (frames < 1) throw new Error("The sheet is narrower than one frame.");
  let best = 0;
  let bestScore = -1;
  for (let frame = 0; frame < frames; frame++) {
    const solid: Array<[number, number]> = [];
    let low = Infinity;
    let high = -Infinity;
    for (let y = 0; y < sheet.height; y++) {
      for (let x = 0; x < frameWidth; x++) {
        if (alphaAt(sheet, frame * frameWidth + x, y) < SOLID_ALPHA) continue;
        solid.push([x, y]);
        low = Math.min(low, x);
        high = Math.max(high, x);
      }
    }
    if (solid.length === 0) continue;
    const mirrored = solid.filter(([x, y]) => {
      const across = low + high - x;
      return alphaAt(sheet, frame * frameWidth + across, y) >= SOLID_ALPHA;
    }).length;
    const score = solid.length * (mirrored / solid.length);
    if (score > bestScore) {
      bestScore = score;
      best = frame;
    }
  }
  return best;
}

export function frameOf(sheet: Picture, frame: number, frameWidth: number = FRAME_WIDTH): Picture {
  const pixels = new Uint8Array(frameWidth * sheet.height * 4);
  for (let y = 0; y < sheet.height; y++) {
    const from = (y * sheet.width + frame * frameWidth) * 4;
    pixels.set(sheet.pixels.subarray(from, from + frameWidth * 4), y * frameWidth * 4);
  }
  return { width: frameWidth, height: sheet.height, pixels };
}

/**
 * The sheets sit each figure on a faint see-through backdrop with a floor shadow, which Meshy would model too.
 * Only the solid figure is kept (crumbs under 2% of its biggest piece dropped), plus a 1px rim for its soft edge.
 */
export function isolateFigure(picture: Picture, rim: number = 1): Picture {
  const { width, height } = picture;
  const piece = new Int32Array(width * height).fill(-1);
  const sizes: number[] = [];
  for (let start = 0; start < width * height; start++) {
    if (piece[start] !== -1 || picture.pixels[start * 4 + 3] < SOLID_ALPHA) continue;
    const id = sizes.length;
    const waiting = [start];
    piece[start] = id;
    let size = 0;
    while (waiting.length > 0) {
      const at = waiting.pop() as number;
      size++;
      const x = at % width;
      for (const next of [x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1, at - width, at + width]) {
        if (next < 0 || next >= width * height || piece[next] !== -1 || picture.pixels[next * 4 + 3] < SOLID_ALPHA) continue;
        piece[next] = id;
        waiting.push(next);
      }
    }
    sizes.push(size);
  }
  const keepAt = Math.max(0, ...sizes) * 0.02;
  const kept = (at: number) => piece[at] !== -1 && sizes[piece[at]] >= keepAt;
  const pixels = new Uint8Array(picture.pixels.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let near = false;
      for (let dy = -rim; dy <= rim && !near; dy++) {
        for (let dx = -rim; dx <= rim && !near; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          near = nx >= 0 && ny >= 0 && nx < width && ny < height && kept(ny * width + nx);
        }
      }
      if (near) pixels.set(picture.pixels.subarray((y * width + x) * 4, (y * width + x + 1) * 4), (y * width + x) * 4);
    }
  }
  return { width, height, pixels };
}

/** A picture cut down to what's drawn in it, plus a little clear border all round. */
export function cropToFigure(picture: Picture, padding: number = PADDING): Picture {
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (let y = 0; y < picture.height; y++) {
    for (let x = 0; x < picture.width; x++) {
      if (picture.pixels[(y * picture.width + x) * 4 + 3] === 0) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (left === Infinity) throw new Error("The picture is empty.");
  const border = Math.ceil((bottom - top + 1) * padding);
  const width = right - left + 1 + border * 2;
  const height = bottom - top + 1 + border * 2;
  const pixels = new Uint8Array(width * height * 4);
  for (let y = top; y <= bottom; y++) {
    const from = (y * picture.width + left) * 4;
    pixels.set(picture.pixels.subarray(from, from + (right - left + 1) * 4), ((y - top + border) * width + border) * 4);
  }
  return { width, height, pixels };
}

function catmullRom(distance: number): number {
  const d = Math.abs(distance);
  if (d < 1) return 1.5 * d ** 3 - 2.5 * d ** 2 + 1;
  if (d < 2) return -0.5 * d ** 3 + 2.5 * d ** 2 - 4 * d + 2;
  return 0;
}

/** One direction of a Catmull-Rom resize, on premultiplied color so clear pixels don't bleed a dark fringe. */
function resizeLine(source: Float32Array, lines: number, from: number, to: number, alongRows: boolean): Float32Array {
  const out = new Float32Array(lines * to * 4);
  const scale = from / to;
  for (let at = 0; at < to; at++) {
    const center = (at + 0.5) * scale - 0.5;
    const first = Math.floor(center) - 1;
    const weights = [0, 1, 2, 3].map((step) => catmullRom(center - (first + step)));
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    for (let line = 0; line < lines; line++) {
      for (let step = 0; step < 4; step++) {
        const tap = Math.min(from - 1, Math.max(0, first + step));
        const read = (alongRows ? line * from + tap : tap * lines + line) * 4;
        const write = (alongRows ? line * to + at : at * lines + line) * 4;
        for (let channel = 0; channel < 4; channel++) out[write + channel] += (source[read + channel] * weights[step]) / total;
      }
    }
  }
  return out;
}

export function upscale(picture: Picture, height: number): Picture {
  const width = Math.round((picture.width * height) / picture.height);
  const premultiplied = new Float32Array(picture.pixels.length);
  for (let at = 0; at < picture.pixels.length; at += 4) {
    const alpha = picture.pixels[at + 3] / 255;
    for (let channel = 0; channel < 3; channel++) premultiplied[at + channel] = picture.pixels[at + channel] * alpha;
    premultiplied[at + 3] = picture.pixels[at + 3];
  }
  const wide = resizeLine(premultiplied, picture.height, picture.width, width, true);
  const tall = resizeLine(wide, width, picture.height, height, false);
  const pixels = new Uint8Array(width * height * 4);
  for (let at = 0; at < pixels.length; at += 4) {
    const alpha = Math.min(255, Math.max(0, tall[at + 3]));
    if (alpha < 1) continue; // fully clear pixels stay 0,0,0,0, which also keeps the PNG small
    pixels[at + 3] = Math.round(alpha);
    for (let channel = 0; channel < 3; channel++) pixels[at + channel] = Math.round(Math.min(255, Math.max(0, tall[at + channel] / (alpha / 255))));
  }
  return { width, height, pixels };
}

// ---- The run ----

/** macOS's own sips reads WebP, so no image package is needed. */
function readWebp(file: string, scratch: string): Picture {
  const png = join(scratch, "sheet.png");
  const converted = spawnSync("sips", ["-s", "format", "png", file, "--out", png], { stdio: ["ignore", "ignore", "pipe"] });
  if (converted.status !== 0) throw new Error(`sips couldn't read ${file}: ${converted.stderr?.toString().trim() ?? converted.error?.message}`);
  return decodePng(readFileSync(png));
}

function main(): void {
  mkdirSync(AGENT_FRAMES_FOLDER, { recursive: true });
  const scratch = mkdtempSync(join(tmpdir(), "agent-frames-"));
  try {
    for (const agent of CREW_AGENTS) {
      const sheet = readWebp(join(SHEETS_FOLDER, `idle-${agent}.webp`), scratch);
      const frame = pickFrame(sheet);
      const picture = upscale(cropToFigure(isolateFigure(frameOf(sheet, frame))), TARGET_HEIGHT);
      const png = encodePng(picture);
      writeFileSync(join(AGENT_FRAMES_FOLDER, `${agent}.png`), png);
      console.log(`${agent}: frame ${frame + 1} of ${Math.floor(sheet.width / FRAME_WIDTH)}, ${picture.width}x${picture.height}, ${Math.round(png.length / 1024)} KB`);
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
