// Inside the house (step 61k, alive since 76b): a strip at the top of the chat
// showing the crew member whose turn it is, in a grimy cyber den. The robot acts
// out what the crew-activity feed says it is doing: a glowing datapad while it
// reads, hammering the keyboard while it types, cranking a lever while a command
// runs, waving a flashing "!" while it waits on you, and a dance when a turn ends.
// Left alone it goes down a burnt-out spiral the longer the house sits idle:
// smokes, drinks, yells at itself in the mirror, then slumps. Real work snaps it
// out. Each house has its own den (a cyber den, a rooftop, a basement, a noodle
// bar or a garage), neon word, accent and robot temper, picked from its name. The crew are the village's own sprites, the ones on the street's roofs.
// One canvas; it animates only while shown, the page is visible and motion is
// allowed, and otherwise draws a still pose once per change.

import { crew, engine, plaza } from "/village/index.js";
import { nameHashOf, personalityOf } from "/phone/crew-activity.js";
import { tirednessAt } from "/phone/street-look.js";

const palette = engine.palette;
const FRAME_MS = 1000 / 15;
/** Village rows the strip wants: the crew member, a floor under them and a little headroom. Its CSS height sets the pixel size, 3x on a phone. */
const SCENE_ROWS = 32;
const DONE_MS = 4000;
const SCRATCH = { width: 40, height: 40, feetX: 12, feetY: 34 };
/** The agent sprite's feet row inside its 20x24 box, as the village draws it. */
const FEET_ROW = 23;

// The den's colours, shared with the soundtrack and HUD builders' look.
const BLACK = "#05070a";
const GREEN = "#39ff88";
const MAGENTA = "#ff2bd6";
const CYAN = "#2de2e6";
const AMBER = "#ffb020";
const WALL_SEAM = "#0b1016";
const GRIME = "#020304";
const METAL = "#1c232c";
const METAL_LIT = "#2e3946";
const SCREEN = "#021a0c";
const CODE_DIM = "#1f7a4a";
const CODE_BRIGHT = "#b8ffd8";
const SKY = "#070b18";
const CITY = "#1a2740";
const CRACK = "#9fb3c8";
const GLASS = "#1a2a3a";
const BOTTLE = "#1f6b3a";
const SMOKE = "#6b7385";
const RAIN_CLOUD = "#39424f";
const NEON = [GREEN, MAGENTA, CYAN, AMBER];

/**
 * Each robot's own way down when its house sits idle: when each step starts
 * (ms after going idle) and the bits it rotates through on each, one per
 * stretch, so it never loops the same thing. Never is a step it skips.
 */
const NEVER = Infinity;
const SPIRALS = {
  smoker: { at: { drink: 90_000, mirror: 160_000, slump: 220_000 }, bits: { smoke: ["smoke", "window", "smoke", "phone", "smoke"], drink: ["smoke", "drink", "smoke", "pace"], mirror: ["smoke", "mirror", "smoke", "drink"], slump: ["slump", "smoke", "window", "smoke"] } },
  drinker: { at: { drink: 20_000, mirror: 120_000, slump: 180_000 }, bits: { smoke: ["drink", "smoke"], drink: ["drink", "stagger", "drink", "drink", "phone"], mirror: ["drink", "mirror", "stagger"], slump: ["facedown", "slump", "drink", "facedown"] } },
  yeller: { at: { drink: 60_000, mirror: 75_000, slump: 200_000 }, bits: { smoke: ["smoke", "mirror", "phone"], drink: ["drink", "mirror", "stagger"], mirror: ["mirror", "mirror", "drink", "mirror", "pace"], slump: ["slump", "mirror", "facedown"] } },
  sleeper: { at: { drink: NEVER, mirror: NEVER, slump: 40_000 }, bits: { smoke: ["window", "smoke", "window", "facedown"], drink: [], mirror: [], slump: ["facedown", "window", "slump", "facedown", "phone"] } },
  pacer: { at: { drink: 70_000, mirror: 140_000, slump: 200_000 }, bits: { smoke: ["pace", "smoke", "pace", "phone"], drink: ["pace", "drink", "stagger", "pace"], mirror: ["pace", "mirror", "pace"], slump: ["slump", "pace", "window"] } },
};
const BIT_MS = 9000;
const BOTTLES_AT_MOST = 9;
const EFFECT_MS = { commit: 1600, push: 2000, "test-fail": 1400, "test-pass": 900, heard: 700, replied: 900 };

// 3x5 letters, a row of three bits each.
const GLYPHS = {
  O: "111101101101111", N: "110101101101101", L: "100100100100111", I: "111010010010111", E: "111100110100111",
  P: "111101111100100", U: "101101101101111", R: "110101110101101", A: "010101111101101", D: "110101101101110",
  B: "110101110101110", Y: "101101010010010", T: "111010010010010", S: "111100111001111", V: "101101101101010", X: "101101010101101",
  2: "111001111100111", 4: "101101111001001", 7: "111001010010010", "/": "001001010100100", 1: "010110010010111", 0: "111101101101111", ":": "000010000010000",
  " ": "000000000000000", "#": "101111101111101", "@": "011101111100011", "!": "010010010000010", "%": "101001010100101",
};
const UNREAD_WORDS = "1 UNREAD: NOBODY   ";
const CURSE_WORDS = "#@!%";
/** The crack across the window, from its top left. */
const CRACK_PIXELS = [[3, 0], [3, 1], [4, 2], [5, 3], [5, 4], [6, 5], [7, 5], [8, 6], [4, 4], [3, 5], [2, 6], [9, 7], [10, 7]];
const MIRROR_CRACK = [[5, 1], [4, 2], [4, 3], [3, 4], [5, 4], [6, 5], [2, 5]];
const CONFETTI = 16;
/** The cigarette from the app icon (scripts/hub/make-phone-icons.ts): [x, y, colour] in the agent's box, front view. */
const CIGARETTE = [
  [11, 8, "sunset"], [12, 8, "sunset"],
  [13, 8, "cream"], [14, 8, "cream"], [15, 8, "cream"], [16, 8, "cream"],
  [17, 8, "ember"], [17, 7, "lamp"],
  [14, 7, "ink"], [15, 7, "ink"], [16, 7, "ink"], [14, 9, "ink"], [15, 9, "ink"], [16, 9, "ink"], [17, 9, "ink"], [18, 8, "ink"],
];
const SMOKE_CURL = [[18, 6], [18, 5], [17, 4], [17, 3], [18, 2], [19, 1], [19, 0], [18, -1], [17, -2], [17, -3], [18, -4]];

let box = null;
let canvas = null;
let tag = null;
let pixelRatio = 1;
let cssScale = 3;
let width = 0;
let rows = 0;
let state = "idle";
let kind = "idle";
let colour = "cloud";
let tiredness = "fresh";
let doneUntil = 0;
let doneTimer = 0;
let frameId = 0;
let lastFrameAt = -Infinity;
let bottles = 0;
let lastDrinkBit = -1;
/** The open house's own den, robot and sign, and its accent for the sign, the CRT's glow and the eyes. */
let house = null;
let listening = false;
let own = personalityOf("");
let accent = MAGENTA;
const since = { at: 0 };
const effect = { name: null, at: -Infinity };
const scratch = { surface: null, canvas: null, image: null };
const look = { stripe: "cloud", bulb: "cloud", isWornOut: false, tiredness: "fresh" };
const figure = { name: "workshop", facing: "down", look, task: null, msIntoTask: 0, at: { x: SCRATCH.feetX, y: SCRATCH.feetY }, depthY: 0, ladder: null, stride: null };
const feet = { x: 0, y: 0 };
const desk = { left: 0, top: 0, width: 0, screen: { x: 0, y: 0, width: 15, height: 9 }, mirror: { x: 0, y: 0, width: 8, height: 11 } };
const motion = matchMedia("(prefers-reduced-motion: reduce)");

const fill = (pen, name, x, y, across, down) => {
  pen.fillStyle = palette[name];
  pen.fillRect(x, y, across, down);
};

const paint = (pen, hex, x, y, across, down) => {
  pen.fillStyle = hex;
  pen.fillRect(x, y, across, down);
};

