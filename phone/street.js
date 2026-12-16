// The phone's home screen as a living street (step 61f): one canvas under a
// list of real house buttons. The houses, the crew and their moves are the
// desktop village's own sprites from the built package; this file only lays
// them out on a winding road and lights them for the phone's time of day.
// The scene is baked once into two layers (the ground, and the lights that
// shine through the dark), and each frame lays the moving parts over them.

import { agent, crew, engine, houses, plaza, stridePartAt } from "/village/index.js";
import { fitPixelText, lineWidthOf } from "/phone/pixel-look.js";
import { showPixelText } from "/phone/pixel-type.js";
import { kindOf } from "/phone/crew-activity.js";
import { accentOf } from "/phone/game.js";
import { HOUSE_TOP, OUTER_ROOM, SCAFFOLD_MOST, SKY_HEIGHT, crewTaskOf, houseLookOf, lifeAt, planStageOf, roadXAt, scaffoldOf, scatter, streetFitOf, streetLayout, streetMoves, streetTintsOf, timeOfDay, tirednessAt } from "/phone/street-look.js";
import { bakeHouseWear, bakeLife, bakeWindowMarks, drawBoardCrew, drawLife, drawLifeGlow, drawSmog, glassShown, letter, planLife } from "/phone/street-life.js";
import { crewInOrder, onBoard, openWhiteboard, shareOf } from "/phone/whiteboard.js";
import { openWorkshop } from "/phone/workshop.js";

const palette = engine.palette;
const FRAME_MS = 1000 / 30;
/** House names in pixel letters, biggest first: one size for every sign on the street. */
const SIGN_SCALES = [2, 1];
const HOUSE_WIDTH = houses.BODY_WIDTH;
const PICTURE_HEIGHT = houses.BODY_HEIGHT + houses.ROWS_ABOVE_ROOF;
/** Where a crew member's feet go on the house picture's roof, and the ladder up to it: the plaza's roof station. */
const ROOF_FEET = { x: 13, y: houses.ROWS_ABOVE_ROOF + 20 };
const LADDER_X = 4;
const GROUND_Y = PICTURE_HEIGHT - 1;
const DOOR = { x: houses.DOOR.x, y: houses.DOOR.y + houses.ROWS_ABOVE_ROOF, width: houses.DOOR.width, height: houses.DOOR.height };
const CHIMNEY_TOP = { x: 46, y: 0 };
/** Each crew member is drawn on a small surface of its own, then laid on the street: room for a ladder below and a hammer above. */
const SCRATCH = { width: 60, height: 100, feetX: 30, feetY: 64 };
const OPEN_MS = 320;
const OPEN_ZOOM = 2.6;
const STAGE_KEY = (project) => `street-stage:${project}`;
const NIGHT_TINT = { dawn: ["rose", 0.12], day: ["#a3946a", 0.1], dusk: ["plum", 0.32], night: ["night", 0.55] };
/** Step 76f: a smog-choked sky by day, a dead city's glow by night. */
const SKY_BANDS = {
  dawn: ["#2a1f33", "#4b2e4e", "#7a4250", "#a35a4a", "#c27a52"],
  day: ["#6f6a52", "#7f785a", "#8f8660", "#9d9266", "#aa9d6c"],
  dusk: ["#1d1630", "#3b1f45", "#6a2850", "#9c3448", "#c4503c"],
  night: ["#05070a", "#070b14", "#0b1020", "#121633", "#24143e"],
};
const SKYLINE = { dawn: ["#2a1d2e", "#1c1424"], day: ["#6a6450", "#4e4a3c"], dusk: ["#2a1a30", "#160f1e"], night: ["#0d1120", "#07090f"] };
const CITY_LIGHTS = ["#ffb020", "#2de2e6", "#ff2bd6", "#39ff88"];
const DIRT = "#34322c";
const ASPHALT = "#24252b";
const ASPHALT_EDGE = "#141519";

// ---- pictures: village sprites as canvases, made once

const pictures = new Map();

function canvasOf(key, paint, width, height) {
  if (!pictures.has(key)) {
    const surface = engine.createSurface(width, height);
    paint(surface);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d").putImageData(new ImageData(surface.pixels, width, height), 0, 0);
    pictures.set(key, canvas);
  }
  return pictures.get(key);
}

const spritePictures = new WeakMap();

function pictureOf(sprite) {
  if (!spritePictures.has(sprite)) {
    const surface = engine.createSurface(sprite.width, sprite.height);
    engine.drawSprite(surface, sprite, 0, 0);
    const canvas = document.createElement("canvas");
    canvas.width = sprite.width;
    canvas.height = sprite.height;
    canvas.getContext("2d").putImageData(new ImageData(surface.pixels, sprite.width, sprite.height), 0, 0);
    spritePictures.set(sprite, canvas);
  }
  return spritePictures.get(sprite);
}

const madeSprites = new Map();

/** A sprite made here from the village's (a cottage, a moon), made once. */
function madeSprite(key, make) {
  if (!madeSprites.has(key)) madeSprites.set(key, make());
  return madeSprites.get(key);
}

/** Columns of a sprite kept side by side: the house's two ends and its door make a cottage. */
function columnsOf(sprite, ranges) {
  const kept = ranges.flatMap(([from, to]) => Array.from({ length: to - from }, (_, at) => from + at));
  const pixels = [];
  for (let row = 0; row < sprite.height; row += 1) for (const column of kept) pixels.push(sprite.pixels[row * sprite.width + column]);
  return { width: kept.length, height: sprite.height, pixels };
}

// The left window, the door, and the roof's right slope: every build's windows sit clear of these cuts.
const COTTAGE_COLUMNS = [
  [0, 38],
  [56, 61],
];
const COTTAGE_WIDTH = 43;
const COTTAGE_LEFT = (HOUSE_WIDTH - COTTAGE_WIDTH) / 2;
const WING_COLUMNS = [
  [0, 9],
  [52, 61],
];
const WING_WIDTH = 18;
const WING_OVERLAP = 6;

const houseSprite = (build, isDark) => houses.bodySprite(build, isDark);

function buildingCanvas(build, isDark, stage) {
  const key = `${build}|${isDark}|${stage}`;
  if (stage === "cottage") return pictureOf(madeSprite(key, () => columnsOf(houseSprite(build, isDark), COTTAGE_COLUMNS)));
  if (stage === "wing") return pictureOf(madeSprite(key, () => columnsOf(houseSprite(build, isDark), WING_COLUMNS)));
  return pictureOf(houseSprite(build, isDark));
}

const tintedBuildings = new Map();

/** The building washed in its house's grime colour (step 76f), made once a build, stage and tint. */
function tintedBuildingCanvas(build, isDark, stage, tint) {
  const plain = buildingCanvas(build, isDark, stage);
  if (tint === null) return plain;
  const key = `${build}|${isDark}|${stage}|${tint}`;
  if (!tintedBuildings.has(key)) {
    const canvas = document.createElement("canvas");
    canvas.width = plain.width;
    canvas.height = plain.height;
    const pen = canvas.getContext("2d");
    pen.drawImage(plain, 0, 0);
    // Only over the building's own pixels, so the clear corners stay clear.
    pen.globalCompositeOperation = "source-atop";
    pen.globalAlpha = 0.42;
    pen.fillStyle = tint;
    pen.fillRect(0, 0, canvas.width, canvas.height);
    tintedBuildings.set(key, canvas);
  }
  return tintedBuildings.get(key);
}

const TENT_WIDTH = 33;
const TENT_LEFT = 14;
const TENT_HEIGHT = 22;

function tentCanvas(colour) {
  return canvasOf(
    `tent|${colour}`,
    (surface) => {
      for (let row = 0; row < TENT_HEIGHT; row += 1) {
        const half = Math.round((row * (TENT_WIDTH - 1)) / 2 / (TENT_HEIGHT - 1));
        const left = 16 - half;
        engine.fillRect(surface, left, row, half * 2 + 1, 1, row % 4 === 3 ? "clay" : "sand");
        engine.setPixel(surface, left, row, "ink");
        engine.setPixel(surface, 16 + half, row, "ink");
      }
      for (let row = 8; row < TENT_HEIGHT; row += 1) {
        const half = Math.round((row - 8) / 3);
        engine.fillRect(surface, 16 - half, row, half * 2 + 1, 1, "bark");
      }
      engine.fillRect(surface, 16, 0, 1, TENT_HEIGHT, "wood");
      engine.fillRect(surface, 15, 0, 3, 1, colour);
    },
    TENT_WIDTH,
    TENT_HEIGHT,
  );
}

const MOON_ROWS = ["..ccc..", ".cc....", "cc.....", "cc.....", "cc.....", "cc.....", "cc.....", ".cc....", "..ccc.."];
const moonCanvas = () => pictureOf(madeSprite("moon", () => engine.spriteFromRows(MOON_ROWS, { c: "cream" })));

// ---- the community hall (step 77b): a bigger block on its own lot in the middle of the street

const HALL_WIDTH = 72;
const HALL_HEIGHT = 64;
const HALL_TOWER = { left: 21, width: 30, height: 16 };
const HALL_NEON = "#ff2bd6";
const HEART_NEON = "#ffd166";
const HEART_NEON_WORD = "WORKSHOP";
const HEART_NEON_TOP = 7;
const HALL_GLASS = ["lamp", "#2de2e6", "#ff2bd6", "lamp"];

// ---- the village whiteboard (step 117): a billboard-sized board across the road, a whole row to itself, just above the hall

const BOARD_FACE_HEIGHT = 46;
const BOARD_LEGS = 20;
const BOARD_WIDEST = 196;
const BOARD_SURFACE = "#d9dde0";
const BOARD_FRAME = "#5a6170";
/** Marker colours by goal kind: the sheet's neon tags, darkened to read on white. */
const BOARD_MARKERS = { learning: "#1f7fd1", money: "#1f9a4a", "for Keani": "#e07a12", "my own growth": "#c2188f" };
const BOARD_INK = "#2a2f3a";
const BOARD_ROW = 5;

// ---- the money crew's hideout: not a project house but a container across the road from the hall,
// its shutter up on robots in ski masks hacking at green screens

export const DEN_PROJECT = "money-crew";
const DEN_WIDTH = 56;
const DEN_HEIGHT = 34;
const DEN_SCREEN = "#39ff88";
/** Each hacker's desk, from the container's left: the robot's chair, then the desk and its monitor. */
const DEN_DESKS = [6, 19, 32];
const DEN_TYPE_MS = 140;
const DOLLAR_ROWS = [".#.", "###", "#..", "###", "..#", "###", ".#."];

const CAT_ROWS = ["k.k......", "kkk......", "kkkkkkkk.", ".kkkkkkkk"];
const catCanvas = (tail) => pictureOf(madeSprite(`cat|${tail}`, () => engine.spriteFromRows(tail ? [CAT_ROWS[0], "kkk.....k", ...CAT_ROWS.slice(2)] : CAT_ROWS, { k: "bark" })));

// ---- the houses' window glass, as the cards drew it

const windowGlass = new Map();

