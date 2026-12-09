import { LINE_HEIGHT, SCREEN_HEIGHT, SCREEN_WIDTH } from "../engine";
import type { Point, Rect } from "../plaza/layout";
import type { FurnitureName } from "./looks";
import { stepInPlainWords, type InsideAgent } from "./state";
import { cutToFit, lettersThatFit, wrapWords, writable } from "./text";

// Where everything in a room goes, worked out from the list of agents alone.
// Nothing here is drawn: the same list always gives the same places, and a
// test can check them as plain numbers.
//
// Every place is in screen pixels. The room itself (walls, floor, props,
// stations, beds) is painted ROOM_ZOOM times bigger than the plaza, so the
// way in feels close up; the words on it (cards, header, whiteboard lines)
// stay at screen size to stay readable. That is why every place the room is
// painted at lies on even pixels.

/** How many screen pixels wide and tall one pixel of the room is. */
export const ROOM_ZOOM = 2;
/** The room's own picture, in room pixels: it covers the screen once blown up. */
export const ROOM_WIDTH = SCREEN_WIDTH / ROOM_ZOOM;
export const ROOM_HEIGHT = SCREEN_HEIGHT / ROOM_ZOOM;

/** A room has stations for this many agents. More than this still live there, and the room says how many it left out. */
export const STATIONS_AT_MOST = 10;
export const STATIONS_PER_ROW_AT_MOST = 5;
/** Each bunk bed sleeps two. */
export const AGENTS_PER_BUNK = 2;

/** The strip along the top with the way back, the house's name and its tag. */
export const HEADER_HEIGHT = 16;
/** A desk, its computer, a chair, and whoever sits there. */
export const STATION_SIZE = { width: 74, height: 44 } as const;
/** A lone agent's own bed, unmade. */
export const BED_SIZE = { width: 104, height: 44 } as const;
export const BUNK_BED_SIZE = { width: 32, height: 44 } as const;

/** Where the side wall on the left meets the back wall. */
export const CORNER_X = 48;
/** The back wall's first row. Above it, a strip of ceiling, wider on the left where the side wall comes nearer. */
export const WALL_TOP = 22;
/** How many rows lower the side wall's foot is at the left edge than in the corner. */
export const SIDE_WALL_DROP = 30;

/** The back button's plate: the area a click or the keyboard reaches. */
export const backButtonBounds: Rect = { x: 3, y: 2, width: 45, height: 11 };

const SIDE_MARGIN = 2;
/** A lone agent's card stops growing here, so its lines stay short enough to read. */
const CELL_WIDTH_AT_MOST = 222;
const GAP_BETWEEN_CARDS = 1;

/** One row of ink round the card, one row of air inside it. */
export const CARD_INSET = 2;
/** The band the name is written on, measured from the card's top. */
export const CARD_NAME_BAND = { top: 1, height: 11 } as const;
export const CARD_NAME_TOP = 2;
/** The thin line under the name band, in the agent's own colour. */
export const CARD_UNDERLINE_TOP = 12;
/** The first line under the name: the step, then what the agent is doing, one line after another. */
export const CARD_STEP_TOP = 14;
const CARD_HEIGHT_WITHOUT_LINES = 15;
/** A step of several words may take a second line; a longer one is cut short. */
const STEP_LINES_AT_MOST = 2;

const GAP_STATION_TO_CARD = 3;
const BED_GAP = 2;
const BED_RIGHT_MARGIN = 6;
/** How far a bed's feet stand out from the wall onto the floor. */
const BED_FEET_ON_FLOOR_ROWS = 2;

/**
 * The room seen into its back left corner: the side wall on the left, the back
 * wall facing, and the floor running towards whoever looks in. Its lines meet
 * at one point behind the back wall, which the floor's seams run to.
 */
export type CornerView = {
  /** Where the side wall meets the back wall. */
  readonly cornerX: number;
  /** The ceiling's first row, at the left edge. */
  readonly ceilingTop: number;
  /** The back wall's first row. */
  readonly wallTop: number;
  /** The back wall's foot: the first row of floor in front of it. */
  readonly floorTop: number;
  /** The side wall's foot at the left edge is this many rows lower than in the corner. */
  readonly sideWallDrop: number;
  /** Where the room's depth lines meet. */
  readonly vanishingPoint: Point;
};

