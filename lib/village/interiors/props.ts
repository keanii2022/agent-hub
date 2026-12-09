import { colourAt, drawText, fillRect, measureText, setPixel, type ColourName, type Surface } from "../engine";
import type { Rect } from "../plaza/layout";
import type { LookPropName } from "./looks";

// The pictures a look sheet can put in a room. Each prop has its own spot,
// measured from the first row of floor so it stands right in a room with one
// row of stations and in one with two. The wall above the floor is at most
// 37 rows tall (two rows of stations), so nothing here is taller than 34.

export type PropRoom = {
  /** The first row of floor: whatever stands on the floor has its feet on the row above. */
  readonly floorTop: number;
  readonly wall: Rect;
  /** The room's pinboard spot: its rows suit the room's shape. */
  readonly pinboard: Rect;
  /** The top of the long workbench, where small things stand; null in a room without one. */
  readonly benchTop: number | null;
};

/** The props drawn here. The window and wall lamps are the plain room's own, drawn with it. */
export type PictureProp = Exclude<LookPropName, "window" | "wall lamps">;

function drawEnvelope(surface: Surface, x: number, y: number): void {
  fillRect(surface, x, y, 11, 7, "ink");
  fillRect(surface, x + 1, y + 1, 9, 5, "cream");
  for (let step = 0; step < 4; step += 1) {
    setPixel(surface, x + 1 + step, y + 1 + step, "ink");
    setPixel(surface, x + 9 - step, y + 1 + step, "ink");
  }
  setPixel(surface, x + 5, y + 4, "ember");
}

function drawWordsCentred(surface: Surface, words: string, left: number, width: number, top: number, colour: ColourName): void {
  drawText(surface, words, left + Math.floor((width - measureText(words).width) / 2), top, colour);
}

/** A counter under a striped awning, with this morning's emails piled on it. */
function drawInbox(surface: Surface, room: PropRoom): Rect {
  const floor = room.floorTop;
  const awning: Rect = { x: 3, y: floor - 34, width: 55, height: 9 };
  for (const postX of [6, 52]) {
    fillRect(surface, postX, awning.y, 3, floor - awning.y, "ink");
    fillRect(surface, postX + 1, awning.y, 1, floor - awning.y, "wood");
  }
  fillRect(surface, 9, floor - 26, 43, 13, "dusk");
  fillRect(surface, awning.x, awning.y, awning.width, awning.height, "ink");
  for (let x = 1; x < awning.width - 1; x += 1) {
    const stripe: ColourName = Math.floor((x - 1) / 4) % 2 === 0 ? "ember" : "cream";
    fillRect(surface, awning.x + x, awning.y + 1, 1, awning.height - 2, stripe);
  }
  for (let tab = 0; tab * 6 + 5 < awning.width; tab += 1) {
    const left = awning.x + 1 + tab * 6;
    fillRect(surface, left, awning.y + awning.height, 5, 2, "ink");
    fillRect(surface, left + 1, awning.y + awning.height, 3, 1, tab % 2 === 0 ? "ember" : "cream");
  }
  drawEnvelope(surface, 28, floor - 21);
  drawEnvelope(surface, 33, floor - 24);
  drawEnvelope(surface, 38, floor - 20);
  fillRect(surface, 4, floor - 15, 53, 3, "ink");
  fillRect(surface, 5, floor - 14, 51, 1, "sand");
  fillRect(surface, 6, floor - 12, 49, 12, "ink");
  fillRect(surface, 7, floor - 11, 47, 10, "wood");
  drawWordsCentred(surface, "Inbox", 7, 47, floor - 10, "lamp");
  return { x: 3, y: awning.y, width: 55, height: floor - awning.y };
}

/** Dots and an arrowhead along the wall, from one part of the flow to the next. */
function drawFlowArrow(surface: Surface, left: number, right: number, y: number): void {
  for (let x = left; x < right - 2; x += 2) setPixel(surface, x, y, "cream");
  for (let step = 0; step < 3; step += 1) {
    setPixel(surface, right - 3 + step, y - 2 + step, "cream");
    setPixel(surface, right - 3 + step, y + 2 - step, "cream");
  }
}