/** A cheap, steady scramble of a whole number, so flickers look random but draw the same each time. */
function hash(n) {
  let mixed = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  mixed = Math.imul(mixed ^ (mixed >>> 16), 0x45d9f3b);
  return (mixed ^ (mixed >>> 16)) >>> 0;
}

function colourNameOf(who) {
  return plaza.plazaLayout.cottages.find((cottage) => cottage.name === who?.agent)?.colour ?? "cloud";
}

const isDone = (now) => now < doneUntil;
/** The strip's tag for the page: the house's state, or the few seconds of "done" after a turn. */
const poseOf = (now) => (isDone(now) && state === "idle" ? "done" : state);
/** What the robot acts out: the activity feed's kind, with "done" owned by the cheer's own timer. */
function actOf(now) {
  if (isDone(now) && state === "idle") return "done";
  const act = kind === "done" ? "idle" : kind;
  // Owner typing to an idle crew member: it snaps out of whatever it was doing and listens.
  return act === "idle" && listening ? "listening" : act;
}

/** Where the idle spiral is: its step and the bit it is on now. */
function idleBitOf(ms) {
  const { at, bits: all } = SPIRALS[own.persona];
  const step = ms >= at.slump ? "slump" : ms >= at.mirror ? "mirror" : ms >= at.drink ? "drink" : "smoke";
  const bits = all[step];
  const index = Math.floor(ms / BIT_MS);
  return { step, bit: bits[index % bits.length], index, msIntoBit: ms % BIT_MS };
}

function drawText(pen, words, x, y, hex, clip = null) {
  pen.fillStyle = hex;
  for (let at = 0; at < words.length; at += 1) {
    const left = x + at * 4;
    if (clip !== null && (left + 3 <= clip.from || left >= clip.to)) continue;
    const glyph = GLYPHS[words[at]] ?? GLYPHS[" "];
    for (let bit = 0; bit < 15; bit += 1) {
      if (glyph[bit] !== "1") continue;
      const px = left + (bit % 3);
      if (clip !== null && (px < clip.from || px >= clip.to)) continue;
      pen.fillRect(px, y + Math.floor(bit / 3), 1, 1);
    }
  }
}

// ---- the room

function layout() {
  const floor = rows - 5;
  feet.x = Math.max(20, Math.round(width * 0.36));
  feet.y = rows - 3;
  desk.left = feet.x + 8;
  desk.top = floor - 9;
  desk.width = Math.min(48, width - desk.left - 2);
  const screen = desk.screen;
  screen.x = desk.left + desk.width - screen.width - 1;
  screen.y = desk.top - screen.height - 2;
  const mirror = desk.mirror;
  mirror.x = desk.left + 3;
  mirror.y = Math.max(3, desk.top - mirror.height - 4);
}

function drawRoom(pen, now, still, act) {
  const floor = rows - 5;
  DEN_ROOMS[own.den](pen, now, still, floor);
  drawSign(pen, now, still);
  if (act === "idle") drawBottles(pen, floor);
}

/** The window pane every den but the rooftop has, left of the robot. */
const paneOf = (floor) => ({ x: 2, y: 4, width: Math.max(10, Math.min(24, feet.x - 10)), height: Math.min(13, floor - 13) });

function drawGrating(pen, floor, top, line) {
  paint(pen, top, 0, floor, width, rows - floor);
  paint(pen, line, 0, floor, width, 1);
  for (let x = 2; x < width; x += 4) paint(pen, "#06080b", x, floor + 1, 1, rows - floor - 1);
}

/** The first den: wall plates, a pipe, grime, a cracked window and a server rack if there is room. */
function drawDen(pen, now, still, floor) {
  paint(pen, BLACK, 0, 0, width, floor);
  for (let x = 11; x < width; x += 17) paint(pen, WALL_SEAM, x, 0, 1, floor);
  paint(pen, METAL, 0, 1, width, 1);
  for (let x = 5; x < width; x += 23) paint(pen, "#3a2416", x, 2, 2, 1);
  for (let x = 7; x < width; x += 29) paint(pen, GRIME, x, floor - 6 - (x % 4), 5, 6 + (x % 4));
  drawGrating(pen, floor, "#0a0d11", "#1a222b");
  drawWindow(pen, now, still, paneOf(floor));
  if (width - desk.left - desk.width >= 16) drawRack(pen, now, still);
}

/** Out on a roof: the whole city behind, stars, searchlights, a satellite dish blinking red, a parapet. */
function drawRooftop(pen, now, still, floor) {
  paint(pen, SKY, 0, 0, width, floor);
  pen.globalAlpha = 0.18;
  paint(pen, MAGENTA, 0, floor - 9, width, 9);
  pen.globalAlpha = 1;
  for (let star = 0; star < 12; star += 1) {
    const seed = hash(star + 40);
    if (still || (seed + Math.floor(now / 700)) % 5 !== 0) paint(pen, "#c8d0e0", seed % width, 3 + ((seed >> 8) % 8), 1, 1);
  }
  for (let x = 0; x < width; x += 1) {
    const tall = 5 + (hash(Math.floor(x / 4) + 3) % 12);
    paint(pen, CITY, x, floor - tall, 1, tall);
    const lit = hash(x * 7 + Math.floor(still ? 0 : now / 2500));
    if (lit % 6 === 0) paint(pen, lit % 2 === 0 ? AMBER : CYAN, x, floor - 1 - (lit % Math.max(1, tall - 1)), 1, 1);
  }
  pen.globalAlpha = 0.22;
  for (let beam = 0; beam < 2; beam += 1) {
    const lean = still ? (beam ? 0.6 : -0.5) : Math.sin(now / (2100 + beam * 700) + beam * 2) * 0.9;
    const baseX = width * (beam ? 0.75 : 0.2);
    for (let up = 0; up < floor - 2; up += 1) paint(pen, CYAN, Math.round(baseX + lean * up), floor - 3 - up, 1, 1);
  }
  pen.globalAlpha = 1;
  // The dish, tilted at the sky on a pole.
  const dish = { x: 4, y: floor - 14 };
  paint(pen, METAL_LIT, dish.x + 4, dish.y + 5, 1, floor - dish.y - 5);
  paint(pen, "#8a96a8", dish.x, dish.y + 1, 2, 4);
  paint(pen, "#8a96a8", dish.x + 1, dish.y, 5, 1);
  paint(pen, "#8a96a8", dish.x + 1, dish.y + 5, 5, 1);
  paint(pen, METAL_LIT, dish.x + 2, dish.y + 1, 4, 4);
  paint(pen, METAL_LIT, dish.x + 6, dish.y + 2, 2, 1);
  if (still || now % 1400 < 300) paint(pen, "#ff3344", dish.x + 8, dish.y + 2, 1, 1);
  // The parapet and the roof's tar.
  paint(pen, "#14181e", 0, floor, width, rows - floor);
  paint(pen, "#2a3038", 0, floor, width, 1);
  for (let x = 0; x < width; x += 6) paint(pen, "#2a3038", x, floor - 4, 1, 4);
  paint(pen, "#2a3038", 0, floor - 4, width, 1);
}

/** Under the street: brick, dripping pipes, a slit of window and one bare bulb that won't stay on. */
function drawBasement(pen, now, still, floor) {
  paint(pen, "#140c0c", 0, 0, width, floor);
  for (let y = 0; y < floor; y += 3) {
    paint(pen, "#0a0606", 0, y, width, 1);
    for (let x = (y / 3) % 2 === 0 ? 0 : 3; x < width; x += 6) paint(pen, "#0a0606", x, y, 1, 3);
  }
  paint(pen, METAL, 0, 2, width, 2);
  paint(pen, "#3a2416", 0, 5, width, 1);
  for (let x = 9; x < width; x += 19) paint(pen, METAL_LIT, x, 1, 2, 4);
  if (!still) {
    const drop = Math.floor(now / 80) % 24;
    if (drop < floor - 6) paint(pen, CYAN, 15, 6 + drop, 1, 1);
  }
  const slit = { x: 2, y: 7, width: Math.max(10, Math.min(18, feet.x - 10)), height: 4 };
  drawWindow(pen, now, still, slit);
  // The bare bulb on its cord, flickering.
  const bulbX = Math.round(width * 0.62);
  paint(pen, "#2a2a2a", bulbX, 0, 1, 6);
  const lit = still || hash(Math.floor(now / 110)) % 7 !== 0;
  paint(pen, lit ? "#fff0b0" : "#4a4030", bulbX - 1, 6, 3, 3);
  if (lit) {
    pen.globalAlpha = 0.04;
    for (let reach = 4; reach < 20; reach += 4) paint(pen, AMBER, bulbX - reach * 2, 6, reach * 4 + 1, Math.min(floor - 6, reach * 2));
    pen.globalAlpha = 1;
  }
  drawGrating(pen, floor, "#0d0a09", "#221a16");
}