/** Each window's glass in the house sprite: the house placed on a plaza lot, then moved back to the sprite's corner. */
export function windowGlassOf(build) {
  if (!windowGlass.has(build)) {
    const [placed] = houses.placeHouses([{ project: build, lot: plaza.plazaLayout.houseLots[0].name, build, sign: houses.signStyleNames[0], props: [] }]);
    windowGlass.set(
      build,
      placed.windows.map((window) => {
        const glass = houses.glassOfWindow(build, window);
        return { ...glass, x: glass.x - placed.body.x, y: glass.y - placed.body.y + houses.ROWS_ABOVE_ROOF };
      }),
    );
  }
  return windowGlass.get(build);
}

/** The cottage keeps only the glass of the columns it keeps, moved in with them. */
function cottageGlassOf(build) {
  let shift = 0;
  const kept = [];
  for (const [from, to] of COTTAGE_COLUMNS) {
    for (const glass of windowGlassOf(build)) if (glass.x >= from && glass.x + glass.width <= to) kept.push({ ...glass, x: glass.x - from + shift + COTTAGE_LEFT });
    shift += to - from;
  }
  return kept;
}

function hasChimney(build) {
  const sprite = houseSprite(build, false);
  return sprite.pixels[CHIMNEY_TOP.y * sprite.width + CHIMNEY_TOP.x] !== null;
}

// ---- the street's state

let wrap = null;
let list = null;
let canvas = null;
let hooks = null;
let layout = null;
let scale = 1;
/** The street's fit for the screen: sign size, rows a sign takes, and whether it all shows without scrolling. */
let fitted = { signScale: 2, signRows: 30, fits: false };
let pixelRatio = 1;
let offsetX = 0;
let viewHeight = 0;
let ground = null;
let lights = null;
let baked = "";
let shown = [];
let shownKey = "";
let time = "day";
let frameId = 0;
let lastFrameAt = -Infinity;
let dirty = true;
let frames = 0;
let opening = null;
/** The ambient life's places, and the neon and antenna lights lit each frame (step 76f): worked out with each bake. */
let lifePlan = null;
let glowing = { neons: [], blinks: [] };
/** The for-sale lot after the houses: its list item, made once, shown while some folder can move in. */
let saleItem = null;
let hasSaleLot = false;
/** The hall's lot number on the street, its spot worked out with the layout, its button, and the walk-in under way. */
let hallAt = 0;
let hallLot = null;
let hallItem = null;
/** The money crew's house as the street sent it (null when it hasn't moved in), its hideout's lot and its button. */
let denHouse = null;
let denLot = null;
let denItem = null;
/** The board's first lot (it takes the whole row), its spot, its button, and the crew's goals it shows (null until read). */
let boardAt = 0;
let boardLot = null;
let boardItem = null;
let boardData = null;
/** The street's lots the houses may use, in order: everything the heart, hall, hideout and board don't hold. */
let freeLots = [];
/** 1 while the heart of the hub is on the street: it heads the road on its own, so it takes two lots. */
let heartExtra = 0;
const scratch = { surface: null, canvas: null };
/** Where each house's crew member stands or walks to, by project. */
const crewOf = new Map();
const away = new Set();
const motion = matchMedia("(prefers-reduced-motion: reduce)");

const isReduced = () => motion.matches;
const isOffline = () => document.body.dataset.offline === "yes";
const clockMs = () => performance.now();

function stageNameOf(house) {
  let highest = 0;
  try {
    highest = Number(localStorage.getItem(STAGE_KEY(house.project)) ?? 0) || 0;
  } catch {
    // Private browsing can refuse storage; the house is then only as big as its plan says.
  }
  const { stage, flag } = planStageOf(house.steps ?? null, highest);
  if (stage > highest) {
    try {
      localStorage.setItem(STAGE_KEY(house.project), String(stage));
    } catch {
      // As above.
    }
  }
  return { stage: ["tent", "cottage", "house", "manor"][stage], flag };
}

function colourNameOf(who) {
  return plaza.plazaLayout.cottages.find((cottage) => cottage.name === who?.agent)?.colour ?? "cloud";
}

/** Everything one house draws from, worked out once each time the list changes. */
function lotOf(house, at) {
  // The heart stands at the head of the road, centred over it, with nothing across from it.
  const place = house.build === "heart" && layout.twoSided ? { ...layout.lots[at], x: Math.round(layout.width / 2 - HOUSE_WIDTH / 2) } : layout.lots[at];
  const { stage, flag } = stageNameOf(house);
  const who = house.answering ?? house.lastAgent ?? null;
  const outward = place.side === "left" ? -1 : 1;
  const inward = -outward;
  const top = place.y + HOUSE_TOP;
  const left = place.x;
  const ground = top + GROUND_Y;
  // The building's own columns inside the lot's 61: a tent and a cottage stand in the middle of it.
  const shift = stage === "tent" ? TENT_LEFT : stage === "cottage" ? COTTAGE_LEFT : 0;
  const body = { left: left + shift, right: left + shift + (stage === "tent" ? TENT_WIDTH : stage === "cottage" ? COTTAGE_WIDTH : HOUSE_WIDTH) };
  // The manor's wing stands on the side away from the road.
  if (stage === "manor" && outward < 0) body.left -= WING_WIDTH - WING_OVERLAP;
  if (stage === "manor" && outward > 0) body.right += WING_WIDTH - WING_OVERLAP;
  // Scaffolding goes up away from the road too, unless that would run off the screen.
  const scaffoldSide = (outward < 0 ? body.left - OUTER_ROOM >= 0 : body.right + OUTER_ROOM <= layout.width) ? outward : -outward;
  const roofFeet = stage === "tent" ? null : { x: left + shift + ROOF_FEET.x, y: top + ROOF_FEET.y };
  const innerEdge = place.side === "left" ? body.right : body.left;
  const spots = {
    roof: roofFeet,
    ladder: roofFeet === null ? null : { x: left + shift + LADDER_X, top: roofFeet.y, bottom: ground },
    // Beside the tent, on its road side.
    yard: { x: left + (place.side === "left" ? 54 : 6), y: ground + 1 },
    // Round the side of the house, a step back, clear of its wall.
    back: { x: innerEdge + inward * 12, y: ground - 4 },
    door: { x: left + shift + DOOR.x + DOOR.width + 6, y: ground + 1 },
  };
  const chimney = stage === "cottage" ? { x: body.left + 31, y: top - 1, stub: true } : { x: left + CHIMNEY_TOP.x + 1, y: top - 1, stub: !hasChimney(house.build) };
  return { house, place, stage, flag, who, colour: colourNameOf(who), outward, scaffoldSide, top, left, shift, body, ground, spots, chimney, look: houseLookOf(house.project), accent: accentOf(house.project) };
}

/** The street's lot for the house at `at`: the hall, the hideout and the board keep their own lots, so houses skip them. */
const spotOf = (at) => (heartExtra === 1 && at === 0 ? 0 : freeLots[at - heartExtra]);
/** The hideout takes the lot after the hall's, across the road from it, while the money crew lives on the street. */
const denCount = () => (denHouse === null ? 0 : 1);

/** The middle row's first lot, nearest the road; it only moves when the number of houses changes. */
function hallIndexOf(houseCount) {
  const perRow = layout.lots.filter((lot) => lot.row === 0).length;
  return Math.min(houseCount, Math.floor((layout.rows - 1) / 2) * perRow);
}

/** The hall's own lot, shaped like a house's so the life and the plantings keep clear of it. */
function hallLotOf() {
  const place = layout.lots[hallAt];
  const left = place.side === "left" ? place.x - 8 : place.x - 3;
  const ground = place.y + HOUSE_TOP + GROUND_Y;
  const top = ground - HALL_HEIGHT + 1;
  return { house: { steps: null }, place, scaffoldSide: 1, left, top, ground, body: { left, right: left + HALL_WIDTH }, door: { x: left + HALL_WIDTH / 2, y: ground + 1 } };
}

/** The board's lot: as wide as the row allows, centred over the road on a two-sided street, its feet on the houses' ground line. */
function boardLotOf() {
  const place = layout.lots[boardAt];
  const width = Math.min(BOARD_WIDEST, layout.width - 24);
  const left = Math.round(layout.width / 2 - width / 2);
  const ground = place.y + HOUSE_TOP + GROUND_Y;
  const top = ground - BOARD_LEGS - BOARD_FACE_HEIGHT;
  return { house: { steps: null }, place, scaffoldSide: 1, left, top, ground, width, body: { left, right: left + width }, faceBottom: ground - BOARD_LEGS };
}

/** The hideout's lot, shaped like a house's; the container stands on the road side of it. */
function denLotOf() {
  const place = layout.lots[hallAt + 1];
  const left = place.side === "left" ? place.x + HOUSE_WIDTH - DEN_WIDTH : place.x;
  const ground = place.y + HOUSE_TOP + GROUND_Y;
  const top = ground - DEN_HEIGHT + 1;
  return { house: { steps: null }, place, scaffoldSide: 1, left, top, ground, body: { left, right: left + DEN_WIDTH }, door: { x: left + DEN_WIDTH / 2, y: ground + 1 } };
}

/** Where a house's crew member stands for its light, and how. */
function postOf(lot) {
  const task = crewTaskOf(lot.house.light);
  if (task === null || (lot.who === null && task === "smoke break")) return null;
  // On the roof they face along it, as at the plaza's roof station; beside a tent they face the tent.
  if (task === "hammering" && lot.spots.roof !== null) return { at: lot.spots.roof, facing: "right", task, onRoof: true };
  if (task === "hammering") return { at: lot.spots.yard, facing: lot.place.side === "left" ? "left" : "right", task, onRoof: false };
  if (task === "smoke break") return { at: lot.spots.back, facing: "down", task, onRoof: false };
  return { at: lot.spots.door, facing: "down", task: null, onRoof: false };
}

// ---- walking between posts: by the ladder to and from a roof, straight across the street otherwise

function pathBetween(from, fromLadder, to, toLadder) {
  const points = [from];
  if (fromLadder !== null) points.push({ x: fromLadder.x, y: fromLadder.top }, { x: fromLadder.x, y: fromLadder.bottom });
  if (toLadder !== null) points.push({ x: toLadder.x, y: toLadder.bottom }, { x: toLadder.x, y: toLadder.top });
  points.push(to);
  let length = 0;
  for (let at = 1; at < points.length; at += 1) length += Math.abs(points[at].x - points[at - 1].x) + Math.abs(points[at].y - points[at - 1].y);
  return { points, length };
}

/** Where a walker is along a path of straight legs, each walked across then down, and which way it faces. */
function alongPath(path, walked) {
  let left = walked;
  for (let at = 1; at < path.points.length; at += 1) {
    const from = path.points[at - 1];
    const to = path.points[at];
    const across = Math.abs(to.x - from.x);
    const down = Math.abs(to.y - from.y);
    if (left <= across) return { at: { x: from.x + Math.sign(to.x - from.x) * left, y: from.y }, facing: to.x >= from.x ? "right" : "left" };
    left -= across;
    if (left <= down) return { at: { x: to.x, y: from.y + Math.sign(to.y - from.y) * left }, facing: to.y >= from.y ? "down" : "up" };
    left -= down;
  }
  return null;
}

