import {
  LINE_HEIGHT,
  SCREEN_WIDTH,
  createSurface,
  drawSprite,
  drawText,
  fillRect,
  measureText,
  setPixel,
  type ColourName,
  type Sprite,
  type Surface,
} from "../engine";
import type { BuildName } from "../houses/builds";
import { COMING_SOON_WORDS, FOR_SALE_WORDS } from "../houses/place";
import { drawPlate, plateSizeFor, signStyles, type PlateColours } from "../houses/signs";
import { DEMO_TAG } from "../houses/state";
import { drawFocusMark } from "../plaza/draw";
import { grain } from "../plaza/grain";
import type { Rect } from "../plaza/layout";
import { NO_NEWS_NOTE } from "../state/house-status";
import {
  BUBBLE_PADDING,
  BUBBLE_TAIL,
  ROOM_HEIGHT,
  ROOM_WIDTH,
  ROOM_ZOOM,
  STATION_SIZE,
  backButtonBounds,
  inRoomPixels,
  layoutInside,
  viewInRoomPixels,
  type BedPlace,
  type Bubble,
  type CornerView,
  type InsideLayout,
  type StationPlace,
} from "./layout";
import { dithered, floorColumnAt, floorTopAt, shineShaft, sideWallTopAt } from "./corner";
import {
  ROBOT_AT,
  arms,
  desk,
  STEAM_FROM,
  emotes,
  emptyCan,
  inTheDark,
  keyboard,
  monitor,
  mug,
  paperBall,
  paperStack,
  robotSprite,
  rug,
  stool,
  type PlacedSprite,
} from "./sprites";
import type { HouseLook, VibeName } from "./looks";
import { darkenArea, drawProp, type PropRoom, type RoomTones } from "./props";
import { whiteboardLineWords, whiteboardWords, type InsideState } from "./state";
import { stationStateAt, type StationArm, type StationState } from "./stations";
import { cutToFit, lettersThatFit, wrapWords, writable } from "./text";

/** What the page knows that the house's news cannot. */
export type InsideInput = {
  /** The keyboard is on the back button, so it shows its focus mark. */
  readonly backHasFocus?: boolean;
  /** The agent, counted from 0, whose whole line shows: hovered, clicked or reached by the keyboard. */
  readonly openAgent?: number | null;
  /** The agent the keyboard is on, so its station shows the focus mark. */
  readonly agentWithFocus?: number | null;
};

/** The words painted on the back button. */
export const BACK_PLATE_WORDS = "< Plaza";

// Each room is the corner of a lived-in room, after the owner's references:
// two walls meeting at the back, the floor running towards whoever looks in,
// shaded in dithered pixels and lit the way its mood says.
//
// The room is painted in room pixels on its own small picture, which is then
// blown up over the screen; the words go on afterwards at screen size.

const plainFloor = {
  blanket: "plum",
  skirting: "bark",
  floor: "wood",
  floorSeam: "bark",
  floorFleck: "clay",
  floorShade: "bark",
  floorLaid: "boards",
  wood: "bark",
  woodShade: "ink",
  panel: null,
  panelSeam: "ink",
  wallLaid: "plaster",
  wallTintAmount: 0.12,
  sky: ["night", "dusk", "plum", "mauve", "rose", "sunset"],
  isNight: true,
  light: "plum",
  lightAmount: 0.3,
  lampGlow: ["clay", "sunset"],
  lampShade: ["wood", "sand"],
} as const;

/** A house without a look sheet: its build's colours, at dusk. */
const plainTones: Record<BuildName, RoomTones> = {
  "brick office": {
    ...plainFloor,
    ceiling: "night",
    wall: "stone",
    wallTint: "slate",
    wallShade: "slate",
    wallFleck: "slate",
    sideWall: "slate",
  },
  "timber workshop": {
    ...plainFloor,
    ceiling: "bark",
    wall: "clay",
    wallTint: "wood",
    wallShade: "wood",
    wallFleck: "wood",
    sideWall: "wood",
  },
  "plaster cottage": {
    ...plainFloor,
    ceiling: "dusk",
    wall: "mauve",
    wallTint: "plum",
    wallShade: "plum",
    wallFleck: "plum",
    sideWall: "plum",
  },
};

