import { agentBoxAt, agentPicturesFor, agentPoints, agentWorkPicturesFor, AGENT_WIDTH } from "../characters/agent";
import { drawSprite, fillRect, setPixel, type ColourName, type Sprite, type Surface } from "../engine";
import type { CrewFigure } from "./walks";
import type { CrewTask } from "./work";

// Drawing a crew member at a job: the robot in the pose the job wants, and
// the job's props and little effects (sparks, sawdust, steam, smoke) drawn
// straight onto the plaza a pixel at a time. Every effect comes from the time
// into the job alone, and nothing here builds anything a frame: it is drawn
// for up to nine workers at once, every frame.

/** Jobs seen from the front, whichever way the worker's station faces. */
const FRONT_TASKS: ReadonlySet<CrewTask> = new Set([
  "reading the blueprint",
  "coffee break",
  "smoke break",
  "yawning",
  "wiping sweat",
  "stretching",
  "checking the phone",
]);

// The figure being drawn: its box on the plaza and whether it is mirrored.
let target: Surface;
let left = 0;
let top = 0;
let mirrored = false;

function at(x: number): number {
  return mirrored ? left + AGENT_WIDTH - 1 - x : left + x;
}

function dot(x: number, y: number, colour: ColourName): void {
  setPixel(target, at(x), top + y, colour);
}

function block(x: number, y: number, width: number, height: number, colour: ColourName): void {
  fillRect(target, mirrored ? left + AGENT_WIDTH - x - width : left + x, top + y, width, height, colour);
}

function placeBox(figure: CrewFigure, view: "side" | "down", lift: number): void {
  const facing = view === "down" ? "down" : figure.facing;
  const box = agentBoxAt(figure.at, facing);
  left = box.x;
  top = box.y - lift;
  mirrored = facing === "left";
}

function sprite(picture: Sprite): void {
  drawSprite(target, picture, left, top, { flipX: mirrored });
}

/** A to-and-fro from 0 up to `most` and back, once every `periodMs`. */
function swing(ms: number, periodMs: number, most: number): number {
  const phase = (ms % periodMs) / periodMs;
  return Math.round((phase < 0.5 ? phase * 2 : 2 - phase * 2) * most);
}

function drawLadder(figure: CrewFigure): void {
  const ladder = figure.ladder;
  if (ladder === null) return;
  const height = ladder.bottom - ladder.top + 1;
  fillRect(target, ladder.x - 2, ladder.top, 1, height, "wood");
  fillRect(target, ladder.x + 2, ladder.top, 1, height, "wood");
  for (let row = ladder.top + 2; row <= ladder.bottom; row += 3) fillRect(target, ladder.x - 1, row, 3, 1, "bark");
}

/** Draws one crew member out in the plaza: walking, or at a job with its props. */
export function drawCrewFigure(surface: Surface, figure: CrewFigure): void {
  target = surface;
  drawLadder(figure);
  const task = figure.task;
  if (task === null || task === "carrying") {
    drawPlain(figure);
    if (task === "carrying") drawBoard(figure);
    return;
  }
  const ms = figure.msIntoTask;
  const work = agentWorkPicturesFor(figure.look);
  const standing = agentPicturesFor(figure.look).emptyHanded.standing;
  // A slumped worker's head sits a row lower, and so does everything on its face.
  const sunk = figure.look.tiredness === "slumped" ? 1 : 0;
  if (FRONT_TASKS.has(task)) placeBox(figure, "down", 0);
  else placeBox(figure, "side", task === "painting" ? PAINT_LADDER_ROWS : 0);

  switch (task) {
    case "hammering":
      return drawHammering(ms, work.armUp, work.armOut);
    case "painting":
      return drawPainting(ms, work.armUp, work.armOut);
    case "sawing":
      return drawSawing(ms, work.armOut);
    case "welding":
      return drawWelding(ms, work.armOut, sunk);
    case "sweeping":
      return drawSweeping(ms, work.armOut);
    case "measuring":
      return drawMeasuring(ms, work.armOut);
    case "reading the blueprint":
      return drawBlueprint(ms, standing.down, sunk);
    case "coffee break":
      return drawCoffee(ms, standing.down, work.handToMouth);
    case "smoke break":
      return drawSmoke(ms, standing.down, work.handToMouth, sunk);
    case "yawning":
      return drawYawn(ms, standing.down, work.armsUp, sunk);
    case "wiping sweat":
      return drawSweat(ms, standing.down, work.handToMouth);
    case "stretching":
      return drawStretch(ms, standing.down, work.armsUp);
    case "checking the phone":
      return drawPhone(ms, standing.down);
  }
}