/** A noodle bar after closing: a red wall, paper lanterns, rain down the shop window, a counter for a desk. */
function drawNoodleBar(pen, now, still, floor) {
  paint(pen, "#1a0710", 0, 0, width, floor);
  paint(pen, "#2a0c18", 0, floor - 8, width, 8);
  const pane = paneOf(floor);
  drawWindow(pen, now, still, pane);
  pen.globalAlpha = 0.45;
  for (let streak = 0; streak < 6; streak += 1) {
    const x = pane.x + ((streak * 5 + 2) % pane.width);
    const y = pane.y + (still ? streak * 2 : Math.floor(now / 60 + streak * 7) % pane.height);
    paint(pen, "#9fd8ff", x, y, 1, 2);
  }
  pen.globalAlpha = 1;
  for (let lantern = 0; lantern < 3; lantern += 1) {
    const x = Math.round(width * (0.3 + lantern * 0.22));
    const sway = still ? 0 : Math.round(Math.sin(now / 900 + lantern));
    paint(pen, "#3a1a1a", x + 1, 0, 1, 3);
    pen.globalAlpha = 0.2;
    paint(pen, "#ff4040", x - 2 + sway, 2, 8, 8);
    pen.globalAlpha = 1;
    paint(pen, "#e0302a", x - 1 + sway, 3, 5, 5);
    paint(pen, "#ff7a50", x + sway, 4, 3, 3);
    paint(pen, BLACK, x - 1 + sway, 5, 5, 1);
  }
  paint(pen, "#120608", 0, floor, width, rows - floor);
  for (let x = 0; x < width; x += 4) paint(pen, (x / 4) % 2 === 0 ? "#1d0b10" : "#0d0507", x, floor + 1, 4, 2);
  paint(pen, "#3a1a1a", 0, floor, width, 1);
}

/** A garage: corrugated metal, a car up on blocks with a wheel gone, an oil stain, a small high window. */
function drawGarage(pen, now, still, floor) {
  paint(pen, "#0c1014", 0, 0, width, floor);
  for (let x = 0; x < width; x += 3) paint(pen, "#141b22", x, 0, 1, floor);
  const pane = { x: 2, y: 3, width: Math.max(10, Math.min(16, feet.x - 10)), height: 5 };
  drawWindow(pen, now, still, pane);
  paint(pen, "#1c2028", 0, floor, width, rows - floor);
  paint(pen, "#2a3038", 0, floor, width, 1);
  paint(pen, "#06080a", 6, floor + 2, 9, 2);
  // The car, nose to the left, up on cinder blocks.
  const car = { x: 1, y: floor - 9, width: Math.max(12, feet.x - 9) };
  paint(pen, "#5a1a22", car.x, car.y + 3, car.width, 4);
  paint(pen, "#5a1a22", car.x + 3, car.y, car.width - 7, 3);
  paint(pen, "#1a2a3a", car.x + 4, car.y + 1, car.width - 9, 2);
  paint(pen, "#ffdd88", car.x, car.y + 4, 1, 1);
  paint(pen, "#8a2a32", car.x, car.y + 3, car.width, 1);
  paint(pen, "#111111", car.x + 2, car.y + 7, 4, 3);
  paint(pen, "#4a4a4a", car.x + 3, car.y + 8, 2, 1);
  paint(pen, "#6a6a6a", car.x + car.width - 6, car.y + 7, 4, 3);
  paint(pen, "#4a4a4a", car.x + car.width - 6, car.y + 8, 4, 1);
}

const DEN_ROOMS = { den: drawDen, rooftop: drawRooftop, basement: drawBasement, "noodle-bar": drawNoodleBar, garage: drawGarage };

/** A cracked window on a dystopian city: towers, a few lit windows, searchlights in the smog. */
function drawWindow(pen, now, still, pane) {
  paint(pen, METAL, pane.x - 1, pane.y - 1, pane.width + 2, pane.height + 2);
  paint(pen, SKY, pane.x, pane.y, pane.width, pane.height);
  pen.globalAlpha = 0.2;
  paint(pen, MAGENTA, pane.x, pane.y + pane.height - 4, pane.width, 4);
  pen.globalAlpha = 1;
  for (let x = 0; x < pane.width; x += 1) {
    const tall = 3 + (hash(Math.floor(x / 3) + 7) % Math.max(4, pane.height - 4));
    paint(pen, CITY, pane.x + x, pane.y + pane.height - tall, 1, tall);
    const lit = hash(x * 13 + Math.floor(still ? 0 : now / 3000));
    if (lit % 5 === 0) paint(pen, lit % 2 === 0 ? AMBER : CYAN, pane.x + x, pane.y + pane.height - 1 - (lit % Math.max(1, tall - 1)), 1, 1);
  }
  // Two searchlights sweeping the smog.
  pen.globalAlpha = 0.3;
  for (let beam = 0; beam < 2; beam += 1) {
    const lean = still ? (beam ? 0.5 : -0.4) : Math.sin(now / (1700 + beam * 600) + beam * 2) * 0.7;
    const baseX = pane.x + (beam ? pane.width * 0.7 : pane.width * 0.25);
    for (let up = 0; up < pane.height - 2; up += 1) {
      const x = Math.round(baseX + lean * up);
      if (x >= pane.x && x < pane.x + pane.width) paint(pen, CYAN, x, pane.y + pane.height - 3 - up, 1, 1);
    }
  }
  pen.globalAlpha = 0.7;
  for (const [x, y] of CRACK_PIXELS) if (x < pane.width && y < pane.height) paint(pen, CRACK, pane.x + x, pane.y + y, 1, 1);
  pen.globalAlpha = 1;
  paint(pen, METAL, pane.x + Math.floor(pane.width / 2), pane.y, 1, pane.height);
}

/** The house's neon word over the bench in its accent, one letter long dead and another on its way out. */
function drawSign(pen, now, still) {
  const word = own.sign;
  const x = width - word.length * 4 - 1;
  const y = 0;
  pen.globalAlpha = 0.12;
  paint(pen, accent, x - 2, y, word.length * 4 + 3, 7);
  pen.globalAlpha = 1;
  const flickering = !still && hash(Math.floor(now / 90)) % 6 === 0;
  for (let at = 0; at < word.length; at += 1) {
    const dead = at === own.dead || (at === own.flicker && flickering);
    if (dead) pen.globalAlpha = 0.22;
    drawText(pen, word[at], x + at * 4, y + 1, accent);
    pen.globalAlpha = 1;
  }
}

/** A server rack with blinking lights, on a screen wide enough for it. */
function drawRack(pen, now, still) {
  const floor = rows - 5;
  const x = desk.left + desk.width + 4;
  const across = Math.min(12, width - x - 2);
  paint(pen, METAL, x, 9, across, floor - 9);
  for (let y = 11; y < floor - 1; y += 3) {
    paint(pen, BLACK, x + 1, y, across - 2, 2);
    const blink = hash(y + (still ? 0 : Math.floor(now / 300)));
    paint(pen, blink % 3 === 0 ? AMBER : GREEN, x + 2 + (blink % Math.max(1, across - 4)), y, 1, 1);
  }
}

/** The empties of the session, on the floor under the window. */
function drawBottles(pen, floor) {
  for (let at = 0; at < bottles; at += 1) {
    const x = 2 + at * 3;
    if (at % 3 === 2) {
      paint(pen, BOTTLE, x - 1, feet.y - 1, 4, 2);
      paint(pen, "#0e3a1f", x + 3, feet.y - 1, 1, 1);
    } else {
      paint(pen, BOTTLE, x, feet.y - 4, 2, 4);
      paint(pen, "#0e3a1f", x, feet.y - 5, 1, 1);
      paint(pen, "#5fd08a", x, feet.y - 3, 1, 1);
    }
  }
  if (bottles > 0) paint(pen, "#06080b", 1, floor + 1, bottles * 3, 1);
}

