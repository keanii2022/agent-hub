// Inside the house (step 61k): a strip at the top of the chat showing the
// crew member whose turn it is, at the bench. Hammering under a lit lamp while
// they work, turned to the glass with a "!" when they need you, a smoke under
// a dim lamp when they rest, and arms up with a "Done" tag when a turn ends.
// The crew are the village's own sprites, the ones on the street's roofs.
// One canvas; it animates only while shown, the page is visible and motion is
// allowed, and otherwise draws a still pose once per change.

import { crew, engine, plaza } from "/village/index.js";
import { timeOfDay, tirednessAt } from "/phone/street-look.js";

const palette = engine.palette;
const FRAME_MS = 1000 / 15;
/** Village rows the strip wants: the crew member, a floor under them and a little headroom. Its CSS height sets the pixel size, 3x on a phone. */
const SCENE_ROWS = 32;
const DONE_MS = 4000;
const SCRATCH = { width: 40, height: 40, feetX: 12, feetY: 34 };
/** The agent sprite's feet row inside its 20x24 box, as the village draws it. */
const FEET_ROW = 23;
const WINDOW_SKY = { dawn: ["rose", "peach"], day: ["cyan", "cloud"], dusk: ["mauve", "sunset"], night: ["ink", "night"] };
const CODE_COLOURS = ["teal", "peach", "lime", "violet", "cloud"];

let box = null;
let canvas = null;
let tag = null;
let pixelRatio = 1;
let cssScale = 3;
let width = 0;
let rows = 0;
let state = "idle";
let colour = "cloud";
let doneUntil = 0;
let doneTimer = 0;
let frameId = 0;
let lastFrameAt = -Infinity;
const since = { at: 0 };
const scratch = { surface: null, canvas: null };
const motion = matchMedia("(prefers-reduced-motion: reduce)");

const fill = (pen, name, x, y, across, down) => {
  pen.fillStyle = palette[name];
  pen.fillRect(x, y, across, down);
};

function colourNameOf(who) {
  return plaza.plazaLayout.cottages.find((cottage) => cottage.name === who?.agent)?.colour ?? "cloud";
}

const isDone = (now) => now < doneUntil;
/** What the strip shows now: the house's state, or the few seconds of "done" after a turn. */
const poseOf = (now) => (isDone(now) && state === "idle" ? "done" : state);

// ---- the room

function drawRoom(pen, lampLit) {
  const floor = rows - 5;
  fill(pen, "night", 0, 0, width, floor);
  for (let y = 5; y < floor - 8; y += 6) fill(pen, "dusk", 0, y, width, 1);
  // Wainscot along the foot of the wall, then floorboards.
  fill(pen, "bark", 0, floor - 8, width, 8);
  fill(pen, "wood", 0, floor - 8, width, 1);
  for (let x = 3; x < width; x += 9) fill(pen, "ink", x, floor - 7, 1, 7);
  fill(pen, "wood", 0, floor, width, rows - floor);
  fill(pen, "clay", 0, floor, width, 1);
  for (let x = 6; x < width; x += 14) fill(pen, "bark", x, floor + 2 + (x % 3), 7, 1);
  // A window to the street, in the phone's own time of day.
  const [sky, low] = WINDOW_SKY[timeOfDay(new Date())];
  const pane = { x: Math.round(width * 0.06), y: 4, width: 20, height: Math.min(14, floor - 14) };
  fill(pen, "wood", pane.x - 2, pane.y - 2, pane.width + 4, pane.height + 4);
  fill(pen, sky, pane.x, pane.y, pane.width, pane.height);
  fill(pen, low, pane.x, pane.y + pane.height - 4, pane.width, 4);
  fill(pen, "moss", pane.x, pane.y + pane.height - 2, pane.width, 2);
  fill(pen, "wood", pane.x + pane.width / 2 - 1, pane.y, 1, pane.height);
  fill(pen, "wood", pane.x, pane.y + Math.floor(pane.height / 2), pane.width, 1);
  if (sky === "ink") fill(pen, "cream", pane.x + 4, pane.y + 3, 1, 1);
  // A shelf with jars on the far wall.
  const shelf = { x: width - 26, y: 9 };
  fill(pen, "wood", shelf.x, shelf.y, 22, 2);
  fill(pen, "bark", shelf.x + 1, shelf.y + 2, 1, 3);
  fill(pen, "bark", shelf.x + 20, shelf.y + 2, 1, 3);
  [["teal", 2, 5], ["rose", 7, 4], ["lamp", 12, 6], ["violet", 17, 3]].forEach(([jar, x, high]) => fill(pen, jar, shelf.x + x, shelf.y - high, 3, high));
  if (!lampLit) {
    pen.globalAlpha = 0.35;
    fill(pen, "ink", 0, 0, width, rows);
    pen.globalAlpha = 1;
  }
}