function drawPlain(figure: CrewFigure): void {
  const pictures = agentPicturesFor(figure.look).emptyHanded;
  const view = figure.facing === "up" || figure.facing === "down" ? figure.facing : "side";
  const picture = figure.stride === null ? pictures.standing[view] : pictures.walking[view][figure.stride];
  const box = agentBoxAt(figure.at, figure.facing);
  left = box.x;
  top = box.y;
  mirrored = figure.facing === "left";
  sprite(picture);
}

/** A plank on its shoulder, sticking out front and back. */
function drawBoard(figure: CrewFigure): void {
  const sideways = figure.facing === "left" || figure.facing === "right";
  if (sideways) {
    block(-1, 10, 21, 2, "wood");
    block(-1, 10, 21, 1, "sand");
  } else {
    block(2, 10, 15, 2, "wood");
    block(2, 10, 15, 1, "sand");
  }
}

const HAMMER_PERIOD_MS = 520;
const HAMMER_DOWN_FROM_MS = 340;
const IMPACT_MS = 110;

function drawHammering(ms: number, raised: Sprite, down: Sprite): void {
  const phase = ms % HAMMER_PERIOD_MS;
  const hand = agentPoints.hand;
  if (phase < HAMMER_DOWN_FROM_MS) {
    sprite(raised);
    block(hand.up.x, hand.up.y - 3, 1, 3, "wood");
    block(hand.up.x - 1, hand.up.y - 5, 3, 2, "slate");
    return;
  }
  sprite(down);
  block(hand.out.x + 1, hand.out.y, 3, 1, "wood");
  block(hand.out.x + 3, hand.out.y + 1, 2, 3, "slate");
  if (phase - HAMMER_DOWN_FROM_MS < IMPACT_MS) {
    dot(hand.out.x + 6, hand.out.y + 1, "cream");
    dot(hand.out.x + 6, hand.out.y + 4, "cream");
    dot(hand.out.x + 5, hand.out.y - 1, "lamp");
  }
}

/** Painting, it stands on a step ladder this many rows up. */
const PAINT_LADDER_ROWS = 6;
const ROLLER_PERIOD_MS = 1600;
const ROLLER_REACH = 14;

function drawPainting(ms: number, raised: Sprite, out: Sprite): void {
  // The step ladder, under its feet on the ground.
  const ground = PAINT_LADDER_ROWS;
  block(5, 18 + ground, 1, PAINT_LADDER_ROWS, "wood");
  block(11, 18 + ground, 1, PAINT_LADDER_ROWS, "wood");
  block(5, 18 + ground, 7, 1, "bark");
  block(6, 21 + ground, 5, 1, "wood");

  const rollerTop = swing(ms, ROLLER_PERIOD_MS, ROLLER_REACH) - 4;
  const isHigh = rollerTop < 4;
  sprite(isHigh ? raised : out);
  const hand = isHigh ? agentPoints.hand.up : agentPoints.hand.out;
  // Fresh paint from the lowest the roller goes up to where it is now.
  block(18, rollerTop, 2, ROLLER_REACH + 2 - rollerTop, "peach");
  block(hand.x + 1, hand.y, 3, 1, "stone");
  const poleTop = Math.min(hand.y, rollerTop + 2);
  block(16, poleTop, 1, Math.abs(hand.y - (rollerTop + 2)) + 1, "stone");
  block(17, rollerTop, 2, 4, "cream");
  block(17, rollerTop, 2, 1, "ink");
  block(17, rollerTop + 3, 2, 1, "ink");
}

const SAW_PERIOD_MS = 360;
const SAWDUST_GRAINS = 3;
const SAWDUST_LIFE_MS = 700;

function drawSawing(ms: number, out: Sprite): void {
  // A sawhorse with the plank across it.
  block(14, 19, 1, 5, "bark");
  block(21, 19, 1, 5, "bark");
  block(12, 17, 12, 2, "wood");
  block(12, 17, 12, 1, "sand");
  sprite(out);
  const stroke = swing(ms, SAW_PERIOD_MS, 3);
  block(14 + stroke, 15, 5, 1, "cloud");
  block(14 + stroke, 16, 5, 1, "stone");
  dot(13, 15, "wood");
  for (let grain = 0; grain < SAWDUST_GRAINS; grain += 1) {
    const age = (ms + grain * 233) % SAWDUST_LIFE_MS;
    dot(18 + ((grain + Math.floor(age / 350)) % 3) - 1, 19 + Math.floor(age / 140), "sand");
  }
}