function drawPillar(surface: Surface, x: number, top: number, width: number, floor: number): void {
  fillRect(surface, x, top, width, floor - top, "ink");
  fillRect(surface, x + 1, top + 1, width - 2, floor - top - 1, "mist");
  fillRect(surface, x + 2, top + 3, 1, floor - top - 5, "cloud");
  fillRect(surface, x + width - 3, top + 3, 2, floor - top - 5, "stone");
  fillRect(surface, x - 1, top - 2, width + 2, 4, "ink");
  fillRect(surface, x, top - 1, width, 2, "cloud");
}

const GATE_ARM_LENGTH = 18;

/** Two stone posts, a sign board over them, a light on the right post and a striped arm, lifted. */
function drawGate(surface: Surface, room: PropRoom): Rect {
  const floor = room.floorTop;
  drawFlowArrow(surface, 59, 69, floor - 18);
  drawPillar(surface, 72, floor - 26, 9, floor);
  drawPillar(surface, 112, floor - 30, 13, floor);

  const hinge = { x: 82, y: floor - 10 };
  const along = Array.from({ length: GATE_ARM_LENGTH * 2 + 1 }, (_, step) => step / 2);
  const reach = (distance: number) => Math.round(distance * Math.SQRT1_2);
  for (const distance of along) fillRect(surface, hinge.x + reach(distance) - 2, hinge.y - reach(distance) - 2, 5, 5, "ink");
  for (const distance of along) {
    const stripe: ColourName = Math.floor(distance / 4) % 2 === 0 ? "ember" : "cream";
    fillRect(surface, hinge.x + reach(distance) - 1, hinge.y - reach(distance) - 1, 3, 3, stripe);
  }
  fillRect(surface, hinge.x - 3, hinge.y - 4, 6, 8, "ink");
  fillRect(surface, hinge.x - 2, hinge.y - 3, 4, 6, "mist");

  const lights: readonly { inside: ColourName; isOn: boolean }[] = [
    { inside: "bark", isOn: false },
    { inside: "wood", isOn: false },
    { inside: "lime", isOn: true },
  ];
  lights.forEach((light, index) => {
    const top = floor - 22 + index * 7;
    fillRect(surface, 115, top, 7, 6, "ink");
    fillRect(surface, 116, top + 1, 5, 4, light.inside);
    if (light.isOn) {
      setPixel(surface, 116, top + 1, "cream");
      for (let y = top - 1; y <= top + 6; y += 2) setPixel(surface, 123, y, "grass");
    }
  });

  fillRect(surface, 70, floor - 34, 57, 10, "ink");
  fillRect(surface, 71, floor - 33, 55, 8, "wood");
  drawWordsCentred(surface, "Gate", 71, 55, floor - 33, "lamp");
  return { x: 59, y: floor - 36, width: 68, height: 36 };
}

const TRAY_WIDTH = 58;
const TRAY_GAP = 4;
const TRAYS_LEFT = 140;

type Tray = { words: string; front: ColourName; letters: ColourName; on: "coins" | "letters" | "a stamp" };

const trays: readonly Tray[] = [
  { words: "Paid", front: "leaf", letters: "cream", on: "coins" },
  { words: "Your desk", front: "lamp", letters: "ink", on: "letters" },
  { words: "Refused", front: "ember", letters: "cream", on: "a stamp" },
];

function drawCoin(surface: Surface, x: number, y: number): void {
  fillRect(surface, x + 1, y, 3, 5, "ink");
  fillRect(surface, x, y + 1, 5, 3, "ink");
  fillRect(surface, x + 1, y + 1, 3, 3, "lamp");
  setPixel(surface, x + 1, y + 1, "cream");
}

