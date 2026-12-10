import { LINE_HEIGHT, SCREEN_HEIGHT, SCREEN_WIDTH, measureText } from "../engine";
import type { Point, Rect } from "../plaza/layout";
import type { FurnitureName } from "./looks";
import type { InsideAgent } from "./state";
import { cutToFit, lettersThatFit, wrapWords, writable } from "./text";

// Where everything in a room goes, worked out from the list of agents alone.
// Nothing here is drawn: the same list always gives the same places, and a
// test can check them as plain numbers.
//
// Every place is in screen pixels. The room itself (walls, floor, props,
// stations, beds) is painted ROOM_ZOOM times bigger than the plaza, so the
// way in feels close up; the words on it (bubbles, header, whiteboard lines)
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
export const BED_SIZE = { width: 128, height: 56 } as const;
export const BUNK_BED_SIZE = { width: 32, height: 44 } as const;

/** Where the side wall on the left meets the back wall. */
export const CORNER_X = 48;
/** The back wall's first row. Above it, a strip of ceiling, wider on the left where the side wall comes nearer. */
export const WALL_TOP = 22;
/** How many rows lower the side wall's foot is at the left edge than in the corner. */
export const SIDE_WALL_DROP = 30;

/** The back button's plate: the area a click or the keyboard reaches. */
export const backButtonBounds: Rect = { x: 3, y: 2, width: 45, height: 11 };

/** A room of at most this many agents is seen close up: every station drawn CLOSE_UP_ZOOM times bigger. */
export const CLOSE_UP_AT_MOST = 3;
export const CLOSE_UP_ZOOM = 2;

/** A speech bubble's widest, its air inside the ink edge, and its tail's length. */
export const BUBBLE_WIDTH_AT_MOST = 110;
export const BUBBLE_PADDING = 4;
export const BUBBLE_TAIL = 3;
/** What an agent says on its own fits on this many lines, or is cut short. */
export const BUBBLE_LINES_AT_MOST = 2;
/** A bubble opened by a hover, a click or the keyboard: the agent's name, then its whole line. */
export const FULL_BUBBLE_LINES_AT_MOST = 6;
export const EMOTE_SIZE = 8;

const BUBBLE_EDGE = 1;
const BUBBLE_LETTERS = lettersThatFit(BUBBLE_WIDTH_AT_MOST - 2 * (BUBBLE_PADDING + BUBBLE_EDGE));
const SIDE_MARGIN = 2;
const GAP_OVER_HEAD = 2;
/** The tip of the robot's antenna and the middle of its head, inside a station drawn at a zoom of 1. */
const HEAD_IN_STATION = { x: 13, y: 4 } as const;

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
  /** The row the clutter behind the stations stands on. */
  readonly backFoot: number;
  readonly window: Rect;
  /** The corkboard on the back wall. */
  readonly pinboard: Rect;
  /** The whiteboard hangs on the back wall, left of the corkboard. */
  readonly whiteboard: Rect;
};

// A room without stations keeps the shape step 47 gave it.
const emptyRoom: RoomShape = {
  floorTop: 112,
  backFoot: 160,
  window: { x: 316, y: 28, width: 60, height: 40 },
  pinboard: { x: 204, y: 28, width: 44, height: 36 },
  whiteboard: { x: 56, y: 28, width: 144, height: 68 },
};

// Close up, the floor is the room's lower part only, so the agents and their
// desks are the main thing and their bubbles float on the wall above them.
const closeUpRoom: RoomShape = {
  floorTop: 192,
  backFoot: 220,
  window: { x: 316, y: 28, width: 60, height: 40 },
  pinboard: { x: 208, y: 30, width: 44, height: 36 },
  whiteboard: { x: 60, y: 34, width: 104, height: 50 },
};

const crowdedRoom: RoomShape = {
  floorTop: 150,
  backFoot: 170,
  window: { x: 316, y: 28, width: 60, height: 40 },
  pinboard: { x: 204, y: 28, width: 44, height: 36 },
  whiteboard: { x: 56, y: 28, width: 144, height: 68 },
};

const CLOSE_UP_FRONT_TOP = 214;
/** A third agent sits further back, between the other two. */
const CLOSE_UP_BACK_TOP = 130;
const CROWDED_ONE_ROW_TOP = 236;
const CROWDED_ROW_TOPS = [168, 244] as const;
const CROWDED_CELL_WIDTH = 76;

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

