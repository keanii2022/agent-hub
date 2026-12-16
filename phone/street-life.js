// The street as a broken-future block (step 76f): each house's wear (rust,
// a damaged window, a tag, roof gear, a neon sign with a flickering letter,
// junk at its foot) and the block's ambient life (a stray dog on its rounds,
// kids playing hide and seek, burnt-out robots smoking round a fire barrel,
// rats, ash, smog, a drone). street.js owns the canvas and calls in here; the
// still parts are baked with the street, the moving parts drawn each frame
// from small cached pictures. Reduced motion holds every one of them still.

import { crew, engine } from "/village/index.js";
import { HIDE_SPOTS, SCAFFOLD_MOST, SKY_HEIGHT, dogAt, dogRouteOf, hideAndSeekAt, openSpansOf, scaffoldOf, scatter } from "/phone/street-look.js";

const palette = engine.palette;
const BLACK = "#05070a";
const GREEN = "#39ff88";
const MAGENTA = "#ff2bd6";
const CYAN = "#2de2e6";
const AMBER = "#ffb020";
const TAG_COLOURS = [MAGENTA, CYAN, GREEN, AMBER];
const RUST = "#8a4a2a";
const RUST_DARK = "#5a2c18";
const STEEL = "#3a3f4a";
const WIRE = "#0b0c10";
const UNLIT_TUBE = "#2a2f3a";
const BOARD = "#0b0d12";
const BOTTLE = "#1f6b3a";
const BOTTLE_DARK = "#14351f";
const PUDDLE = "#0e131d";

const paint = (pen, colour, x, y, width, height) => {
  pen.fillStyle = colour.startsWith("#") ? colour : palette[colour];
  pen.fillRect(x, y, width, height);
};

// ---- small pictures, made once

const pictures = new Map();

/** A picture from rows of letters, each a palette name or a hex colour; "." is clear. */
function pictureOf(key, rows, colours) {
  return paintedOf(key, rows[0].length, rows.length, (pen) => {
    rows.forEach((row, y) => [...row].forEach((key, x) => key !== "." && paint(pen, colours[key], x, y, 1, 1)));
  });
}

function paintedOf(key, width, height, paintIt) {
  if (!pictures.has(key)) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    paintIt(canvas.getContext("2d"));
    pictures.set(key, canvas);
  }
  return pictures.get(key);
}

/** Lays a picture with its bottom-left at (x, y), turned round when `mirrored`. */
function stand(pen, picture, x, y, mirrored = false) {
  const left = Math.round(x);
  const top = Math.round(y) - picture.height + 1;
  if (!mirrored) return pen.drawImage(picture, left, top);
  pen.save();
  pen.translate(left + picture.width, 0);
  pen.scale(-1, 1);
  pen.drawImage(picture, 0, top);
  pen.restore();
}

// ---- a 3x5 pixel font for signs and speech blips

const GLYPHS = {
  A: [".#.", "#.#", "###", "#.#", "#.#"],
  B: ["##.", "#.#", "##.", "#.#", "##."],
  C: [".##", "#..", "#..", "#..", ".##"],
  D: ["##.", "#.#", "#.#", "#.#", "##."],
  E: ["###", "#..", "##.", "#..", "###"],
  F: ["###", "#..", "##.", "#..", "#.."],
  G: [".##", "#..", "#.#", "#.#", ".##"],
  H: ["#.#", "#.#", "###", "#.#", "#.#"],
  I: ["###", ".#.", ".#.", ".#.", "###"],
  J: ["..#", "..#", "..#", "#.#", ".#."],
  K: ["#.#", "#.#", "##.", "#.#", "#.#"],
  L: ["#..", "#..", "#..", "#..", "###"],
  M: ["#.#", "###", "###", "#.#", "#.#"],
  N: ["##.", "#.#", "#.#", "#.#", "#.#"],
  O: [".#.", "#.#", "#.#", "#.#", ".#."],
  P: ["##.", "#.#", "##.", "#..", "#.."],
  Q: [".#.", "#.#", "#.#", "##.", ".##"],
  R: ["##.", "#.#", "##.", "#.#", "#.#"],
  S: [".##", "#..", ".#.", "..#", "##."],
  T: ["###", ".#.", ".#.", ".#.", ".#."],
  U: ["#.#", "#.#", "#.#", "#.#", "###"],
  V: ["#.#", "#.#", "#.#", "#.#", ".#."],
  W: ["#.#", "#.#", "###", "###", "#.#"],
  X: ["#.#", "#.#", ".#.", "#.#", "#.#"],
  Y: ["#.#", "#.#", ".#.", ".#.", ".#."],
  Z: ["###", "..#", ".#.", "#..", "###"],
  1: [".#.", "##.", ".#.", ".#.", "###"],
  2: ["##.", "..#", ".#.", "#..", "###"],
  3: ["##.", "..#", ".#.", "..#", "##."],
  4: ["#.#", "#.#", "###", "..#", "..#"],
  5: ["###", "#..", "##.", "..#", "##."],
  6: [".##", "#..", "###", "#.#", "###"],
  7: ["###", "..#", ".#.", ".#.", ".#."],
  8: ["###", "#.#", "###", "#.#", "###"],
  9: ["###", "#.#", "###", "..#", "##."],
  0: ["###", "#.#", "#.#", "#.#", "###"],
  "!": [".#.", ".#.", ".#.", "...", ".#."],
  "?": ["##.", "..#", ".#.", "...", ".#."],
  ".": ["...", "...", "...", "...", ".#."],
  "#": ["#.#", "###", "#.#", "###", "#.#"],
  "@": [".#.", "#.#", "###", "#..", ".##"],
};

export function letter(pen, glyph, colour, x, y) {
  const rows = GLYPHS[glyph] ?? GLYPHS["?"];
  pen.fillStyle = colour;
  rows.forEach((row, down) => {
    for (let across = 0; across < 3; across += 1) if (row[across] === "#") pen.fillRect(x + across, y + down, 1, 1);
  });
}

// ---- each house's wear, baked with the street