const vibes: Record<VibeName, RoomTones> = {
  "blue daylight": {
    blanket: "teal",
    ceiling: "mist",
    wall: "cloud",
    wallTint: "mist",
    wallTintAmount: 0.18,
    wallShade: "mist",
    wallFleck: "mist",
    wallLaid: "plaster",
    panel: null,
    panelSeam: "stone",
    sideWall: "mist",
    skirting: "stone",
    floor: "mist",
    floorSeam: "stone",
    floorFleck: "cloud",
    floorShade: "stone",
    floorLaid: "tiles",
    wood: "cloud",
    woodShade: "mist",
    sky: ["cyan", "cyan", "cloud", "cloud"],
    isNight: false,
    light: "cloud",
    lightAmount: 0.4,
    lampGlow: ["cream", "cream"],
    lampShade: ["peach", "cream"],
  },
  "moonlit night": {
    blanket: "plum",
    ceiling: "ink",
    wall: "dusk",
    wallTint: "night",
    wallTintAmount: 0.25,
    wallShade: "night",
    wallFleck: "plum",
    wallLaid: "plaster",
    panel: null,
    panelSeam: "night",
    sideWall: "night",
    skirting: "ink",
    floor: "slate",
    floorSeam: "night",
    floorFleck: "dusk",
    floorShade: "night",
    floorLaid: "carpet",
    wood: "slate",
    woodShade: "night",
    sky: ["ink", "night", "night", "dusk", "dusk"],
    isNight: true,
    light: "stone",
    lightAmount: 0.5,
    lampGlow: ["dusk", "stone"],
    lampShade: ["slate", "stone"],
  },
  "warm sun": {
    blanket: "pink",
    ceiling: "rose",
    wall: "cream",
    wallTint: "peach",
    wallTintAmount: 0.3,
    wallShade: "rose",
    wallFleck: "rose",
    wallLaid: "wallpaper",
    panel: null,
    panelSeam: "rose",
    sideWall: "peach",
    skirting: "clay",
    floor: "clay",
    floorSeam: "wood",
    floorFleck: "sand",
    floorShade: "wood",
    floorLaid: "boards",
    wood: "cream",
    woodShade: "sand",
    sky: ["cyan", "cloud", "cream", "cream", "peach"],
    isNight: false,
    light: "lamp",
    lightAmount: 0.4,
    lampGlow: ["lamp", "cream"],
    lampShade: ["rose", "pink"],
  },
  mailroom: {
    blanket: "clay",
    ceiling: "sand",
    wall: "peach",
    wallTint: "sand",
    wallTintAmount: 0.3,
    wallShade: "sand",
    wallFleck: "clay",
    wallLaid: "plaster",
    panel: "clay",
    panelSeam: "wood",
    sideWall: "sand",
    skirting: "bark",
    floor: "wood",
    floorSeam: "bark",
    floorFleck: "clay",
    floorShade: "bark",
    floorLaid: "boards",
    wood: "wood",
    woodShade: "bark",
    sky: ["cyan", "cyan", "cloud", "cream"],
    isNight: false,
    light: "cream",
    lightAmount: 0.3,
    lampGlow: ["lamp", "cream"],
    lampShade: ["sunset", "peach"],
  },
};

const SKIRTING_ROWS = 2;
/** The panels come this far up the back wall, as a part of its height. */
const PANEL_REACH = 0.4;
const PANEL_WIDTH = 10;
const CORNER_SHADE_COLUMNS = 6;

/** Where everything of the room is painted, in room pixels. */
type RoomPlaces = {
  readonly view: CornerView;
  readonly wall: Rect;
  readonly floor: Rect;
  readonly window: Rect;
  readonly pinboard: Rect;
  readonly whiteboard: Rect;
  readonly stations: readonly Rect[];
  /** How many room pixels each pixel of a station takes. */
  readonly stationZoom: number;
  readonly backFoot: number;
  readonly beds: readonly BedPlace[];
};

function roomPlacesOf(layout: InsideLayout): RoomPlaces {
  return {
    view: viewInRoomPixels(layout.view),
    wall: inRoomPixels(layout.wall),
    floor: inRoomPixels(layout.floor),
    window: inRoomPixels(layout.window),
    pinboard: inRoomPixels(layout.pinboard),
    whiteboard: inRoomPixels(layout.whiteboard),
    stations: layout.stations.map((place) => inRoomPixels(place.station)),
    stationZoom: layout.stationZoom,
    backFoot: layout.backFoot / ROOM_ZOOM,
    beds: layout.beds.map((bed) => ({ kind: bed.kind, bounds: inRoomPixels(bed.bounds) })),
  };
}

const BYTES_PER_PIXEL = 4;

/** Paints the room's picture over the whole screen, each room pixel a square of ROOM_ZOOM by ROOM_ZOOM. */
function blowUp(room: Surface, screen: Surface): void {
  for (let y = 0; y < screen.height; y += 1) {
    const rowFrom = Math.floor(y / ROOM_ZOOM) * room.width;
    for (let x = 0; x < screen.width; x += 1) {
      const from = (rowFrom + Math.floor(x / ROOM_ZOOM)) * BYTES_PER_PIXEL;
      const to = (y * screen.width + x) * BYTES_PER_PIXEL;
      for (let byte = 0; byte < BYTES_PER_PIXEL; byte += 1) screen.pixels[to + byte] = room.pixels[from + byte];
    }
  }
}
const WALLPAPER_STEP = 8;

function backWallColourAt(tones: RoomTones, layout: RoomPlaces, x: number, y: number): ColourName {
  const { view, wall } = layout;
  const panelTop = Math.round(view.floorTop - wall.height * PANEL_REACH);
  if (tones.panel !== null && y >= panelTop) {
    if (y === panelTop || y === panelTop + 1) return y === panelTop ? "ink" : tones.wallFleck;
    if ((x - view.cornerX) % PANEL_WIDTH === 0) return tones.panelSeam;
    return grain(x, Math.floor(y / 3), 19) < 0.05 ? tones.panelSeam : tones.panel;
  }
  if (tones.wallLaid === "wallpaper") {
    const across = (x - view.cornerX) % WALLPAPER_STEP;
    const down = (y - view.wallTop) % WALLPAPER_STEP;
    const shifted = Math.floor((y - view.wallTop) / WALLPAPER_STEP) % 2 === 0 ? across : (across + WALLPAPER_STEP / 2) % WALLPAPER_STEP;
    if ((shifted === 3 && down >= 2 && down <= 4) || (down === 3 && shifted >= 2 && shifted <= 4)) {
      return shifted === 3 && down === 3 ? "lamp" : tones.wallFleck;
    }
  } else if (grain(Math.floor(x / 2), y, 5) < 0.04) {
    return tones.wallFleck;
  }
  const nearCorner = x - view.cornerX;
  if (nearCorner < CORNER_SHADE_COLUMNS && dithered(x, y, 0.55 * (1 - nearCorner / CORNER_SHADE_COLUMNS))) {
    return tones.wallShade;
  }
  if (y - view.wallTop < 3 && dithered(x, y, 0.5)) return tones.wallShade;
  return dithered(x, y, tones.wallTintAmount) ? tones.wallTint : tones.wall;
}

