import {
  LINE_HEIGHT,
  SCREEN_HEIGHT,
  SCREEN_WIDTH,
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
  CARD_INSET,
  CARD_NAME_BAND,
  CARD_NAME_TOP,
  CARD_STEP_TOP,
  CARD_UNDERLINE_TOP,
  STATION_SIZE,
  backButtonBounds,
  layoutInside,
  type BedPlace,
  type InsideLayout,
  type StationPlace,
} from "./layout";
import { dithered, floorColumnAt, floorTopAt, shineShaft, sideWallTopAt } from "./corner";
import {
  ROBOT_AT,
  arms,
  desk,
  STEAM_FROM,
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
import { whiteboardLineWords, whiteboardWords, type InsideAgent, type InsideState } from "./state";
import { stationStateAt, type StationArm, type StationState } from "./stations";
import { cutToFit, lettersThatFit, wrapWords, writable } from "./text";

/** What the page knows that the house's news cannot. */
export type InsideInput = {
  /** The keyboard is on the back button, so it shows its focus mark. */
  readonly backHasFocus?: boolean;
};

/** The words painted on the back button. */
export const BACK_PLATE_WORDS = "< Plaza";

// Each room is the corner of a lived-in room, after the owner's references:
// two walls meeting at the back, the floor running towards whoever looks in,
// shaded in dithered pixels and lit the way its mood says.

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

const SKIRTING_ROWS = 3;
/** The panels come this far up the back wall, as a part of its height. */
const PANEL_REACH = 0.4;
const PANEL_WIDTH = 14;
const CORNER_SHADE_COLUMNS = 12;
const WALLPAPER_STEP = 8;

function backWallColourAt(tones: RoomTones, layout: InsideLayout, x: number, y: number): ColourName {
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
function drawWalls(surface: Surface, layout: InsideLayout, tones: RoomTones): void {
  const { view, wall } = layout;
  fillRect(surface, 0, view.ceilingTop, SCREEN_WIDTH, view.wallTop - view.ceilingTop, tones.ceiling);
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
  for (let row = 1; floorTop + 6 * row + 0.6 * row * row < SCREEN_HEIGHT; row += 1) {
    rows.add(Math.round(floorTop + 6 * row + 0.6 * row * row));
  }
  return rows;
}

function floorRowOf(seams: Set<number>, y: number): number {
  let row = 0;
  for (const seam of seams) if (seam <= y) row += 1;
  return row;
}

function drawFloor(surface: Surface, layout: InsideLayout, tones: RoomTones): void {
  const { view } = layout;
  const seams = floorSeamRows(view.floorTop);
  for (let x = 0; x < SCREEN_WIDTH; x += 1) {
    for (let y = floorTopAt(view, x); y < SCREEN_HEIGHT; y += 1) {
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
      if (fromBack < 6 && dithered(x, y, 0.5 - fromBack / 12)) colour = tones.floorShade;
      setPixel(surface, x, y, colour);
    }
  }
}

const SHAFT_REACH = { leftward: 150, narrows: 70 } as const;

/** The light through the window: a shaft down the wall and across the floor towards the front left. */
function drawLightThroughWindow(surface: Surface, layout: InsideLayout, tones: RoomTones): void {
  const { window } = layout;
  const topY = window.y + window.height + 3;
  shineShaft(
    surface,
    {
      topY,
      bottomY: SCREEN_HEIGHT - 1,
      top: [window.x + 2, window.x + window.width - 2],
      bottom: [window.x - SHAFT_REACH.leftward, window.x + window.width - SHAFT_REACH.narrows],
    },
    tones.light,
    tones.lightAmount,
    0.35,
  );
}

const BED_POST = 3;

function drawBed(surface: Surface, place: BedPlace, tones: RoomTones): void {
  const { x, y, width, height } = place.bounds;
  const foot = y + height;
  for (const postX of [x, x + width - BED_POST]) {
    fillRect(surface, postX, y, BED_POST, height, "ink");
    fillRect(surface, postX + 1, y + 1, 1, height - 1, "mist");
  }
  const decks = place.kind === "bunk bed" ? [y + 9, foot - 7] : [foot - 8];
  for (const deckY of decks) {
    fillRect(surface, x + BED_POST, deckY + 2, width - 2 * BED_POST, 3, "ink");
    fillRect(surface, x + BED_POST, deckY + 3, width - 2 * BED_POST, 1, "stone");
    // Crumpled sheets, a pillow pushed into the corner, the blanket half off.
    for (let row = deckY - 5; row < deckY + 2; row += 1) {
      for (let column = x + BED_POST; column < x + width - BED_POST; column += 1) {
        const crumple = grain(Math.floor(column / 3), row, 37) < 0.35 && dithered(column, row, 0.5);
        setPixel(surface, column, row, row === deckY - 5 ? "ink" : crumple ? "mist" : "cloud");
      }
    }
    fillRect(surface, x + BED_POST + 1, deckY - 8, 10, 4, "ink");
    fillRect(surface, x + BED_POST + 2, deckY - 7, 8, 1, "cream");
    fillRect(surface, x + BED_POST + 2, deckY - 6, 8, 1, "mist");
    const blanketLeft = x + Math.floor(width / 2);
    for (let row = deckY - 4; row < deckY + 5; row += 1) {
      const right = x + width - BED_POST - (row > deckY + 1 ? 4 : 0);
      for (let column = blanketLeft + (row % 3); column < right; column += 1) {
        setPixel(surface, column, row, dithered(column, row, 0.3) ? tones.floorShade : tones.blanket);
      }
    }
  }
  if (place.kind === "bed") {
    fillRect(surface, x, y, width, 2, "ink");
    fillRect(surface, x + 1, y, width - 2, 1, "mist");
  }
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
/** Where the "away" sign hangs inside the station's box: over the empty stool. */
const AWAY_SIGN_AT = { x: -8, y: 2 } as const;

function drawStation(surface: Surface, station: Rect, state: StationState): void {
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
  if (state.look.isWornOut) drawPlaced(surface, mug, station);
  for (const wisp of state.steam) {
    setPixel(
      surface,
      station.x + STEAM_FROM.x + wisp.drift,
      station.y + STEAM_FROM.y - wisp.risen,
      wisp.thin ? "stone" : "mist",
    );
  }
  if (state.isSeated) drawPlaced(surface, armSprites[state.arm], station);
  else drawPlate(surface, AWAY_WORDS, station.x + AWAY_SIGN_AT.x, station.y + AWAY_SIGN_AT.y, awayColours);
}

/** What long hours leave on the floor round a station: paperwork by the desk, and rubbish behind the stool. */
function drawLitter(surface: Surface, station: Rect, agentIndex: number): void {
  const floorY = station.y + station.height - 1;
  drawSprite(surface, paperStack, station.x + station.width + 2, floorY - paperStack.height + 1);
  const dropped = agentIndex % 2 === 0 ? paperBall : emptyCan;
  drawSprite(surface, dropped, station.x - 7, floorY - dropped.height + 1);
}

type CardColours = { band: ColourName; name: ColourName; underline: ColourName; step: ColourName; what: ColourName };

function cardColoursFor(agent: InsideAgent, state: StationState): CardColours {
  if (agent.isAway) return { band: "night", name: "mist", underline: "slate", step: "stone", what: "stone" };
  // No yellow on the card of an agent that isn't working, so it is never taken for one that is.
  if (!agent.isWorking) return { band: "slate", name: "cloud", underline: state.colour, step: "mist", what: "mist" };
  return { band: "plum", name: "cream", underline: state.colour, step: "lamp", what: "cloud" };
}

function drawCard(surface: Surface, place: StationPlace, colours: CardColours): void {
  const { card } = place;
  const left = card.x + CARD_INSET;
  fillRect(surface, card.x, card.y, card.width, card.height, "ink");
  fillRect(surface, card.x + 1, card.y + 1, card.width - 2, card.height - 2, "night");
  fillRect(surface, card.x + 1, card.y + CARD_NAME_BAND.top, card.width - 2, CARD_NAME_BAND.height, colours.band);
  drawText(surface, place.nameLine, left, card.y + CARD_NAME_TOP, colours.name);
  fillRect(surface, card.x + 1, card.y + CARD_UNDERLINE_TOP, card.width - 2, 1, colours.underline);
  const stepTop = card.y + CARD_STEP_TOP;
  drawText(surface, place.stepLines.join("\n"), left, stepTop, colours.step);
  drawText(surface, place.whatLines.join("\n"), left, stepTop + place.stepLines.length * LINE_HEIGHT, colours.what);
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

const SPARE_STATION_BELOW_FLOOR_TOP = 10;

/** The one station of a room nobody is known to be in: its stool empty and its computer off. */
function spareStation(layout: InsideLayout): Rect {
  return {
    x: Math.floor((SCREEN_WIDTH - STATION_SIZE.width) / 2),
    y: layout.floor.y + SPARE_STATION_BELOW_FLOOR_TOP,
    ...STATION_SIZE,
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

/** The same board that stands in the yard, here left leaning against the back wall. */
function drawYardBoard(surface: Surface, words: readonly string[], middleX: number, floorTop: number): void {
  const width = Math.max(...words.map((word) => measureText(word).width)) + 2 * BOARD_SIDE_PADDING;
  const height = words.length * BOARD_LINE_STEP + 4;
  const board: Rect = { x: Math.floor(middleX - width / 2), y: floorTop + 4 - height, width, height };
  fillRect(surface, board.x, board.y, board.width, board.height, "ink");
  fillRect(surface, board.x + 1, board.y + 1, board.width - 2, board.height - 2, "cream");
  fillRect(surface, board.x + 1, board.y + board.height - 2, board.width - 2, 1, "sand");
  words.forEach((word, line) => {
    const left = board.x + Math.floor((board.width - measureText(word).width) / 2);
    drawText(surface, word, left, board.y + 3 + line * BOARD_LINE_STEP, "ember");
  });
}

const SENTENCE_BELOW_FLOOR_TOP = 64;
const NOTE_BELOW_FLOOR_TOP = 44;
/** In the house coming soon, its board leans on the wall between the bunk bed and the window. */
const COMING_SOON_BOARD_MIDDLE = 222;

function drawRoomWithoutStations(surface: Surface, layout: InsideLayout, inside: InsideState): void {
  const { floor, view } = layout;
  const sentenceTop = floor.y + SENTENCE_BELOW_FLOOR_TOP;

  if (inside.kind === "for sale") {
    drawCobweb(surface, view.cornerX, view.wallTop + 1, true);
    drawCobweb(surface, SCREEN_WIDTH - 1, view.wallTop + 1, false);
    drawYardBoard(surface, FOR_SALE_WORDS, SCREEN_WIDTH / 2, floor.y);
    drawSentence(surface, inside.sentence, sentenceTop, "cloud");
    return;
  }
  if (inside.kind === "coming soon") {
    drawYardBoard(surface, COMING_SOON_WORDS, COMING_SOON_BOARD_MIDDLE, floor.y);
    drawSentence(surface, inside.sentence, sentenceTop, "cream");
    return;
  }
  if (inside.kind === "nobody home") {
    drawEmptyLitStation(surface, spareStation(layout));
    drawSentence(surface, inside.sentence, sentenceTop, "cream");
    return;
  }

  drawStationInTheDark(surface, spareStation(layout));
  if (inside.kind === "no news") {
    const plate = plateSizeFor(NO_NEWS_NOTE);
    drawPlate(
      surface,
      NO_NEWS_NOTE,
      Math.floor((SCREEN_WIDTH - plate.width) / 2),
      floor.y + NOTE_BELOW_FLOOR_TOP,
      noteColours,
    );
    drawSentence(surface, inside.sentence, sentenceTop, "cloud");
  }
}

/** A soft shadow under a station, so it stands on the floor. */
function drawShadowUnder(surface: Surface, station: Rect, tones: RoomTones): void {
  const foot = station.y + station.height;
  for (let y = foot - 3; y <= foot; y += 1) {
    for (let x = station.x - 2; x < station.x + station.width + 2; x += 1) {
      if (dithered(x, y, 0.5)) setPixel(surface, x, y, tones.floorShade);
    }
  }
}

function drawStations(surface: Surface, layout: InsideLayout, inside: InsideState, tones: RoomTones, timeMs: number): void {
  for (const place of layout.stations) {
    const agent = inside.agents[place.agentIndex];
    const state = stationStateAt(timeMs, place.agentIndex, agent, inside.isWornOut);
    drawShadowUnder(surface, place.station, tones);
    if (inside.isWornOut) drawLitter(surface, place.station, place.agentIndex);
    else drawPlaced(surface, rug, place.station);
    drawStation(surface, place.station, state);
    drawCard(surface, place, cardColoursFor(agent, state));
  }
}

/** The plain room of a house without a look: a window and a corkboard. */
const plainLook: HouseLook = { vibe: "blue daylight", furniture: "beds", props: ["window", "corkboard"] };

/** Everything in the room before anyone is in it: walls, floor, light, props, beds. */
function drawRoom(surface: Surface, layout: InsideLayout, inside: InsideState, tones: RoomTones): void {
  const look = inside.look ?? plainLook;
  const room: PropRoom = {
    view: layout.view,
    tones,
    window: layout.window,
    pinboard: layout.pinboard,
    whiteboard: layout.whiteboard,
    isPiledUp: inside.isWornOut,
    pagerIsLit: inside.pagerIsLit === true,
  };
  drawWalls(surface, layout, tones);
  drawFloor(surface, layout, tones);
  if (look.props.includes("window")) drawLightThroughWindow(surface, layout, tones);
  for (const prop of look.props) drawProp(surface, prop, room);
  for (const place of layout.beds) drawBed(surface, place, tones);
}

const WHITEBOARD_FRAME = 2;
const WHITEBOARD_PADDING = 3;
const CURRENT_MARK = "> ";
const NOT_CURRENT_MARK = "  ";

/** The house's whiteboard on the back wall: the plan's steps still to do, the one being worked on marked. */
function drawWhiteboard(surface: Surface, inside: InsideState, board: Rect): void {
  if (inside.whiteboard === undefined) return;
  // Hung from a nail on a string.
  const nail = { x: board.x + Math.floor(board.width / 2), y: board.y - 5 };
  for (let step = 0; step < 5; step += 1) {
    setPixel(surface, nail.x - 4 * step, nail.y + step, "ink");
    setPixel(surface, nail.x + 4 * step, nail.y + step, "ink");
  }
  fillRect(surface, nail.x - 1, nail.y - 1, 2, 2, "stone");
  fillRect(surface, board.x - 1, board.y - 1, board.width + 2, board.height + 3, "ink");
  fillRect(surface, board.x, board.y, board.width, board.height, "slate");
  fillRect(surface, board.x + 1, board.y + 1, board.width - 2, board.height - 2, "mist");
  const face = {
    x: board.x + WHITEBOARD_FRAME,
    y: board.y + WHITEBOARD_FRAME,
    width: board.width - 2 * WHITEBOARD_FRAME,
    height: board.height - 2 * WHITEBOARD_FRAME,
  };
  fillRect(surface, face.x, face.y, face.width, face.height, "cloud");
  // The marker tray along the bottom edge, with one marker left in it.
  const trayTop = board.y + board.height;
  fillRect(surface, board.x + 6, trayTop, board.width - 12, 2, "stone");
  fillRect(surface, board.x + board.width - 30, trayTop - 1, 8, 1, "teal");

  const left = face.x + WHITEBOARD_PADDING;
  const letters = lettersThatFit(face.width - 2 * WHITEBOARD_PADDING);
  drawText(surface, whiteboardWords.title, left, face.y + WHITEBOARD_PADDING - 1, "teal");
  const lines = inside.whiteboard;
  const firstLineTop = face.y + WHITEBOARD_PADDING - 1 + LINE_HEIGHT;
  if (lines === null || lines.length === 0) {
    drawText(surface, lines === null ? whiteboardWords.noPlan : whiteboardWords.finished, left, firstLineTop, "slate");
  } else {
    lines.forEach((line, index) => {
      const words = (line.isCurrent ? CURRENT_MARK : NOT_CURRENT_MARK) + writable(whiteboardLineWords(line));
      drawText(surface, cutToFit(words, letters), left, firstLineTop + index * LINE_HEIGHT, line.isCurrent ? "ember" : "night");
    });
  }
}

/** The tones a room is painted in: its look's mood, or its build's colours. */
function tonesOf(inside: InsideState): RoomTones {
  return inside.look ? vibes[inside.look.vibe] : plainTones[inside.build];
}

/** The whole picture of the inside of one house. It covers the screen. */
export function drawInside(
  surface: Surface,
  inside: InsideState,
  timeMs: number,
  input: InsideInput = {},
): void {
  const layout = layoutInside(inside.agents, (inside.look ?? plainLook).furniture);
  const lampsAreOn = inside.kind === "agents home" || inside.kind === "nobody home" || inside.kind === "coming soon";
  const tones = tonesOf(inside);

  drawRoom(surface, layout, inside, tones);
  drawWhiteboard(surface, inside, layout.whiteboard);
  if (!lampsAreOn) darkenArea(surface, { x: 0, y: layout.header.height, width: SCREEN_WIDTH, height: SCREEN_HEIGHT });

  if (inside.kind === "agents home") drawStations(surface, layout, inside, tones, timeMs);
  else drawRoomWithoutStations(surface, layout, inside);

  drawHeader(surface, layout, inside);
  if (input.backHasFocus) drawFocusMark(surface, backButtonBounds);
}