/** Where things go on the house picture, in its own pixels (the village's 61-wide house). */
const WINDOWS = { left: { x: 6, y: 31, width: 11, height: 14 }, right: { x: 42, y: 31, width: 11, height: 14 } };
const WALL_TOP = 27;
const ROOF_TOP = 5;
const GEAR_SLOTS = [27, 36];
const CRACK = [[5, 6], [4, 5], [4, 4], [3, 3], [3, 2], [6, 7], [7, 8], [7, 9], [8, 10], [5, 7], [4, 8], [3, 9], [6, 5], [7, 4], [8, 4]];

/** The picture's left edge and which parts of the house it keeps: a cottage keeps only the left of the house. */
function frameOf(lot) {
  if (lot.stage === "house" || lot.stage === "manor") return { x: lot.left, y: lot.top, whole: true };
  if (lot.stage === "cottage") return { x: lot.left + lot.shift, y: lot.top, whole: false };
  return null;
}

function bakeRust(pen, at, seed) {
  pen.globalAlpha = 0.7;
  for (let streak = 0; streak < 4; streak += 1) {
    const x = at.x + [4, 19, 40, 55][streak];
    if (!at.whole && x - at.x > 37) continue;
    if (scatter(seed, streak, 51) < 0.3) continue;
    const length = 3 + Math.floor(scatter(seed, streak, 52) * 6);
    paint(pen, RUST_DARK, x, at.y + WALL_TOP, 1, 1);
    paint(pen, RUST, x, at.y + WALL_TOP + 1, 1, length);
  }
  pen.globalAlpha = 0.45;
  for (let spot = 0; spot < 14; spot += 1) {
    const x = Math.floor(scatter(seed, spot, 53) * (at.whole ? 56 : 36)) + 2;
    paint(pen, spot % 3 === 0 ? RUST_DARK : RUST, at.x + x, at.y + 7 + Math.floor(scatter(seed, spot, 54) * 18), 2, 1);
  }
  pen.globalAlpha = 1;
}

/** One damaged window: boards nailed over it, cracked glass, or bars. Also laid on the lights, so a lit window keeps its damage. */
export function bakeWindowMarks(pen, lot, look, onLights) {
  const at = frameOf(lot);
  if (at === null || look.window === null) return;
  const side = at.whole ? look.window.side : "left";
  const glass = WINDOWS[side];
  const x = at.x + glass.x;
  const y = at.y + glass.y;
  if (look.window.damage === "boarded") {
    if (onLights) return;
    for (const row of [1, 5, 9]) {
      paint(pen, "wood", x - 1, y + row, glass.width + 2, 2);
      paint(pen, "bark", x - 1, y + row + 2, glass.width + 2, 1);
      paint(pen, "mist", x + 1, y + row, 1, 1);
      paint(pen, "mist", x + glass.width - 2, y + row, 1, 1);
    }
    for (let step = 0; step < glass.width; step += 1) paint(pen, "clay", x + step, y + 2 + Math.round((step * 9) / glass.width), 1, 1);
  } else if (look.window.damage === "cracked") {
    for (const [across, down] of CRACK) paint(pen, "#cfe3ee", x + across, y + down, 1, 1);
    paint(pen, BLACK, x + 7, y + 1, 2, 2);
  } else {
    for (let across = 1; across < glass.width; across += 3) paint(pen, "#1a1d24", x + across, y - 1, 1, glass.height + 1);
    paint(pen, RUST, x + 4, y + 6, 1, 2);
  }
}

/** The glass still showing light: a boarded window stays dark. */
export function glassShown(lot, look, panes) {
  if (look.window?.damage !== "boarded") return panes;
  const side = lot.stage === "cottage" ? "left" : look.window.side;
  return panes.filter((pane) => (side === "left" ? pane.x - (lot.stage === "cottage" ? lot.shift : 0) >= 22 : pane.x < 30));
}

function bakeTag(pen, at, tag) {
  const side = at.whole ? tag.side : "left";
  const from = at.x + (side === "left" ? 3 : 39);
  const colour = TAG_COLOURS[tag.colour];
  let y = at.y + 50;
  for (let step = 0; step < 15; step += 1) {
    const jump = Math.round(scatter(tag.seed, step, 55) * 4 - 2);
    y = Math.max(at.y + 46, Math.min(at.y + 53, y + jump));
    paint(pen, BLACK, from + step, y + 1, 1, 1);
    paint(pen, colour, from + step, y, 1, step % 4 === 1 ? 3 : 1);
  }
  paint(pen, colour, from + 4, at.y + 54, 1, 2);
  paint(pen, colour, from + 11, at.y + 54, 1, 1);
}

function bakeCables(pen, at) {
  const width = at.whole ? 58 : 36;
  for (let across = 0; across <= width; across += 1) {
    const t = (across - width / 2) / (width / 2);
    paint(pen, WIRE, at.x + 1 + across, at.y + WALL_TOP + Math.round(3 * (1 - t * t)), 1, 1);
  }
  paint(pen, WIRE, at.x + Math.round(width * 0.8), at.y + WALL_TOP + 1, 1, 6);
  paint(pen, "#4a505c", at.x + Math.round(width * 0.8), at.y + WALL_TOP + 7, 1, 1);
}

const GEAR = {
  antenna: { rows: ["..r..", "..s..", "sssss", "..s..", "..s..", ".sss.", "..s..", "..s..", "..s..", "..s..", ".sss."], tip: { x: 2, y: 0 } },
  dish: { rows: [".....f", "..##.f", ".#mm#f", "#mmm#.", "#mm#..", ".##...", "..s...", ".sss.."], tip: null },
  tank: { rows: [".ttttt.", "trrrrrt", "ttttttt", "trrrrrt", "ttttttt", ".s...s.", ".s...s.", "ss...ss"], tip: null },
  ac: { rows: ["sssssss", "skkkkms", "sk.kkms", "skkkkms", "sssssss", ".d.....", ".d....."], tip: null },
};
const GEAR_COLOURS = { s: STEEL, r: "#7a2020", "#": "#5a6182", m: "#97a0bf", f: "#3a3f4a", t: RUST_DARK, k: "#1a1d24", d: "#2f4a5a" };