function placeOf(member, now) {
  if (member.walk !== null) {
    const walked = (Math.max(0, now - member.walk.since) / 1000) * (member.walk.pace ?? crew.CREW_PACE);
    const place = alongPath(member.walk.path, walked);
    if (place !== null) return { ...place, walked };
    member.walk = null;
  }
  return { at: member.post.at, facing: member.post.facing, walked: null };
}

function settleCrew(lots, now) {
  const seen = new Set();
  for (const lot of lots) {
    const project = lot.house.project;
    seen.add(project);
    const post = postOf(lot);
    const before = crewOf.get(project);
    if (post === null) {
      crewOf.delete(project);
      continue;
    }
    const ladder = post.onRoof ? lot.spots.ladder : null;
    if (before === undefined || isReduced()) {
      crewOf.set(project, { post, ladder, walk: null, since: now });
      continue;
    }
    if (before.post.at.x === post.at.x && before.post.at.y === post.at.y && before.post.task === post.task) continue;
    const from = placeOf(before, now);
    const path = pathBetween(from.at, before.post.onRoof && before.walk === null ? before.ladder : null, post.at, ladder);
    crewOf.set(project, { post, ladder, walk: { path, since: now }, since: now });
  }
  for (const project of crewOf.keys()) if (!seen.has(project)) crewOf.delete(project);
}

// ---- baking the still layers

const fill = (pen, colour, x, y, width, height) => {
  pen.fillStyle = colour.startsWith("#") ? colour : palette[colour];
  pen.fillRect(x, y, width, height);
};

function bakeSky(pen) {
  const bands = SKY_BANDS[time];
  const band = Math.ceil(SKY_HEIGHT / bands.length);
  bands.forEach((colour, at) => fill(pen, colour, 0, at * band, layout.width, band));
  // A dither row between bands, so the sky reads as pixel art and not as stripes.
  for (let at = 1; at < bands.length; at += 1) for (let x = at % 2; x < layout.width; x += 2) fill(pen, bands[at - 1], x, at * band, 1, 1);
  if (time === "night") {
    for (let at = 0; at < 16; at += 1) fill(pen, at % 5 === 0 ? "cream" : "stone", Math.floor(scatter(at, 7) * layout.width), Math.floor(scatter(at, 8) * (SKY_HEIGHT - 24)), 1, 1);
    pen.globalAlpha = 0.7;
    pen.drawImage(moonCanvas(), layout.width - 30, 6);
    pen.globalAlpha = 1;
  } else {
    const sun = time === "day" ? { x: layout.width - 34, y: 6, colour: "#d9cf9a" } : time === "dawn" ? { x: 14, y: 22, colour: "peach" } : { x: layout.width - 24, y: 24, colour: "sunset" };
    pen.globalAlpha = 0.55;
    fill(pen, sun.colour, sun.x, sun.y + 2, 12, 8);
    fill(pen, sun.colour, sun.x + 2, sun.y, 8, 12);
    pen.globalAlpha = 1;
  }
  // The city that was: two rows of towers, the far one paler, some broken off, some with a mast.
  [0, 1].forEach((depth) => {
    for (let x = -4; x < layout.width; ) {
      const width = 5 + Math.floor(scatter(x, depth, 81) * 10);
      const height = Math.min(SKY_HEIGHT - 8, (depth === 0 ? 14 : 6) + Math.floor(scatter(x, depth, 82) * (depth === 0 ? 18 : 12)));
      const top = SKY_HEIGHT - height;
      fill(pen, SKYLINE[time][depth], x, top, width, height);
      if (scatter(x, depth, 83) < 0.3) fill(pen, bands[bands.length - 1], x + width - 3, top, 3, 2 + Math.floor(scatter(x, depth, 84) * 3));
      else if (scatter(x, depth, 85) < 0.35) fill(pen, SKYLINE[time][depth], x + Math.floor(width / 2), top - 5, 1, 5);
      if (time !== "day") {
        for (let y = top + 2; y < SKY_HEIGHT - 2; y += 3) {
          for (let across = 1; across < width - 1; across += 2) {
            if (scatter(x + across, y, depth, 86) > 0.1) continue;
            pen.globalAlpha = depth === 0 ? 0.45 : 0.8;
            fill(pen, CITY_LIGHTS[Math.floor(scatter(x, y, 87) * CITY_LIGHTS.length)], x + across, y, 1, 1);
            pen.globalAlpha = 1;
          }
        }
      }
      x += width + (scatter(x, depth, 88) < 0.3 ? 2 : 0);
    }
  });
  if (time === "night" || time === "dusk") {
    // The neon haze off the city, low on the sky.
    pen.globalAlpha = 0.18;
    fill(pen, "#ff2bd6", 0, SKY_HEIGHT - 12, layout.width, 12);
    pen.globalAlpha = 1;
  }
}

function bakeGround(pen) {
  fill(pen, DIRT, 0, SKY_HEIGHT, layout.width, layout.height - SKY_HEIGHT);
  for (let at = 0; at < (layout.width * layout.height) / 40; at += 1) {
    const x = Math.floor(scatter(at, 11) * layout.width);
    const y = SKY_HEIGHT + Math.floor(scatter(at, 12) * (layout.height - SKY_HEIGHT));
    const pick = scatter(at, 13);
    if (pick < 0.45) fill(pen, "#4a463d", x, y, 1, 1);
    else if (pick < 0.8) fill(pen, "#24231f", x, y, 2, 1);
    else if (pick < 0.9) fill(pen, "#5b5a3a", x, y, 1, 2);
    else if (pick < 0.95) fill(pen, "#6b3a22", x, y, 1, 1);
    else if (pick < 0.98) fill(pen, "#8f8a7a", x, y, 2, 1);
    else fill(pen, "#7fd6d8", x, y, 1, 1);
  }
  // Cracks across the lot.
  for (let crack = 0; crack < Math.floor(layout.height / 30); crack += 1) {
    let x = Math.floor(scatter(crack, 14) * layout.width);
    let y = SKY_HEIGHT + Math.floor(scatter(crack, 15) * (layout.height - SKY_HEIGHT));
    for (let step = 0; step < 10; step += 1) {
      fill(pen, "#1c1b18", x, y, 1, 1);
      x += scatter(crack, step, 16) < 0.5 ? 1 : -1;
      y += scatter(crack, step, 17) < 0.6 ? 1 : 0;
    }
  }
  // The road, stamped a square a row so its bends stay as wide as its straights.
  const half = Math.floor(layout.roadWidth / 2);
  for (const [colour, grow] of [
    [ASPHALT_EDGE, 1],
    [ASPHALT, 0],
  ]) {
    for (let y = SKY_HEIGHT - 2; y < layout.height; y += 1) fill(pen, colour, roadXAt(layout, y) - half - grow, y, layout.roadWidth + grow * 2, 2);
  }
  for (let y = SKY_HEIGHT; y < layout.height; y += 3) {
    const middle = roadXAt(layout, y);
    if (scatter(y, 21) < 0.5) fill(pen, "#2f3037", middle - half + 3 + Math.floor(scatter(y, 22) * (layout.roadWidth - 6)), y, 2, 1);
    if (scatter(y, 23) < 0.25) fill(pen, "#1b1c21", middle - half + 2 + Math.floor(scatter(y, 24) * (layout.roadWidth - 4)), y, 2, 2);
  }
  // A worn centre line, gone in places.
  for (let y = SKY_HEIGHT + 2; y < layout.height; y += 8) if (scatter(y, 25) < 0.65) fill(pen, "#6b5a2e", roadXAt(layout, y), y, 1, 4);
}

/** One lamppost a row, the plaza's own, at the road's edge where it runs straight. */
function lampsOf() {
  const half = Math.floor(layout.roadWidth / 2);
  const boardRow = boardLot?.place.row ?? -1;
  return Array.from({ length: layout.rows }, (_, row) => row).filter((row) => row !== boardRow).map((row) => {
    const y = SKY_HEIGHT + row * layout.rowHeight + 40;
    const x = roadXAt(layout, y) + (row % 2 === 0 ? -half - 5 : half + 5);
    return { x, y, left: x - Math.floor(plaza.lampPost.width / 2), top: y - plaza.lampPost.height + 1 };
  });
}

/** The lamp's head with its glass, the rows drawn again over the dark once lit. */
const LAMP_HEAD_ROWS = 10;
const LAMP_PANE = { x: 3, y: 4, width: 7, height: 5 };
/** Rings of light round a lit lamp, widest first: the plaza's halo, as see-through pools over the dark. */
const LAMP_GLOW = [
  [12, "wood", 0.18],
  [8, "sunset", 0.2],
  [5, "lamp", 0.25],
];

function bakeLampposts(pen) {
  const post = pictureOf(plaza.lampPost);
  for (const lamp of lampsOf()) {
    pen.drawImage(post, lamp.left, lamp.top);
    fill(pen, "stone", lamp.left + LAMP_PANE.x, lamp.top + LAMP_PANE.y, LAMP_PANE.width, LAMP_PANE.height);
    fill(pen, "mist", lamp.left + LAMP_PANE.x + 1, lamp.top + LAMP_PANE.y + 1, 2, 1);
  }
}

/** Step 76f: dead trees and scrub, nothing in flower. */
const DEAD_TREE_ROWS = ["b.......b", ".b..b..b.", "..b.b.b..", "b..bbb...", ".b..b..bb", "..b.b.b..", "...bbb...", "....b....", "....b....", "....bb...", "....b....", "....b....", "...bb....", "....b....", "...bbb...", "..bb.bb.."];
const deadTree = () => madeSprite("dead tree", () => engine.spriteFromRows(DEAD_TREE_ROWS, { b: "bark" }));
const PLANTS = ["bush", "fern"];
const PLANTED_A_ROW = 2;
const TRIES_A_ROW = 14;

/** Trees and bushes from the plaza, scattered the same way every time wherever they clear the houses, the road and the lamps. */
function plantingsOf(lots) {
  const half = Math.floor(layout.roadWidth / 2);
  const lamps = lampsOf();
  const taken = lots.map((lot) => ({ left: lot.body.left - OUTER_ROOM - 4, right: lot.body.right + OUTER_ROOM + 4, top: lot.top - 10, bottom: lot.ground + 26 }));
  const planted = [];
  for (let row = 0; row < layout.rows; row += 1) {
    let kept = 0;
    for (let tried = 0; tried < TRIES_A_ROW && kept < PLANTED_A_ROW; tried += 1) {
      const pick = scatter(row, tried, 31);
      const isTree = pick < 0.4;
      const sprites = isTree ? { trunk: deadTree(), leaves: null, bareTrunkRows: 0 } : { trunk: plaza.plantSprites[PLANTS[Math.floor(scatter(row, tried, 33) * PLANTS.length)]], leaves: null, bareTrunkRows: 0 };
      const width = Math.max(sprites.trunk.width, sprites.leaves?.width ?? 0);
      const height = sprites.leaves === null ? sprites.trunk.height : sprites.bareTrunkRows + sprites.leaves.height;
      const foot = {
        x: Math.round(width / 2 + scatter(row, tried, 34) * (layout.width - width)),
        y: Math.round(SKY_HEIGHT + row * layout.rowHeight + height + scatter(row, tried, 35) * (layout.rowHeight - height)),
      };
      const box = { left: foot.x - width / 2, right: foot.x + width / 2, top: foot.y - height, bottom: foot.y };
      const overlaps = (other) => box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top;
      if (taken.some(overlaps)) continue;
      let onRoad = false;
      for (let y = box.top; y <= box.bottom && !onRoad; y += 3) onRoad = Math.abs(foot.x - roadXAt(layout, y)) < half + width / 2 + 2;
      if (onRoad || lamps.some((lamp) => Math.abs(lamp.x - foot.x) < width / 2 + 8 && Math.abs(lamp.y - foot.y) < 20)) continue;
      taken.push(box);
      planted.push({ foot, sprites, mirrored: scatter(row, tried, 36) < 0.5 });
      kept += 1;
    }
  }
  return planted;
}

