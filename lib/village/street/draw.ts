import { crew } from "../../../config/houses";
import { drawSmallText, smallTextWidth, SMALL_LETTER_HEIGHT } from "../crew/cottage";
import { drawSprite, fillRect, setPixel, spriteFromRows, type ColourKey, type ColourName, type Sprite, type Surface } from "../engine";
import type { Drawable } from "../plaza/draw";
import { plazaLayout, type MainStreetPlace, type Point, type Rect } from "../plaza/layout";
import type { MainStreetPlaceName } from "./places";

// The places on Main Street: a post office with a back room and a pager on its
// wall, a notice board with posts pinned to it, a library and a bank. Each is
// about a cottage's size, its door in the colour of whoever works there, with
// a board over it in the cottages' small capitals. A place nobody is using
// stands a shade dimmer, so it reads as scenery; it comes up to full colour
// while someone works there, or while the post office's pager has news.

// D is the door, in the colour of the place's crew member. `doorColumn` is
// the middle of the door, which stands over the place's doorstep.
const pictures: Readonly<Record<MainStreetPlaceName, { rows: readonly string[]; colours: ColourKey; doorColumn: number }>> = {
  "post office": {
    rows: [
      "..........oooooooooooooooooooooooooooo",
      "..........orrrrrrrrrrrrrrrrrrrrrrrrrro",
      "..........oRRRRRRRRRRRRRRRRRRRRRRRRRRo",
      "..........orrrrrrrrrrrrrrrrrrrrrrrrrro",
      "..........oooooooooooooooooooooooooooo",
      "..........owwwwwwwwwwwwwwwwwwwwwwwwwwo",
      "..........owwwwwwwwwwwwwwwwwwwwwwwwwwo",
      "ooooooooooowwwwwwwwwwwwwwwwwwwwwwwwwwo",
      "orrrrrrrrrowwwwwwwwwwwwwwwwwwwwwwwwwwo",
      "ooooooooooowwwwwwwwwwwwwwwwwwwwwwwwwwo",
      "owwwwwwwwwowwwwwwwwwwwwwwwwwwwwwwwwwwo",
      "owooowooooowwoooooooooowwwwwwwwwwwwwwo",
      "owogowoGGoowwoggggggggowwwwwwwwwwwwwwo",
      "owooowooooowwogPPgPgggowwwwoooooowwwwo",
      "owwwwwwwwwowwogPPgPPggowwwwoDDDDowwwwo",
      "owwwwwwwwwowwoBBBBBBBBowwwwoDDDDowwwwo",
      "owwwwwwwwwowwoooooooooowwwwoDDDDowwwwo",
      "owwwwwwwwwowwwwwwwwwwwwwwwwoDDkDowwwwo",
      "owwwwwwwwwowwwwwwwwwwwwwwwwoDDDDowwwwo",
      "owwwwwwwwwowwwwwwwwwwwwwwwwoDDDDowwwwo",
      "owwwwwwwwwowwwwwwwwwwwwwwwwoDDDDowwwwo",
      "oWWWWWWWWWoWWWWWWWWWWWWWWWWoDDDDoWWWWo",
    ],
    colours: { o: "ink", r: "slate", R: "stone", w: "sand", W: "clay", g: "night", G: "slate", P: "cream", B: "bark", k: "cream" },
    doorColumn: 29,
  },
  "notice board": {
    rows: [
      "ooooooooooooooooooooooooo",
      "oRRRRRRRRRRRRRRRRRRRRRRRo",
      "ooooooooooooooooooooooooo",
      ".occccccccccccccccccccco.",
      ".ocPPnPPccPPnPPccPPnPPco.",
      ".ocPkkkPccPkkPPccPkkkPco.",
      ".ocPPPPPccPkkkPccPPPPPco.",
      ".ocPkkPPccPPPPPccPkkPPco.",
      ".ocPPPPPccPkkPPccPPPPPco.",
      ".occccccccccccccccccccco.",
      ".ooooooooooooooooooooooo.",
      "...oBo.............oBo...",
      "...oBo.............oBo...",
      "...oBo.............oBo...",
      "...oBo.............oBo...",
      "...oBo.............oBo...",
      "...oBo.............oBo...",
      "...oBo.............oBo...",
      "...oBo.............oBo...",
    ],
    colours: { o: "ink", R: "clay", c: "wood", P: "cream", k: "stone", n: "ember", B: "bark" },
    doorColumn: 12,
  },
  library: {
    rows: [
      "...............ooo...............",
      "............oooRRRooo............",
      ".........oooRRRRRRRRRooo.........",
      "......oooRRRRRRRRRRRRRRRooo......",
      "...oooRRRRRRRRRRRRRRRRRRRRRooo...",
      "ooooooooooooooooooooooooooooooooo",
      "oSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSo",
      "ooooooooooooooooooooooooooooooooo",
      "owoCowwwoCowwwwwwwwwwwoCowwwoCowo",
      "owoCowwwoCowwwwwwwwwwwoCowwwoCowo",
      "owoCowwwoCowwooooooowwoCowwwoCowo",
      "owoCowwwoCowwoDDDDDowwoCowwwoCowo",
      "owoCowwwoCowwoDDDDDowwoCowwwoCowo",
      "owoCowwwoCowwoDDDDDowwoCowwwoCowo",
      "owoCowwwoCowwoDDDkDowwoCowwwoCowo",
      "owoCowwwoCowwoDDDDDowwoCowwwoCowo",
      "owoCowwwoCowwoDDDDDowwoCowwwoCowo",
      "owoCowwwoCowwoDDDDDowwoCowwwoCowo",
      "owoCowwwoCowwoDDDDDowwoCowwwoCowo",
      "oSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSo",
      "ooooooooooooooooooooooooooooooooo",
    ],
    colours: { o: "ink", R: "slate", S: "mist", w: "stone", C: "cloud", D: "bark", k: "cream" },
    doorColumn: 16,
  },
  bank: {
    rows: [
      "ooooooooooooooooooooooooooooooo",
      "oRRRRRRRRRRRRRoooRRRRRRRRRRRRRo",
      "oRRRRRRRRRRRRoYYYoRRRRRRRRRRRRo",
      "oRRRRRRRRRRRRoYkYoRRRRRRRRRRRRo",
      "oRRRRRRRRRRRRoYYYoRRRRRRRRRRRRo",
      "oRRRRRRRRRRRRRoooRRRRRRRRRRRRRo",
      "ooooooooooooooooooooooooooooooo",
      "owwwwwwwwwwwwwwwwwwwwwwwwwwwwwo",
      "owwwwwwwwwwwwwwwwwwwwwwwwwwwwwo",
      "owwooooowwwwwwwwwwwwwwwooooowwo",
      "owwogogowwwwooooooowwwwogogowwo",
      "owwogogowwwwoDDDDDowwwwogogowwo",
      "owwogogowwwwoDDDDDowwwwogogowwo",
      "owwogogowwwwoDDDDDowwwwogogowwo",
      "owwooooowwwwoDDDDDowwwwooooowwo",
      "owwwwwwwwwwwoDDDnDowwwwwwwwwwwo",
      "owwwwwwwwwwwoDDDDDowwwwwwwwwwwo",
      "owwwwwwwwwwwoDDDDDowwwwwwwwwwwo",
      "oWWWWWWWWWWWoDDDDDoWWWWWWWWWWWo",
      "oSSSSSSSSSSSSSSSSSSSSSSSSSSSSSo",
      "ooooooooooooooooooooooooooooooo",
    ],
    colours: { o: "ink", R: "stone", w: "cloud", W: "stone", S: "mist", Y: "lamp", k: "sunset", g: "night", D: "bark", n: "cream" },
    doorColumn: 15,
  },
};