function bakeGear(pen, at, look, blinks) {
  look.gear.forEach((name, slot) => {
    const gear = GEAR[name];
    const x = at.x + GEAR_SLOTS[slot];
    const picture = pictureOf(`gear|${name}`, gear.rows, { ...GEAR_COLOURS, r: name === "tank" ? RUST : "#7a2020" });
    stand(pen, picture, x, at.y + ROOF_TOP);
    if (gear.tip !== null) blinks.push({ x: x + gear.tip.x, y: at.y + ROOF_TOP - gear.rows.length + 1 + gear.tip.y });
  });
}

const JUNK = {
  bags: [["..k..", ".gggk", "ggggg", "ggggg"], [".k..", "gggg", "gggg"]],
  barrels: [[".rrr.", "rddrr", "rrrrr", "kkkkk", "rrrdr", "rrrrr", "rrrrr"], [".rrr.", "rrrdr", "kkkkk", "rrrrr", "rdrrr"]],
  tires: [[".kkkk.", "kmkkmk", ".kkkk."], [".kkkk.", "kmkkmk", ".kkkk."]],
  crates: [["wwwwww", "wbwwbw", "wwbbww", "wbwwbw", "wwwwww"], ["wwww", "wbbw", "wwww"]],
};
const JUNK_COLOURS = { k: "#14161b", g: "#1e2a22", r: RUST, d: RUST_DARK, m: "#4a505c", w: "#6c4436", b: "#3b2730" };

function bakeJunk(pen, x, y, kind, mirrored) {
  const [big, small] = JUNK[kind];
  const first = pictureOf(`junk|${kind}|0`, big, JUNK_COLOURS);
  const second = pictureOf(`junk|${kind}|1`, small, JUNK_COLOURS);
  if (kind === "tires") {
    stand(pen, first, x, y);
    stand(pen, second, x, y - 3);
    return;
  }
  stand(pen, first, mirrored ? x + second.width + 1 : x, y);
  stand(pen, second, mirrored ? x : x + first.width + 1, y);
}

/**
 * A house's wear, baked over its building: rust, cables, the damaged window,
 * the tag, the roof gear and the junk. The neon sign and the antenna's light
 * are lit each frame, so they're handed back in `glowing`.
 */
export function bakeHouseWear(pen, lot, look, accent, glowing) {
  const at = frameOf(lot);
  const footY = lot.ground;
  if (at === null) {
    bakeJunk(pen, lot.body.left - 2, footY, look.junk, false);
    return;
  }
  if (look.rust) bakeRust(pen, at, look.tag?.seed ?? lot.left);
  if (look.cables) bakeCables(pen, at);
  bakeWindowMarks(pen, lot, look, false);
  if (look.tag !== null) bakeTag(pen, at, look.tag);
  if (at.whole) bakeGear(pen, at, look, glowing.blinks);
  const junkLeft = look.junkSide === "left" || !at.whole;
  bakeJunk(pen, at.x + (junkLeft ? 2 : 46), footY, look.junk, !junkLeft);
  if (look.neon !== null && at.whole) glowing.neons.push(neonOf(lot, at, look.neon, accent));
}

// ---- neon signs: a board on the roof or a blade off the wall by the road

function neonOf(lot, at, neon, accent) {
  const count = neon.word.length;
  if (neon.style === "board") {
    const width = count * 4 + 3;
    return { ...neon, accent, x: at.x + 30 - Math.floor(width / 2), y: at.y + 13, width, height: 9 };
  }
  const nearRoad = lot.place.side === "left" ? 55 : 1;
  return { ...neon, accent, x: at.x + nearRoad, y: at.y + WALL_TOP + 2, width: 5, height: count * 6 + 3 };
}

function neonCanvas(sign, dark) {
  return paintedOf(`neon|${sign.word}|${sign.style}|${sign.accent}|${dark}`, sign.width, sign.height, (pen) => {
    paint(pen, UNLIT_TUBE, 0, 0, sign.width, sign.height);
    paint(pen, BOARD, 1, 1, sign.width - 2, sign.height - 2);
    [...sign.word].forEach((glyph, at) => {
      const colour = at === dark ? UNLIT_TUBE : sign.accent;
      if (sign.style === "board") letter(pen, glyph, colour, 2 + at * 4, 2);
      else letter(pen, glyph, colour, 1, 2 + at * 6);
    });
  });
}

/** Neon buzzes: the one bad letter drops out in short stutters, now and then a longer blackout. */
function isLetterOut(now, seed) {
  const beat = Math.floor(now / 80);
  if (scatter(beat, seed, 57) < 0.08) return true;
  const spell = now % (4800 + (seed % 7) * 300);
  return spell < 520 && Math.floor(spell / 90) % 2 === 0;
}

function drawNeon(pen, sign, now, reduced, isDark) {
  const out = !reduced && isLetterOut(now, sign.x * 31 + sign.y);
  if (isDark) {
    pen.globalAlpha = 0.16;
    paint(pen, sign.accent, sign.x - 3, sign.y - 3, sign.width + 6, sign.height + 6);
    pen.globalAlpha = 0.22;
    paint(pen, sign.accent, sign.x - 1, sign.y - 1, sign.width + 2, sign.height + 2);
    pen.globalAlpha = 1;
  }
  pen.drawImage(neonCanvas(sign, out ? sign.flicker : -1), sign.x, sign.y);
}

// ---- the street's plan: where the life goes, worked out once per bake

/** Rows above a house's ground where the second line of life stands: mid-height, clear of the crew at the houses' feet. */
const UPPER_LINE = 30;

/**
 * Finds the open ground and gives it out: the fire barrel and its robots to
 * the widest stretch, hide and seek to the next, a robot leaning on a wall to
 * the next, rats to what's left. Each row has two lines to stand on: at the
 * houses' feet, clear of the road where the crew comes and goes, and higher
 * up, out on the dead road itself. The dog does its rounds of the trash piles.
 */