/** The ceiling, the side wall and the back wall, each with its trim. */
function drawWalls(surface: Surface, layout: RoomPlaces, tones: RoomTones): void {
  const { view, wall } = layout;
  fillRect(surface, 0, 0, ROOM_WIDTH, view.wallTop, tones.ceiling);
  for (let x = 0; x < view.cornerX; x += 1) {
    const top = sideWallTopAt(view, x);
    const foot = floorTopAt(view, x);
    for (let y = top; y < foot; y += 1) {
      const shade = dithered(x, y, 0.2 + (0.25 * (view.cornerX - x)) / view.cornerX);
      setPixel(surface, x, y, shade ? tones.wallShade : tones.sideWall);
    }
    setPixel(surface, x, top, "ink");
    fillRect(surface, x, foot - SKIRTING_ROWS, 1, SKIRTING_ROWS, tones.skirting);
    setPixel(surface, x, foot - SKIRTING_ROWS, "ink");
  }
  for (let y = wall.y; y < wall.y + wall.height; y += 1) {
    for (let x = wall.x; x < wall.x + wall.width; x += 1) setPixel(surface, x, y, backWallColourAt(tones, layout, x, y));
  }
  fillRect(surface, wall.x, wall.y, wall.width, 1, "ink");
  const skirtingTop = view.floorTop - SKIRTING_ROWS;
  fillRect(surface, wall.x, skirtingTop, wall.width, SKIRTING_ROWS, tones.skirting);
  fillRect(surface, wall.x, skirtingTop, wall.width, 1, "ink");
  fillRect(surface, view.cornerX, view.wallTop, 1, view.floorTop - view.wallTop, "ink");
}

const TILE_WIDTH = 22;
const BOARD_LENGTH = 46;

/** The rows where one row of tiles or boards meets the next: further apart towards the front. */
function floorSeamRows(floorTop: number): Set<number> {
  const rows = new Set<number>();
  for (let row = 1; floorTop + 6 * row + 0.6 * row * row < ROOM_HEIGHT; row += 1) {
    rows.add(Math.round(floorTop + 6 * row + 0.6 * row * row));
  }
  return rows;
}

function floorRowOf(seams: Set<number>, y: number): number {
  let row = 0;
  for (const seam of seams) if (seam <= y) row += 1;
  return row;
}

function drawFloor(surface: Surface, layout: RoomPlaces, tones: RoomTones): void {
  const { view } = layout;
  const seams = floorSeamRows(view.floorTop);
  for (let x = 0; x < ROOM_WIDTH; x += 1) {
    for (let y = floorTopAt(view, x); y < ROOM_HEIGHT; y += 1) {
      const fromBack = y - view.floorTop;
      const row = tones.floorLaid === "carpet" ? 0 : floorRowOf(seams, y);
      const stagger = tones.floorLaid === "boards" && row % 2 === 1 ? BOARD_LENGTH / 2 : 0;
      const length = tones.floorLaid === "boards" ? BOARD_LENGTH : TILE_WIDTH;
      const piece = Math.floor((floorColumnAt(view, x, y) - view.cornerX + stagger) / length);
      const pieceLeft = Math.floor((floorColumnAt(view, x - 1, y) - view.cornerX + stagger) / length);
      let colour: ColourName = tones.floor;
      if (tones.floorLaid === "carpet") {
        if (dithered(x, y, 0.15) || grain(x, y, 13) < 0.08) colour = tones.floorFleck;
      } else if (seams.has(y) || piece !== pieceLeft) {
        colour = tones.floorSeam;
      } else if (tones.floorLaid === "tiles") {
        // Every other tile a shade lighter, and here and there a crack.
        if ((piece + row) % 2 === 0 && dithered(x, y, 0.2)) colour = tones.floorFleck;
        if (grain(piece, row, 29) < 0.15 && Math.abs(floorColumnAt(view, x, y) % length - (y % length)) < 0.6) colour = tones.floorSeam;
      } else if (grain(Math.floor(x / 4), y, 11) < 0.04) {
        colour = tones.floorFleck;
      }
      if (fromBack < 4 && dithered(x, y, 0.5 - fromBack / 8)) colour = tones.floorShade;
      setPixel(surface, x, y, colour);
    }
  }
}

const SHAFT_REACH = { leftward: 80, narrows: 34 } as const;

/** The light through the window: a shaft down the wall and across the floor towards the front left. */
function drawLightThroughWindow(surface: Surface, layout: RoomPlaces, tones: RoomTones): void {
  const { window } = layout;
  const topY = window.y + window.height + 3;
  shineShaft(
    surface,
    {
      topY,
      bottomY: ROOM_HEIGHT - 1,
      top: [window.x + 1, window.x + window.width - 1],
      bottom: [window.x - SHAFT_REACH.leftward, window.x + window.width - SHAFT_REACH.narrows],
    },
    tones.light,
    tones.lightAmount,
    0.35,
  );
}

const BED_POST = 2;