function bakePlanting(pen, { foot, sprites, mirrored }) {
  const stand = (sprite, y) => {
    const picture = pictureOf(sprite);
    const x = foot.x - Math.floor(sprite.width / 2);
    if (!mirrored) return pen.drawImage(picture, x, y - sprite.height + 1);
    pen.save();
    pen.translate(x + sprite.width, 0);
    pen.scale(-1, 1);
    pen.drawImage(picture, 0, y - sprite.height + 1);
    pen.restore();
  };
  stand(sprites.trunk, foot.y);
  if (sprites.leaves !== null) stand(sprites.leaves, foot.y - sprites.bareTrunkRows);
}

function bakeScaffold(pen, lot, pieces) {
  const columnLeft = (column) => (lot.scaffoldSide < 0 ? lot.body.left - 7 * (column + 1) : lot.body.right + 7 * column);
  for (let piece = 0; piece < pieces; piece += 1) {
    const column = Math.floor(piece / (SCAFFOLD_MOST / 2));
    const level = piece % (SCAFFOLD_MOST / 2);
    const x = columnLeft(column);
    const y = lot.ground - 9 * (level + 1) + 1;
    fill(pen, "wood", x, y, 1, 9);
    fill(pen, "wood", x + 6, y, 1, 9);
    fill(pen, "sand", x, y, 7, 1);
    fill(pen, "bark", x + 1, y + 1, 5, 1);
    for (let step = 0; step < 5; step += 1) fill(pen, "clay", x + 1 + step, y + 7 - step, 1, 1);
  }
}

/** A little yellow crane behind the house, its arm over the roof. */
function bakeCrane(pen, lot) {
  const mast = lot.outward < 0 ? lot.body.left + 6 : lot.body.right - 8;
  const top = lot.top - 8;
  fill(pen, "lamp", mast, top, 2, lot.ground - top);
  for (let y = top + 2; y < lot.ground; y += 4) fill(pen, "sunset", mast, y, 2, 1);
  const reach = 30;
  const jibLeft = lot.outward < 0 ? mast : mast - reach + 2;
  fill(pen, "lamp", jibLeft, top, reach, 2);
  fill(pen, "slate", lot.outward < 0 ? mast - 6 : mast + 2, top, 6, 3);
  const hookX = lot.outward < 0 ? mast + reach - 4 : mast - reach + 5;
  fill(pen, "stone", hookX, top + 2, 1, 10);
  fill(pen, "slate", hookX - 1, top + 12, 3, 2);
}

function bakeHouse(pen, light, lot) {
  const { house, stage, left, top, ground } = lot;
  const isDark = house.light === "dark";
  const scaffold = scaffoldOf(house.steps ?? null);
  if (scaffold.crane) bakeCrane(pen, lot);
  // A shadow on the grass under the house.
  fill(pen, "moss", left - 1, ground + 1, HOUSE_WIDTH + 2, 2);
  if (stage === "tent") {
    pen.drawImage(tentCanvas(lot.colour), lot.body.left, ground - TENT_HEIGHT + 1);
  } else if (stage === "cottage") {
    pen.drawImage(tintedBuildingCanvas(house.build, isDark, "cottage", lot.look.tint), lot.body.left, top);
  } else {
    if (stage === "manor") {
      pen.drawImage(tintedBuildingCanvas(house.build, isDark, "wing", lot.look.tint), lot.outward < 0 ? lot.body.left : left + HOUSE_WIDTH - WING_OVERLAP, top);
    }
    pen.drawImage(tintedBuildingCanvas(house.build, isDark, "house", lot.look.tint), left, top);
    if (lot.flag) {
      const pole = left + 30;
      fill(pen, "stone", pole, top - 9, 1, 14);
      fill(pen, lot.colour === "cloud" ? "ember" : lot.colour, pole + 1, top - 9, 7, 4);
      fill(pen, "ink", pole + 1, top - 6, 7, 1);
    }
  }
  // A stovepipe where the build has no chimney, so a working house has somewhere to smoke from.
  if ((house.light === "working" || house.answering != null) && stage !== "tent" && lot.chimney.stub) {
    fill(pen, "slate", lot.chimney.x - 2, top + 1, 4, 8);
    fill(pen, "ink", lot.chimney.x - 2, top + 1, 4, 1);
  }
  bakeHouseWear(pen, lot, lot.look, lot.accent, glowing);
  // The heart's name is a neon board on its front, like the hall's and the hideout's, not a wooden sign.
  if (house.build === "heart" && stage !== "tent") {
    const width = HEART_NEON_WORD.length * 4 + 3;
    glowing.neons.push({ word: HEART_NEON_WORD, style: "board", accent: HEART_NEON, flicker: 4, x: left + Math.floor(HOUSE_WIDTH / 2 - width / 2), y: top + HEART_NEON_TOP, width, height: 9 });
  }
  bakeScaffold(pen, lot, scaffold.pieces);
  // Lit windows only while an agent is at it, so an idle house reads dark at a glance.
  if (!isTended(house) || stage === "tent") return;
  const glass = glassShown(lot, lot.look, stage === "cottage" ? cottageGlassOf(house.build) : windowGlassOf(house.build));
  light.globalAlpha = time === "day" ? 0.6 : 0.85;
  for (const pane of glass) fill(light, "lamp", left + pane.x, top + pane.y, pane.width, pane.height);
  light.globalAlpha = 1;
  bakeWindowMarks(light, lot, lot.look, true);
}

/** The hall: a concrete block with a tower, two floors of lit windows, a wide double door and the HALL neon on the tower. */
function bakeHall(pen, light, hall) {
  const { left, top, ground } = hall;
  const blockTop = ground - 47;
  const tower = { x: left + HALL_TOWER.left, y: top };
  fill(pen, "moss", left - 1, ground + 1, HALL_WIDTH + 2, 2);
  fill(pen, "#14161c", tower.x, tower.y, HALL_TOWER.width, HALL_TOWER.height + 1);
  fill(pen, "#272b36", tower.x + 1, tower.y + 1, HALL_TOWER.width - 2, HALL_TOWER.height);
  fill(pen, "#14161c", left, blockTop, HALL_WIDTH, 48);
  fill(pen, "#2e3340", left + 1, blockTop + 2, HALL_WIDTH - 2, 46);
  fill(pen, "#454b5a", left + 1, blockTop + 2, HALL_WIDTH - 2, 1);
  fill(pen, "#1a1d24", left + 1, ground - 3, HALL_WIDTH - 2, 3);
  // Wear: rust under the roof and cracks down the wall.
  for (let at = 0; at < 14; at += 1) fill(pen, scatter(at, 81) < 0.5 ? "#5a2c18" : "#8a4a2a", left + 1 + Math.floor(scatter(at, 82) * (HALL_WIDTH - 2)), blockTop + 3 + Math.floor(scatter(at, 83) * 3), 1, 1 + Math.floor(scatter(at, 84) * 3));
  for (const [x, y] of [[9, 13], [58, 20], [24, 33]]) for (let step = 0; step < 5; step += 1) fill(pen, "#1a1d24", left + x + (step % 2), blockTop + y + step, 1, 1);
  // Two floors of windows, four a floor round the door; one is boarded up.
  const columns = [4, 15, HALL_WIDTH - 23, HALL_WIDTH - 12];
  [blockTop + 7, blockTop + 22].forEach((y, floor) => {
    columns.forEach((x, at) => {
      fill(pen, "#14161c", left + x, y, 8, 10);
      if (floor === 1 && at === 3) {
        fill(pen, "#4a3626", left + x + 1, y + 1, 6, 8);
        fill(pen, "#2a1d14", left + x + 1, y + 3, 6, 1);
        fill(pen, "#2a1d14", left + x + 1, y + 6, 6, 1);
        return;
      }
      fill(pen, "#1b2230", left + x + 1, y + 1, 6, 8);
      light.globalAlpha = time === "day" ? 0.55 : 0.85;
      fill(light, HALL_GLASS[(at + floor) % HALL_GLASS.length], left + x + 1, y + 1, 6, 8);
      light.globalAlpha = 1;
      fill(light, "#14161c", left + x + 4, y + 1, 1, 8);
    });
  });
  // The double door, open a crack with light behind it, on two wide steps.
  const doorX = left + HALL_WIDTH / 2 - 8;
  fill(pen, "#14161c", doorX - 1, ground - 18, 18, 16);
  fill(pen, "bark", doorX, ground - 17, 16, 15);
  fill(pen, "wood", doorX + 1, ground - 16, 6, 14);
  fill(pen, "wood", doorX + 9, ground - 16, 6, 14);
  light.globalAlpha = 0.9;
  fill(light, "lamp", doorX + 7, ground - 16, 2, 14);
  fill(light, "lamp", doorX, ground - 20, 16, 1);
  light.globalAlpha = 1;
  fill(pen, "#5a5f6c", doorX - 3, ground - 2, 22, 1);
  fill(pen, "#4a4f5c", doorX - 5, ground - 1, 26, 2);
  // Posters by the door and a tag on the wall.
  fill(pen, "#ff2bd6", doorX - 7, ground - 15, 4, 5);
  fill(pen, "#2de2e6", doorX + 19, ground - 14, 4, 5);
  fill(pen, "#05070a", doorX - 6, ground - 13, 2, 1);
  fill(pen, "#39ff88", left + 6, ground - 9, 7, 1);
  fill(pen, "#39ff88", left + 7, ground - 8, 1, 2);
  // A neon trim along the roof, lit like the windows.
  light.globalAlpha = 0.8;
  fill(light, "#2de2e6", left + 2, blockTop + 1, HALL_WIDTH - 4, 1);
  light.globalAlpha = 1;
  // An antenna on the tower with its red light.
  fill(pen, "stone", tower.x + HALL_TOWER.width - 5, tower.y - 8, 1, 8);
  glowing.blinks.push({ x: tower.x + HALL_TOWER.width - 5, y: tower.y - 9 });
  glowing.neons.push({ word: "HALL", style: "board", accent: HALL_NEON, flicker: 3, x: tower.x + Math.floor((HALL_TOWER.width - 19) / 2), y: tower.y + 4, width: 19, height: 9 });
}