export function planLife({ layout, lots, lamps, roadXOf }) {
  const half = Math.floor(layout.roadWidth / 2);
  const rows = new Map();
  for (const lot of lots) {
    const pieces = scaffoldOf(lot.house.steps ?? null).pieces;
    const scaffold = Math.ceil(pieces / (SCAFFOLD_MOST / 2)) * 7;
    const room = (side) => (lot.scaffoldSide === side ? scaffold : 0) + 2;
    const row = rows.get(lot.place.row) ?? { row: lot.place.row, ground: lot.ground, houses: [], bodies: [] };
    row.houses.push([lot.body.left - room(-1), lot.body.right + room(1)]);
    row.bodies.push(lot.body);
    rows.set(lot.place.row, row);
  }
  const lines = [];
  for (const row of rows.values()) {
    const feet = row.ground;
    const upper = row.ground - UPPER_LINE;
    const lamp = lamps.find((each) => each.y > upper - 30 && each.y < feet);
    lines.push({ row: lines.length, y: feet, bodies: row.bodies, blocked: [...row.houses, [roadXOf(feet) - half - 14, roadXOf(feet) + half + 14]] });
    lines.push({ row: lines.length, y: upper, bodies: row.bodies, blocked: [...row.houses, ...(lamp === undefined ? [] : [[lamp.x - 7, lamp.x + 7]])] });
  }
  const spans = openSpansOf(lines, { left: 2, right: layout.width - 2, narrowest: 14 }).sort((one, other) => other.width - one.width || one.row - other.row);
  const wallOf = (span) => {
    const bodies = lines[span.row].bodies;
    const nearLeft = bodies.some((body) => Math.abs(body.right - span.left) < 24);
    return nearLeft ? { x: span.left, away: 1 } : { x: span.right, away: -1 };
  };
  const plan = { gang: null, kids: null, leaner: null, rats: [], stops: [], route: null, puddles: [], width: layout.width, height: layout.height };
  const free = [...spans];
  const take = (needs) => {
    const at = free.findIndex((span) => span.width >= needs);
    return at < 0 ? null : free.splice(at, 1)[0];
  };
  const gangSpan = take(30);
  if (gangSpan !== null) plan.gang = { x: Math.round((gangSpan.left + gangSpan.right) / 2), y: gangSpan.y };
  const kidsSpan = take(HIDE_SPOTS[1] + 10);
  if (kidsSpan !== null) {
    const wall = wallOf(kidsSpan);
    plan.kids = { base: wall.x + wall.away * 4, away: wall.away, y: kidsSpan.y };
  }
  const leanSpan = take(16);
  if (leanSpan !== null) {
    const wall = wallOf(leanSpan);
    plan.leaner = { x: wall.x + wall.away * 7, y: leanSpan.y };
  }
  plan.rats = free.length > 0 ? free.slice(0, 2) : spans.slice(0, 1);
  for (const row of rows.values()) {
    const y = row.ground - 1;
    const middle = roadXOf(y);
    plan.stops.push({ x: middle - half + 3, y, pile: middle - half - 3 }, { x: middle + half - 3, y, pile: middle + half + 1 });
    const puddleY = row.ground - 12;
    plan.puddles.push({ x: roadXOf(puddleY) - 6 + Math.round(scatter(row.row, 58) * 4), y: puddleY });
  }
  plan.route = dogRouteOf(plan.stops, roadXOf);
  return plan;
}

/** Trash piles by the road and puddles on it, baked with the street. */
export function bakeLife(pen, plan) {
  for (const stop of plan.stops) bakeJunk(pen, stop.pile, stop.y + 1, "bags", false);
  for (const puddle of plan.puddles) {
    paint(pen, PUDDLE, puddle.x + 1, puddle.y, 11, 3);
    paint(pen, PUDDLE, puddle.x, puddle.y + 1, 13, 1);
  }
}

// ---- the life, each frame

const KID_ROWS = {
  stand: [".hhh.", ".ses.", ".sss.", "ccccc", "scccs", ".ccc.", ".p.p.", ".p.p.", ".k.k."],
  run1: [".hhh.", ".ses.", ".sss.", "ccccc", "scccs", ".ccc.", ".p.p.", "p...p", "k...k"],
  run2: [".hhh.", ".ses.", ".sss.", "ccccc", ".cccs", ".ccc.", ".pp..", "..p..", "..k.."],
  count: [".hhh.", "shhhs", "ccccc", ".ccc.", ".ccc.", ".ccc.", ".p.p.", ".p.p.", ".k.k."],
  hide: [".hhh.", ".ses.", "ccccc", "ccccc", "pp.pp", "kk.kk"],
};
const KIDS = [
  { c: "#c0399a", s: "#e0ac69", h: "#2a1a14" },
  { c: "#2a9fa3", s: "#8d5524", h: "#0d0b1a" },
  { c: "#c98a1c", s: "#c68642", h: "#6b4a2a" },
];

function kidPicture(kid, pose) {
  const look = KIDS[kid];
  return pictureOf(`kid|${kid}|${pose}`, KID_ROWS[pose], { h: look.h, s: look.s, e: BLACK, c: look.c, p: "#2a2f3a", k: BLACK });
}

const PROPS = {
  stack: [".rr..rr.", "rddrrrdr", "rrrrrrrr", "kkkkkkkk", "rrrdrrrr", "rrrrrdrr", "kkkkkkkk", "rrrrrrrr", "rrdrrrdr"],
  bin: [".mmmmmm.", "kkkkkkkk", "gmmmmmmg", "gmkmmkmg", "gmmmmmmg", "gmmkmmmg", "gmmmmmmg", "gmmmmmmg", ".k....k."],
};