/** The desk: its keyboard, the CRT, a mirror on the wall over it, a can, the lever and the cables. */
function drawDesk(pen, act, idle, now, still) {
  const floor = rows - 5;
  const { left, top, screen, mirror } = desk;
  // Cables from the CRT down the leg and along the floor, pulsing while it works.
  paint(pen, "#151a20", screen.x + 4, top + 3, 1, floor - top - 2);
  paint(pen, "#151a20", 0, floor + 2, screen.x + 5, 1);
  paint(pen, "#151a20", screen.x + 8, floor + 3, width - screen.x - 8, 1);
  if (!still && (act === "typing" || act === "running")) {
    const pulse = act === "running" ? AMBER : GREEN;
    for (let at = 0; at < 3; at += 1) {
      const x = Math.floor(now / 25 + at * 17) % (screen.x + 5);
      paint(pen, pulse, x, floor + 2, 2, 1);
    }
  }
  if (idle?.bit === "mirror") drawMirror(pen, idle, now, still);
  else drawMirrorStill(pen, mirror);
  // The noodle bar's desk is its wooden counter.
  const [deskTop, deskBody] = own.den === "noodle-bar" ? ["#8a5a3a", "#4a2a1a"] : [METAL_LIT, METAL];
  paint(pen, deskTop, left, top, desk.width, 1);
  paint(pen, deskBody, left, top + 1, desk.width, 2);
  paint(pen, deskBody, left + 2, top + 3, 2, floor - top - 3);
  paint(pen, deskBody, left + desk.width - 4, top + 3, 2, floor - top - 3);
  // The CRT: a glow, its casing, then the screen and its scanlines.
  pen.globalAlpha = 0.1;
  paint(pen, accent, screen.x - 3, screen.y - 3, screen.width + 6, screen.height + 6);
  pen.globalAlpha = 1;
  paint(pen, METAL, screen.x - 1, screen.y - 1, screen.width + 2, screen.height + 3);
  paint(pen, METAL_LIT, screen.x - 1, screen.y - 1, screen.width + 2, 1);
  paint(pen, METAL, screen.x + 5, screen.y + screen.height + 2, 5, top - screen.y - screen.height - 2);
  paint(pen, act === "idle" ? "#3a1010" : GREEN, screen.x + screen.width - 1, screen.y + screen.height + 1, 1, 1);
  paint(pen, SCREEN, screen.x, screen.y, screen.width, screen.height);
  drawScreen(pen, act, idle, now, still);
  pen.globalAlpha = 0.35;
  for (let y = 1; y < screen.height; y += 2) paint(pen, BLACK, screen.x, screen.y + y, screen.width, 1);
  pen.globalAlpha = 1;
  // The keyboard, keys lighting under the hammering.
  const keys = Math.min(11, screen.x - left - 3);
  paint(pen, METAL_LIT, left + 1, top - 1, keys, 1);
  if (act === "typing" && !still) {
    const struck = hash(Math.floor(now / 70));
    paint(pen, GREEN, left + 1 + (struck % keys), top - 1, 1, 1);
    paint(pen, GREEN, left + 1 + ((struck >> 4) % keys), top - 1, 1, 1);
  }
  // Beside the keyboard: a noodle bowl at the bar, a bottle for the drinker, a glowing can for the rest, unless it's in the robot's hand.
  const propX = left + keys + 2;
  if (propX + 3 < screen.x - 1) {
    if (own.den === "noodle-bar") drawBowl(pen, propX, top, now, still);
    else if (!(idle !== null && (idle.bit === "drink" || idle.bit === "stagger"))) {
      if (own.persona === "drinker") {
        paint(pen, BOTTLE, propX, top - 5, 2, 5);
        paint(pen, "#0e3a1f", propX, top - 7, 1, 2);
        paint(pen, "#5fd08a", propX, top - 4, 1, 2);
      } else {
        pen.globalAlpha = 0.25;
        paint(pen, GREEN, propX - 1, top - 5, 4, 5);
        pen.globalAlpha = 1;
        paint(pen, GREEN, propX, top - 3, 2, 3);
        paint(pen, CODE_BRIGHT, propX, top - 3, 1, 1);
      }
    }
  }
  if (act === "running") drawLever(pen, now, still);
}

/** A bowl of noodles on the counter, chopsticks in, steam curling off it. */
function drawBowl(pen, x, top, now, still) {
  paint(pen, "#d8d0c0", x - 1, top - 2, 5, 2);
  paint(pen, "#e8c060", x - 1, top - 3, 5, 1);
  paint(pen, "#8a5a3a", x + 2, top - 7, 1, 5);
  paint(pen, "#8a5a3a", x + 3, top - 6, 1, 4);
  if (still) return;
  for (let wisp = 0; wisp < 2; wisp += 1) {
    const age = (now / 1600 + wisp / 2) % 1;
    pen.globalAlpha = 0.5 * (1 - age);
    paint(pen, "#c8d0e0", x + wisp + Math.round(Math.sin(age * 6 + wisp)), top - 4 - Math.round(age * 7), 1, 1);
  }
  pen.globalAlpha = 1;
}

function drawMirrorStill(pen, mirror) {
  paint(pen, "#8a96a8", mirror.x - 1, mirror.y - 1, mirror.width + 2, mirror.height + 2);
  paint(pen, GLASS, mirror.x, mirror.y, mirror.width, mirror.height);
  paint(pen, "#2c4256", mirror.x + 1, mirror.y + 1, 1, 3);
  pen.globalAlpha = 0.7;
  for (const [x, y] of MIRROR_CRACK) paint(pen, CRACK, mirror.x + x, mirror.y + y, 1, 1);
  pen.globalAlpha = 1;
}

/** The reflection yells back, a beat after the robot, and the glass glitches when it does. */
function drawMirror(pen, idle, now, still) {
  const mirror = desk.mirror;
  drawMirrorStill(pen, mirror);
  const yellingBack = !still && Math.floor(idle.msIntoBit / 700) % 2 === 1;
  const x = mirror.x + 1;
  const y = mirror.y + 2;
  // A small angry face: its own colour across the top, red eyes, a shouting mouth.
  paint(pen, "#5a6182", x, y, 6, 6);
  fill(pen, colour, x, y, 6, 1);
  paint(pen, "#ff3344", x + 1, y + 2, 1, 1);
  paint(pen, "#ff3344", x + 4, y + 2, 1, 1);
  paint(pen, BLACK, x + 2, y + 4, 2, yellingBack ? 2 : 1);
  if (yellingBack) {
    pen.globalAlpha = 0.6;
    const band = mirror.y + (hash(Math.floor(now / 80)) % mirror.height);
    paint(pen, MAGENTA, mirror.x + 1, band, mirror.width, 1);
    paint(pen, CYAN, mirror.x - 1, band + 1, mirror.width, 1);
    pen.globalAlpha = 1;
  }
}