/** The hideout: a rusty container with its shutter rolled up, a dish on the roof, and "$$$" glowing over the opening. */
function bakeDen(pen, light, den) {
  const { left, top, ground } = den;
  const inside = { x: left + 4, y: top + 12, width: DEN_WIDTH - 8, height: DEN_HEIGHT - 13 };
  fill(pen, "#1a1c16", left - 1, ground + 1, DEN_WIDTH + 2, 2);
  fill(pen, "#0c0e0b", left, top, DEN_WIDTH, DEN_HEIGHT);
  fill(pen, "#3a4232", left + 1, top + 1, DEN_WIDTH - 2, DEN_HEIGHT - 2);
  for (let x = 3; x < DEN_WIDTH - 2; x += 3) fill(pen, "#2a3024", left + x, top + 1, 1, DEN_HEIGHT - 2);
  for (let at = 0; at < 12; at += 1) fill(pen, scatter(at, 91) < 0.5 ? "#5a2c18" : "#8a4a2a", left + 1 + Math.floor(scatter(at, 92) * (DEN_WIDTH - 2)), top + 1 + Math.floor(scatter(at, 93) * (DEN_HEIGHT - 3)), 1, 1 + Math.floor(scatter(at, 94) * 2));
  // The shutter rolled up over a dark room.
  fill(pen, "#05070a", inside.x, inside.y, inside.width, inside.height);
  fill(pen, "#4a5240", inside.x - 1, inside.y - 3, inside.width + 2, 3);
  fill(pen, "#2a3024", inside.x - 1, inside.y - 2, inside.width + 2, 1);
  // A server rack at the back, its lights blinking.
  const rack = { x: inside.x + inside.width - 7, y: inside.y + 2 };
  fill(pen, "#14161c", rack.x, rack.y, 5, inside.height - 2);
  for (let row = 0; row < 4; row += 1) glowing.blinks.push({ x: rack.x + 1 + (row % 2) * 2, y: rack.y + 2 + row * 4 });
  // The desks and their monitors; the screens and the robots are drawn each frame.
  for (const x of DEN_DESKS) {
    fill(pen, "#14161c", left + x - 1, ground - 6, 1, 6);
    fill(pen, "bark", left + x + 3, ground - 7, 10, 1);
    fill(pen, "#14161c", left + x + 4, ground - 6, 1, 6);
    fill(pen, "#14161c", left + x + 11, ground - 6, 1, 6);
    fill(pen, "#1b1f27", left + x + 7, ground - 13, 6, 5);
    fill(pen, "#1b1f27", left + x + 9, ground - 8, 2, 1);
  }
  // A dish and an antenna on the roof, a cable down the side.
  fill(pen, "stone", left + 8, top - 3, 1, 3);
  fill(pen, "stone", left + 5, top - 6, 7, 1);
  fill(pen, "stone", left + 6, top - 5, 5, 2);
  fill(pen, "stone", left + DEN_WIDTH - 6, top - 6, 1, 6);
  glowing.blinks.push({ x: left + DEN_WIDTH - 6, y: top - 7 });
  fill(pen, "#14161c", left + DEN_WIDTH, top + 2, 1, DEN_HEIGHT - 2);
  // "$$$" in green neon above the shutter.
  const signX = left + Math.floor((DEN_WIDTH - 15) / 2);
  light.globalAlpha = 0.9;
  for (let sign = 0; sign < 3; sign += 1) {
    DOLLAR_ROWS.forEach((row, y) => [...row].forEach((cell, x) => cell === "#" && fill(light, DEN_SCREEN, signX + sign * 6 + x, top + 2 + y, 1, 1)));
  }
  light.globalAlpha = 1;
}

/** The hackers at work: masks on, eyes lit through the slit, hands on the keys, code running down the screens. */
function drawDen(pen, den, now, reduced) {
  const beat = reduced ? 0 : Math.floor(now / DEN_TYPE_MS);
  const { left, ground } = den;
  DEN_DESKS.forEach((x, at) => {
    const screen = { x: left + x + 8, y: ground - 12 };
    pen.globalAlpha = 0.25;
    fill(pen, DEN_SCREEN, screen.x - 2, screen.y - 2, 8, 7);
    pen.globalAlpha = 1;
    fill(pen, "#04140a", screen.x, screen.y, 4, 3);
    for (let row = 0; row < 3; row += 1) fill(pen, DEN_SCREEN, screen.x, screen.y + row, 1 + Math.floor(scatter(beat + row * 7 + at * 13, 95) * 4), 1);
    const robot = left + x;
    const typing = (beat + at) % 2 === 0;
    fill(pen, "#6b7280", robot, ground - 10, 4, 4);
    fill(pen, "#4b5260", robot + 1, ground - 6, 4, 1);
    fill(pen, "#4b5260", robot + 4, ground - 6, 1, 5);
    fill(pen, "#9ca3af", robot + 3, ground - (typing ? 8 : 9), 3, 1);
    fill(pen, "#0a0a0a", robot, ground - 14, 4, 4);
    fill(pen, "#c62828", robot + 1, ground - 15, 2, 1);
    fill(pen, "#e8f6ff", robot + 2, ground - 13, 2, 1);
  });
}

/** A short marker squiggle standing in for a name: the same one for the same name every time. */
function bakeSquiggle(pen, name, x, y, width) {
  let seed = 0;
  for (const char of name) seed = (seed * 31 + char.charCodeAt(0)) | 0;
  for (let step = 0; step < width; step += 1) fill(pen, BOARD_INK, x + step, y + Math.floor(scatter(seed, step, 121) * 3), 1, 1);
}

/** One crew member's line on the board: their squiggle, then a bar per goal filled as far as it's done; a dotted line when there are none. */
function bakeBoardLine(pen, member, x, y, width) {
  bakeSquiggle(pen, member.agent, x, y, 9);
  const goals = member.goals ?? [];
  const from = x + 12;
  const room = x + width - from;
  if (goals.length === 0) {
    for (let dot = 0; dot < Math.min(room, 16); dot += 3) fill(pen, "#a4aab2", from + dot, y + 1, 1, 1);
    return;
  }
  const each = Math.max(4, Math.floor((room - (goals.length - 1) * 2) / goals.length));
  goals.slice(0, Math.max(1, Math.floor((room + 2) / (each + 2)))).forEach((goal, at) => {
    const left = from + at * (each + 2);
    const marker = BOARD_MARKERS[goal.kind] ?? BOARD_INK;
    fill(pen, marker, left, y, each, 1);
    fill(pen, marker, left, y + 2, each, 1);
    fill(pen, marker, left, y, 1, 3);
    fill(pen, marker, left + each - 1, y, 1, 3);
    const filled = Math.round(shareOf(goal) * (each - 2));
    if (filled > 0) fill(pen, marker, left + 1, y + 1, filled, 1);
  });
}

/** The board: steel legs either side of the road, a framed white face with the crew's goals scribbled on, a tray, and a work light on top. */
function bakeBoard(pen, light, board) {
  const { left, top, ground, width, faceBottom } = board;
  // The legs and their feet, set in the road's edge.
  for (const x of [left + 8, left + width - 11]) {
    fill(pen, "#14161c", x - 1, faceBottom, 5, ground - faceBottom + 1);
    fill(pen, "#3a3f4a", x, faceBottom, 3, ground - faceBottom);
    fill(pen, "#5a6170", x, faceBottom, 1, ground - faceBottom);
    fill(pen, "#14161c", x - 3, ground, 9, 2);
  }
  fill(pen, "#3a3f4a", left + 10, faceBottom + 8, width - 20, 1);
  // The face in its frame.
  fill(pen, "#14161c", left - 1, top - 1, width + 2, BOARD_FACE_HEIGHT + 2);
  fill(pen, BOARD_FRAME, left, top, width, BOARD_FACE_HEIGHT);
  const face = { x: left + 2, y: top + 2, width: width - 4, height: BOARD_FACE_HEIGHT - 4 };
  const bakeFace = (layer) => {
    fill(layer, BOARD_SURFACE, face.x, face.y, face.width, face.height);
    // Ghosts of old goals, wiped but not clean.
    for (let at = 0; at < 9; at += 1) fill(layer, "#c3c8cd", face.x + 3 + Math.floor(scatter(at, 122) * (face.width - 20)), face.y + 3 + Math.floor(scatter(at, 123) * (face.height - 6)), 6 + Math.floor(scatter(at, 124) * 12), 1);
    // "GOALS" up top, underlined twice.
    [..."GOALS"].forEach((glyph, at) => letter(layer, glyph, BOARD_INK, face.x + 3 + at * 4, face.y + 2));
    fill(layer, "#c62828", face.x + 2, face.y + 8, 21, 1);
    fill(layer, "#c62828", face.x + 4, face.y + 10, 17, 1);
    const crew = crewInOrder(boardData);
    const linesTop = face.y + 13;
    const perColumn = Math.max(1, Math.floor((face.y + face.height - 2 - linesTop) / BOARD_ROW));
    const columns = crew.length > perColumn ? 2 : 1;
    const columnWidth = Math.floor((face.width - 6) / columns) - (columns > 1 ? 4 : 0);
    crew.slice(0, perColumn * columns).forEach((member, at) => {
      const column = Math.floor(at / perColumn);
      bakeBoardLine(layer, member, face.x + 3 + column * (columnWidth + 6), linesTop + (at % perColumn) * BOARD_ROW, columnWidth);
    });
    // A doodle in the corner: a boxed "!" with an arrow at the goals.
    const doodle = { x: face.x + face.width - 12, y: face.y + 2 };
    fill(layer, "#c62828", doodle.x, doodle.y, 7, 1);
    fill(layer, "#c62828", doodle.x, doodle.y + 8, 7, 1);
    fill(layer, "#c62828", doodle.x, doodle.y, 1, 9);
    fill(layer, "#c62828", doodle.x + 6, doodle.y, 1, 9);
    letter(layer, "!", "#c62828", doodle.x + 2, doodle.y + 2);
    for (let step = 0; step < 6; step += 1) fill(layer, BOARD_INK, doodle.x - 3 - step, doodle.y + 4 + (step >> 1), 1, 1);
  };
  bakeFace(pen);
  // Lit from above at night so the board still reads under the dark.
  if (time !== "day") {
    light.globalAlpha = time === "night" ? 0.7 : 0.5;
    bakeFace(light);
    light.globalAlpha = 1;
  }
  // The marker tray, a couple of markers lying in it.
  fill(pen, "#14161c", left + 6, faceBottom, width - 12, 3);
  fill(pen, BOARD_FRAME, left + 7, faceBottom, width - 14, 2);
  fill(pen, "#c62828", left + Math.floor(width * 0.55), faceBottom - 1, 5, 1);
  fill(pen, "#1f7fd1", left + Math.floor(width * 0.55) + 7, faceBottom - 1, 5, 1);
  // A work light on a bracket, its lamp blinking with the antennas.
  const lampX = left + Math.floor(width / 2);
  fill(pen, "#14161c", lampX, top - 5, 1, 4);
  fill(pen, "#3a3f4a", lampX - 3, top - 6, 7, 2);
  glowing.blinks.push({ x: left + width - 3, y: top - 2 });
}

/** What the board shows, for the bake's key: who's on it and how far each goal is. */
const boardKeyOf = () => crewInOrder(boardData).map((member) => [member.agent, (member.goals ?? []).map((goal) => [goal.kind, shareOf(goal)])]);