function drawKids(pen, kids, now, reduced) {
  const game = hideAndSeekAt(now, reduced);
  const props = HIDE_SPOTS.map((spot, at) => ({ x: kids.base + kids.away * spot, picture: pictureOf(`prop|${at}`, at === 0 ? PROPS.stack : PROPS.bin, { r: RUST, d: RUST_DARK, k: "#14161b", m: "#3e5a4a", g: "#2a3f33" }) }));
  // The hidden ones first, one row back, so the props in front cover them.
  game.kids.forEach((kid, at) => {
    if (kid.pose !== "hide" && kid.pose !== "peek") return;
    const x = kids.base + kids.away * kid.out - 2;
    stand(pen, kidPicture(at, "hide"), x, kids.y - 1 - (kid.pose === "peek" ? 4 : 0));
  });
  for (const prop of props) stand(pen, prop.picture, prop.x - Math.floor(prop.picture.width / 2), kids.y);
  game.kids.forEach((kid, at) => {
    if (kid.pose === "hide" || kid.pose === "peek") return;
    const x = kids.base + kids.away * kid.out - 2;
    const facesAway = (kid.facing === "out") === (kids.away > 0);
    const pose = kid.pose === "count" ? "count" : kid.pose === "run" ? (Math.floor(now / 140) % 2 === 0 ? "run1" : "run2") : "stand";
    const hop = kid.pose === "found" ? -2 : 0;
    stand(pen, kidPicture(at, pose), x, kids.y + hop, !facesAway);
  });
  return game;
}

const DOG_ROWS = {
  walk1: ["........b..", "b.......dkn", ".bddddddd..", ".dbdbdbdd..", ".d.d..d.d..", ".d.d..d.d.."],
  walk2: ["........b..", "b.......dkn", ".bddddddd..", ".dbdbdbdd..", "..dd...dd..", "..d.....d.."],
  sniff: ["...........", "b..........", ".bdddddd...", ".dbdbdbddb.", ".d.d..d.ddk", ".d.d..d.d.."],
  lie: ["b.......b..", ".bdddddddkn", "dddddddddd."],
};

function dogPicture(pose) {
  return pictureOf(`dog|${pose}`, DOG_ROWS[pose], { d: "#8a6a45", b: "#4a3520", k: BLACK, n: BLACK });
}

function drawCans(pen, plan, dog, now) {
  for (const [at, stop] of plan.stops.entries()) {
    const x = stop.pile + 4;
    const knocked = dog.stop === at && dog.pose === "tip" ? Math.min(1, dog.into / 500) : 0;
    if (knocked === 0) {
      paint(pen, "#9aa3ad", x, stop.y - 3, 3, 4);
      paint(pen, "ember", x, stop.y - 2, 3, 1);
      continue;
    }
    const rolled = Math.round(knocked * 5) * (stop.x > stop.pile ? -1 : 1) * -1;
    paint(pen, "#9aa3ad", x + rolled, stop.y - 1, 4, 3);
    paint(pen, "ember", x + rolled + 1, stop.y - 1, 1, 3);
    if (Math.floor(now / 200) % 2 === 0) paint(pen, "mist", x + rolled + 4, stop.y + 1, 1, 1);
  }
}

function drawDog(pen, plan, now, reduced) {
  if (plan.route === null) return;
  const dog = dogAt(now, plan.route, reduced);
  drawCans(pen, plan, dog, now);
  const left = dog.facing === "left";
  const pose = dog.pose === "walk" ? (Math.floor(now / 160) % 2 === 0 ? "walk1" : "walk2") : dog.pose === "lie" ? "lie" : "sniff";
  const picture = dogPicture(pose);
  const x = Math.round(dog.x) - 5;
  stand(pen, picture, x, Math.round(dog.y), left);
  const tailX = left ? x + picture.width - 1 : x;
  const wagging = dog.pose === "eat" || (dog.pose === "walk" && !reduced);
  if (wagging && Math.floor(now / 120) % 2 === 0) paint(pen, "#4a3520", tailX, Math.round(dog.y) - picture.height, 1, 1);
  if (dog.pose === "eat") {
    const scrap = Math.max(0, 3 - Math.floor(dog.into / 800));
    const noseX = left ? x - 1 - scrap : x + picture.width;
    paint(pen, "cream", noseX, Math.round(dog.y) - 1, scrap, 1);
    paint(pen, "clay", noseX, Math.round(dog.y), Math.max(1, scrap - 1), 1);
  }
  if (dog.pose === "sniff" && !reduced && Math.floor(now / 300) % 2 === 0) paint(pen, "mist", left ? x - 2 : x + picture.width + 1, Math.round(dog.y) - 3, 1, 1);
  if (dog.pose === "lie" && !reduced) {
    const rise = (now / 1800) % 1;
    pen.globalAlpha = 1 - rise;
    paint(pen, "cream", x + 5 + Math.round(rise * 2), Math.round(dog.y) - 5 - Math.round(rise * 5), 2, 1);
    pen.globalAlpha = 1;
  }
}

// ---- the robots hanging about: the crew's own figure, worn out, with the app icon's cigarette

const ROBOT_LOOKS = [
  { stripe: "clay", bulb: "ember", isWornOut: true, tiredness: "bags" },
  { stripe: "stone", bulb: "lime", isWornOut: true, tiredness: "droopy" },
  { stripe: "teal", bulb: "pink", isWornOut: true, tiredness: "bags" },
];
const SCRATCH = { width: 40, height: 44, feetX: 20, feetY: 34 };
let scratch = null;

/** One still pose of an extra robot, drawn once into a canvas of its own. */
function robotPicture(look, task, ms, facing = "down") {
  return paintedOf(`robot|${look.stripe}|${task}|${ms}|${facing}`, SCRATCH.width, SCRATCH.height, (pen) => {
    scratch ??= engine.createSurface(SCRATCH.width, SCRATCH.height);
    scratch.pixels.fill(0);
    crew.drawCrewFigure(scratch, { name: `extra-${look.stripe}`, facing, stride: null, look, task, msIntoTask: ms, at: { x: SCRATCH.feetX, y: SCRATCH.feetY }, depthY: 0, ladder: null });
    pen.putImageData(new ImageData(new Uint8ClampedArray(scratch.pixels), SCRATCH.width, SCRATCH.height), 0, 0);
  });
}

function drawRobot(pen, look, feet, task = null, ms = 0, facing = "down") {
  pen.drawImage(robotPicture(look, task, ms, facing), Math.round(feet.x) - SCRATCH.feetX, Math.round(feet.y) - SCRATCH.feetY);
}