/** What the CRT shows for the act. */
function drawScreen(pen, act, idle, now, still) {
  const screen = desk.screen;
  const t = still ? 0 : now;
  if (act === "typing") {
    const scroll = Math.floor(t / 60);
    for (let line = 0; line < 4; line += 1) {
      const seed = hash(line + scroll);
      const indent = 1 + (seed % 3);
      paint(pen, seed % 4 === 0 ? CODE_BRIGHT : GREEN, screen.x + indent, screen.y + 1 + line * 2, Math.min(3 + (seed % 9), screen.width - indent - 1), 1);
    }
    return;
  }
  if (act === "reading") {
    for (let line = 0; line < 4; line += 1) paint(pen, CODE_DIM, screen.x + 1 + (line % 2), screen.y + 1 + line * 2, 6 + ((line * 5) % 7), 1);
    pen.globalAlpha = 0.45;
    paint(pen, CYAN, screen.x, screen.y + (Math.floor(t / 120) % screen.height), screen.width, 1);
    pen.globalAlpha = 1;
    return;
  }
  if (act === "running") {
    paint(pen, AMBER, screen.x + 1, screen.y + 1, 1, 1);
    paint(pen, CODE_DIM, screen.x + 3, screen.y + 1, 8, 1);
    paint(pen, CODE_DIM, screen.x + 1, screen.y + 3, 10, 1);
    const bar = screen.width - 4;
    paint(pen, CODE_DIM, screen.x + 1, screen.y + screen.height - 3, bar + 2, 1);
    paint(pen, AMBER, screen.x + 2, screen.y + screen.height - 3, still ? bar / 2 : Math.floor((now - since.at) / 90) % (bar + 1), 1);
    return;
  }
  if (act === "waiting") {
    const flash = still || Math.floor(now / 300) % 2 === 0;
    if (flash) paint(pen, "#3a0a33", screen.x, screen.y, screen.width, screen.height);
    drawText(pen, "!", screen.x + Math.floor(screen.width / 2) - 1, screen.y + 2, flash ? AMBER : MAGENTA);
    return;
  }
  if (act === "done") {
    [[4, 4], [5, 5], [6, 6], [7, 5], [8, 4], [9, 3], [10, 2]].forEach(([x, y]) => paint(pen, GREEN, screen.x + x, screen.y + y, 1, 2));
    return;
  }
  if (idle !== null && idle.step === "slump") {
    // A sad marquee that never says anyone wrote.
    if (!still && hash(Math.floor(now / 110)) % 9 === 0) return;
    const run = UNREAD_WORDS.length * 4;
    const offset = still ? 0 : Math.floor(now / 140) % run;
    const clip = { from: screen.x, to: screen.x + screen.width };
    drawText(pen, UNREAD_WORDS, screen.x - offset, screen.y + 2, MAGENTA, clip);
    drawText(pen, UNREAD_WORDS, screen.x - offset + run, screen.y + 2, MAGENTA, clip);
    return;
  }
  // Idle: slow green rain, a screensaver nobody watches.
  for (let column = 0; column < screen.width; column += 2) {
    const seed = hash(column + 3);
    const head = Math.floor(t / (110 + (seed % 5) * 30) + seed) % (screen.height + 4);
    for (let trail = 0; trail < 3; trail += 1) {
      const y = head - trail;
      if (y >= 0 && y < screen.height) paint(pen, trail === 0 ? GREEN : CODE_DIM, screen.x + column, screen.y + y, 1, 1);
    }
  }
}

/** A lever on the desk's end, cranked while a command runs, the robot's arm on its handle. */
function drawLever(pen, now, still) {
  const pivot = { x: desk.left + 1, y: desk.top - 1 };
  const angle = still ? -0.5 : -0.4 + Math.sin(now / 220) * 0.6;
  let tipX = pivot.x;
  let tipY = pivot.y;
  for (let along = 1; along <= 6; along += 1) {
    tipX = pivot.x + Math.round(Math.sin(angle) * along);
    tipY = pivot.y - Math.round(Math.cos(angle) * along);
    paint(pen, METAL_LIT, tipX, tipY, 1, 1);
  }
  paint(pen, MAGENTA, tipX - 1, tipY - 1, 2, 2);
  paint(pen, METAL, pivot.x - 1, pivot.y, 3, 1);
  // The arm, from the shoulder to the handle.
  const shoulder = { x: feet.x + 3, y: feet.y - 12 };
  const steps = Math.max(Math.abs(tipX - shoulder.x), Math.abs(tipY - shoulder.y), 1);
  for (let at = 0; at <= steps; at += 1) fill(pen, "stone", Math.round(shoulder.x + ((tipX - shoulder.x) * at) / steps), Math.round(shoulder.y + ((tipY - shoulder.y) * at) / steps), 1, 1);
}

// ---- the crew member

function ensureScratch() {
  if (scratch.surface !== null) return;
  scratch.surface = engine.createSurface(SCRATCH.width, SCRATCH.height);
  scratch.canvas = document.createElement("canvas");
  scratch.canvas.width = SCRATCH.width;
  scratch.canvas.height = SCRATCH.height;
  scratch.image = new ImageData(scratch.surface.pixels, SCRATCH.width, SCRATCH.height);
}

/** Paints the figure into the scratch canvas, then onto the room; `rowsShown` cuts it off above the legs for sitting. */
function drawFigure(pen, at, rowsShown = SCRATCH.height) {
  ensureScratch();
  scratch.surface.pixels.fill(0);
  crew.drawCrewFigure(scratch.surface, figure);
  scratch.canvas.getContext("2d").putImageData(scratch.image, 0, 0);
  pen.drawImage(scratch.canvas, 0, 0, SCRATCH.width, rowsShown, at.x - SCRATCH.feetX, at.y - SCRATCH.feetY, SCRATCH.width, rowsShown);
}

const ACTS = {
  reading: ["reading the blueprint", "down"],
  typing: ["hammering", "right"],
  running: [null, "right"],
  waiting: [null, "down"],
  done: ["stretching", "down"],
  listening: [null, "down"],
};
const BIT_POSES = {
  smoke: [null, "down"],
  window: [null, "left"],
  phone: ["checking the phone", "down"],
  drink: ["coffee break", "down"],
  stagger: [null, "right"],
  pace: [null, "right"],
  mirror: [null, "right"],
  slump: [null, "down"],
};

/** The eyes' glow and the antenna's blink, laid over the sprite; dim and slow the further down it is. */
function drawEyes(pen, at, act, idle, now, still) {
  const front = figure.facing === "down" || figure.task === "reading the blueprint" || figure.task === "coffee break" || figure.task === "checking the phone" || figure.task === "stretching";
  const sunk = look.tiredness === "slumped" ? 1 : 0;
  const y = at.y - 18 + sunk;
  const blinking = !still && act === "idle" && now % 3700 < 140;
  const low = idle !== null && idle.step === "slump";
  const hex = low ? "#3a5560" : accent;
  // The sleeper works with its eyes half shut.
  const lidded = own.persona === "sleeper" && act !== "idle" && act !== "done";
  const eyes = front ? [at.x - 3, at.x + 2] : figure.facing === "left" ? [at.x - 3] : [at.x + 2];
  for (const x of eyes) {
    if (blinking) {
      paint(pen, METAL_LIT, x, y, 2, 2);
      continue;
    }
    if (!low) {
      pen.globalAlpha = 0.18;
      paint(pen, hex, x - 1, y - 1, 4, 4);
      pen.globalAlpha = 1;
    }
    paint(pen, hex, x, y + (low ? 1 : 0), 2, low ? 1 : 2);
    if (lidded) paint(pen, METAL_LIT, x, y, 2, 1);
  }
  return { y, eyes };
}

/**
 * The app icon's cigarette, pixel for pixel, in the 20x24 agent box seen from the
 * front: filter at the mouth, paper poking past the head's outline, a hot tip, all
 * edged in ink, and the icon's curl of smoke off the tip. Facing left it is mirrored.
 */
function drawCigarette(pen, at, now, still) {
  const left = figure.facing === "left";
  const boxX = left ? at.x - 11 : at.x - 8;
  const boxY = at.y - FEET_ROW + (look.tiredness === "slumped" ? 1 : 0);
  const across = (x) => boxX + (left ? 19 - x : x);
  const drag = !still && now % 2600 < 600;
  for (const [x, y, name] of CIGARETTE) {
    const hot = drag && (name === "ember" || name === "lamp");
    paint(pen, hot ? (name === "ember" ? AMBER : "#fff4c2") : palette[name], across(x), boxY + y, 1, 1);
  }
  if (drag) {
    pen.globalAlpha = 0.35;
    paint(pen, AMBER, across(17) - 1, boxY + 6, 3, 3);
  }
  pen.globalAlpha = drag ? 0.95 : 0.7;
  const drift = still ? 0 : Math.floor(now / 500) % 2;
  for (const [x, y] of SMOKE_CURL) paint(pen, palette.cloud, across(x + (y < 2 ? drift : 0)), boxY + y, 1, 1);
  if (drag) paint(pen, palette.cloud, across(19), boxY + 4, 2, 2);
  pen.globalAlpha = 1;
}

function drawHiccups(pen, at, now) {
  const age = (now % 1800) / 1800;
  if (age > 0.6) return;
  const y = at.y - 24 - Math.round(age * 6);
  pen.globalAlpha = 1 - age;
  paint(pen, "#c8f0ff", at.x + 6, y, 2, 1);
  paint(pen, "#c8f0ff", at.x + 5, y + 1, 1, 1);
  paint(pen, "#c8f0ff", at.x + 8, y + 1, 1, 1);
  paint(pen, "#c8f0ff", at.x + 6, y + 2, 2, 1);
  pen.globalAlpha = 1;
}