/** The bench, its screen and its lamp. `feetX` is where the crew member stands, just left of it. */
function drawBench(pen, feetX, pose, now, still) {
  const floor = rows - 5;
  const top = floor - 9;
  const left = feetX + 8;
  const benchWidth = Math.min(40, width - left - 30);
  const lampLit = pose !== "idle";
  // The lamp's pool of light on the wall and the bench.
  const lampX = left + 3;
  if (lampLit) {
    for (const [reach, glow, alpha] of [[16, "sunset", 0.08], [9, "lamp", 0.14]]) {
      pen.globalAlpha = alpha;
      for (let y = -reach; y <= reach; y += 1) {
        const across = Math.round(Math.sqrt(reach * reach - y * y) * 1.4);
        fill(pen, glow, lampX + 4 - across, top - 4 + y, across * 2 + 1, 1);
      }
    }
    pen.globalAlpha = 1;
  }
  fill(pen, "clay", left, top, benchWidth, 1);
  fill(pen, "wood", left, top + 1, benchWidth, 2);
  fill(pen, "bark", left, top + 3, benchWidth, 1);
  fill(pen, "bark", left + 2, top + 4, 2, floor - top - 4);
  fill(pen, "bark", left + benchWidth - 4, top + 4, 2, floor - top - 4);
  // The desk lamp: a base, an arm, a shade over the bench.
  fill(pen, "slate", lampX - 1, top - 1, 4, 1);
  fill(pen, "stone", lampX, top - 9, 1, 8);
  fill(pen, "stone", lampX + 1, top - 10, 3, 1);
  fill(pen, lampLit ? "sunset" : "slate", lampX + 3, top - 11, 5, 2);
  fill(pen, lampLit ? "lamp" : "stone", lampX + 4, top - 9, 3, 1);
  if (lampLit) fill(pen, "cream", lampX + 5, top - 8, 1, 1);
  // The screen: code running while they work.
  const screen = { x: left + 18, y: top - 13, width: 17, height: 11 };
  fill(pen, "slate", screen.x - 1, screen.y - 1, screen.width + 2, screen.height + 2);
  fill(pen, "slate", screen.x + 7, screen.y + screen.height + 1, 3, 1);
  fill(pen, "ink", screen.x, screen.y, screen.width, screen.height);
  if (pose === "working") {
    const scroll = still ? 0 : Math.floor(now / 180);
    for (let line = 0; line < 5; line += 1) {
      const seed = line + scroll;
      const indent = (seed * 7) % 3 === 0 ? 3 : 1;
      const length = 4 + ((seed * 5) % 9);
      fill(pen, CODE_COLOURS[seed % CODE_COLOURS.length], screen.x + indent, screen.y + 1 + line * 2, Math.min(length, screen.width - indent - 1), 1);
    }
    if (still || Math.floor(now / 400) % 2 === 0) fill(pen, "cream", screen.x + 2, screen.y + 9, 2, 1);
  } else if (pose === "done") {
    // A tick on the screen.
    [[5, 5], [6, 6], [7, 7], [8, 6], [9, 5], [10, 4], [11, 3]].forEach(([x, y]) => fill(pen, "grass", screen.x + x, screen.y + y, 1, 2));
  } else if (pose === "needs-you") {
    fill(pen, "lamp", screen.x + 8, screen.y + 2, 1, 5);
    fill(pen, "lamp", screen.x + 8, screen.y + 8, 1, 1);
  } else {
    fill(pen, "slate", screen.x + 2, screen.y + 2, 1, 1);
  }
  // A plank on the bench where the hammer lands.
  fill(pen, "sand", left + 1, top - 1, 11, 1);
  return { left, top, screen };
}

// ---- the crew member

function drawFigure(pen, figure, feet) {
  if (scratch.surface === null) {
    scratch.surface = engine.createSurface(SCRATCH.width, SCRATCH.height);
    scratch.canvas = document.createElement("canvas");
    scratch.canvas.width = SCRATCH.width;
    scratch.canvas.height = SCRATCH.height;
  }
  scratch.surface.pixels.fill(0);
  crew.drawCrewFigure(scratch.surface, { ...figure, at: { x: SCRATCH.feetX, y: SCRATCH.feetY }, depthY: 0, ladder: null, stride: null });
  scratch.canvas.getContext("2d").putImageData(new ImageData(scratch.surface.pixels, SCRATCH.width, SCRATCH.height), 0, 0);
  pen.drawImage(scratch.canvas, feet.x - SCRATCH.feetX, feet.y - SCRATCH.feetY);
}