function drawBed(surface: Surface, place: BedPlace, tones: RoomTones): void {
  const { x, y, width, height } = place.bounds;
  const foot = y + height;
  const inner = width - 2 * BED_POST;
  const decks = place.kind === "bunk bed" ? [y + 8, foot - 4] : [foot - 8];
  // A bunk bed's posts run up to its top deck; a bed has a headboard and a low foot.
  const footPostTop = place.kind === "bunk bed" ? y : decks[0] - 4;
  for (const [postX, top] of [
    [x, y],
    [x + width - BED_POST, footPostTop],
  ]) {
    fillRect(surface, postX, top, BED_POST, foot - top, "ink");
    fillRect(surface, postX + 1, top + 1, 1, foot - top - 1, "mist");
  }
  for (const deckY of decks) {
    fillRect(surface, x + BED_POST, deckY + 2, inner, 3, "ink");
    fillRect(surface, x + BED_POST, deckY + 3, inner, 1, "stone");
    // Crumpled sheets, a pillow pushed into the corner, the blanket half off.
    for (let row = deckY - 5; row < deckY + 2; row += 1) {
      for (let column = x + BED_POST; column < x + width - BED_POST; column += 1) {
        const crumple = grain(Math.floor(column / 3), row, 37) < 0.35 && dithered(column, row, 0.5);
        setPixel(surface, column, row, row === deckY - 5 ? "ink" : crumple ? "mist" : "cloud");
      }
    }
    const pillowWidth = Math.min(10, inner - 2);
    fillRect(surface, x + BED_POST + 1, deckY - 8, pillowWidth, 4, "ink");
    fillRect(surface, x + BED_POST + 2, deckY - 7, pillowWidth - 2, 1, "cream");
    fillRect(surface, x + BED_POST + 2, deckY - 6, pillowWidth - 2, 1, "mist");
    const blanketLeft = x + Math.floor(width / 2);
    for (let row = deckY - 4; row < deckY + 5; row += 1) {
      const right = x + width - BED_POST - (row > deckY + 1 ? 3 : 0);
      for (let column = blanketLeft + (row % 3); column < right; column += 1) {
        setPixel(surface, column, row, dithered(column, row, 0.3) ? tones.floorShade : tones.blanket);
      }
    }
  }
  if (place.kind === "bed") {
    fillRect(surface, x, y, BED_POST + 6, 2, "ink");
    fillRect(surface, x + 1, y, BED_POST + 4, 1, "mist");
    drawBarStool(surface, x + width + STOOL_GAP, foot + STOOL_FORWARD, tones);
  }
}

const STOOL_GAP = 6;
const STOOL_FORWARD = 3;
const STOOL_HEIGHT = 14;

/** A round-seated stool on one pole and a cross of feet, left beside the bed. `foot` is the row its feet stand on. */
function drawBarStool(surface: Surface, left: number, foot: number, tones: RoomTones): void {
  const middle = left + 5;
  for (let y = foot - 1; y <= foot + 1; y += 1) {
    for (let x = left - 1; x <= left + 11; x += 1) if (dithered(x, y, 0.5)) setPixel(surface, x, y, tones.floorShade);
  }
  fillRect(surface, left + 1, foot - 1, 9, 1, "ink");
  fillRect(surface, middle - 1, foot - STOOL_HEIGHT + 3, 3, STOOL_HEIGHT - 3, "ink");
  fillRect(surface, middle, foot - STOOL_HEIGHT + 3, 1, STOOL_HEIGHT - 4, "mist");
  fillRect(surface, left, foot - STOOL_HEIGHT, 11, 4, "ink");
  fillRect(surface, left + 1, foot - STOOL_HEIGHT + 1, 9, 1, "sunset");
  fillRect(surface, left + 1, foot - STOOL_HEIGHT + 2, 9, 1, "clay");
}

function drawPlaced(surface: Surface, placed: PlacedSprite, station: Rect, sprite: Sprite = placed.sprite): void {
  drawSprite(surface, sprite, station.x + placed.x, station.y + placed.y);
}

const armSprites: Record<StationArm, PlacedSprite> = {
  "hand on the keys": arms.handOnTheKeys,
  "hand lifted": arms.handLifted,
  "hanging down": arms.hangingDown,
};

const GLASS_LINE_STEP = 2;
const awayColours: PlateColours = { paper: "cloud", words: "slate" };
export const AWAY_WORDS = "away";
/** Where the "away" sign hangs inside the station's box on the screen: over the empty stool. */
const AWAY_SIGN_AT = { x: -6, y: 6 } as const;

function drawStation(surface: Surface, station: Rect, state: StationState, hasMug: boolean): void {
  drawPlaced(surface, stool, station);
  if (state.isSeated) drawSprite(surface, robotSprite(state.look), station.x + ROBOT_AT.x, station.y + ROBOT_AT.y);
  drawPlaced(surface, desk, station);
  drawPlaced(surface, keyboard, station);
  if (state.keyDown !== null) {
    setPixel(surface, station.x + keyboard.x + state.keyDown, station.y + keyboard.y, "lamp");
  }
  drawSprite(surface, state.screen.isOn ? monitor.on : monitor.off, station.x + monitor.x, station.y + monitor.y);
  if (state.screen.isOn) {
    const glassLeft = station.x + monitor.x + monitor.glass.x;
    const glassTop = station.y + monitor.y + monitor.glass.y;
    state.screen.lines.forEach((letters, line) => {
      fillRect(surface, glassLeft, glassTop + line * GLASS_LINE_STEP, Math.min(letters, monitor.glass.width), 1, "lime");
    });
  }
  if (hasMug) drawPlaced(surface, mug, station);
  for (const wisp of state.steam) {
    setPixel(
      surface,
      station.x + STEAM_FROM.x + wisp.drift,
      station.y + STEAM_FROM.y - wisp.risen,
      wisp.thin ? "stone" : "mist",
    );
  }
  if (state.isSeated) drawPlaced(surface, armSprites[state.arm], station);
}