/** The bottle in its hand while it drinks, over the village's mug: at its mouth while it swigs. */
function drawBottle(pen, at, ms) {
  const swigging = ms % 3200 < 900;
  const hand = swigging ? { x: at.x + 2, y: at.y - 16 } : { x: at.x + 5, y: at.y - 7 };
  paint(pen, BOTTLE, hand.x, hand.y, 3, 5);
  paint(pen, "#0e3a1f", hand.x + 1, hand.y - 2, 1, 2);
  paint(pen, "#5fd08a", hand.x, hand.y + 1, 1, 2);
}

function drawRainCloud(pen, x, y, now, still) {
  paint(pen, RAIN_CLOUD, x + 1, y, 7, 2);
  paint(pen, RAIN_CLOUD, x, y + 1, 9, 2);
  paint(pen, RAIN_CLOUD, x + 3, y - 1, 3, 1);
  for (let drop = 0; drop < 3; drop += 1) {
    const fall = still ? drop * 2 : Math.floor(now / 90 + drop * 3) % 7;
    paint(pen, CYAN, x + 1 + drop * 3, y + 3 + fall, 1, 1);
  }
}

function drawZzz(pen, x, y, now) {
  for (let at = 0; at < 3; at += 1) {
    const age = (now / 2400 + at / 3) % 1;
    pen.globalAlpha = 1 - age;
    const zx = x + Math.round(age * 6);
    const zy = y - Math.round(age * 10);
    paint(pen, CYAN, zx, zy, 4, 1);
    paint(pen, CYAN, zx + 2, zy + 1, 1, 1);
    paint(pen, CYAN, zx + 1, zy + 2, 1, 1);
    paint(pen, CYAN, zx, zy + 3, 4, 1);
  }
  pen.globalAlpha = 1;
}

/** Face-down on the floor: no sprite for it, so a robot lying flat in plain blocks. */
function drawFaceDown(pen, at, now, still) {
  const y = at.y - 4;
  const x = at.x - 14;
  fill(pen, "stone", x, y - 1, 7, 5);
  fill(pen, colour, x, y - 1, 1, 5);
  fill(pen, "ink", x - 2, y + 1, 2, 1);
  paint(pen, "#3a1010", x - 3, y + 1, 1, 1);
  fill(pen, "stone", x + 7, y, 10, 4);
  fill(pen, "mist", x + 8, y, 8, 1);
  fill(pen, "slate", x + 17, y + 1, 6, 3);
  if (!still) drawZzz(pen, x + 2, y - 5, now);
}

/** A little bubble over its head saying "0": nobody wrote. */
function drawEmptyPhone(pen, at) {
  const x = at.x + 6;
  const y = Math.max(0, at.y - 30);
  paint(pen, "#d3d8ea", x, y, 7, 7);
  paint(pen, "#d3d8ea", x - 1, y + 6, 2, 1);
  drawText(pen, "0", x + 2, y + 1, "#ff3344");
}

/** Yelling at the mirror: a speech bubble of curses, off to the left of its head. */
function drawCurses(pen, at, idle, still) {
  const yelling = still || Math.floor(idle.msIntoBit / 700) % 2 === 0;
  if (!yelling) return;
  const x = Math.max(0, at.x - 26);
  const y = Math.max(0, at.y - 27);
  paint(pen, AMBER, x, y, CURSE_WORDS.length * 4 + 2, 7);
  paint(pen, AMBER, x + CURSE_WORDS.length * 4 + 2, y + 4, 2, 1);
  drawText(pen, CURSE_WORDS, x + 2, y + 1, BLACK);
}

/** A "!" card on a stick, waved and flashing while it waits on the owner. */
function drawCall(pen, at, now, still) {
  const wave = still ? 0 : Math.round(Math.sin(now / 160) * 1.5);
  const x = at.x - 16 + wave;
  const y = Math.max(0, at.y - 26);
  const flash = still || Math.floor(now / 300) % 2 === 0;
  paint(pen, METAL_LIT, at.x - 10, y + 9, 1, at.y - 10 - y - 9);
  pen.globalAlpha = 0.3;
  paint(pen, flash ? AMBER : MAGENTA, x - 2, y - 1, 11, 13);
  pen.globalAlpha = 1;
  paint(pen, BLACK, x - 1, y - 1, 9, 12);
  paint(pen, flash ? AMBER : MAGENTA, x, y, 7, 10);
  drawText(pen, "!", x + 2, y + 2, BLACK);
}

/** A speech bubble of three dots over its head while the owner types, the dots lighting in turn. */
function drawThought(pen, at, now, still) {
  const x = at.x + 4;
  const y = Math.max(0, at.y - 30);
  paint(pen, BLACK, x - 1, y - 1, 13, 8);
  paint(pen, METAL_LIT, x, y, 11, 6);
  paint(pen, METAL_LIT, x + 1, y + 6, 2, 1);
  paint(pen, METAL_LIT, x, y + 7, 1, 1);
  const lit = still ? -1 : Math.floor(now / 260) % 3;
  for (let dot = 0; dot < 3; dot += 1) paint(pen, dot === lit ? accent : SMOKE, x + 2 + dot * 3, y + 2 - (dot === lit ? 1 : 0), 1, 2);
}

/** Sparks off the keyboard and bits of code rising off the screen. */
function drawSparks(pen, now) {
  const { left, top, screen } = desk;
  for (let at = 0; at < 6; at += 1) {
    const age = (now / 700 + at / 6) % 1;
    const fromScreen = at % 2 === 0;
    const x = fromScreen ? screen.x + 2 + ((at * 5) % (screen.width - 3)) : left + 4 + (at % 3) + Math.round(Math.sin(at + age * 6) * 2);
    const y = (fromScreen ? screen.y - 2 : top - 2) - Math.round(age * 7);
    pen.globalAlpha = 1 - age;
    paint(pen, fromScreen ? GREEN : age < 0.4 ? "#ffffff" : AMBER, x, y, 1, 1);
  }
  pen.globalAlpha = 1;
}

/** An eye-beam scanning the screen while it reads, and the datapad glowing in its hands. */
function drawScan(pen, at, eyes, now, still) {
  const screen = desk.screen;
  const fromX = eyes.eyes.at(-1) + 2;
  const toX = screen.x;
  const toY = screen.y + (still ? 3 : Math.floor(now / 120) % screen.height);
  const steps = Math.max(1, toX - fromX);
  pen.globalAlpha = 0.55;
  for (let step = 0; step <= steps; step += 2) paint(pen, CYAN, fromX + step, Math.round(eyes.y + ((toY - eyes.y) * step) / steps), 1, 1);
  pen.globalAlpha = 0.25;
  paint(pen, CYAN, at.x - 6, at.y - 11, 15, 9);
  pen.globalAlpha = 1;
  paint(pen, CYAN, at.x - 4, at.y - 9 + (still ? 2 : Math.floor(now / 150) % 5), 11, 1);
}

function drawConfetti(pen, now) {
  for (let piece = 0; piece < CONFETTI; piece += 1) {
    const seed = hash(piece + 11);
    const y = Math.floor(now / (40 + (seed % 30)) + seed) % (rows + 4) - 2;
    const x = (seed % width) + Math.round(Math.sin(now / 300 + piece) * 2);
    paint(pen, NEON[piece % NEON.length], x, y, (seed >> 3) % 2 === 0 ? 2 : 1, 1);
  }
}