/** The pager on the back room's wall, from the top left of the post office: its little screen, and the light over it. */
const PAGER_SCREEN: Rect = { x: 7, y: 12, width: 2, height: 1 };
const PAGER_LIGHT: Point = { x: 8, y: 10 };
/** A mailbox flag up on the back room's roof, from the top left of the post office: its pole, then the flag. */
const MAIL_FLAG_POLE: Rect = { x: 2, y: 1, width: 1, height: 6 };
const MAIL_FLAG: Rect = { x: 3, y: 1, width: 4, height: 3 };
/** How long the pager's light stays on, then off. */
export const PAGER_BLINK_MS = 600;

function doorColourOf(place: MainStreetPlace): ColourName {
  return crew.find((member) => member.name === place.crew[0])?.colour ?? "bark";
}

/** One step darker for each colour a place is painted in; the rest stay. */
const dimmerOf: Partial<Record<ColourName, ColourName>> = {
  cream: "sand",
  cloud: "mist",
  mist: "stone",
  stone: "slate",
  sand: "clay",
  clay: "wood",
  wood: "bark",
  lamp: "sand",
  sunset: "clay",
  ember: "wood",
};

const sprites = new Map<string, Sprite>();

function spriteOf(place: MainStreetPlace, isDimmed: boolean = false): Sprite {
  const door = doorColourOf(place);
  const key = `${place.place}\n${door}\n${isDimmed}`;
  let sprite = sprites.get(key);
  if (!sprite) {
    const picture = pictures[place.place];
    const colours: ColourKey = { ...picture.colours, D: door };
    const painted = isDimmed
      ? Object.fromEntries(Object.entries(colours).map(([key, colour]) => [key, dimmerOf[colour] ?? colour]))
      : colours;
    sprite = spriteFromRows(picture.rows, painted);
    sprites.set(key, sprite);
  }
  return sprite;
}