type RoomShape = {
  /** The first row of floor. */
  readonly floorTop: number;
  /** The top of each row of stations. */
  readonly stationTops: readonly number[];
  /** How many lines fit under the name: the step's and the "what" together. */
  readonly linesUnderNameAtMost: number;
  readonly window: Rect;
  /** The corkboard on the back wall. */
  readonly pinboard: Rect;
  /** The whiteboard hangs on the back wall, left of the corkboard. */
  readonly whiteboard: Rect;
};

// The stations stand well forward, so their cards reach the bottom of the
// screen and the floor behind them is left to the beds and the clutter.
const oneRowRoom: RoomShape = {
  floorTop: 112,
  stationTops: [168],
  linesUnderNameAtMost: 7,
  window: { x: 316, y: 28, width: 60, height: 40 },
  pinboard: { x: 204, y: 28, width: 44, height: 36 },
  whiteboard: { x: 56, y: 28, width: 144, height: 68 },
};

const twoRowRoom: RoomShape = {
  floorTop: 100,
  stationTops: [102, 206],
  linesUnderNameAtMost: 4,
  window: { x: 316, y: 26, width: 60, height: 32 },
  pinboard: { x: 204, y: 26, width: 44, height: 32 },
  whiteboard: { x: 56, y: 26, width: 144, height: 68 },
};

/** The nearest screen column a room pixel starts on, to the left. */
function onRoomPixel(x: number): number {
  return Math.floor(x / ROOM_ZOOM) * ROOM_ZOOM;
}

/** Where the side wall's top and foot, run on to the right, meet. */
function vanishingPointOf(floorTop: number): Point {
  const ceilingRise = WALL_TOP - HEADER_HEIGHT;
  const along = (CORNER_X * (floorTop - WALL_TOP)) / (ceilingRise + SIDE_WALL_DROP);
  return { x: CORNER_X + along, y: WALL_TOP + (along * ceilingRise) / CORNER_X };
}

export function cornerViewOf(floorTop: number): CornerView {
  return {
    cornerX: CORNER_X,
    ceilingTop: HEADER_HEIGHT,
    wallTop: WALL_TOP,
    floorTop,
    sideWallDrop: SIDE_WALL_DROP,
    vanishingPoint: vanishingPointOf(floorTop),
  };
}

export type StationPlace = {
  /** Which agent of the list works here, counted from 0. */
  readonly agentIndex: number;
  readonly row: number;
  readonly column: number;
  /** The desk, the computer and the chair. */
  readonly station: Rect;
  /** The card under the station. Only as tall as its words need. */
  readonly card: Rect;
  /** The agent's name as it fits on the card. */
  readonly nameLine: string;
  /** The agent's step in plain words: one line, or two when it is several words long. */
  readonly stepLines: readonly string[];
  /** What the agent is doing, broken into the card's remaining lines. */
  readonly whatLines: readonly string[];
};

export type BedPlace = {
  readonly kind: "bed" | "bunk bed";
  readonly bounds: Rect;
};

export type InsideLayout = {
  readonly header: Rect;
  readonly view: CornerView;
  /** The back wall, from the corner to the right edge. */
  readonly wall: Rect;
  /** Every row from the back wall's foot down. Left of the corner, the side wall comes down into it. */
  readonly floor: Rect;
  readonly window: Rect;
  readonly pinboard: Rect;
  readonly whiteboard: Rect;
  /** How many rows of stations the room has: 1 or 2. */
  readonly rows: number;
  /** One per agent with a station, in list order. */
  readonly stations: readonly StationPlace[];
  /** A bed of its own for a lone agent; bunk beds, one per two agents, when the house is shared. None in a room without beds. */
  readonly beds: readonly BedPlace[];
  /** Agents the room had no station left for. */
  readonly agentsWithoutStation: number;
};

function bedsFor(agentCount: number, floorTop: number): BedPlace[] {
  if (agentCount === 0) return [];
  const sharing = agentCount >= AGENTS_PER_BUNK;
  const size = sharing ? BUNK_BED_SIZE : BED_SIZE;
  const bedCount = sharing ? Math.ceil(agentCount / AGENTS_PER_BUNK) : 1;
  return Array.from({ length: bedCount }, (_, bed) => ({
    kind: sharing ? ("bunk bed" as const) : ("bed" as const),
    bounds: {
      x: SCREEN_WIDTH - BED_RIGHT_MARGIN - (bed + 1) * size.width - bed * BED_GAP,
      y: floorTop + BED_FEET_ON_FLOOR_ROWS - size.height,
      ...size,
    },
  }));
}