function bake(lots) {
  const key = JSON.stringify([layout.width, layout.height, time, hallAt, boardAt, boardKeyOf(), denHouse?.light ?? null, lots.map((lot) => [lot.house.project, lot.house.build, lot.house.light, lot.house.answering != null, lot.house.steps, lot.stage, lot.flag, lot.colour])]);
  if (key === baked && ground !== null) return;
  baked = key;
  ground ??= document.createElement("canvas");
  lights ??= document.createElement("canvas");
  for (const layer of [ground, lights]) {
    layer.width = layout.width;
    layer.height = layout.height;
  }
  const pen = ground.getContext("2d");
  const light = lights.getContext("2d");
  light.clearRect(0, 0, layout.width, layout.height);
  glowing = { neons: [], blinks: [] };
  const tints = streetTintsOf(lots.map((lot) => lot.house.project));
  lots.forEach((lot, at) => (lot.look = { ...lot.look, tint: tints[at] }));
  lifePlan = planLife({ layout, lots: [...lots, hallLot, boardLot, ...(denLot === null ? [] : [denLot])], lamps: lampsOf(), roadXOf: (y) => roadXAt(layout, y) });
  bakeSky(pen);
  bakeGround(pen);
  bakeLampposts(pen);
  // Back first, so whatever stands nearer covers what's behind it.
  const standing = [
    ...lots.map((lot) => ({ footY: lot.ground, draw: () => bakeHouse(pen, light, lot) })),
    { footY: hallLot.ground, draw: () => bakeHall(pen, light, hallLot) },
    { footY: boardLot.ground, draw: () => bakeBoard(pen, light, boardLot) },
    ...(denLot === null ? [] : [{ footY: denLot.ground, draw: () => bakeDen(pen, light, denLot) }]),
    ...plantingsOf([...lots, hallLot, boardLot, ...(denLot === null ? [] : [denLot])]).map((planting) => ({ footY: planting.foot.y, draw: () => bakePlanting(pen, planting) })),
  ];
  for (const thing of standing.sort((one, other) => one.footY - other.footY)) thing.draw();
  bakeLife(pen, lifePlan);
}

// ---- each frame

function drawFigure(pen, figure, feet, ladder) {
  if (scratch.surface === null) {
    scratch.surface = engine.createSurface(SCRATCH.width, SCRATCH.height);
    scratch.canvas = document.createElement("canvas");
    scratch.canvas.width = SCRATCH.width;
    scratch.canvas.height = SCRATCH.height;
  }
  scratch.surface.pixels.fill(0);
  const shiftX = SCRATCH.feetX - Math.round(feet.x);
  const shiftY = SCRATCH.feetY - Math.round(feet.y);
  crew.drawCrewFigure(scratch.surface, {
    ...figure,
    at: { x: SCRATCH.feetX, y: SCRATCH.feetY },
    depthY: 0,
    ladder: ladder === null ? null : { x: ladder.x + shiftX, top: ladder.top + shiftY, bottom: ladder.bottom + shiftY },
  });
  scratch.canvas.getContext("2d").putImageData(new ImageData(scratch.surface.pixels, SCRATCH.width, SCRATCH.height), 0, 0);
  pen.drawImage(scratch.canvas, Math.round(feet.x) - SCRATCH.feetX, Math.round(feet.y) - SCRATCH.feetY);
}

function drawCrew(pen, lots, now, reduced) {
  const tiredness = tirednessAt(new Date());
  for (const lot of lots) {
    const project = lot.house.project;
    const member = crewOf.get(project);
    if (member === undefined || away.has(project)) continue;
    const place = placeOf(member, now);
    const isWalking = place.walked !== null;
    const look = { stripe: lot.colour, bulb: lot.colour, isWornOut: false, tiredness };
    const figure = {
      name: project,
      facing: place.facing,
      stride: isWalking ? stridePartAt(place.walked, agent.AGENT_STRIDE_PART_PIXELS) : null,
      look,
      task: isWalking ? null : member.post.task,
      msIntoTask: reduced ? 0 : Math.round(now - member.since),
    };
    drawFigure(pen, figure, place.at, !isWalking && member.post.onRoof ? member.ladder : null);
    if (lot.house.light === "working" && !isWalking) drawKindIcon(pen, kindOf({ running: true, approvals: [], working: lot.house.working ?? null }), place.at, now, reduced);
  }
}

/** A tiny sign over a working crew member's head: a lens while it reads, a cursor while it types, a filling bar while a command runs (step 76b). */
function drawKindIcon(pen, kind, feet, now, reduced) {
  const x = Math.round(feet.x) - 1;
  const y = Math.round(feet.y) - 28;
  if (kind === "reading") {
    fill(pen, "cyan", x, y, 3, 3);
    fill(pen, "ink", x + 1, y + 1, 1, 1);
  } else if (kind === "typing") {
    if (reduced || Math.floor(now / 400) % 2 === 0) fill(pen, "lime", x, y + 2, 3, 1);
  } else if (kind === "running") {
    fill(pen, "ink", x - 1, y + 1, 5, 3);
    fill(pen, "lamp", x, y + 2, reduced ? 2 : 1 + (Math.floor(now / 300) % 3), 1);
  }
}

/** An agent is at this house: working on it, or waiting on the owner mid-step. */
function isTended(house) {
  return house.light === "working" || house.light === "needs-you" || house.answering != null;
}

function drawSmoke(pen, lot, now, reduced) {
  if (!(lot.house.light === "working" || lot.house.answering != null) || lot.stage === "tent") return;
  const from = lot.chimney;
  const puffs = reduced ? [0.3] : [0, 1 / 3, 2 / 3].map((offset) => (now / 2400 + offset) % 1);
  for (const age of puffs) {
    const size = age < 0.25 ? 3 : age < 0.6 ? 4 : 5;
    const x = Math.round(from.x - 1 + age * 8 + Math.sin(age * 9) * 1.5);
    const y = Math.round(from.y - age * 18) - size;
    pen.globalAlpha = 0.9 * (1 - age * age);
    fill(pen, "cream", x, y, size, size - 1);
    fill(pen, "mist", x + 1, y + size - 1, size - 1, 1);
  }
  pen.globalAlpha = 1;
}

/** The first quiet house with a roof gets the cat, asleep on its ridge. */
function drawCat(pen, lots, now, reduced) {
  const lot = lots.find((each) => (each.house.light === "idle" || each.house.light === "dark") && (each.stage === "house" || each.stage === "manor"));
  if (lot === undefined) return;
  const x = lot.left + 12;
  const y = lot.top + houses.ROWS_ABOVE_ROOF - 4;
  const flick = !reduced && now % 4200 < 300;
  pen.drawImage(catCanvas(flick), x, y);
  if (reduced) return;
  const rise = (now / 1600) % 1;
  pen.globalAlpha = 1 - rise;
  const zx = x + 2 + Math.round(rise * 3);
  const zy = y - 3 - Math.round(rise * 8);
  fill(pen, "cream", zx, zy, 3, 1);
  fill(pen, "cream", zx + 1, zy + 1, 1, 1);
  fill(pen, "cream", zx, zy + 2, 3, 1);
  pen.globalAlpha = 1;
}

/** The street's one bad lamp buzzes off and on (step 76f). */
function isLampOut(now) {
  const spell = now % 7000;
  return spell < 900 ? Math.floor(spell / 110) % 2 === 0 || scatter(Math.floor(now / 55), 59) < 0.3 : scatter(Math.floor(now / 90), 58) < 0.04;
}

function drawLamps(pen, lit, now, reduced) {
  if (!lit) return;
  const post = pictureOf(plaza.lampPost);
  const lamps = lampsOf();
  for (const [at, lamp] of lamps.entries()) {
    if (at === lamps.length - 1 && !reduced && isLampOut(now)) continue;
    const glass = { x: lamp.left + plaza.LAMP_GLASS.x, y: lamp.top + plaza.LAMP_GLASS.y };
    for (const [reach, colour, alpha] of LAMP_GLOW) {
      pen.globalAlpha = alpha;
      for (let y = -reach; y <= reach; y += 1) {
        const across = Math.round(Math.sqrt(reach * reach - y * y));
        fill(pen, colour, glass.x - across, glass.y + y, across * 2 + 1, 1);
      }
    }
    pen.globalAlpha = 1;
    pen.drawImage(post, 0, 0, post.width, LAMP_HEAD_ROWS, lamp.left, lamp.top, post.width, LAMP_HEAD_ROWS);
  }
}

function drawDoorOpening(pen, lot, progress) {
  const x = lot.left + lot.shift + DOOR.x;
  const y = lot.top + DOOR.y;
  fill(pen, "ink", x + 1, y + 1, DOOR.width - 2, DOOR.height - 1);
  pen.globalAlpha = progress;
  fill(pen, "lamp", x + 2, y + 3, DOOR.width - 4, DOOR.height - 3);
  pen.globalAlpha = 1;
  const panel = Math.max(1, Math.round((DOOR.width - 2) * (1 - progress)));
  fill(pen, "wood", x + 1, y + 1, panel, DOOR.height - 1);
  fill(pen, "bark", x + panel, y + 1, 1, DOOR.height - 1);
}

function draw(now) {
  const reduced = isReduced();
  const pen = canvas.getContext("2d");
  const zoom = scale * pixelRatio;
  const scrolled = Math.round(list.scrollTop * pixelRatio);
  pen.setTransform(1, 0, 0, 1, 0, 0);
  pen.clearRect(0, 0, canvas.width, canvas.height);
  pen.imageSmoothingEnabled = false;
  pen.setTransform(zoom, 0, 0, zoom, 0, -scrolled);
  pen.drawImage(ground, 0, 0);
  const top = list.scrollTop / scale;
  const life = lifeAt({ time, ms: now, width: layout.width, height: layout.height, reduced });
  drawSmog(pen, life.clouds, layout.width, layout.height, time);
  const lots = shown;
  for (const lot of lots) drawSmoke(pen, lot, now, reduced);
  drawCat(pen, lots, now, reduced);
  const said = drawLife(pen, lifePlan, now, reduced);
  said.boardEmber = drawBoardCrew(pen, { left: boardLot.left, width: boardLot.width, ground: boardLot.ground, writeY: boardLot.faceBottom - 9 }, now, reduced);
  drawCrew(pen, lots, now, reduced);
  if (denLot !== null) drawDen(pen, denLot, now, reduced);
  if (opening !== null) {
    const lot = lots.find((each) => each.house.project === opening.project);
    if (lot !== undefined && lot.stage !== "tent") drawDoorOpening(pen, lot, Math.min(1, (now - opening.since) / OPEN_MS));
  }
  const tint = NIGHT_TINT[time];
  if (tint !== null) {
    pen.globalAlpha = tint[1];
    fill(pen, tint[0], 0, Math.max(SKY_HEIGHT, Math.floor(top)), layout.width, viewHeight + 1);
    pen.globalAlpha = 1;
  }
  pen.drawImage(lights, 0, 0);
  drawLamps(pen, life.lampsLit, now, reduced);
  drawLifeGlow(pen, lifePlan, glowing, said, now, reduced, time);
  frames += 1;
}

// ---- the loop: about 30 frames a second, none while hidden, none once still

