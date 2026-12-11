import {
  colourAt,
  drawSprite,
  drawText,
  fillRect,
  measureText,
  setPixel,
  type ColourName,
  type Surface,
} from "../engine";
import {
  drawInDepthOrder,
  drawPlazaAir,
  drawPlazaGround,
  plazaDrawables,
  type Drawable,
} from "../plaza/draw";
import type { Rect } from "../plaza/layout";
import type { PlazaState } from "../plaza/state";
import { DOOR_LIGHT, ROOF_ROWS, ROWS_ABOVE_ROOF, bodySprite, glassOfWindow, paintWindowBars } from "./builds";
import { villageHouses } from "./village";
import type { PlacedHouse } from "./place";
import { propSprites } from "./props";
import { drawPlate, drawSign, plateSizeFor, type PlateColours } from "./signs";
import { defaultHouseStatus, houseStateAt, type HouseState, type StatusOf } from "./state";

const shadedGround: Partial<Record<ColourName, ColourName>> = {
  grass: "leaf",
  leaf: "moss",
  moss: "pine",
  pine: "night",
  clay: "wood",
  wood: "bark",
};

const litGround: Partial<Record<ColourName, ColourName>> = {
  night: "pine",
  pine: "moss",
  moss: "leaf",
  leaf: "grass",
};

function retone(surface: Surface, x: number, y: number, tones: Partial<Record<ColourName, ColourName>>): void {
  const colour = colourAt(surface, x, y);
  const toned = colour ? tones[colour] : undefined;
  if (toned) setPixel(surface, x, y, toned);
}

const SHADOW_ROWS = 3;
/** How far the shadow reaches past each wall on its first row, so its ends fade instead of stopping square. */
const SHADOW_SPREAD = 2;

/**
 * The house keeps the last light off the yard in front of its wall: solid at
 * the wall, then a chequer, then a sprinkle, wider than the house at the top.
 */
function drawShadowOnYard(surface: Surface, house: PlacedHouse): void {
  const top = house.body.y + house.body.height;
  for (let row = 0; row < SHADOW_ROWS; row += 1) {
    const y = top + row;
    const spread = SHADOW_SPREAD - row;
    for (let x = house.body.x + 1 - spread; x < house.body.x + house.body.width - 1 + spread; x += 1) {
      const outsideWall = x <= house.body.x || x >= house.body.x + house.body.width - 2;
      const solid = row === 0 && !outsideWall;
      if (!solid && row < 2 && (x + y) % 2 !== 0) continue;
      if (row === 2 && (x + 2 * y) % 4 !== 0) continue;
      retone(surface, x, y, shadedGround);
    }
  }
}

/** A busy house's lit windows throw warm light on the yard under them. */
function drawWindowLightOnYard(surface: Surface, house: PlacedHouse, litWindows: number): void {
  const top = house.body.y + house.body.height;
  for (let index = 0; index < litWindows && index < house.windows.length; index += 1) {
    const window = house.windows[index];
    for (let row = 0; row < SHADOW_ROWS; row += 1) {
      const y = top + row;
      for (let x = window.x + row; x < window.x + window.width - row; x += 1) {
        if ((x + y) % 2 !== 0) continue;
        retone(surface, x, y, litGround);
      }
    }
  }
}

const SCAFFOLD_WIDTH = 5;
/** Rows between the scaffold's planks: about one storey of a crew member's height. */
const SCAFFOLD_LIFT_ROWS = 11;

/**
 * Poles and planks against the left wall, outside the house, so nothing that
 * stands at the walls, on the roof or by the door is covered.
 */