/** Where the stations, their cards and the beds of a room go, for any list of agents. */
export function layoutInside(agents: readonly InsideAgent[], furniture: FurnitureName = "beds"): InsideLayout {
  const seated = Math.min(agents.length, STATIONS_AT_MOST);
  const rows = seated > STATIONS_PER_ROW_AT_MOST ? 2 : 1;
  const shape = rows === 2 ? twoRowRoom : oneRowRoom;
  // The back row is never the shorter one: an odd agent out sits at the back.
  const inBackRow = rows === 2 ? Math.ceil(seated / 2) : seated;
  const cellWidth = Math.min(
    CELL_WIDTH_AT_MOST,
    Math.floor((SCREEN_WIDTH - 2 * SIDE_MARGIN) / Math.max(1, inBackRow)),
  );
  const cardWidth = cellWidth - GAP_BETWEEN_CARDS;
  const lettersPerLine = lettersThatFit(cardWidth - 2 * CARD_INSET);

  const stations = agents.slice(0, seated).map((agent, agentIndex): StationPlace => {
    const row = agentIndex < inBackRow ? 0 : 1;
    const column = row === 0 ? agentIndex : agentIndex - inBackRow;
    const inThisRow = row === 0 ? inBackRow : seated - inBackRow;
    const cellLeft = Math.floor((SCREEN_WIDTH - inThisRow * cellWidth) / 2) + column * cellWidth;
    const stationTop = shape.stationTops[row];
    const stepLines = wrapWords(writable(stepInPlainWords(agent.step)), lettersPerLine, STEP_LINES_AT_MOST);
    const whatLines = wrapWords(
      writable(agent.what),
      lettersPerLine,
      shape.linesUnderNameAtMost - stepLines.length,
    );
    return {
      agentIndex,
      row,
      column,
      station: {
        x: onRoomPixel(cellLeft + Math.floor((cellWidth - STATION_SIZE.width) / 2)),
        y: stationTop,
        ...STATION_SIZE,
      },
      card: {
        x: cellLeft,
        y: stationTop + STATION_SIZE.height + GAP_STATION_TO_CARD,
        width: cardWidth,
        height: CARD_HEIGHT_WITHOUT_LINES + (stepLines.length + whatLines.length) * LINE_HEIGHT,
      },
      nameLine: cutToFit(writable(agent.name), lettersPerLine),
      stepLines,
      whatLines,
    };
  });

  return {
    header: { x: 0, y: 0, width: SCREEN_WIDTH, height: HEADER_HEIGHT },
    view: cornerViewOf(shape.floorTop),
    wall: { x: CORNER_X, y: WALL_TOP, width: SCREEN_WIDTH - CORNER_X, height: shape.floorTop - WALL_TOP },
    floor: { x: 0, y: shape.floorTop, width: SCREEN_WIDTH, height: SCREEN_HEIGHT - shape.floorTop },
    window: shape.window,
    pinboard: shape.pinboard,
    whiteboard: shape.whiteboard,
    rows,
    stations,
    beds: furniture === "beds" ? bedsFor(seated, shape.floorTop) : [],
    agentsWithoutStation: agents.length - seated,
  };
}

/** A place on the screen, in room pixels. */
export function inRoomPixels(rect: Rect): Rect {
  return { x: rect.x / ROOM_ZOOM, y: rect.y / ROOM_ZOOM, width: rect.width / ROOM_ZOOM, height: rect.height / ROOM_ZOOM };
}

/** The corner view in room pixels. */
export function viewInRoomPixels(view: CornerView): CornerView {
  return {
    cornerX: view.cornerX / ROOM_ZOOM,
    ceilingTop: view.ceilingTop / ROOM_ZOOM,
    wallTop: view.wallTop / ROOM_ZOOM,
    floorTop: view.floorTop / ROOM_ZOOM,
    sideWallDrop: view.sideWallDrop / ROOM_ZOOM,
    vanishingPoint: { x: view.vanishingPoint.x / ROOM_ZOOM, y: view.vanishingPoint.y / ROOM_ZOOM },
  };
}