const TASKS = { working: ["hammering", "right"], "needs-you": [null, "down"], idle: ["smoke break", "down"], done: ["stretching", "down"] };

/** A little "!" card beside their head, the street's badge in pixels. */
function drawCall(pen, x, y) {
  fill(pen, "ink", x - 1, y - 1, 7, 11);
  fill(pen, "lamp", x, y, 5, 9);
  fill(pen, "cream", x, y, 5, 1);
  fill(pen, "ink", x + 2, y + 2, 1, 4);
  fill(pen, "ink", x + 2, y + 7, 1, 1);
  fill(pen, "ink", x + 6, y + 6, 1, 1);
}

/** Sparks off the hammer and bits of code rising off the screen. */
function drawSparks(pen, bench, now) {
  for (let at = 0; at < 6; at += 1) {
    const age = ((now / 900 + at / 6) % 1);
    const fromScreen = at % 2 === 0;
    const x = fromScreen ? bench.screen.x + 3 + ((at * 5) % 11) : bench.left + 4 + (at % 3);
    const y = (fromScreen ? bench.screen.y - 1 : bench.top - 2) - Math.round(age * 8);
    pen.globalAlpha = 1 - age;
    fill(pen, fromScreen ? CODE_COLOURS[at % CODE_COLOURS.length] : age < 0.4 ? "cream" : "lamp", x + (fromScreen ? 0 : Math.round(Math.sin(at + age * 6) * 2)), y, 1, 1);
  }
  pen.globalAlpha = 1;
}

/** A few twinkles round their raised arms. */
function drawCheer(pen, feet, now, still) {
  const twinkle = still ? 0 : Math.floor(now / 200) % 2;
  for (const [x, y] of [[-8, -22], [10, -25], [-4, -28], [13, -16]]) {
    const big = (x + y + twinkle) % 2 === 0;
    fill(pen, "lamp", feet.x + x, feet.y + y, 1, 1);
    if (big) {
      fill(pen, "cream", feet.x + x - 1, feet.y + y, 1, 1);
      fill(pen, "cream", feet.x + x + 1, feet.y + y, 1, 1);
      fill(pen, "cream", feet.x + x, feet.y + y - 1, 1, 1);
      fill(pen, "cream", feet.x + x, feet.y + y + 1, 1, 1);
    }
  }
}

function draw(now) {
  const still = motion.matches;
  const pose = poseOf(now);
  const pen = canvas.getContext("2d");
  pen.setTransform(1, 0, 0, 1, 0, 0);
  pen.imageSmoothingEnabled = false;
  pen.setTransform(cssScale * pixelRatio, 0, 0, cssScale * pixelRatio, 0, 0);
  drawRoom(pen, pose !== "idle");
  const feet = { x: Math.round(width * 0.36), y: rows - 3 };
  const bench = drawBench(pen, feet.x, pose, now, still);
  const [task, facing] = TASKS[pose];
  const ms = still ? 0 : Math.round(now - since.at);
  drawFigure(pen, { name: "workshop", facing, look: { stripe: colour, bulb: colour, isWornOut: false, tiredness: tirednessAt(new Date()) }, task, msIntoTask: ms }, feet);
  if (pose === "working" && !still) drawSparks(pen, bench, now);
  if (pose === "needs-you") drawCall(pen, feet.x - 17, feet.y - FEET_ROW - (still ? 0 : Math.floor(now / 450) % 2) + 2);
  if (pose === "done") drawCheer(pen, feet, now, still);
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

/** Puts the strip on the page: `element` holds a canvas and the "Done" tag. */
export function startWorkshop(element) {
  box = element;
  canvas = element.querySelector("canvas");
  tag = element.querySelector(".done-tag");
  new ResizeObserver(fit).observe(element);
  document.addEventListener("visibilitychange", wake);
  motion.addEventListener("change", wake);
}

/** Shows the house's crew member for its state: "working", "needs-you" or "idle". */
export function showWorkshop(nextState, who) {
  const nextColour = colourNameOf(who);
  box.hidden = false;
  if (nextState !== state) since.at = performance.now();
  if (nextState !== "idle") endDone();
  state = nextState;
  colour = nextColour;
  box.dataset.state = poseOf(performance.now());
  wake();
}

function endDone() {
  clearTimeout(doneTimer);
  doneUntil = 0;
  tag.hidden = true;
  if (box.dataset.state === "done") box.dataset.state = state;
}

/** The beat when a turn ends: arms up and a "Done" tag for a few seconds, then back to resting. */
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

/** Empties the strip when another house opens, so its crew never shows in this one. */
export function hideWorkshop() {
  endDone();
  state = "idle";
  box.hidden = true;
  delete box.dataset.state;
}