/** Words in a bubble over a head, its tail pointing down at the head. */
export type Bubble = {
  /** The bubble without its tail. */
  readonly bounds: Rect;
  readonly lines: readonly string[];
  /** The column the tail comes down at. */
  readonly tailX: number;
};

export type StationPlace = {
  /** Which agent of the list works here, counted from 0. */
  readonly agentIndex: number;
  readonly row: number;
  readonly column: number;
  /** The desk, the computer and the chair, at the room's station zoom. */
  readonly station: Rect;
  /** The tip of the robot's antenna: bubbles and emotes sit over it. */
  readonly head: Point;
  /** What the agent says, in at most two lines. */
  readonly bubble: Bubble;
  /** Its name, then its whole line: shown while it is hovered, clicked or has the keyboard. */
  readonly fullBubble: Bubble;
  /** The small picture over its head, at rest. */
  readonly emote: Rect;
  /** The area a click or the keyboard reaches: the station and the air over the head. */
  readonly hitArea: Rect;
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
  /** The row the clutter behind the stations stands on. */
  readonly backFoot: number;
  readonly window: Rect;
  readonly pinboard: Rect;
  readonly whiteboard: Rect;
  /** How many times bigger than a plain station each one is drawn: CLOSE_UP_ZOOM in a close-up room, else 1. */
  readonly stationZoom: number;
  /** One per agent with a station, in list order. */
  readonly stations: readonly StationPlace[];
  /** A bed of its own for a lone agent; bunk beds, one per two agents, when the house is shared. None in a room without beds. */
  readonly beds: readonly BedPlace[];
  /** Agents the room had no station left for. */
  readonly agentsWithoutStation: number;
};

function linesWidth(lines: readonly string[]): number {
  return Math.max(0, ...lines.map((line) => measureText(line).width));
}

function bubbleOver(head: Point, lines: readonly string[]): Bubble {
  const width = linesWidth(lines) + 2 * (BUBBLE_PADDING + BUBBLE_EDGE);
  const height = lines.length * LINE_HEIGHT - 1 + 2 * (BUBBLE_PADDING + BUBBLE_EDGE);
  const x = Math.max(SIDE_MARGIN, Math.min(SCREEN_WIDTH - SIDE_MARGIN - width, head.x - Math.floor(width / 2)));
  const y = Math.max(HEADER_HEIGHT + SIDE_MARGIN, head.y - GAP_OVER_HEAD - BUBBLE_TAIL - height);
  const tailX = Math.max(x + BUBBLE_TAIL + 2, Math.min(x + width - BUBBLE_TAIL - 3, head.x));
  return { bounds: { x, y, width, height }, lines, tailX };
}

function stationCorners(count: number): { x: number; y: number; row: number; column: number }[] {
  const width = STATION_SIZE.width * CLOSE_UP_ZOOM;
  if (count <= CLOSE_UP_AT_MOST) {
    const sides = { left: onRoomPixel(SCREEN_WIDTH / 4 - width / 2), right: onRoomPixel((3 * SCREEN_WIDTH) / 4 - width / 2) };
    const middle = onRoomPixel((SCREEN_WIDTH - width) / 2);
    if (count === 1) return [{ x: middle, y: CLOSE_UP_FRONT_TOP, row: 0, column: 0 }];
    if (count === 2) {
      return [
        { x: sides.left, y: CLOSE_UP_FRONT_TOP, row: 0, column: 0 },
        { x: sides.right, y: CLOSE_UP_FRONT_TOP, row: 0, column: 1 },
      ];
    }
    return [
      { x: sides.left, y: CLOSE_UP_FRONT_TOP, row: 1, column: 0 },
      { x: middle, y: CLOSE_UP_BACK_TOP, row: 0, column: 0 },
      { x: sides.right, y: CLOSE_UP_FRONT_TOP, row: 1, column: 1 },
    ];
  }
  const rows = count > STATIONS_PER_ROW_AT_MOST ? 2 : 1;
  // The back row is never the shorter one: an odd agent out sits at the back.
  const inBackRow = rows === 2 ? Math.ceil(count / 2) : count;
  return Array.from({ length: count }, (_, index) => {
    const row = index < inBackRow ? 0 : 1;
    const column = row === 0 ? index : index - inBackRow;
    const inThisRow = row === 0 ? inBackRow : count - inBackRow;
    const cellLeft = Math.floor((SCREEN_WIDTH - inThisRow * CROWDED_CELL_WIDTH) / 2) + column * CROWDED_CELL_WIDTH;
    return {
      x: onRoomPixel(cellLeft + (CROWDED_CELL_WIDTH - STATION_SIZE.width) / 2),
      y: rows === 2 ? CROWDED_ROW_TOPS[row] : CROWDED_ONE_ROW_TOP,
      row,
      column,
    };
  });
}