/** What long hours leave on the floor round a station: paperwork by the desk, and rubbish behind the stool. */
function drawLitter(surface: Surface, station: Rect, agentIndex: number): void {
  const floorY = station.y + station.height - 1;
  drawSprite(surface, paperStack, station.x + station.width + 2, floorY - paperStack.height + 1);
  const dropped = agentIndex % 2 === 0 ? paperBall : emptyCan;
  drawSprite(surface, dropped, station.x - 7, floorY - dropped.height + 1);
}

const HEADER_TEXT_TOP = 3;
const HEADER_PLATE_TOP = 2;
const HEADER_SIDE_MARGIN = 3;
const backColours: PlateColours = { paper: "cloud", words: "night" };
const tagColours: PlateColours = { paper: "sand", words: "ember" };
const noteColours: PlateColours = { paper: "cloud", words: "slate" };

/** Where the DEMO tag sits in the header. */
export function demoTagBounds(): Rect {
  const plate = plateSizeFor(DEMO_TAG);
  return { x: SCREEN_WIDTH - HEADER_SIDE_MARGIN - plate.width, y: HEADER_PLATE_TOP, ...plate };
}

/** Agents the room has no station for are counted here, in plain words, beside the tag. */
function moreAgentsWords(agentsWithoutStation: number): string {
  return `+${agentsWithoutStation} more`;
}

const GAP_ROUND_TITLE = 8;

function drawHeader(surface: Surface, layout: InsideLayout, inside: InsideState): void {
  const { header } = layout;
  fillRect(surface, header.x, header.y, header.width, header.height, "ink");
  fillRect(surface, header.x, header.y + header.height - 1, header.width, 1, "slate");
  drawPlate(surface, BACK_PLATE_WORDS, backButtonBounds.x, backButtonBounds.y, backColours);

  const tag = demoTagBounds();
  if (inside.isDemo) drawPlate(surface, DEMO_TAG, tag.x, tag.y, tagColours);
  let platesStartAt = tag.x;
  if (layout.agentsWithoutStation > 0) {
    const words = moreAgentsWords(layout.agentsWithoutStation);
    platesStartAt -= plateSizeFor(words).width + 3;
    drawPlate(surface, words, platesStartAt, HEADER_PLATE_TOP, noteColours);
  }

  // The title stays in the middle of the screen, so it may only be as wide as the narrower side leaves it.
  const backEndsAt = backButtonBounds.x + backButtonBounds.width;
  const roomEachSide = Math.min(SCREEN_WIDTH / 2 - backEndsAt, platesStartAt - SCREEN_WIDTH / 2) - GAP_ROUND_TITLE;
  const title = cutToFit(writable(inside.houseName), lettersThatFit(2 * roomEachSide));
  drawText(
    surface,
    title,
    Math.floor((SCREEN_WIDTH - measureText(title).width) / 2),
    HEADER_TEXT_TOP,
    inside.sign ? signStyles[inside.sign].letters : "cream",
  );
}

const SENTENCE_LETTERS_PER_LINE = 44;
const SENTENCE_PADDING = 4;

/**
 * A plain sentence in the middle of a room with no stations, on a dark
 * plate so it reads over whatever lies on the floor. `top` is its first row.
 */
function drawSentence(surface: Surface, sentence: string, top: number, colour: ColourName): void {
  const lines = wrapWords(writable(sentence), SENTENCE_LETTERS_PER_LINE, 3);
  if (lines.length === 0) return;
  const width = Math.max(...lines.map((line) => measureText(line).width)) + 2 * SENTENCE_PADDING;
  const height = lines.length * LINE_HEIGHT + 2 * SENTENCE_PADDING - 1;
  const left = Math.floor((SCREEN_WIDTH - width) / 2);
  fillRect(surface, left, top - SENTENCE_PADDING, width, height, "ink");
  fillRect(surface, left + 1, top - SENTENCE_PADDING + 1, width - 2, height - 2, "night");
  lines.forEach((line, lineNumber) => {
    drawText(surface, line, Math.floor((SCREEN_WIDTH - measureText(line).width) / 2), top + lineNumber * LINE_HEIGHT, colour);
  });
}

/** In room pixels: the spare station stands where a lone agent's would. */
const SPARE_STATION_BELOW_FLOOR_TOP = 28;
const roomStationSize = { width: STATION_SIZE.width / ROOM_ZOOM, height: STATION_SIZE.height / ROOM_ZOOM };

/** The one station of a room nobody is known to be in: its stool empty and its computer off. */
function spareStation(room: RoomPlaces): Rect {
  return {
    x: Math.floor((ROOM_WIDTH - roomStationSize.width) / 2),
    y: room.floor.y + SPARE_STATION_BELOW_FLOOR_TOP,
    ...roomStationSize,
  };
}

function drawStationInTheDark(surface: Surface, station: Rect): void {
  drawPlaced(surface, stool, station, inTheDark(stool.sprite));
  drawPlaced(surface, desk, station, inTheDark(desk.sprite));
  drawSprite(surface, inTheDark(monitor.off), station.x + monitor.x, station.y + monitor.y);
}

function drawEmptyLitStation(surface: Surface, station: Rect): void {
  drawPlaced(surface, stool, station);
  drawPlaced(surface, desk, station);
  drawPlaced(surface, keyboard, station);
  drawSprite(surface, monitor.off, station.x + monitor.x, station.y + monitor.y);
}

const COBWEB_REACH = 9;