const SPARKS = 6;
const SPARK_LIFE_MS = 420;
const sparkWays: readonly (readonly [number, number])[] = [
  [1, -1],
  [2, 0],
  [1, 1],
  [0, -1],
  [2, -1],
  [-1, -1],
];

function drawWelding(ms: number, out: Sprite, sunk: number): void {
  sprite(out);
  // The mask down over its eye.
  block(9, 4 + sunk, 4, 4, "slate");
  block(10, 5 + sunk, 2, 1, "teal");
  const hand = agentPoints.hand.out;
  block(hand.x + 1, hand.y, 3, 1, "stone");
  const tip = { x: hand.x + 5, y: hand.y };
  dot(tip.x, tip.y, Math.floor(ms / 60) % 2 === 0 ? "cream" : "lamp");
  dot(tip.x + 1, tip.y - 1, "lamp");
  for (let spark = 0; spark < SPARKS; spark += 1) {
    const age = (ms + spark * 97) % SPARK_LIFE_MS;
    const flown = Math.floor(age / 70);
    const [across, up] = sparkWays[spark];
    const colour: ColourName = age < 140 ? "cream" : age < 280 ? "lamp" : "sunset";
    dot(tip.x + across * flown, tip.y + up * flown + Math.floor((flown * flown) / 4), colour);
  }
}

const SWEEP_PERIOD_MS = 900;

function drawSweeping(ms: number, out: Sprite): void {
  sprite(out);
  const sway = swing(ms, SWEEP_PERIOD_MS, 2) - 1;
  for (let row = 0; row < 6; row += 1) dot(14 + Math.floor(row / 2) + (row >= 3 ? sway : 0), 15 + row, "wood");
  block(15 + sway, 21, 4, 2, "sand");
  block(15 + sway, 23, 4, 1, "bark");
  const puff = Math.floor(ms / 150) % 3;
  if (puff < 2) dot(19 + sway + puff, 22 - puff, "mist");
}

const TAPE_PERIOD_MS = 3000;
const TAPE_OUT_MS = 2000;
const TAPE_HOLD_MS = 600;
const TAPE_LONGEST = 14;

function drawMeasuring(ms: number, out: Sprite): void {
  sprite(out);
  const hand = agentPoints.hand.out;
  const phase = ms % TAPE_PERIOD_MS;
  const length =
    phase < TAPE_OUT_MS
      ? Math.round((phase / TAPE_OUT_MS) * TAPE_LONGEST)
      : phase < TAPE_OUT_MS + TAPE_HOLD_MS
        ? TAPE_LONGEST
        : Math.round((1 - (phase - TAPE_OUT_MS - TAPE_HOLD_MS) / (TAPE_PERIOD_MS - TAPE_OUT_MS - TAPE_HOLD_MS)) * TAPE_LONGEST);
  block(hand.x, hand.y - 1, 3, 3, "ink");
  block(hand.x + 1, hand.y, 1, 1, "lamp");
  if (length > 0) block(hand.x + 3, hand.y - length, 1, length, "lamp");
  for (let mark = 3; mark <= length; mark += 3) dot(hand.x + 4, hand.y - mark, "ink");
}

const SQUINT_PERIOD_MS = 2500;
const SQUINT_MS = 900;

function drawBlueprint(ms: number, standing: Sprite, sunk: number): void {
  sprite(standing);
  const squinting = ms % SQUINT_PERIOD_MS < SQUINT_MS;
  // Squinting, it lifts the plan closer and narrows its eyes at it.
  const lift = squinting ? 2 : 0;
  block(3, 13 - lift, 13, 7, "ink");
  block(4, 14 - lift, 11, 5, "teal");
  block(5, 15 - lift, 4, 1, "cream");
  block(10, 15 - lift, 3, 2, "cream");
  block(5, 17 - lift, 7, 1, "cloud");
  if (squinting) {
    block(5, 5 + sunk, 2, 1, "ink");
    block(10, 5 + sunk, 2, 1, "ink");
  }
}

const SIP_PERIOD_MS = 3200;
const SIP_MS = 900;
const STEAM_WISPS = 2;
const STEAM_LIFE_MS = 900;