/** The big moments: a beam for a save, a rocket for a push, sparks and smoke for a failed test. */
function drawEffect(pen, at, now) {
  const length = EFFECT_MS[effect.name];
  const age = (now - effect.at) / length;
  if (effect.name === null || age >= 1) return;
  const screen = desk.screen;
  if (effect.name === "commit") {
    pen.globalAlpha = 0.5 * (1 - age);
    paint(pen, GREEN, at.x - 3, 0, 7, at.y);
    pen.globalAlpha = 0.25 * (1 - age);
    paint(pen, "#ffffff", 0, 0, width, rows);
    pen.globalAlpha = 1;
    drawHeart(pen, at.x - 2, Math.max(0, at.y - 30 - Math.round(age * 4)));
  } else if (effect.name === "push") {
    const y = Math.round(screen.y - 6 - age * (screen.y + 14));
    const x = screen.x + Math.floor(screen.width / 2) - 1;
    for (let trail = 1; trail < 8; trail += 1) {
      pen.globalAlpha = 0.6 * (1 - trail / 8);
      paint(pen, trail < 3 ? AMBER : SMOKE, x + (trail % 2), y + 6 + trail, 2, 1);
    }
    pen.globalAlpha = 1;
    fill(pen, "cloud", x, y, 3, 6);
    paint(pen, CYAN, x + 1, y + 2, 1, 1);
    paint(pen, MAGENTA, x - 1, y + 4, 1, 2);
    paint(pen, MAGENTA, x + 3, y + 4, 1, 2);
    paint(pen, Math.floor(now / 60) % 2 === 0 ? AMBER : "#ffffff", x + 1, y + 6, 1, 2);
    if (age < 0.15) {
      pen.globalAlpha = 0.4;
      paint(pen, CYAN, 0, 0, width, rows);
      pen.globalAlpha = 1;
    }
    drawHeart(pen, at.x - 2, Math.max(0, at.y - 30));
  } else if (effect.name === "test-fail") {
    for (let puff = 0; puff < 5; puff += 1) {
      const rise = (age * 2 + puff / 5) % 1;
      pen.globalAlpha = 0.7 * (1 - rise);
      paint(pen, SMOKE, screen.x + 2 + puff * 3, screen.y - 2 - Math.round(rise * 8), 2, 2);
      paint(pen, AMBER, screen.x + ((puff * 7 + Math.floor(now / 50)) % screen.width), screen.y - 1 - (puff % 3), 1, 1);
    }
    pen.globalAlpha = 1;
  } else if (effect.name === "heard") {
    // Your message lands: a little "!" pops over its head.
    const y = Math.max(0, at.y - 30 - Math.round(age * 3));
    pen.globalAlpha = 1 - age * age;
    paint(pen, AMBER, at.x, y, 2, 4);
    paint(pen, AMBER, at.x, y + 5, 2, 1);
    pen.globalAlpha = 1;
  } else if (effect.name === "replied") {
    drawHeart(pen, at.x - 2, Math.max(0, at.y - 30 - Math.round(age * 5)));
  } else if (effect.name === "test-pass") {
    pen.globalAlpha = 0.5 * (1 - age);
    paint(pen, GREEN, screen.x, screen.y, screen.width, screen.height);
    pen.globalAlpha = 1;
  }
}

function drawHeart(pen, x, y) {
  paint(pen, MAGENTA, x, y, 2, 2);
  paint(pen, MAGENTA, x + 3, y, 2, 2);
  paint(pen, MAGENTA, x, y + 1, 5, 2);
  paint(pen, MAGENTA, x + 1, y + 3, 3, 1);
  paint(pen, MAGENTA, x + 2, y + 4, 1, 1);
}

/** The robot for the act: its pose, where it stands, and everything it holds or makes. */
function drawCrewMember(pen, act, idle, now, still) {
  const ms = still ? 0 : Math.round(now - since.at);
  const at = { x: feet.x, y: feet.y };
  let task;
  let facing;
  if (act === "idle") [task, facing] = BIT_POSES[idle.bit] ?? BIT_POSES.smoke;
  else [task, facing] = ACTS[act];
  look.tiredness = idle !== null && idle.step === "slump" ? "slumped" : act === "idle" ? tiredness : "fresh";
  // The antenna blinks in its own colour; fast and amber while it waits on you.
  const blinkOn = still || (act === "waiting" ? Math.floor(now / 200) % 2 === 0 : now % 1200 < 800);
  look.bulb = act === "waiting" && blinkOn ? "lamp" : blinkOn && !(idle !== null && idle.step === "slump") ? colour : "slate";
  let msIntoTask = idle === null ? ms : idle.msIntoBit;
  let sitting = false;
  if (!still) {
    // Waiting on you: most jump; the pacer steps side to side.
    if (act === "waiting" && own.persona === "pacer") at.x += Math.round(Math.sin(ms / 300) * 3);
    else if (act === "waiting") at.y -= Math.round(Math.abs(Math.sin(ms / 180)) * 3);
    if (act === "done") {
      at.x += Math.floor(ms / 250) % 2 === 0 ? 1 : -1;
      at.y -= Math.round(Math.abs(Math.sin(ms / 125)) * 2);
    }
    if (act === "listening") at.y -= Math.round(Math.abs(Math.sin(ms / 420)));
    if (effect.name === "commit" || effect.name === "push" || effect.name === "heard" || effect.name === "replied") {
      const age = (now - effect.at) / EFFECT_MS[effect.name];
      if (age < 1) at.y -= Math.round(Math.sin(age * Math.PI) * 3);
    }
    if (effect.name === "test-fail" && now - effect.at < EFFECT_MS["test-fail"] && Math.floor(now / 70) % 3 === 0) at.x += (hash(Math.floor(now / 70)) % 5) - 2;
    if (idle !== null && idle.step !== "smoke" && idle.bit !== "pace") at.x += Math.round(Math.sin(now / 700) * (idle.step === "drink" ? 1 : 1.5));
  }
  if (idle !== null && (idle.bit === "stagger" || idle.bit === "pace") && !still) {
    // Back and forth in front of the bench: a drunk wobble, or a sober, restless pace.
    const period = idle.bit === "pace" ? 1300 : 900;
    at.x += Math.round(Math.sin(idle.msIntoBit / period) * (idle.bit === "pace" ? 6 : 4));
    facing = Math.cos(idle.msIntoBit / period) >= 0 ? "right" : "left";
    figure.stride = Math.floor(idle.msIntoBit / 160) % 4;
  } else figure.stride = null;
  if (idle !== null && idle.bit === "slump") sitting = true;
  if (idle !== null && idle.bit === "facedown") {
    drawFaceDown(pen, at, now, still);
    return;
  }
  figure.task = task;
  figure.facing = facing;
  figure.msIntoTask = msIntoTask;
  if (sitting) {
    // Sat on the floor, knees up: the top of the sprite, lowered, with knees in front.
    const seat = { x: at.x, y: at.y + 7 };
    drawFigure(pen, seat, SCRATCH.feetY - 8);
    fill(pen, "stone", at.x - 5, at.y - 9, 4, 6);
    fill(pen, "stone", at.x + 2, at.y - 9, 4, 6);
    fill(pen, "mist", at.x - 5, at.y - 9, 4, 1);
    fill(pen, "mist", at.x + 2, at.y - 9, 4, 1);
    fill(pen, "slate", at.x - 6, at.y - 3, 5, 2);
    fill(pen, "slate", at.x + 2, at.y - 3, 5, 2);
    const eyes = drawEyes(pen, seat, act, idle, now, still);
    drawRainCloud(pen, at.x - 4, Math.max(0, eyes.y - 13), now, still);
    return;
  }
  drawFigure(pen, at);
  if (effect.name === "test-fail" && !still && now - effect.at < EFFECT_MS["test-fail"]) {
    // A glitching ghost of itself, a pixel off.
    pen.globalCompositeOperation = "lighter";
    pen.globalAlpha = 0.5;
    pen.drawImage(scratch.canvas, at.x - SCRATCH.feetX + 2, at.y - SCRATCH.feetY);
    pen.globalAlpha = 1;
    pen.globalCompositeOperation = "source-over";
  }
  const eyes = drawEyes(pen, at, act, idle, now, still);
  if (act === "reading") {
    drawScan(pen, at, eyes, now, still);
    drawCigarette(pen, at, now, still);
  }
  if (act === "typing" && !still) drawSparks(pen, now);
  // The chain-smoker never puts it out, even at the keyboard or the lever.
  if ((act === "typing" || act === "running") && own.persona === "smoker") drawCigarette(pen, at, now, still);
  // The yeller takes a failed test personally.
  if (own.persona === "yeller" && effect.name === "test-fail" && !still && now - effect.at < EFFECT_MS["test-fail"]) drawCurses(pen, at, { msIntoBit: 0 }, still);
  if (act === "waiting") {
    drawCigarette(pen, at, now, still);
    drawCall(pen, at, now, still);
  }
  if (act === "done" && !still) drawConfetti(pen, now);
  if (act === "listening") drawThought(pen, at, now, still);
  if (idle === null) return;
  if (idle.bit === "smoke" || idle.bit === "window") drawCigarette(pen, at, now, still);
  if (idle.bit === "drink") drawBottle(pen, at, idle.msIntoBit);
  if ((idle.bit === "drink" || idle.bit === "stagger") && !still) drawHiccups(pen, at, now);
  if (idle.bit === "phone") drawEmptyPhone(pen, at);
  if (idle.bit === "mirror") drawCurses(pen, at, idle, still);
}