function drawCobweb(surface: Surface, cornerX: number, cornerY: number, towardsRight: boolean): void {
  const step = towardsRight ? 1 : -1;
  for (let along = 0; along < COBWEB_REACH; along += 1) {
    setPixel(surface, cornerX + step * along, cornerY + COBWEB_REACH - 1 - along, "stone");
    if (along % 3 === 0) {
      setPixel(surface, cornerX + step * along, cornerY, "stone");
      setPixel(surface, cornerX, cornerY + along, "stone");
    }
    if (along < COBWEB_REACH - 4) setPixel(surface, cornerX + step * along, cornerY + COBWEB_REACH - 5 - along, "slate");
  }
}

const BOARD_LINE_STEP = 9;
const BOARD_SIDE_PADDING = 6;

/** The same board that stands in the yard, here left leaning against the back wall. In room pixels. */
function yardBoardOf(words: readonly string[], middleX: number, floorTop: number): Rect {
  const width = Math.ceil((Math.max(...words.map((word) => measureText(word).width)) + 2 * BOARD_SIDE_PADDING) / ROOM_ZOOM);
  const height = Math.ceil((words.length * BOARD_LINE_STEP + 4) / ROOM_ZOOM);
  return { x: Math.floor(middleX - width / 2), y: floorTop + 2 - height, width, height };
}

function drawYardBoard(surface: Surface, board: Rect): void {
  fillRect(surface, board.x, board.y, board.width, board.height, "ink");
  fillRect(surface, board.x + 1, board.y + 1, board.width - 2, board.height - 2, "cream");
  fillRect(surface, board.x + 1, board.y + board.height - 2, board.width - 2, 1, "sand");
}

/** The board's words, at screen size. `board` is in room pixels. */
function writeOnYardBoard(surface: Surface, words: readonly string[], board: Rect): void {
  const onScreen = { x: board.x * ROOM_ZOOM, y: board.y * ROOM_ZOOM, width: board.width * ROOM_ZOOM };
  words.forEach((word, line) => {
    const left = onScreen.x + Math.floor((onScreen.width - measureText(word).width) / 2);
    drawText(surface, word, left, onScreen.y + 3 + line * BOARD_LINE_STEP, "ember");
  });
}

/** Under the spare station. Both measured on the screen from the floor's first row. */
const SENTENCE_BELOW_FLOOR_TOP = 110;
const NOTE_BELOW_FLOOR_TOP = 44;
/** In the house coming soon, its board leans on the wall between the bunk bed and the window. In room pixels. */
const COMING_SOON_BOARD_MIDDLE = 120;

function yardBoardWordsOf(inside: InsideState): readonly string[] | null {
  if (inside.kind === "for sale") return FOR_SALE_WORDS;
  if (inside.kind === "coming soon") return COMING_SOON_WORDS;
  return null;
}

function yardBoardIn(room: RoomPlaces, inside: InsideState): Rect | null {
  const words = yardBoardWordsOf(inside);
  if (words === null) return null;
  const middle = inside.kind === "coming soon" ? COMING_SOON_BOARD_MIDDLE : ROOM_WIDTH / 2;
  return yardBoardOf(words, middle, room.floor.y);
}

/** What stands in a room with no stations, in room pixels. */
function furnishRoomWithoutStations(surface: Surface, room: RoomPlaces, inside: InsideState): void {
  const board = yardBoardIn(room, inside);
  if (board !== null) drawYardBoard(surface, board);
  if (inside.kind === "for sale") {
    drawCobweb(surface, room.view.cornerX, room.view.wallTop + 1, true);
    drawCobweb(surface, ROOM_WIDTH - 1, room.view.wallTop + 1, false);
    return;
  }
  if (inside.kind === "coming soon") return;
  if (inside.kind === "nobody home") drawEmptyLitStation(surface, spareStation(room));
  else drawStationInTheDark(surface, spareStation(room));
}

/** The words of a room with no stations, at screen size. */
function wordsOfRoomWithoutStations(surface: Surface, layout: InsideLayout, room: RoomPlaces, inside: InsideState): void {
  const { floor } = layout;
  const sentenceTop = floor.y + SENTENCE_BELOW_FLOOR_TOP;
  const words = yardBoardWordsOf(inside);
  const board = yardBoardIn(room, inside);
  if (words !== null && board !== null) writeOnYardBoard(surface, words, board);

  if (inside.kind === "for sale" || inside.kind === "no news") {
    if (inside.kind === "no news") {
      const plate = plateSizeFor(NO_NEWS_NOTE);
      drawPlate(surface, NO_NEWS_NOTE, Math.floor((SCREEN_WIDTH - plate.width) / 2), floor.y + NOTE_BELOW_FLOOR_TOP, noteColours);
    }
    drawSentence(surface, inside.sentence, sentenceTop, "cloud");
  } else if (inside.kind === "coming soon" || inside.kind === "nobody home") {
    drawSentence(surface, inside.sentence, sentenceTop, "cream");
  }
}

/** A soft shadow under a station, so it stands on the floor. */
function drawShadowUnder(surface: Surface, station: Rect, tones: RoomTones): void {
  const foot = station.y + station.height;
  for (let y = foot - 2; y <= foot; y += 1) {
    for (let x = station.x - 1; x < station.x + station.width + 1; x += 1) {
      if (dithered(x, y, 0.5)) setPixel(surface, x, y, tones.floorShade);
    }
  }
}

function stationStatesOf(layout: InsideLayout, inside: InsideState, timeMs: number): StationState[] {
  return layout.stations.map((place) =>
    stationStateAt(timeMs, place.agentIndex, inside.agents[place.agentIndex], inside.isWornOut),
  );
}

/** Room left round a station on its own picture, for what sticks out: litter, the rug, steam. */
const STATION_MARGIN = 12;
const stationPicture = createSurface(roomStationSize.width + 2 * STATION_MARGIN, roomStationSize.height + 2 * STATION_MARGIN);