const canRun = () => !document.hidden && layout !== null && wrap.offsetParent !== null;

function tick(now) {
  frameId = 0;
  if (!canRun()) return;
  const moving = streetMoves({ reduced: isReduced(), offline: isOffline(), opening: opening !== null });
  if (dirty || (moving && now - lastFrameAt >= FRAME_MS - 1)) {
    draw(now);
    lastFrameAt = now;
    dirty = false;
  }
  if (moving) wake();
}

function wake() {
  if (frameId === 0 && canRun()) frameId = requestAnimationFrame(tick);
}

function redraw() {
  dirty = true;
  wake();
}

// ---- sizing: a whole scale, square pixels

function fit() {
  const width = wrap.clientWidth;
  const height = wrap.clientHeight;
  if (width === 0 || height === 0) return false;
  pixelRatio = Math.max(1, Math.round(devicePixelRatio || 1));
  const homes = shown.length + (hasSaleLot ? 1 : 0);
  // The board needs a whole row, and how many lots a row holds hangs on the scale the count picks: settle it in a couple of goes.
  let boardLots = 2;
  let worldWidth = 0;
  for (let tries = 0; tries < 3; tries += 1) {
    const count = homes + heartExtra + 1 + denCount() + boardLots;
    fitted = streetFitOf({ count, cssWidth: width, cssHeight: height, pixelRatio, signHeightOf });
    scale = fitted.scale;
    worldWidth = Math.floor(width / scale);
    layout = streetLayout(count, worldWidth, fitted.rowHeight);
    const perRow = layout.lots.filter((lot) => lot.row === 0).length || 1;
    // The hall and the money crew's hideout stand right by the heart: the hub's middle, together, with the board on the row just above them.
    hallAt = heartExtra === 1 ? 2 : hallIndexOf(shown.length);
    if (hallAt % perRow === 0) {
      boardAt = hallAt;
      hallAt += perRow;
    } else {
      boardAt = Math.ceil((hallAt + 1 + denCount()) / perRow) * perRow;
    }
    const held = new Set([hallAt, ...(denHouse === null ? [] : [hallAt + 1]), ...Array.from({ length: perRow }, (_, at) => boardAt + at), ...(heartExtra === 1 ? [0, 1] : [])]);
    freeLots = [];
    for (let lot = 0; freeLots.length < homes; lot += 1) if (!held.has(lot)) freeLots.push(lot);
    const needed = Math.max(...held, freeLots.at(-1) ?? 0) + 1 - (homes + heartExtra + 1 + denCount());
    if (needed === boardLots) break;
    boardLots = needed;
  }
  offsetX = Math.floor((width - worldWidth * scale) / 2);
  viewHeight = Math.ceil(height / scale);
  // A short street still fills the screen with grass and road.
  layout.height = Math.max(layout.height, viewHeight);
  hallLot = hallLotOf();
  boardLot = boardLotOf();
  denLot = denHouse === null ? null : denLotOf();
  canvas.width = Math.round(worldWidth * scale * pixelRatio);
  canvas.height = Math.round(viewHeight * scale * pixelRatio);
  canvas.style.width = `${worldWidth * scale}px`;
  canvas.style.height = `${viewHeight * scale}px`;
  canvas.style.left = `${offsetX}px`;
  return true;
}

/** A sign's CSS height around its name: its padding, the crew line and the drop shadow. */
const SIGN_CHROME = 28;
/** The sign's padding either side, as phone.css sets it. */
const SIGN_SIDES = 16;
const CAP_ROWS = 7;

/** How tall the street's tallest sign stands at `signScale` on houses drawn at `scale`; Infinity when a name won't fit on one line at 2x. */
function signHeightOf(signScale, houseScale) {
  const longest = shown.reduce((name, lot) => ([...lot.house.project].length > [...name].length ? lot.house.project : name), "");
  const room = (HOUSE_WIDTH + 8) * houseScale - SIGN_SIDES;
  if (signScale > 1 && lineWidthOf(engine, [...longest].length) * signScale > room) return Infinity;
  const { lines } = fitPixelText(engine, longest.toUpperCase(), room, [signScale]);
  return SIGN_CHROME + ((lines.length - 1) * engine.LINE_HEIGHT + CAP_ROWS) * signScale;
}
/** Village rows under the ground that a one-line sign and its crew line take. */
const FIRST_SIGN_ROWS = 24;

/** The middle of the top of what's actually built on the lot (the tent's peak, the chimney, or a flag), where its "!" floats. */
function markOf(lot) {
  if (lot.stage === "tent") return { x: lot.body.left + 16.5, y: lot.ground - TENT_HEIGHT - 1 };
  // Sitting on the roof's ridge; a manor's flag keeps the middle, so there it sits on the roof's far half.
  const ridge = lot.top + houses.ROWS_ABOVE_ROOF + 2;
  if (lot.stage === "cottage") return { x: lot.body.left + COTTAGE_WIDTH / 2, y: ridge };
  return { x: lot.left + (lot.flag ? (lot.outward < 0 ? 14 : HOUSE_WIDTH - 14) : HOUSE_WIDTH / 2), y: ridge };
}

function placeOnLot(button, left, top) {
  const x = left - 4;
  const y = top + 4;
  const ground = top + GROUND_Y;
  button.style.left = `${offsetX + x * scale}px`;
  button.style.top = `${y * scale}px`;
  button.style.width = `${(HOUSE_WIDTH + 8) * scale}px`;
  button.style.height = `${(ground + 2 + fitted.signRows - y) * scale}px`;
  // The sign hangs from the foundation and grows down, so a long name never climbs over the door.
  button.style.setProperty("--sign-top", `${(ground + 2 - y) * scale}px`);
}

function placeButtons() {
  for (const lot of shown) {
    const button = lot.button;
    const x = lot.left - 4;
    const y = lot.top + 4;
    placeOnLot(button, lot.left, lot.top);
    const mark = markOf(lot);
    button.style.setProperty("--badge-x", `${Math.round((mark.x - x) * scale)}px`);
    button.style.setProperty("--badge-y", `${Math.round((mark.y - y) * scale)}px`);
  }
  const hallButton = hallItem.firstChild;
  hallButton.hidden = false;
  hallButton.style.left = `${offsetX + (hallLot.left - 2) * scale}px`;
  hallButton.style.top = `${(hallLot.top - 2) * scale}px`;
  hallButton.style.width = `${(HALL_WIDTH + 4) * scale}px`;
  hallButton.style.height = `${(hallLot.ground - hallLot.top + 5) * scale}px`;
  const boardButton = boardItem.firstChild;
  boardButton.hidden = false;
  boardButton.style.left = `${offsetX + (boardLot.left - 2) * scale}px`;
  boardButton.style.top = `${(boardLot.top - 6) * scale}px`;
  boardButton.style.width = `${(boardLot.width + 4) * scale}px`;
  boardButton.style.height = `${(boardLot.ground - boardLot.top + 9) * scale}px`;
  const denButton = denItem.firstChild;
  denButton.hidden = denLot === null;
  if (denLot !== null) {
    denButton.style.left = `${offsetX + (denLot.left - 2) * scale}px`;
    denButton.style.top = `${(denLot.top - 8) * scale}px`;
    denButton.style.width = `${(DEN_WIDTH + 4) * scale}px`;
    denButton.style.height = `${(denLot.ground - denLot.top + 13) * scale}px`;
    denButton.style.setProperty("--badge-x", `${Math.round((DEN_WIDTH / 2 + 2) * scale)}px`);
    denButton.style.setProperty("--badge-y", `${Math.round(8 * scale)}px`);
  }
  if (hasSaleLot) {
    const place = layout.lots[freeLots[shown.length]];
    placeOnLot(saleItem.firstChild, place.x, place.y + HOUSE_TOP);
  }
  // A street that fits adds no scroll room, so home stays still under the thumb.
  list.style.setProperty("--street-height", fitted.fits ? "0px" : `${layout.height * scale}px`);
  keepFirstRowWhole();
}

let wholeFor = "";

/**
 * On a short screen (sideways) the sky would push the first row's signs out of
 * sight, so the street opens scrolled just far enough to show them whole.
 * Once a size: after that, the owner's own scrolling stands.
 */
function keepFirstRowWhole() {
  const first = shown[0];
  const size = `${wrap.clientWidth}x${wrap.clientHeight}`;
  if (first === undefined || first.ground === undefined || size === wholeFor) return;
  wholeFor = size;
  const least = Math.ceil((first.ground + FIRST_SIGN_ROWS) * scale - wrap.clientHeight);
  if (least > 0 && list.scrollTop < least) list.scrollTop = least;
}

function relayout() {
  const houseList = shown.map((lot) => lot.house);
  if (!fit()) return;
  shown = houseList.map((house, at) => ({ ...lotOf(house, spotOf(at)), button: shown[at].button }));
  settleCrew(shown, clockMs());
  for (const member of crewOf.values()) member.walk = null;
  bake(shown);
  placeButtons();
  redraw();
}

// ---- tapping a house: its door swings open and the view zooms in

function openHouse(project) {
  if (opening !== null) return;
  const lot = shown.find((each) => each.house.project === project);
  // The heart is the hub's own workshop (step 141): its tap shows what's broken in the hub, not a project chat.
  if (lot?.house.build === "heart") {
    openWorkshop();
    return;
  }
  if (isReduced() || lot === undefined) {
    hooks.onOpen(project);
    return;
  }
  opening = { project, since: clockMs() };
  const doorX = offsetX + (lot.left + lot.shift + DOOR.x + DOOR.width / 2) * scale;
  const doorY = (lot.top + DOOR.y + DOOR.height / 2) * scale - list.scrollTop;
  wrap.style.transformOrigin = `${doorX}px ${doorY}px`;
  wrap.dataset.opening = "yes";
  wrap.style.transform = `scale(${OPEN_ZOOM})`;
  wake();
  setTimeout(() => {
    opening = null;
    delete wrap.dataset.opening;
    wrap.style.transform = "";
    hooks.onOpen(project);
  }, OPEN_MS);
}

// ---- tapping the hall opens it on that one tap. It used to wait 1.6s for the
// crew to walk over first, and that wait read as a tap that did nothing.

function enterHall() {
  hooks.onHall?.();
}

function denButtonItem() {
  const item = document.createElement("li");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "hall-house den-house";
  button.hidden = true;
  button.setAttribute("aria-label", "Money crew hideout");
  const badge = document.createElement("span");
  badge.className = "badge";
  badge.setAttribute("aria-hidden", "true");
  button.append(badge);
  onTap(button, () => hooks.onOpen(DEN_PROJECT));
  item.append(button);
  return item;
}

function dressDen(house) {
  const button = denItem.firstChild;
  if (house === null) return;
  button.dataset.light = house.light;
  button.setAttribute("aria-label", `Money crew hideout. ${hooks.labelOf(house)}`);
  button.querySelector(".badge").textContent = house.light === "needs-you" ? "!" : "";
}

function boardButtonItem() {
  const item = document.createElement("li");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "hall-house board-house";
  button.hidden = true;
  button.setAttribute("aria-label", "Whiteboard: the crew's goals");
  onTap(button, openWhiteboard);
  item.append(button);
  return item;
}