/** The cigarette from the app icon, as house-scene.js draws it: [x, y, colour] in the 20x24 agent box, front view. */
const CIGARETTE = [
  [11, 8, "sunset"], [12, 8, "sunset"],
  [13, 8, "cream"], [14, 8, "cream"], [15, 8, "cream"], [16, 8, "cream"],
  [17, 8, "ember"], [17, 7, "lamp"],
  [14, 7, "ink"], [15, 7, "ink"], [16, 7, "ink"], [14, 9, "ink"], [15, 9, "ink"], [16, 9, "ink"], [17, 9, "ink"], [18, 8, "ink"],
];
const SMOKE_CURL = [[18, 6], [18, 5], [17, 4], [17, 3], [18, 2], [19, 1], [19, 0], [18, -1], [17, -2], [17, -3], [18, -4]];

function drawCigarette(pen, feet, now, reduced, offset) {
  const boxX = Math.round(feet.x) - 8;
  const boxY = Math.round(feet.y) - 23;
  const drag = !reduced && (now + offset) % 2600 < 600;
  for (const [x, y, name] of CIGARETTE) paint(pen, drag && name === "ember" ? AMBER : drag && name === "lamp" ? "#fff4c2" : name, boxX + x, boxY + y, 1, 1);
  pen.globalAlpha = drag ? 0.95 : 0.7;
  const drift = reduced ? 0 : Math.floor((now + offset) / 500) % 2;
  for (const [x, y] of SMOKE_CURL) paint(pen, "cloud", boxX + x + (y < 2 ? drift : 0), boxY + y, 1, 1);
  pen.globalAlpha = 1;
  return { x: boxX + 17, y: boxY + 8, hot: drag };
}

/** The coffee-break pose's two frames (raised and held) with a bottle over the mug. The times are picked so its steam sits under the bottle's neck. */
const SIP_FRAMES = { up: { ms: 300, mug: { x: 10, y: 7 } }, down: { ms: 1200, mug: { x: 13, y: 16 } } };

function drawDrinker(pen, look, feet, now, reduced, isCan = false) {
  const frame = !reduced && now % 4200 < 1100 ? SIP_FRAMES.up : SIP_FRAMES.down;
  drawRobot(pen, look, feet, "coffee break", frame.ms);
  const x = Math.round(feet.x) - 8 + frame.mug.x;
  const y = Math.round(feet.y) - 23 + frame.mug.y;
  if (isCan) {
    // A beer can over the mug: silver rims round a gold body.
    paint(pen, "#9aa3ad", x, y - 1, 4, 1);
    paint(pen, "#d9a520", x, y, 4, 4);
    paint(pen, "#f0d060", x + 1, y + 1, 1, 2);
    paint(pen, "#9aa3ad", x, y + 4, 4, 1);
    return;
  }
  paint(pen, BOTTLE_DARK, x, y, 4, 4);
  paint(pen, BOTTLE, x + 1, y, 2, 3);
  paint(pen, "cream", x + 1, y + 1, 2, 1);
  paint(pen, BOTTLE_DARK, x + 1, y - 3, 2, 3);
}

const BLIPS = ["...", "#@!", "LOL", "UGH", "?", "...", "NOPE", "#@!"];

function drawBlip(pen, words, feet, colour) {
  const width = words.length * 4 + 3;
  const x = Math.round(feet.x) - Math.floor(width / 2);
  const y = Math.round(feet.y) - 34;
  paint(pen, colour, x - 1, y - 1, width + 2, 9);
  paint(pen, BLACK, x, y, width, 7);
  paint(pen, colour, x + Math.floor(width / 2), y + 8, 1, 1);
  [...words].forEach((glyph, at) => letter(pen, glyph, colour, x + 2 + at * 4, y + 1));
}

const FLAME = [
  [[2, 0, AMBER], [1, 1, AMBER], [2, 1, "#fff4c2"], [3, 1, "ember"], [1, 2, "ember"], [2, 2, AMBER], [3, 2, AMBER], [4, 2, "ember"]],
  [[3, 0, AMBER], [2, 1, AMBER], [3, 1, "#fff4c2"], [1, 1, "ember"], [0, 2, "ember"], [1, 2, AMBER], [2, 2, "#fff4c2"], [3, 2, AMBER]],
  [[1, 0, "ember"], [2, 0, AMBER], [1, 1, "#fff4c2"], [2, 1, AMBER], [3, 1, AMBER], [1, 2, AMBER], [2, 2, AMBER], [4, 2, "ember"]],
];

function barrelPicture() {
  return pictureOf("fire-barrel", [".kkkkk.", "rrrrrrr", "rddrrdr", "kkkkkkk", "rrrdrrr", "rrrrrdr", "kkkkkkk", "rdrrrrr", "rrrrrrr"], { k: "#14161b", r: RUST, d: RUST_DARK });
}

function drawGang(pen, gang, now, reduced) {
  stand(pen, barrelPicture(), gang.x - 3, gang.y);
  const smoker = { x: gang.x - 9, y: gang.y - 1 };
  const drinker = { x: gang.x + 9, y: gang.y };
  drawRobot(pen, ROBOT_LOOKS[0], smoker);
  const ember = drawCigarette(pen, smoker, now, reduced, 0);
  drawDrinker(pen, ROBOT_LOOKS[1], drinker, now, reduced);
  return { smoker, drinker, ember };
}