/** Where each refund ends: paid, waiting on the owner's desk, or refused. */
function drawTrays(surface: Surface, room: PropRoom): Rect {
  const floor = room.floorTop;
  drawFlowArrow(surface, 129, 139, floor - 18);
  trays.forEach((tray, index) => {
    const left = TRAYS_LEFT + index * (TRAY_WIDTH + TRAY_GAP);
    fillRect(surface, left + 6, floor - 18, 24, 8, "ink");
    fillRect(surface, left + 7, floor - 17, 22, 7, "cream");
    fillRect(surface, left + 24, floor - 16, 26, 6, "ink");
    fillRect(surface, left + 25, floor - 15, 24, 5, "cloud");
    if (tray.on === "coins") {
      drawCoin(surface, left + 12, floor - 21);
      drawCoin(surface, left + 18, floor - 20);
    } else if (tray.on === "letters") {
      drawEnvelope(surface, left + 14, floor - 22);
    } else {
      for (let step = 0; step < 5; step += 1) {
        setPixel(surface, left + 10 + step, floor - 17 + step, "ember");
        setPixel(surface, left + 14 - step, floor - 17 + step, "ember");
      }
    }
    fillRect(surface, left, floor - 12, TRAY_WIDTH, 12, "ink");
    fillRect(surface, left + 1, floor - 11, TRAY_WIDTH - 2, 10, tray.front);
    drawWordsCentred(surface, tray.words, left + 1, TRAY_WIDTH - 2, floor - 10, tray.letters);
  });
  return { x: 129, y: floor - 22, width: TRAYS_LEFT + 3 * TRAY_WIDTH + 2 * TRAY_GAP - 129, height: 22 };
}

const SCOREBOARD = { x: 328, width: 52, height: 30 } as const;

/** A board with a row each for paid, the owner's desk and refused. The counts are left blank. */
function drawScoreboard(surface: Surface, room: PropRoom): Rect {
  const top = room.floorTop - 34;
  const { x, width, height } = SCOREBOARD;
  setPixel(surface, x + width / 2, top - 2, "ink");
  fillRect(surface, x, top, width, height, "ink");
  fillRect(surface, x + 1, top + 1, width - 2, height - 2, "wood");
  fillRect(surface, x + 2, top + 2, width - 4, height - 4, "night");
  const rowTops = [top + 4, top + 12, top + 20];
  for (let step = 0; step < 5; step += 1) {
    setPixel(surface, x + 5 + step, rowTops[0] + 4 - Math.abs(step - 1), "lime");
    setPixel(surface, x + 5 + step, rowTops[0] + 5 - Math.abs(step - 1), "lime");
  }
  drawText(surface, "?", x + 5, rowTops[1] - 1, "lamp");
  for (let step = 0; step < 5; step += 1) {
    setPixel(surface, x + 5 + step, rowTops[2] + step, "ember");
    setPixel(surface, x + 9 - step, rowTops[2] + step, "ember");
  }
  for (const rowTop of rowTops) {
    for (let slot = 0; slot < 3; slot += 1) fillRect(surface, x + 17 + slot * 10, rowTop + 3, 7, 1, "stone");
  }
  return { x, y: top - 2, width, height: height + 2 };
}

const LEAD_CARD = { width: 10, height: 7, stepAcross: 12, stepDown: 9 } as const;
const LEAD_BOARD_X = 68;
const LEAD_BOARD_WIDTH = 54;
const leadCardPapers: readonly ColourName[] = ["cream", "peach", "cloud", "cream", "sand"];
const leadCardPins: readonly ColourName[] = ["ember", "teal", "lamp", "pink"];

/** A cork board with the leads pinned up in rows, one card each. */
function drawLeadCards(surface: Surface, room: PropRoom): Rect {
  const board: Rect = { ...room.pinboard, x: LEAD_BOARD_X, width: LEAD_BOARD_WIDTH };
  fillRect(surface, board.x - 1, board.y - 1, board.width + 2, board.height + 2, "ink");
  fillRect(surface, board.x, board.y, board.width, board.height, "wood");
  fillRect(surface, board.x + 2, board.y + 2, board.width - 4, board.height - 4, "clay");
  const across = Math.floor((board.width - 4) / LEAD_CARD.stepAcross);
  const down = Math.floor((board.height - 4) / LEAD_CARD.stepDown);
  for (let row = 0; row < down; row += 1) {
    for (let column = 0; column < across; column += 1) {
      const card = row * across + column;
      const left = board.x + 4 + column * LEAD_CARD.stepAcross;
      const top = board.y + 3 + row * LEAD_CARD.stepDown;
      fillRect(surface, left, top, LEAD_CARD.width, LEAD_CARD.height, "bark");
      fillRect(surface, left, top, LEAD_CARD.width - 1, LEAD_CARD.height - 1, leadCardPapers[card % leadCardPapers.length]);
      fillRect(surface, left + 1, top + 2, 6, 1, "stone");
      fillRect(surface, left + 1, top + 4, 4 + (card % 3), 1, "stone");
      setPixel(surface, left + 4, top, leadCardPins[card % leadCardPins.length]);
    }
  }
  return { x: board.x - 1, y: board.y - 1, width: board.width + 2, height: board.height + 2 };
}