/** Up front in a close-up room, a lone agent's bed stands left of the middle, its feet a little out on the floor. */
const BED_FEET_ON_FLOOR_ROWS = 10;
const BED_LEFT = 72;
const BED_GAP = 2;
const BED_RIGHT_MARGIN = 6;
const BUNK_FEET_ON_FLOOR_ROWS = 2;

function bedsFor(agentCount: number, floorTop: number): BedPlace[] {
  if (agentCount === 0) return [];
  if (agentCount < AGENTS_PER_BUNK) {
    return [{ kind: "bed", bounds: { x: BED_LEFT, y: floorTop + BED_FEET_ON_FLOOR_ROWS - BED_SIZE.height, ...BED_SIZE } }];
  }
  return Array.from({ length: Math.ceil(agentCount / AGENTS_PER_BUNK) }, (_, bed) => ({
    kind: "bunk bed" as const,
    bounds: {
      x: SCREEN_WIDTH - BED_RIGHT_MARGIN - (bed + 1) * BUNK_BED_SIZE.width - bed * BED_GAP,
      y: floorTop + BUNK_FEET_ON_FLOOR_ROWS - BUNK_BED_SIZE.height,
      ...BUNK_BED_SIZE,
    },
  }));
}

function shapeFor(seated: number): RoomShape {
  if (seated === 0) return emptyRoom;
  return seated <= CLOSE_UP_AT_MOST ? closeUpRoom : crowdedRoom;
}

/** Where the stations, their bubbles and the beds of a room go, for any list of agents. */
export function layoutInside(agents: readonly InsideAgent[], furniture: FurnitureName = "beds"): InsideLayout {
  const seated = Math.min(agents.length, STATIONS_AT_MOST);
  const shape = shapeFor(seated);
  const zoom = seated > 0 && seated <= CLOSE_UP_AT_MOST ? CLOSE_UP_ZOOM : 1;
  const corners = stationCorners(seated);

  const stations = agents.slice(0, seated).map((agent, agentIndex): StationPlace => {
    const { x, y, row, column } = corners[agentIndex];
    const station = { x, y, width: STATION_SIZE.width * zoom, height: STATION_SIZE.height * zoom };
    const head = { x: x + HEAD_IN_STATION.x * zoom, y: y + HEAD_IN_STATION.y * zoom };
    const what = writable(agent.what);
    const emote = { x: head.x - EMOTE_SIZE / 2, y: head.y - GAP_OVER_HEAD - EMOTE_SIZE, width: EMOTE_SIZE, height: EMOTE_SIZE };
    const hitTop = emote.y - GAP_OVER_HEAD;
    return {
      agentIndex,
      row,
      column,
      station,
      head,
      bubble: bubbleOver(head, wrapWords(what, BUBBLE_LETTERS, BUBBLE_LINES_AT_MOST)),
      fullBubble: bubbleOver(head, [
        cutToFit(writable(agent.name), BUBBLE_LETTERS),
        ...wrapWords(what, BUBBLE_LETTERS, FULL_BUBBLE_LINES_AT_MOST - 1),
      ]),
      emote,
      hitArea: { x, y: hitTop, width: station.width, height: y + station.height - hitTop },
    };
  });

  return {
    header: { x: 0, y: 0, width: SCREEN_WIDTH, height: HEADER_HEIGHT },
    view: cornerViewOf(shape.floorTop),
    wall: { x: CORNER_X, y: WALL_TOP, width: SCREEN_WIDTH - CORNER_X, height: shape.floorTop - WALL_TOP },
    floor: { x: 0, y: shape.floorTop, width: SCREEN_WIDTH, height: SCREEN_HEIGHT - shape.floorTop },
    backFoot: shape.backFoot,
    window: shape.window,
    pinboard: shape.pinboard,
    whiteboard: shape.whiteboard,
    stationZoom: zoom,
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