function drawFire(pen, gang, now, reduced, isDark) {
  const flame = FLAME[reduced ? 0 : Math.floor(now / 110) % FLAME.length];
  const top = gang.y - 9 - 3;
  if (isDark) {
    for (const [reach, alpha] of [[14, 0.1], [9, 0.14], [5, 0.2]]) {
      pen.globalAlpha = alpha;
      for (let y = -reach; y <= reach; y += 1) {
        const across = Math.round(Math.sqrt(reach * reach - y * y));
        paint(pen, AMBER, gang.x - across, top + 2 + y, across * 2 + 1, 1);
      }
    }
    pen.globalAlpha = 1;
  }
  for (const [x, y, colour] of flame) paint(pen, colour, gang.x - 2 + x, top + y, 1, 1);
  if (reduced) return;
  for (let spark = 0; spark < 3; spark += 1) {
    const age = ((now + spark * 700) % 2100) / 2100;
    pen.globalAlpha = 1 - age;
    paint(pen, spark === 1 ? "#fff4c2" : AMBER, gang.x - 1 + Math.round(Math.sin(age * 7 + spark) * 3), top - 1 - Math.round(age * 16), 1, 1);
  }
  pen.globalAlpha = 1;
}

function drawRats(pen, plan, now, reduced) {
  if (reduced) return;
  plan.rats.forEach((span, at) => {
    const period = 9000 + at * 2300;
    const t = (now + at * 4100) % period;
    const runMs = (span.width / 38) * 1000;
    if (t > runMs) return;
    const goingRight = Math.floor((now + at * 4100) / period) % 2 === 0;
    const across = (t / runMs) * span.width;
    const x = Math.round(goingRight ? span.left + across : span.right - across);
    const y = span.y;
    const legs = Math.floor(now / 90) % 2;
    stand(pen, pictureOf(`rat|${legs}`, legs === 0 ? ["..rrr.", "trrrrk", ".r..r."] : ["..rrr.", "trrrrk", "..rr.."], { r: "#3e3a3a", t: "#6b5a5a", k: BLACK }), x - 3, y, !goingRight);
  });
}

function drawAsh(pen, plan, now, reduced) {
  const count = Math.floor((plan.width * plan.height) / 1800);
  const seconds = reduced ? 0 : now / 1000;
  pen.globalAlpha = 0.65;
  for (let at = 0; at < count; at += 1) {
    const speed = 3 + scatter(at, 63) * 6;
    const x = (Math.round(scatter(at, 61) * plan.width + Math.sin(seconds * 0.6 + at) * 4 + seconds * 2) + plan.width) % plan.width;
    const y = Math.round(scatter(at, 62) * plan.height + seconds * speed) % plan.height;
    paint(pen, at % 3 === 0 ? "#b5b0a3" : "#6d6960", x, y, 1, 1);
  }
  pen.globalAlpha = 1;
}

// ---- the crew round the village whiteboard (step 117)

/** Where each one stands along the board, as a share of its width from the left. */
const BOARD_SPOTS = { marker: { x: 0.2, y: 0 }, catcher: { x: 0.36, y: 9 }, thrower: { x: 0.62, y: 9 }, beer: { x: 0.8, y: 2 }, smoker: { x: 0.93, y: 0 } };
const TOSS_MS = 2800;
const TOSS_FLIES_MS = 650;
const TOSS_ARC = 12;
const THROWN = [
  { rows: [".w.", "www", ".w."], colours: { w: "#e8e4d8" } },
  { rows: ["rr", "rr", "kk"], colours: { r: "#c62828", k: "#14161b" } },
  { rows: ["ss", "gg", "gg", "ss"], colours: { s: "#9aa3ad", g: "#d9a520" } },
];
const HITS = ["#@!", "OI", "LOL", "!!"];

/**
 * The idle crew at the big board, their feet on its ground: one writing on it
 * with a marker, one smoking, one with a beer, and two lobbing scrap at each
 * other. `board` is { left, width, ground, writeY }. Returns the smoker's ember for the night glow.
 */
export function drawBoardCrew(pen, board, now, reduced) {
  const at = (spot) => ({ x: Math.round(board.left + board.width * spot.x), y: board.ground + 3 + spot.y });
  // The writer, back to us, hand up at the board drawing a line that grows, then starts over.
  const writer = at(BOARD_SPOTS.marker);
  drawRobot(pen, ROBOT_LOOKS[1], writer, null, 0, "up");
  const stroke = reduced ? 6 : Math.floor((now % 3600) / 300);
  const reach = Math.min(stroke, 10);
  const shoulder = { x: writer.x + 4, y: writer.y - 15 };
  const hand = { x: shoulder.x + 2 + reach, y: board.writeY + 1 + (stroke % 2) };
  // The fresh line behind the marker, then the arm up to it, then the marker in the hand.
  for (let step = 0; step < reach; step += 1) paint(pen, "#c62828", shoulder.x + 2 + step, board.writeY + ((step >> 1) % 2), 1, 1);
  paint(pen, "#4b5260", shoulder.x, shoulder.y, hand.x - shoulder.x + 1, 2);
  paint(pen, "#9ca3af", hand.x, hand.y + 2, 2, shoulder.y - hand.y - 2);
  paint(pen, "#1a1d24", hand.x, hand.y - 1, 1, 3);
  paint(pen, "#c62828", hand.x, hand.y - 2, 1, 1);

  // The tossers: a paper ball, a marker cap, a can, back and forth with a pause to curse in between.
  const catcher = at(BOARD_SPOTS.catcher);
  const thrower = at(BOARD_SPOTS.thrower);
  drawRobot(pen, ROBOT_LOOKS[2], catcher);
  drawRobot(pen, ROBOT_LOOKS[0], thrower);
  const lap = Math.floor(now / TOSS_MS);
  const into = now % TOSS_MS;
  const thing = THROWN[Math.floor(scatter(lap, 117) * THROWN.length)];
  const picture = pictureOf(`thrown|${thing.rows.join("")}`, thing.rows, thing.colours);
  const [from, to] = lap % 2 === 0 ? [thrower, catcher] : [catcher, thrower];
  if (!reduced && into < TOSS_FLIES_MS) {
    const t = into / TOSS_FLIES_MS;
    const x = from.x + (to.x - from.x) * t;
    const y = from.y - 14 - Math.sin(t * Math.PI) * TOSS_ARC;
    stand(pen, picture, x - 1, y);
  } else {
    stand(pen, picture, (reduced ? thrower : to).x - 1, (reduced ? thrower : to).y);
    if (!reduced && into < TOSS_FLIES_MS + 1100 && scatter(lap, 118) < 0.6) drawBlip(pen, HITS[Math.floor(scatter(lap, 119) * HITS.length)], to, lap % 2 === 0 ? MAGENTA : AMBER);
  }

  drawDrinker(pen, ROBOT_LOOKS[1], at(BOARD_SPOTS.beer), now + 1700, reduced, true);
  const smoker = at(BOARD_SPOTS.smoker);
  drawRobot(pen, ROBOT_LOOKS[0], smoker);
  return drawCigarette(pen, smoker, now, reduced, 600);
}