const NEON_WORDS = "Open";
const NEON_GLOW_REACH = 4;

/** A small neon sign hung from the ceiling on two wires, glowing pink on the planks. */
function drawNeonSign(surface: Surface, room: PropRoom): Rect {
  const words = measureText(NEON_WORDS);
  const plate: Rect = { x: 166, y: room.wall.y + 7, width: words.width + 8, height: 13 };
  const glow: Rect = {
    x: plate.x - NEON_GLOW_REACH,
    y: plate.y - NEON_GLOW_REACH,
    width: plate.width + 2 * NEON_GLOW_REACH,
    height: plate.height + 2 * NEON_GLOW_REACH,
  };
  for (let y = glow.y; y < glow.y + glow.height; y += 1) {
    for (let x = glow.x; x < glow.x + glow.width; x += 1) {
      if ((x + y) % 2 === 0) setPixel(surface, x, y, (x + 2 * y) % 4 === 0 ? "rose" : "mauve");
    }
  }
  for (const wireX of [plate.x + 3, plate.x + plate.width - 4]) {
    fillRect(surface, wireX, room.wall.y, 1, plate.y - room.wall.y, "ink");
  }
  fillRect(surface, plate.x, plate.y, plate.width, plate.height, "ink");
  fillRect(surface, plate.x + 1, plate.y + 1, plate.width - 2, 1, "plum");
  fillRect(surface, plate.x + 1, plate.y + plate.height - 2, plate.width - 2, 1, "plum");
  drawText(surface, NEON_WORDS, plate.x + 4, plate.y + 3, "pink");
  return { x: glow.x, y: room.wall.y, width: glow.width, height: glow.y + glow.height - room.wall.y };
}

function drawKraftBox(surface: Surface, x: number, y: number, width: number, height: number): void {
  fillRect(surface, x, y, width, height, "ink");
  fillRect(surface, x + 1, y + 1, width - 2, height - 2, "sand");
  fillRect(surface, x + width - 3, y + 1, 2, height - 2, "clay");
  fillRect(surface, x + 1, y + 3, width - 2, 1, "clay");
  const tapeX = x + Math.floor(width / 2) - 1;
  fillRect(surface, tapeX, y + 1, 2, 5, "peach");
}

/** Boxes stacked against the wall, two on the floor and one on top. */
function drawKraftBoxes(surface: Surface, room: PropRoom): Rect {
  const floor = room.floorTop;
  drawKraftBox(surface, 236, floor - 12, 18, 12);
  drawKraftBox(surface, 253, floor - 14, 17, 14);
  drawKraftBox(surface, 240, floor - 23, 17, 12);
  return { x: 236, y: floor - 23, width: 34, height: 23 };
}

/** Where a small prop's bottom row goes: on the workbench, else on the floor by the wall. */
function standingRow(room: PropRoom): number {
  return room.benchTop === null ? room.floorTop + 1 : room.benchTop - 1;
}

/** An old desk phone with a rotary dial: the line Jack, the AI helper, answers. */
function drawDeskPhone(surface: Surface, room: PropRoom): Rect {
  const bottom = standingRow(room);
  const x = 281;
  fillRect(surface, x, bottom - 5, 15, 6, "ink");
  fillRect(surface, x + 1, bottom - 4, 13, 4, "ember");
  fillRect(surface, x + 5, bottom - 4, 5, 3, "cream");
  setPixel(surface, x + 7, bottom - 3, "ink");
  fillRect(surface, x + 1, bottom - 9, 13, 3, "ink");
  fillRect(surface, x + 2, bottom - 8, 11, 1, "ember");
  fillRect(surface, x + 1, bottom - 7, 3, 2, "ink");
  fillRect(surface, x + 11, bottom - 7, 3, 2, "ink");
  return { x, y: bottom - 9, width: 15, height: 10 };
}