function drawScaffold(surface: Surface, house: PlacedHouse): void {
  const left = house.body.x - SCAFFOLD_WIDTH;
  const right = house.body.x - 1;
  const top = house.body.y + ROOF_ROWS - 3;
  const bottom = house.footY;
  fillRect(surface, left, top, 1, bottom - top + 1, "mist");
  fillRect(surface, right, top, 1, bottom - top + 1, "mist");
  for (let plankY = top; plankY < bottom - 2; plankY += SCAFFOLD_LIFT_ROWS) {
    fillRect(surface, left - 1, plankY, SCAFFOLD_WIDTH + 3, 1, "sand");
    fillRect(surface, left - 1, plankY + 1, SCAFFOLD_WIDTH + 3, 1, "wood");
    setPixel(surface, left - 1, plankY, "ink");
    setPixel(surface, left - 1, plankY + 1, "ink");
    // One brace across each lift keeps the frame from looking like a ladder.
    const braceRows = Math.min(SCAFFOLD_LIFT_ROWS, bottom - plankY) - 2;
    for (let step = 0; step < braceRows; step += 1) {
      const x = left + 1 + Math.floor((step * (SCAFFOLD_WIDTH - 2)) / braceRows);
      setPixel(surface, x, plankY + 2 + step, "mist");
    }
  }
}

const SMOKE_PUFFS = 4;
const SMOKE_LIFE_MS = 3200;
const SMOKE_RISE_ROWS = 10;
/** The sign's glow spills this many rows above its board. */
const SIGN_GLOW_ROWS = 3;
/** Where the smoke leaves the roof, from the body's top left: behind the sign, which hides the chimney pot. */
const SMOKE_FROM = { x: 46, y: -4 };

/**
 * Puffs rising off the roof and leaning away on the breeze. The sign stands
 * in front of the chimney, so the puffs start where they clear the board and
 * its glow.
 */
function drawChimneySmoke(surface: Surface, house: PlacedHouse, timeMs: number): void {
  const fromX = house.body.x + SMOKE_FROM.x;
  const chimneyTop = house.body.y + SMOKE_FROM.y;
  const fromY = house.sign ? Math.min(chimneyTop, house.sign.board.y - SIGN_GLOW_ROWS - 1) : chimneyTop;
  for (let puff = 0; puff < SMOKE_PUFFS; puff += 1) {
    const age = (timeMs + house.listOrder * 700 + (puff * SMOKE_LIFE_MS) / SMOKE_PUFFS) % SMOKE_LIFE_MS;
    const part = age / SMOKE_LIFE_MS;
    const x = Math.round(fromX + part * part * 6 + Math.sin(part * 9 + puff));
    const y = Math.round(fromY - part * SMOKE_RISE_ROWS);
    if (part < 0.4) {
      fillRect(surface, x - 1, y, 3, 2, "mist");
      setPixel(surface, x, y - 1, "mist");
      setPixel(surface, x - 1, y, "cloud");
      setPixel(surface, x + 1, y + 1, "stone");
    } else if (part < 0.75) {
      fillRect(surface, x, y, 2, 2, "stone");
      setPixel(surface, x, y, "mist");
    } else {
      setPixel(surface, x, y, "slate");
    }
  }
}

function drawLitGlass(surface: Surface, glass: Rect): void {
  fillRect(surface, glass.x, glass.y, glass.width, glass.height, "lamp");
  fillRect(surface, glass.x, glass.y, glass.width, 1, "cream");
  fillRect(surface, glass.x, glass.y + glass.height - 2, glass.width, 2, "sunset");
}

/** A lamp turned low: someone is in, but not at work. No yellow in it, so it is never taken for a working window. */
function drawSoftGlass(surface: Surface, glass: Rect): void {
  fillRect(surface, glass.x, glass.y, glass.width, glass.height, "sunset");
  fillRect(surface, glass.x, glass.y + glass.height - 2, glass.width, 2, "clay");
}

function drawStep(surface: Surface, step: Rect): void {
  fillRect(surface, step.x, step.y, step.width, step.height, "ink");
  fillRect(surface, step.x + 1, step.y, step.width - 2, 1, "mist");
  fillRect(surface, step.x + 1, step.y + 1, step.width - 2, step.height - 1, "stone");
}

const FOR_SALE_LINE_STEP = 9;
const FOR_SALE_POST_WIDTH = 3;