function topLeftOf(place: MainStreetPlace): Point {
  return { x: place.foot.x - pictures[place.place].doorColumn, y: place.foot.y - spriteOf(place).height + 1 };
}

/** Its picture's middle, which the door need not be. */
function middleOf(place: MainStreetPlace): number {
  return topLeftOf(place).x + Math.floor(spriteOf(place).width / 2);
}

/** Where its picture covers, without the board over it. */
export function areaOf(place: MainStreetPlace): Rect {
  const sprite = spriteOf(place);
  return { ...topLeftOf(place), width: sprite.width, height: sprite.height };
}

/** Where the pager's screen is in the plaza, for a test to read its light. */
export function pagerScreenOf(postOffice: MainStreetPlace): Rect {
  const corner = topLeftOf(postOffice);
  return { ...PAGER_SCREEN, x: corner.x + PAGER_SCREEN.x, y: corner.y + PAGER_SCREEN.y };
}

const BOARD_PADDING = 2;
const POST_ROWS = 2;

const BOARD_HEIGHT = SMALL_LETTER_HEIGHT + 2 * BOARD_PADDING;
const boardTops = new WeakMap<MainStreetPlace, number>();

/**
 * The boards of the places on one street hang in a row at one height, over
 * the tallest roof, so they read as one line however tall each place is.
 */
function boardTopOn(place: MainStreetPlace): number {
  let top = boardTops.get(place);
  if (top === undefined) {
    const sameStreet = plazaLayout.mainStreet.filter((other) => other.foot.y === place.foot.y);
    const highestRoof = Math.min(topLeftOf(place).y, ...sameStreet.map((other) => topLeftOf(other).y));
    top = highestRoof - POST_ROWS - BOARD_HEIGHT;
    boardTops.set(place, top);
  }
  return top;
}

/** The board standing over the place, posts left out. */
export function placeBoardOf(place: MainStreetPlace): Rect {
  const width = smallTextWidth(place.sign) + 2 * BOARD_PADDING;
  return { x: middleOf(place) - Math.ceil(width / 2), y: boardTopOn(place), width, height: BOARD_HEIGHT };
}