/** Paints `from` onto `to` with its top left at `x`, `y`, each pixel a square of `zoom`; see-through pixels are left out. */
function paintZoomed(from: Surface, to: Surface, x: number, y: number, zoom: number): void {
  for (let row = 0; row < from.height; row += 1) {
    for (let column = 0; column < from.width; column += 1) {
      const offset = (row * from.width + column) * BYTES_PER_PIXEL;
      if (from.pixels[offset + 3] !== 255) continue;
      for (let down = 0; down < zoom; down += 1) {
        const toRow = y + row * zoom + down;
        if (toRow < 0 || toRow >= to.height) continue;
        for (let across = 0; across < zoom; across += 1) {
          const toColumn = x + column * zoom + across;
          if (toColumn < 0 || toColumn >= to.width) continue;
          const at = (toRow * to.width + toColumn) * BYTES_PER_PIXEL;
          for (let byte = 0; byte < BYTES_PER_PIXEL; byte += 1) to.pixels[at + byte] = from.pixels[offset + byte];
        }
      }
    }
  }
}

/**
 * The stations and whoever sits at them, in room pixels, the furthest back
 * first. Each is painted at its plain size on a picture of its own, then
 * blown up into the room, so a close-up room needs no bigger sprites.
 */
function drawStations(surface: Surface, room: RoomPlaces, inside: InsideState, tones: RoomTones, states: readonly StationState[]): void {
  const hasMug = inside.isWornOut || inside.agents.length === 1;
  const backToFront = room.stations.map((_, index) => index).sort((a, b) => room.stations[a].y - room.stations[b].y);
  const atMargin: Rect = { x: STATION_MARGIN, y: STATION_MARGIN, ...roomStationSize };
  for (const index of backToFront) {
    const station = room.stations[index];
    stationPicture.pixels.fill(0);
    drawShadowUnder(stationPicture, atMargin, tones);
    if (inside.isWornOut) drawLitter(stationPicture, atMargin, index);
    else drawPlaced(stationPicture, rug, atMargin);
    drawStation(stationPicture, atMargin, states[index], hasMug);
    const zoom = room.stationZoom;
    paintZoomed(stationPicture, surface, station.x - STATION_MARGIN * zoom, station.y - STATION_MARGIN * zoom, zoom);
  }
}

/** Closest in the palette to the designer's warm paper and plum ink. */
const BUBBLE_PAPER: ColourName = "cream";
const BUBBLE_INK: ColourName = "dusk";

/** A speech bubble with rounded corners, its tail pointing down at the head, at screen size. */
function drawBubble(surface: Surface, bubble: Bubble): void {
  const { x, y, width, height } = bubble.bounds;
  fillRect(surface, x + 1, y, width - 2, height, "ink");
  fillRect(surface, x, y + 1, width, height - 2, "ink");
  fillRect(surface, x + 1, y + 1, width - 2, height - 2, BUBBLE_PAPER);
  for (let row = 0; row <= BUBBLE_TAIL; row += 1) {
    const half = BUBBLE_TAIL - row;
    const rowY = y + height - 1 + row;
    fillRect(surface, bubble.tailX - half, rowY, 2 * half + 1, 1, "ink");
    if (half > 0) fillRect(surface, bubble.tailX - half + 1, rowY, 2 * half - 1, 1, BUBBLE_PAPER);
  }
  const textTop = y + 1 + BUBBLE_PADDING;
  bubble.lines.forEach((line, index) => {
    drawText(surface, line, x + 1 + BUBBLE_PADDING, textTop + index * LINE_HEIGHT, BUBBLE_INK);
  });
}

/**
 * Over each head, at screen size: a speech bubble for an agent that asks
 * the owner something or has fresh news, a small bobbing emote for the
 * rest, the "away" sign for an empty stool. The open agent's whole line goes
 * on last, over everything.
 */
function drawSpeech(surface: Surface, layout: InsideLayout, states: readonly StationState[], input: InsideInput): void {
  const bubblesFit = layout.stationZoom > 1;
  layout.stations.forEach((place, index) => {
    const state = states[index];
    if (!state.isSeated) {
      const zoom = layout.stationZoom;
      drawPlate(surface, AWAY_WORDS, place.station.x + AWAY_SIGN_AT.x * zoom, place.station.y + AWAY_SIGN_AT.y * zoom, awayColours);
      return;
    }
    if (index === input.openAgent) return;
    if (state.speaks && bubblesFit) drawBubble(surface, place.bubble);
    else if (state.emote !== null) drawSprite(surface, emotes[state.emote], place.emote.x, place.emote.y - state.emoteLift);
  });
  const open = input.openAgent === null || input.openAgent === undefined ? undefined : layout.stations[input.openAgent];
  if (open) drawBubble(surface, open.fullBubble);
  const focused = input.agentWithFocus === null || input.agentWithFocus === undefined ? undefined : layout.stations[input.agentWithFocus];
  if (focused) drawFocusMark(surface, focused.hitArea);
}

/** The plain room of a house without a look: a window and a corkboard. */
const plainLook: HouseLook = { vibe: "blue daylight", furniture: "beds", props: ["window", "corkboard"] };