function drawForSaleSign(surface: Surface, board: Rect, words: readonly string[], footY: number): void {
  const postLeft = board.x + (board.width - FOR_SALE_POST_WIDTH) / 2;
  const postTop = board.y - 2;
  fillRect(surface, postLeft, postTop, FOR_SALE_POST_WIDTH, footY - postTop + 1, "ink");
  fillRect(surface, postLeft + 1, postTop + 1, 1, footY - postTop - 1, "clay");

  fillRect(surface, board.x, board.y, board.width, board.height, "ink");
  fillRect(surface, board.x + 1, board.y + 1, board.width - 2, board.height - 2, "cream");
  fillRect(surface, board.x + 1, board.y + board.height - 2, board.width - 2, 1, "sand");
  words.forEach((word, line) => {
    const left = board.x + Math.floor((board.width - measureText(word).width) / 2);
    drawText(surface, word, left, board.y + 3 + line * FOR_SALE_LINE_STEP, "ember");
  });
}

const noteColours: PlateColours = { paper: "cloud", words: "slate" };

export function drawHouse(surface: Surface, house: PlacedHouse, state: HouseState, timeMs: number = 0): void {
  drawShadowOnYard(surface, house);
  if (state.isBusy) drawWindowLightOnYard(surface, house, state.litWindows);
  drawSprite(surface, bodySprite(house.build, state.isDark), house.body.x, house.body.y - ROWS_ABOVE_ROOF);

  if (!state.isDark) {
    drawLitGlass(surface, { ...DOOR_LIGHT, x: DOOR_LIGHT.x + house.body.x, y: DOOR_LIGHT.y + house.body.y });
    house.windows.slice(0, state.litWindows + state.softWindows).forEach((window, index) => {
      const glass = glassOfWindow(house.build, window);
      if (index < state.litWindows) drawLitGlass(surface, glass);
      else drawSoftGlass(surface, glass);
      paintWindowBars(surface, glass, "wood");
    });
  }
  drawStep(surface, house.step);
  if (state.isBusy) drawScaffold(surface, house);

  if (house.sign && state.sign) {
    drawSign(surface, house.sign, state.sign, state.badge, state.isPicked === true);
  }
  if (state.isBusy) drawChimneySmoke(surface, house, timeMs);
  if (state.note) {
    const plate = plateSizeFor(state.note);
    drawPlate(surface, state.note, house.noteSpot.x - (plate.width - 1) / 2, house.noteSpot.y, noteColours);
  }

  for (const prop of house.props) {
    const sprite = propSprites[prop.kind];
    drawSprite(surface, sprite, prop.at.x - Math.floor(sprite.width / 2), prop.at.y - sprite.height + 1);
  }
  if (house.forSaleBoard) drawForSaleSign(surface, house.forSaleBoard, house.boardWords, house.footY);
}

/** One thing to draw per house, to mix in with everything else standing in the plaza. */
export function houseDrawables(
  houses: readonly PlacedHouse[],
  timeMs: number,
  statusOf: StatusOf = defaultHouseStatus,
): Drawable[] {
  return houses.map((house) => ({
    footY: house.footY,
    draw: (surface: Surface) => drawHouse(surface, house, houseStateAt(house, timeMs, statusOf(house)), timeMs),
  }));
}

/**
 * The plaza with its houses standing in it: the picture on the home page.
 * `whoIsOut` is everyone walking or standing about, the manager for one; they
 * are drawn in depth order with everything else.
 */
export function drawVillage(
  surface: Surface,
  plaza: PlazaState,
  houses: readonly PlacedHouse[] = villageHouses,
  statusOf: StatusOf = defaultHouseStatus,
  whoIsOut: readonly Drawable[] = [],
): void {
  drawPlazaGround(surface, plaza);
  drawInDepthOrder(surface, [
    ...plazaDrawables(plaza),
    ...houseDrawables(houses, plaza.timeMs, statusOf),
    ...whoIsOut,
  ]);
  drawPlazaAir(surface, plaza);
}