function hallButtonItem() {
  const item = document.createElement("li");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "hall-house";
  button.hidden = true;
  button.setAttribute("aria-label", "Community hall");
  onTap(button, enterHall);
  item.append(button);
  return item;
}

// ---- the page's side

const LONG_PRESS_MS = 600;
/** How far a finger may drift (CSS px) and still be pressing, not scrolling. */
const PRESS_SLACK_PX = 10;

/** The press being held on a house, if any: one at a time, so the street's scroll can cancel it. */
let press = null;

function cancelPress() {
  if (press !== null) clearTimeout(press.timer);
  press = null;
}

// iPhone Safari drops the click when the street shifts under a finger (it is still settling right after Back),
// so a finger tap acts when the finger lifts. The click that may follow is swallowed wherever it lands: by then
// a sheet may have opened under the finger, and that click would read as a tap outside it and close it.
const TAP_CLICK_GAP_MS = 700;
function swallowEchoClick() {
  const swallow = (event) => {
    // detail 0 is a keyboard press, never the echo of a finger tap.
    if (event.detail === 0) return;
    event.stopPropagation();
    event.preventDefault();
    done();
  };
  const timer = setTimeout(() => done(), TAP_CLICK_GAP_MS);
  function done() {
    clearTimeout(timer);
    window.removeEventListener("click", swallow, true);
  }
  window.addEventListener("click", swallow, true);
}
function onTap(button, act) {
  let down = null;
  button.addEventListener("pointerdown", (event) => {
    down = event.pointerType === "mouse" ? null : { id: event.pointerId, x: event.clientX, y: event.clientY, at: performance.now() };
  });
  button.addEventListener("pointercancel", () => {
    down = null;
  });
  button.addEventListener("pointerup", (event) => {
    const was = down;
    down = null;
    if (was === null || event.pointerId !== was.id) return;
    if (Math.hypot(event.clientX - was.x, event.clientY - was.y) > PRESS_SLACK_PX || performance.now() - was.at >= LONG_PRESS_MS) return;
    swallowEchoClick();
    act();
  });
  button.addEventListener("click", () => act());
}

/** A press held on a house asks to move it out; the tap that ends it opens nothing. */
function listenForLongPress(button) {
  let held = false;
  button.addEventListener("pointerdown", (event) => {
    cancelPress();
    held = false;
    const timer = setTimeout(() => {
      press = null;
      held = true;
      hooks.onMoveOut?.(button.dataset.project);
    }, LONG_PRESS_MS);
    press = { timer, x: event.clientX, y: event.clientY };
  });
  button.addEventListener("pointermove", (event) => {
    if (press !== null && Math.hypot(event.clientX - press.x, event.clientY - press.y) > PRESS_SLACK_PX) cancelPress();
  });
  for (const name of ["pointerup", "pointercancel", "pointerleave"]) button.addEventListener(name, cancelPress);
  // iOS shows its own callout on a long press; the move-out ask takes its place.
  button.addEventListener("contextmenu", (event) => event.preventDefault());
  button.addEventListener("click", (event) => {
    if (!held) return;
    held = false;
    event.stopImmediatePropagation();
  });
}

/** A one- or two-word status for a tiny house's sign ("writing the tests" -> "testing"); the full words stay in the title and the button's label. */
const BRIEF_WORDS = [[/needs? you/i, "needs you"], [/test/i, "testing"], [/build|mak/i, "building"], [/review/i, "reviewing"], [/read|look/i, "reading"], [/fix|bug/i, "fixing"], [/writ|typ/i, "writing"], [/run/i, "running"], [/idle|resting|asleep/i, "idle"], [/done/i, "done"]];
function briefOf(doing) {
  const hit = BRIEF_WORDS.find(([pattern]) => pattern.test(doing));
  if (hit) return hit[1];
  return doing.split(" ").slice(0, 2).join(" ");
}

function houseButton() {
  const item = document.createElement("li");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "house";
  const badge = document.createElement("span");
  badge.className = "badge";
  badge.setAttribute("aria-hidden", "true");
  const sign = document.createElement("span");
  sign.className = "sign";
  const name = document.createElement("span");
  name.className = "name";
  const words = document.createElement("span");
  words.className = "crew";
  sign.append(name, words);
  button.append(badge, sign);
  listenForLongPress(button);
  onTap(button, () => openHouse(button.dataset.project));
  item.append(button);
  return item;
}

function saleLotItem() {
  const item = document.createElement("li");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "for-sale";
  button.setAttribute("aria-label", "For sale: move a project in");
  const plus = document.createElement("span");
  plus.className = "plus";
  plus.setAttribute("aria-hidden", "true");
  plus.textContent = "+";
  const sign = document.createElement("span");
  sign.className = "sign";
  const name = document.createElement("span");
  name.className = "name";
  sign.append(name);
  button.append(plus, sign);
  onTap(button, () => hooks.onForSale?.());
  item.append(button);
  showPixelText(name, "FOR SALE", { scales: signScalesAt, upper: true, align: "center", watch: button, roomOf: (around) => around.clientWidth - sidePaddingOf(sign) });
  return item;
}

/** Twice over when every house's name fits its sign on one line, else once (a too-long name wraps). */
function signScalesAt(room) {
  const longest = Math.max(0, ...shown.map((lot) => [...lot.house.project].length));
  const allowed = SIGN_SCALES.filter((size) => size <= fitted.signScale);
  return [allowed.find((size) => lineWidthOf(engine, longest) * size <= room) ?? allowed.at(-1)];
}

function sidePaddingOf(element) {
  const style = getComputedStyle(element);
  return parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
}

function dressButton(button, house) {
  button.dataset.light = house.light;
  button.dataset.project = house.project;
  button.dataset.build = house.build ?? "";
  button.setAttribute("aria-label", house.build === "heart" ? "Workshop: what's broken in the hub" : hooks.labelOf(house));
  button.querySelector(".badge").textContent = house.light === "needs-you" ? "!" : "";
  const sign = button.querySelector(".sign");
  showPixelText(sign.querySelector(".name"), house.project, { scales: signScalesAt, upper: true, align: "center", watch: button, roomOf: (around) => around.clientWidth - sidePaddingOf(sign) });
  const words = button.querySelector(".crew");
  const said = hooks.crewWordsOf(house);
  const who = house.answering ?? house.lastAgent;
  if (said === null) words.replaceChildren();
  else {
    const dot = document.createElement("span");
    dot.className = "dot";
    if (who !== null) dot.style.setProperty("--agent-colour", palette[colourNameOf(who)]);
    // "Hexx · on it": the name in its own span, so a small house can drop it and keep what they're doing.
    const [name, doing] = said.includes(" · ") ? said.split(" · ") : [null, said];
    const named = document.createElement("span");
    named.className = "who";
    named.textContent = `${name} · `;
    const what = document.createElement("span");
    what.className = "doing";
    what.textContent = doing;
    const brief = document.createElement("span");
    brief.className = "brief";
    brief.textContent = briefOf(doing);
    what.prepend(brief);
    words.title = said;
    words.replaceChildren(...(name === null ? [dot, what] : [dot, named, what]));
  }
}

/**
 * Puts the street on the page: `wrap` holds the canvas and the list of house
 * buttons. `onOpen(project)` opens a house's chat; `labelOf(house)` and
 * `crewWordsOf(house)` are the words the buttons say. `onHall()` opens the
 * community hall once the walk-in is over.
 */
export function startStreet(parts) {
  ({ wrap, list, canvas } = parts);
  hooks = parts;
  hallItem = hallButtonItem();
  list.prepend(hallItem);
  denItem = denButtonItem();
  hallItem.after(denItem);
  boardItem = boardButtonItem();
  denItem.after(boardItem);
  onBoard((fresh) => {
    boardData = fresh;
    if (layout !== null && shown.length > 0) {
      bake(shown);
      redraw();
    }
  });
  list.addEventListener("scroll", redraw, { passive: true });
  list.addEventListener("scroll", cancelPress, { passive: true });
  new ResizeObserver(relayout).observe(wrap);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) redraw();
  });
  motion.addEventListener("change", () => {
    for (const member of crewOf.values()) member.walk = null;
    redraw();
  });
}

/**
 * Shows the houses top to bottom in the street file's order, then the
 * for-sale lot when `forSale`. Cheap to call on every poll: it redraws only what changed.
 */
export function showStreet(everyHouse, { forSale = false } = {}) {
  const onStreet = everyHouse.filter((house) => house.project !== DEN_PROJECT);
  const sorted = [...onStreet.filter((house) => house.build === "heart").slice(0, 1), ...onStreet.filter((house, at) => house.build !== "heart" || onStreet.findIndex((other) => other.build === "heart") !== at)];
  heartExtra = sorted[0]?.build === "heart" ? 1 : 0;
  denHouse = everyHouse.find((house) => house.project === DEN_PROJECT) ?? null;
  dressDen(denHouse);
  const now = new Date();
  const nextTime = timeOfDay(now);
  const key = JSON.stringify([everyHouse, forSale]);
  if (key === shownKey && nextTime === time && layout !== null) {
    wake();
    return;
  }
  time = nextTime;
  const items = [...list.children].filter((item) => item !== saleItem && item !== hallItem && item !== denItem && item !== boardItem);
  while (items.length < sorted.length) {
    const item = houseButton();
    list.append(item);
    items.push(item);
  }
  for (const item of items.splice(sorted.length)) item.remove();
  saleItem ??= saleLotItem();
  hasSaleLot = forSale;
  if (forSale) list.append(saleItem);
  else saleItem.remove();
  shownKey = key;
  shown = sorted.map((house, at) => ({ house, button: items[at].firstChild }));
  shown.forEach((lot) => dressButton(lot.button, lot.house));
  if (!fit()) {
    layout = null;
    return;
  }
  shown = sorted.map((house, at) => ({ ...lotOf(house, spotOf(at)), button: items[at].firstChild }));
  settleCrew(shown, clockMs());
  bake(shown);
  placeButtons();
  redraw();
}

/** Wakes the street after its screen comes back; it sleeps by itself while hidden. */
export function wakeStreet() {
  if (layout === null && shown.length > 0) showStreet([...shown.map((lot) => lot.house), ...(denHouse === null ? [] : [denHouse])], { forSale: hasSaleLot });
  else redraw();
}

// ---- hooks for the knock (part K, phone/knock.js): the crew member who walks out to the glass

/**
 * Where a house's crew member stands right now, in the page's CSS pixels
 * (their feet), with their colour; null when the house has no crew out.
 */
export function crewSpotOf(project) {
  const member = crewOf.get(project);
  if (member === undefined || layout === null) return null;
  const { at } = placeOf(member, clockMs());
  const box = canvas.getBoundingClientRect();
  const lot = shown.find((each) => each.house.project === project);
  return { x: box.left + at.x * scale, y: box.top + at.y * scale - list.scrollTop, colour: lot === undefined ? "cloud" : lot.colour };
}

/** Takes a house's crew member off the street while they're away at the glass (true), or puts them back (false). */
export function setAway(project, isAway) {
  if (isAway) away.add(project);
  else away.delete(project);
  redraw();
}

/** How many frames the street has drawn: lets a test see it sleep. */
export const framesDrawn = () => frames;