/** Everything in the room before anyone is in it: walls, floor, light, props, beds. In room pixels. */
function drawRoom(surface: Surface, room: RoomPlaces, inside: InsideState, tones: RoomTones): void {
  const look = inside.look ?? plainLook;
  const propRoom: PropRoom = {
    view: room.view,
    tones,
    window: room.window,
    pinboard: room.pinboard,
    whiteboard: room.whiteboard,
    isPiledUp: inside.isWornOut,
    pagerIsLit: inside.pagerIsLit === true,
    backFoot: room.backFoot,
  };
  drawWalls(surface, room, tones);
  drawFloor(surface, room, tones);
  if (look.props.includes("window")) drawLightThroughWindow(surface, room, tones);
  for (const prop of look.props) drawProp(surface, prop, propRoom);
  for (const place of room.beds) drawBed(surface, place, tones);
}

const WHITEBOARD_PADDING = 3;
const CURRENT_MARK = "> ";
const NOT_CURRENT_MARK = "  ";
const MARKED_BOARD_LETTERS = 20;

/** The house's whiteboard on the back wall, in room pixels; its words go on at screen size. */
function drawWhiteboard(surface: Surface, inside: InsideState, board: Rect): void {
  if (inside.whiteboard === undefined) return;
  // Hung from a nail on a string.
  const nail = { x: board.x + Math.floor(board.width / 2), y: board.y - 3 };
  for (let step = 0; step < 3; step += 1) {
    setPixel(surface, nail.x - 4 * step, nail.y + step, "ink");
    setPixel(surface, nail.x + 4 * step, nail.y + step, "ink");
  }
  fillRect(surface, nail.x - 1, nail.y - 1, 2, 2, "stone");
  fillRect(surface, board.x - 1, board.y - 1, board.width + 2, board.height + 2, "ink");
  fillRect(surface, board.x, board.y, board.width, board.height, "slate");
  fillRect(surface, board.x + 1, board.y + 1, board.width - 2, board.height - 2, "cloud");
  // The marker tray along the bottom edge, with one marker left in it.
  const trayTop = board.y + board.height;
  fillRect(surface, board.x + 3, trayTop, board.width - 6, 1, "stone");
  fillRect(surface, board.x + board.width - 15, trayTop - 1, 4, 1, "teal");
}

/** How many of the plan's lines fit under the title on a board of this size. */
function linesOnWhiteboard(board: Rect): number {
  const faceHeight = board.height - 2 * ROOM_ZOOM;
  return Math.max(0, Math.floor((faceHeight - WHITEBOARD_PADDING + 1) / LINE_HEIGHT) - 1);
}

/** The plan's steps still to do on the whiteboard, the one being worked on marked. `board` is on the screen. */
function writeOnWhiteboard(surface: Surface, inside: InsideState, board: Rect): void {
  if (inside.whiteboard === undefined) return;
  const face = {
    x: board.x + ROOM_ZOOM,
    y: board.y + ROOM_ZOOM,
    width: board.width - 2 * ROOM_ZOOM,
  };
  const left = face.x + WHITEBOARD_PADDING;
  const letters = lettersThatFit(face.width - 2 * WHITEBOARD_PADDING);
  const titleTop = face.y + WHITEBOARD_PADDING - 1;
  drawText(surface, whiteboardWords.title, left, titleTop, "teal");
  const lines = inside.whiteboard === null ? null : inside.whiteboard.slice(0, linesOnWhiteboard(board));
  const firstLineTop = titleTop + LINE_HEIGHT;
  if (lines === null || lines.length === 0) {
    drawText(surface, lines === null ? whiteboardWords.noPlan : whiteboardWords.finished, left, firstLineTop, "slate");
  } else {
    lines.forEach((line, index) => {
      // A small board has no letters to spare for the marks; the current line's colour still tells it apart.
      const mark = letters < MARKED_BOARD_LETTERS ? "" : line.isCurrent ? CURRENT_MARK : NOT_CURRENT_MARK;
      const words = mark + writable(whiteboardLineWords(line));
      drawText(surface, cutToFit(words, letters), left, firstLineTop + index * LINE_HEIGHT, line.isCurrent ? "ember" : "night");
    });
  }
}

/** The tones a room is painted in: its look's mood, or its build's colours. */
function tonesOf(inside: InsideState): RoomTones {
  return inside.look ? vibes[inside.look.vibe] : plainTones[inside.build];
}

/** The room's own picture, painted afresh each frame before it is blown up. */
const roomPicture = createSurface(ROOM_WIDTH, ROOM_HEIGHT);

/** The whole picture of the inside of one house. It covers the screen. */
export function drawInside(
  surface: Surface,
  inside: InsideState,
  timeMs: number,
  input: InsideInput = {},
): void {
  const layout = layoutInside(inside.agents, (inside.look ?? plainLook).furniture);
  const room = roomPlacesOf(layout);
  const lampsAreOn = inside.kind === "agents home" || inside.kind === "nobody home" || inside.kind === "coming soon";
  const tones = tonesOf(inside);
  const states = inside.kind === "agents home" ? stationStatesOf(layout, inside, timeMs) : [];

  drawRoom(roomPicture, room, inside, tones);
  drawWhiteboard(roomPicture, inside, room.whiteboard);
  if (!lampsAreOn) darkenArea(roomPicture, { x: 0, y: 0, width: ROOM_WIDTH, height: ROOM_HEIGHT });
  if (inside.kind === "agents home") drawStations(roomPicture, room, inside, tones, states);
  else furnishRoomWithoutStations(roomPicture, room, inside);
  blowUp(roomPicture, surface);

  writeOnWhiteboard(surface, inside, layout.whiteboard);
  if (!lampsAreOn) darkenArea(surface, layout.whiteboard);
  if (inside.kind === "agents home") drawSpeech(surface, layout, states, input);
  else wordsOfRoomWithoutStations(surface, layout, room, inside);

  drawHeader(surface, layout, inside);
  if (input.backHasFocus) drawFocusMark(surface, backButtonBounds);
}