function drawTapeRoll(surface: Surface, x: number, bottom: number, size: number, tape: ColourName): void {
  const top = bottom - size + 1;
  fillRect(surface, x + 1, top, size - 2, size, "ink");
  fillRect(surface, x, top + 1, size, size - 2, "ink");
  fillRect(surface, x + 1, top + 1, size - 2, size - 2, tape);
  const hole = Math.floor(size / 2) - 1;
  fillRect(surface, x + hole, top + hole, 2, 2, "bark");
}

function drawTapeRolls(surface: Surface, room: PropRoom): Rect {
  const bottom = standingRow(room);
  drawTapeRoll(surface, 301, bottom, 8, "sand");
  drawTapeRoll(surface, 310, bottom, 6, "cloud");
  return { x: 301, y: bottom - 7, width: 15, height: 8 };
}

function drawBoxCutter(surface: Surface, room: PropRoom): Rect {
  const bottom = standingRow(room);
  const x = 322;
  fillRect(surface, x, bottom - 3, 10, 4, "ink");
  fillRect(surface, x + 1, bottom - 2, 8, 2, "lamp");
  setPixel(surface, x + 4, bottom - 3, "stone");
  fillRect(surface, x + 10, bottom - 2, 3, 2, "mist");
  setPixel(surface, x + 13, bottom - 1, "cloud");
  return { x, y: bottom - 3, width: 14, height: 4 };
}

const pictureProps: Record<PictureProp, (surface: Surface, room: PropRoom) => Rect> = {
  inbox: drawInbox,
  gate: drawGate,
  trays: drawTrays,
  scoreboard: drawScoreboard,
  "lead cards": drawLeadCards,
  "neon sign": drawNeonSign,
  "kraft boxes": drawKraftBoxes,
  "desk phone": drawDeskPhone,
  "tape rolls": drawTapeRolls,
  "box cutter": drawBoxCutter,
};

/** Draws one prop and gives back the area it took. */
export function drawPictureProp(surface: Surface, prop: PictureProp, room: PropRoom): Rect {
  return pictureProps[prop](surface, room);
}

export const WORKBENCH = { x: 274, width: 106, topAboveFloor: 12 } as const;

/** One long bench along the back wall, its top this many rows above the floor. */
export function drawWorkbench(surface: Surface, floorTop: number): Rect {
  const top = floorTop - WORKBENCH.topAboveFloor;
  const { x, width } = WORKBENCH;
  for (const legX of [x + 3, x + 52, x + width - 6]) {
    fillRect(surface, legX, top + 4, 3, floorTop + 2 - top - 4, "ink");
    fillRect(surface, legX + 1, top + 4, 1, floorTop + 1 - top - 4, "wood");
  }
  fillRect(surface, x + 3, floorTop - 3, width - 6, 2, "ink");
  fillRect(surface, x + 4, floorTop - 3, width - 8, 1, "wood");
  fillRect(surface, x, top, width, 5, "ink");
  fillRect(surface, x + 1, top + 1, width - 2, 3, "wood");
  fillRect(surface, x + 1, top + 1, width - 2, 1, "sand");
  return { x, y: top, width, height: floorTop + 2 - top };
}

/** Colours that are already as dark as a room with the lights out. */
const darkAlready = new Set<ColourName>(["ink", "night", "dusk", "bark", "slate", "pine"]);
const paleColours = new Set<ColourName>(["cream", "cloud", "mist", "sand", "lamp", "peach"]);

/** With the lights out, what was drawn in `area` keeps its shape but loses its colour. */
export function darkenArea(surface: Surface, area: Rect): void {
  for (let y = area.y; y < area.y + area.height; y += 1) {
    for (let x = area.x; x < area.x + area.width; x += 1) {
      const colour = colourAt(surface, x, y);
      if (colour === null || darkAlready.has(colour)) continue;
      setPixel(surface, x, y, paleColours.has(colour) ? "slate" : "dusk");
    }
  }
}