/** Now and then the whole picture tears sideways with a colour split; more while a test has just failed. */
function drawGlitch(pen, now) {
  const failing = effect.name === "test-fail" && now - effect.at < EFFECT_MS["test-fail"];
  const roll = hash(Math.floor(now / 120));
  if (!failing && roll % 50 !== 0) return;
  if (failing && roll % 3 === 0) return;
  const scale = cssScale * pixelRatio;
  const band = (roll >> 6) % Math.max(1, rows - 4);
  const tall = 2 + ((roll >> 3) % 4);
  const shift = ((roll >> 9) % 2 === 0 ? 1 : -1) * (2 + ((roll >> 10) % 4));
  pen.setTransform(1, 0, 0, 1, 0, 0);
  pen.drawImage(canvas, 0, band * scale, canvas.width, tall * scale, shift * scale, band * scale, canvas.width, tall * scale);
  pen.setTransform(scale, 0, 0, scale, 0, 0);
  pen.globalAlpha = 0.25;
  paint(pen, MAGENTA, shift > 0 ? 0 : width + shift, band, Math.abs(shift), tall);
  paint(pen, CYAN, 0, band + tall, width, 1);
  pen.globalAlpha = 1;
}

/** CRT scanlines over the whole den: a thin dark line at the foot of each pixel row. */
function drawScanlines(pen) {
  const scale = cssScale * pixelRatio;
  pen.setTransform(1, 0, 0, 1, 0, 0);
  pen.globalAlpha = 0.22;
  pen.fillStyle = BLACK;
  const line = Math.max(1, Math.floor(scale / 3));
  for (let y = 0; y < rows; y += 1) pen.fillRect(0, (y + 1) * scale - line, canvas.width, line);
  pen.globalAlpha = 1;
  pen.setTransform(scale, 0, 0, scale, 0, 0);
}

function draw(now) {
  const still = motion.matches;
  const act = actOf(now);
  const idle = act === "idle" ? idleBitOf(still ? 0 : now - since.at) : null;
  if (idle !== null && idle.bit === "drink" && idle.index !== lastDrinkBit) {
    lastDrinkBit = idle.index;
    bottles = Math.min(BOTTLES_AT_MOST, bottles + 1);
  }
  const pen = canvas.getContext("2d");
  pen.imageSmoothingEnabled = false;
  pen.setTransform(cssScale * pixelRatio, 0, 0, cssScale * pixelRatio, 0, 0);
  layout();
  drawRoom(pen, now, still, act);
  // A dim den while nobody works.
  if (act === "idle") {
    pen.globalAlpha = idle.step === "slump" ? 0.45 : 0.25;
    paint(pen, BLACK, 0, 0, width, rows);
    pen.globalAlpha = 1;
  }
  drawDesk(pen, act, idle, now, still);
  drawCrewMember(pen, act, idle, now, still);
  if (!still) drawEffect(pen, feet, now);
  drawScanlines(pen);
  if (!still) drawGlitch(pen, now);
}

// ---- the loop: only while shown, visible and moving

const isShown = () => box !== null && !box.hidden && box.offsetParent !== null && !document.hidden && width > 0;

function tick(now) {
  frameId = 0;
  if (!isShown()) return;
  if (now - lastFrameAt >= FRAME_MS - 1) {
    draw(now);
    lastFrameAt = now;
  }
  if (!motion.matches) frameId = requestAnimationFrame(tick);
}

function wake() {
  if (!isShown()) return;
  if (motion.matches) {
    draw(performance.now());
    return;
  }
  lastFrameAt = -Infinity;
  if (frameId === 0) frameId = requestAnimationFrame(tick);
}

function fit() {
  const cssWidth = box.clientWidth;
  const cssHeight = box.clientHeight;
  if (cssWidth === 0 || cssHeight === 0) return;
  pixelRatio = Math.max(1, Math.round(devicePixelRatio || 1));
  cssScale = Math.max(2, Math.floor(cssHeight / SCENE_ROWS));
  // floor, not ceil: a rounded-up canvas pokes a few px past the strip at odd zooms
  width = Math.floor(cssWidth / cssScale);
  rows = Math.ceil(cssHeight / cssScale);
  canvas.width = width * cssScale * pixelRatio;
  canvas.height = rows * cssScale * pixelRatio;
  canvas.style.width = `${width * cssScale}px`;
  canvas.style.height = `${rows * cssScale}px`;
  wake();
}

/** The crew-activity feed: a new kind restarts the act (and snaps it out of the spiral); a big event plays its moment. */
/** The house's accent: 76c's --house-accent on the chat when it is set, else the crew's own colour, else a neon picked by the house's name. */
function accentNow() {
  const chat = document.getElementById("chat");
  const set = chat === null ? "" : getComputedStyle(chat).getPropertyValue("--house-accent").trim();
  if (set !== "") return set;
  if (colour !== "cloud" && palette[colour] !== undefined) return palette[colour];
  return NEON[nameHashOf(house ?? "") % NEON.length];
}

function hearActivity({ detail }) {
  const now = performance.now();
  if (detail.house !== house) {
    house = detail.house;
    own = personalityOf(house);
    bottles = 0;
    lastDrinkBit = -1;
    accent = accentNow();
  }
  if (detail.kind !== kind) {
    kind = detail.kind;
    since.at = now;
  }
  if (detail.event in EFFECT_MS) {
    effect.name = detail.event;
    effect.at = now;
  }
  wake();
}

/** Puts the strip on the page: `element` holds a canvas and the "Done" tag. */
export function startWorkshop(element) {
  box = element;
  canvas = element.querySelector("canvas");
  tag = element.querySelector(".done-tag");
  new ResizeObserver(fit).observe(element);
  document.addEventListener("visibilitychange", wake);
  motion.addEventListener("change", wake);
  window.addEventListener("crew-activity", hearActivity);
}

/** Shows the house's crew member for its state: "working", "needs-you" or "idle". */
export function showWorkshop(nextState, who) {
  colour = colourNameOf(who);
  look.stripe = colour;
  accent = accentNow();
  tiredness = tirednessAt(new Date());
  box.hidden = false;
  if (nextState !== "idle") endDone();
  state = nextState;
  box.dataset.state = poseOf(performance.now());
  wake();
}

function endDone() {
  clearTimeout(doneTimer);
  doneUntil = 0;
  tag.hidden = true;
  if (box.dataset.state === "done") box.dataset.state = state;
}

/** The beat when a turn ends: a dance and a "Done" tag for a few seconds, then back to idling. */
export function cheerWorkshop() {
  doneUntil = performance.now() + DONE_MS;
  since.at = performance.now();
  tag.hidden = false;
  box.dataset.state = poseOf(performance.now());
  clearTimeout(doneTimer);
  doneTimer = setTimeout(() => {
    endDone();
    since.at = performance.now();
    wake();
  }, DONE_MS);
  wake();
}

/** Whether the "done" beat is still showing. */
export const isCheering = () => isDone(performance.now()) && state === "idle";

/** The owner is typing (or stopped): an idle crew member perks up and listens. */
export function listenWorkshop(on) {
  if (listening === on) return;
  listening = on;
  since.at = performance.now();
  wake();
}

/** A beat in the chat the robot reacts to: "heard" when you send, "replied" when its answer lands. */
export function nudgeWorkshop(name) {
  effect.name = name;
  effect.at = performance.now();
  wake();
}

/** Empties the strip when another house opens, so its crew never shows in this one. */
export function hideWorkshop() {
  endDone();
  state = "idle";
  kind = "idle";
  effect.name = null;
  listening = false;
  box.hidden = true;
  delete box.dataset.state;
}