function drawPlaceBoard(surface: Surface, place: MainStreetPlace, isDimmed: boolean): void {
  const board = placeBoardOf(place);
  const bottom = board.y + board.height;
  const postRows = topLeftOf(place).y - bottom;
  fillRect(surface, middleOf(place) - 6, bottom, 1, postRows, "bark");
  fillRect(surface, middleOf(place) + 5, bottom, 1, postRows, "bark");
  fillRect(surface, board.x, board.y, board.width, board.height, "ink");
  fillRect(surface, board.x + 1, board.y + 1, board.width - 2, board.height - 2, isDimmed ? "bark" : "wood");
  fillRect(surface, board.x + 1, board.y + board.height - 2, board.width - 2, 1, isDimmed ? "night" : "bark");
  drawSmallText(surface, place.sign, board.x + BOARD_PADDING, board.y + BOARD_PADDING, isDimmed ? "sand" : "cream");
}

/** `isDimmed`: nobody is using it, so it stands a shade darker, as scenery. */
export function drawMainStreetPlace(surface: Surface, place: MainStreetPlace, isDimmed: boolean = false): void {
  const corner = topLeftOf(place);
  drawSprite(surface, spriteOf(place, isDimmed), corner.x, corner.y);
  drawPlaceBoard(surface, place, isDimmed);
}

/** The places on Main Street as they stand with nobody using them: dimmed. */
export function mainStreetDrawables(places: readonly MainStreetPlace[]): Drawable[] {
  return places.map((place) => ({ footY: place.foot.y, draw: (surface: Surface) => drawMainStreetPlace(surface, place, true) }));
}

/** The places in use, in full colour over their dimmed selves. */
export function placesInUseDrawables(inUse: readonly MainStreetPlaceName[], places: readonly MainStreetPlace[]): Drawable[] {
  // Same foot as the place, and later in the list: drawn straight after it.
  return places
    .filter((place) => inUse.includes(place.place))
    .map((place) => ({ footY: place.foot.y, draw: (surface: Surface) => drawMainStreetPlace(surface, place) }));
}

/**
 * The pager lit: its screen glows green, and the light over it blinks. A
 * page that stops drawing while nothing moves leaves the screen lit, so the
 * news still shows on a still frame.
 */
function drawLitPager(surface: Surface, postOffice: MainStreetPlace, atMs: number): void {
  const screen = pagerScreenOf(postOffice);
  fillRect(surface, screen.x, screen.y, screen.width, screen.height, "lime");
  const corner = topLeftOf(postOffice);
  drawMailFlag(surface, corner);
  if (Math.floor(atMs / PAGER_BLINK_MS) % 2 === 0) {
    setPixel(surface, corner.x + PAGER_LIGHT.x, corner.y + PAGER_LIGHT.y, "ember");
  }
}

/** The flag up: big enough to see from across the room, unlike the pager's screen. */
function drawMailFlag(surface: Surface, corner: Point): void {
  fillRect(surface, corner.x + MAIL_FLAG_POLE.x, corner.y + MAIL_FLAG_POLE.y, MAIL_FLAG_POLE.width, MAIL_FLAG_POLE.height, "ink");
  const flag = { ...MAIL_FLAG, x: corner.x + MAIL_FLAG.x, y: corner.y + MAIL_FLAG.y };
  fillRect(surface, flag.x, flag.y - 1, flag.width + 1, flag.height + 2, "ink");
  fillRect(surface, flag.x, flag.y, flag.width, flag.height, "ember");
  fillRect(surface, flag.x, flag.y, flag.width, 1, "sunset");
}

/** Where the mail flag flies in the plaza, for a test to read. */
export function mailFlagOf(postOffice: MainStreetPlace): Rect {
  const corner = topLeftOf(postOffice);
  return { ...MAIL_FLAG, x: corner.x + MAIL_FLAG.x, y: corner.y + MAIL_FLAG.y };
}

/** The post office's pager, lit while its back room has found something. Nothing while it hasn't. */
export function pagerDrawables(hasNews: boolean, atMs: number, places: readonly MainStreetPlace[]): Drawable[] {
  const postOffice = places.find((place) => place.place === "post office");
  if (!hasNews || !postOffice) return [];
  // Same foot as the post office, and later in the list: drawn straight after it.
  return [{ footY: postOffice.foot.y, draw: (surface: Surface) => drawLitPager(surface, postOffice, atMs) }];
}