/** Smog for the sky's clouds: long dirty smears, and a thinner haze low over the block. */
export function drawSmog(pen, clouds, width, height, time) {
  const colour = time === "night" ? "#3a1838" : time === "dusk" ? "#5a2f3a" : "#a3946a";
  pen.globalAlpha = time === "day" ? 0.35 : 0.25;
  for (const cloud of clouds) {
    paint(pen, colour, cloud.x - 10, cloud.y + 2, 46, 3);
    paint(pen, colour, cloud.x + 2, cloud.y, 22, 2);
  }
  pen.globalAlpha = time === "day" ? 0.08 : 0.06;
  for (let band = 0; band < 3; band += 1) paint(pen, colour, 0, SKY_HEIGHT + Math.round(((band + 0.5) * (height - SKY_HEIGHT)) / 3), width, 6 + band * 2);
  pen.globalAlpha = 1;
}

const DRONE_MS = 22_000;
const DRONE_FLIES_MS = 8000;

function drawDrone(pen, plan, now, isDark) {
  const lap = Math.floor(now / DRONE_MS);
  const t = now % DRONE_MS;
  if (t > DRONE_FLIES_MS) return;
  const share = t / DRONE_FLIES_MS;
  const rightward = lap % 2 === 0;
  const x = Math.round(rightward ? -12 + share * (plan.width + 24) : plan.width + 12 - share * (plan.width + 24));
  const y = 12 + Math.round(scatter(lap, 64) * 14 + Math.sin(now / 300) * 1.5);
  if (isDark) {
    pen.globalAlpha = 0.09;
    for (let down = 0; down < 26; down += 1) paint(pen, CYAN, x - Math.floor(down / 3), y + 3 + down, Math.floor((down / 3) * 2) + 3, 1);
    pen.globalAlpha = 1;
  }
  const blade = Math.floor(now / 60) % 2;
  paint(pen, "#9aa3ad", x - 5 + blade, y - 1, 3, 1);
  paint(pen, "#9aa3ad", x + 3 - blade, y - 1, 3, 1);
  paint(pen, STEEL, x - 4, y, 9, 1);
  paint(pen, "#1a1d24", x - 2, y + 1, 5, 2);
  if (Math.floor(now / 450) % 2 === 0) paint(pen, "#ff2020", x, y + 2, 1, 1);
}

function drawPuddles(pen, plan, now, reduced, isDark) {
  const sway = reduced ? 0 : Math.round(Math.sin(now / 700) * 1.5);
  plan.puddles.forEach((puddle, at) => {
    pen.globalAlpha = isDark ? 0.75 : 0.35;
    paint(pen, at % 2 === 0 ? MAGENTA : CYAN, puddle.x + 3 + sway, puddle.y + 1, 4, 1);
    paint(pen, at % 2 === 0 ? CYAN : AMBER, puddle.x + 8 - sway, puddle.y, 2, 1);
    pen.globalAlpha = 1;
  });
}

/** The ambient life under the night's tint: kids, the dog, the robots and their fire barrel, rats, ash. */
export function drawLife(pen, plan, now, reduced) {
  const said = { gang: null, kids: null };
  if (plan === null) return said;
  if (plan.kids !== null) said.kids = drawKids(pen, plan.kids, now, reduced);
  if (plan.leaner !== null) {
    drawRobot(pen, ROBOT_LOOKS[2], plan.leaner);
    said.leanerEmber = drawCigarette(pen, plan.leaner, now, reduced, 1300);
  }
  if (plan.gang !== null) said.gang = drawGang(pen, plan.gang, now, reduced);
  drawDog(pen, plan, now, reduced);
  drawRats(pen, plan, now, reduced);
  drawAsh(pen, plan, now, reduced);
  return said;
}

/** What shines through the dark, laid over the tint: neon, the antennas' lights, fire, puddles, embers, the drone, the speech blips. */
export function drawLifeGlow(pen, plan, glowing, said, now, reduced, time) {
  const isDark = time !== "day";
  for (const sign of glowing.neons) drawNeon(pen, sign, now, reduced, isDark);
  for (const blink of glowing.blinks) if (reduced || Math.floor((now + blink.x * 97) / 700) % 2 === 0) paint(pen, "#ff2020", blink.x, blink.y, 1, 1);
  if (plan === null) return;
  drawPuddles(pen, plan, now, reduced, isDark);
  if (plan.gang !== null) drawFire(pen, plan.gang, now, reduced, isDark);
  for (const ember of [said.gang?.ember, said.leanerEmber, said.boardEmber]) {
    if (ember === undefined || !isDark) continue;
    pen.globalAlpha = ember.hot ? 0.45 : 0.25;
    paint(pen, AMBER, ember.x - 1, ember.y - 1, 3, 3);
    pen.globalAlpha = 1;
  }
  if (!reduced) drawDrone(pen, plan, now, isDark);
  if (said.gang !== null && !reduced) {
    const beat = Math.floor(now / 3200);
    if (now % 3200 < 2200) {
      const speaker = beat % 2 === 0 ? said.gang.smoker : said.gang.drinker;
      drawBlip(pen, BLIPS[Math.floor(scatter(beat, 71) * BLIPS.length)], speaker, beat % 2 === 0 ? GREEN : AMBER);
    }
  }
  if (said.kids?.says != null && plan.kids !== null) {
    const seeker = said.kids.kids[said.kids.seeker];
    drawBlip(pen, said.kids.says, { x: plan.kids.base + plan.kids.away * seeker.out, y: plan.kids.y + 16 }, CYAN);
  }
}