function drawCoffee(ms: number, standing: Sprite, handUp: Sprite): void {
  const sipping = ms % SIP_PERIOD_MS < SIP_MS;
  sprite(sipping ? handUp : standing);
  const mug = sipping ? { x: 10, y: 7 } : { x: 13, y: 16 };
  block(mug.x, mug.y, 4, 4, "ink");
  block(mug.x + 1, mug.y + 1, 2, 2, "cream");
  dot(mug.x + 1, mug.y + 1, "wood");
  for (let wisp = 0; wisp < STEAM_WISPS; wisp += 1) {
    const age = (ms + wisp * 450) % STEAM_LIFE_MS;
    if (age >= 750) continue;
    dot(mug.x + 1 + ((Math.floor(age / 300) + wisp) % 2), mug.y - 1 - Math.floor(age / 150), "mist");
  }
}

const DRAG_PERIOD_MS = 2400;
const DRAG_MS = 700;
const PUFFS = 5;
const PUFF_LIFE_MS = 1800;
const PUFF_RISE_MS = 180;
const puffDrift: readonly number[] = [0, 1, 1, 0, -1, 0];

function drawSmoke(ms: number, standing: Sprite, handUp: Sprite, sunk: number): void {
  const dragging = ms % DRAG_PERIOD_MS < DRAG_MS;
  sprite(dragging ? handUp : standing);
  const tip = { x: agentPoints.cigaretteTip.down.x, y: agentPoints.cigaretteTip.down.y + sunk };
  block(tip.x - 2, tip.y, 2, 1, "cream");
  // The ember glows bright while it draws on it.
  dot(tip.x, tip.y, dragging && Math.floor(ms / 120) % 2 === 0 ? "lamp" : "ember");
  for (let puff = 0; puff < PUFFS; puff += 1) {
    const age = (ms + puff * (PUFF_LIFE_MS / PUFFS)) % PUFF_LIFE_MS;
    if (age > ms) continue;
    const risen = Math.floor(age / PUFF_RISE_MS);
    const colour: ColourName = risen < 3 ? "cloud" : risen < 7 ? "mist" : "stone";
    dot(tip.x + puffDrift[risen % puffDrift.length] + Math.floor(risen / 3), tip.y - 1 - risen, colour);
  }
}

const YAWN_PERIOD_MS = 4000;
const YAWN_MS = 1800;

function drawYawn(ms: number, standing: Sprite, armsUp: Sprite, sunk: number): void {
  const phase = ms % YAWN_PERIOD_MS;
  const yawning = phase < YAWN_MS;
  const wide = phase > 400 && phase < YAWN_MS - 300;
  sprite(wide ? armsUp : standing);
  if (!yawning) return;
  const mouth = { x: agentPoints.mouth.x, y: agentPoints.mouth.y + sunk };
  // Eyes screwed shut, mouth wide.
  block(5, 5 + sunk, 2, 2, "stone");
  block(10, 5 + sunk, 2, 2, "stone");
  if (wide) {
    block(mouth.x - 1, mouth.y - 1, 3, 3, "ink");
    dot(mouth.x, mouth.y, "plum");
  } else {
    block(mouth.x - 1, mouth.y, 2, 1, "ink");
  }
}

const WIPE_PERIOD_MS = 2000;
const WIPE_MS = 1000;
const DROP_LIFE_MS = 1000;

function drawSweat(ms: number, standing: Sprite, handUp: Sprite): void {
  sprite(ms % WIPE_PERIOD_MS < WIPE_MS ? handUp : standing);
  for (let drop = 0; drop < 2; drop += 1) {
    const age = (ms + drop * 500) % DROP_LIFE_MS;
    const x = drop === 0 ? 2 : 15;
    const y = 3 + Math.floor(age / 125);
    dot(x, y, "cyan");
    if (age < 500) dot(x, y - 1, "cloud");
  }
}

const STRETCH_PERIOD_MS = 3000;
const STRETCH_MS = 1800;
const POP_MS = 300;

function drawStretch(ms: number, standing: Sprite, armsUp: Sprite): void {
  const phase = ms % STRETCH_PERIOD_MS;
  sprite(phase < STRETCH_MS ? armsUp : standing);
  if (phase >= STRETCH_MS && phase < STRETCH_MS + POP_MS) {
    // The back pops: a little crack at each hip.
    dot(1, 16, "cream");
    dot(2, 18, "cream");
    dot(17, 16, "cream");
    dot(18, 18, "cream");
  }
}

function drawPhone(ms: number, standing: Sprite): void {
  sprite(standing);
  block(7, 14, 5, 6, "ink");
  block(8, 15, 3, 4, "cyan");
  block(8, 15 + (Math.floor(ms / 400) % 4), 3, 1, "cream");
  dot(6, 17, "cloud");
  dot(12, 17, "cloud");
}
