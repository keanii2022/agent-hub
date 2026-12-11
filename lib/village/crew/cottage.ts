import { drawSprite, fillRect, setPixel, spriteFromRows, type ColourName, type Sprite, type Surface } from "../engine";
import { crew } from "../../../config/houses";
import type { Drawable } from "../plaza/draw";
import type { Cottage, Point, Rect } from "../plaza/layout";

// A crew member's cottage: a small plastered house with a door in its owner's
// colour, and a wooden board with their name and role standing on the roof.

const cottageRows = [
  ".......oooooooooo.......",
  "......orrrrrrrrrro......",
  ".....orRRRRRRRRRRro.....",
  "....orrrrrrrrrrrrrro....",
  "...orRRRRRRRRRRRRRRro...",
  "..orrrrrrrrrrrrrrrrrro..",
  ".orRRRRRRRRRRRRRRRRRRro.",
  "oooooooooooooooooooooooo",
  "..oWWWWWWWWWWWWWWWWWWo..",
  "..owwwwwwwwwwwwwwwwwwo..",
  "..owwwwwwwwwwwwwwwwwwo..",
  "..owoooowwwwwwwwoooowo..",
  "..owoggowoooooowoggowo..",
  "..owoggowoDDDDowoggowo..",
  "..owoggowoDDDDowoggowo..",
  "..owoooowoDDDDowoooowo..",
  "..owwwwwwoDDkDowwwwwwo..",
  "..owwwwwwoDDDDowwwwwwo..",
  "..owwwwwwoDDDDowwwwwwo..",
  "..oWWWWWWoDDDDoWWWWWWo..",
];

export const COTTAGE_WIDTH = cottageRows[0].length;
export const COTTAGE_HEIGHT = cottageRows.length;

/** Its two panes of glass, from the top left of the cottage. */
const panes: readonly Rect[] = [
  { x: 5, y: 12, width: 2, height: 3 },
  { x: 17, y: 12, width: 2, height: 3 },
];

const cottageSprites = new Map<ColourName, Sprite>();

function cottageSpriteFor(door: ColourName): Sprite {
  let sprite = cottageSprites.get(door);
  if (!sprite) {
    sprite = spriteFromRows(cottageRows, {
      o: "ink",
      r: "clay",
      R: "wood",
      w: "sand",
      W: "clay",
      g: "night",
      D: door,
      k: "cream",
    });
    cottageSprites.set(door, sprite);
  }
  return sprite;
}

function topLeftOf(cottage: Cottage): Point {
  return { x: cottage.foot.x - COTTAGE_WIDTH / 2, y: cottage.foot.y - COTTAGE_HEIGHT + 1 };
}

/** Where its panes are in the plaza, for a test to read the light behind them. */
export function panesOf(cottage: Cottage): Rect[] {
  const corner = topLeftOf(cottage);
  return panes.map((pane) => ({ ...pane, x: corner.x + pane.x, y: corner.y + pane.y }));
}

// Small capitals and digits, three pixels wide and five tall: the plaza's own
// letters are too wide for a name to fit over a cottage, or a count beside a row of dots.
const SMALL_LETTER_WIDTH = 3;
export const SMALL_LETTER_HEIGHT = 5;
const SMALL_LETTER_GAP = 1;

const smallLetters: Readonly<Record<string, string>> = {
  A: ".#. #.# ### #.# #.#",
  B: "##. #.# ##. #.# ##.",
  C: ".## #.. #.. #.. .##",
  D: "##. #.# #.# #.# ##.",
  E: "### #.. ##. #.. ###",
  F: "### #.. ##. #.. #..",
  G: ".## #.. #.# #.# .##",
  H: "#.# #.# ### #.# #.#",
  I: "### .#. .#. .#. ###",
  J: "..# ..# ..# #.# .#.",
  K: "#.# #.# ##. #.# #.#",
  L: "#.. #.. #.. #.. ###",
  M: "#.# ### ### #.# #.#",
  N: "##. #.# #.# #.# #.#",
  O: ".#. #.# #.# #.# .#.",
  P: "##. #.# ##. #.. #..",
  Q: ".#. #.# #.# ##. .##",
  R: "##. #.# ##. #.# #.#",
  S: ".## #.. .#. ..# ##.",
  T: "### .#. .#. .#. .#.",
  U: "#.# #.# #.# #.# ###",
  V: "#.# #.# #.# #.# .#.",
  W: "#.# #.# ### ### #.#",
  X: "#.# #.# .#. #.# #.#",
  Y: "#.# #.# .#. .#. .#.",
  Z: "### ..# .#. #.. ###",
  " ": "... ... ... ... ...",
  "0": "### #.# #.# #.# ###",
  "1": ".#. ##. .#. .#. ###",
  "2": "##. ..# .#. #.. ###",
  "3": "##. ..# .#. ..# ##.",
  "4": "#.# #.# ### ..# ..#",
  "5": "### #.. ##. ..# ##.",
  "6": ".## #.. ### #.# ###",
  "7": "### ..# .#. .#. .#.",
  "8": "### #.# ### #.# ###",
  "9": "### #.# ### ..# ##.",
  "+": "... .#. ### .#. ...",
};

/** Its five rows, top first. */
function smallLetterRows(letter: string): string[] {
  const rows = smallLetters[letter.toUpperCase()];
  if (rows === undefined) throw new Error(`The cottage signs have no letter "${letter}"`);
  return rows.split(" ");
}

export function smallTextWidth(text: string): number {
  return text.length === 0 ? 0 : text.length * (SMALL_LETTER_WIDTH + SMALL_LETTER_GAP) - SMALL_LETTER_GAP;
}

export function drawSmallText(surface: Surface, text: string, left: number, top: number, colour: ColourName): void {
  [...text].forEach((letter, index) => {
    const letterLeft = left + index * (SMALL_LETTER_WIDTH + SMALL_LETTER_GAP);
    smallLetterRows(letter).forEach((row, rowNumber) => {
      [...row].forEach((mark, column) => {
        if (mark === "#") setPixel(surface, letterLeft + column, top + rowNumber, colour);
      });
    });
  });
}

const BOARD_PADDING = 2;
const LINE_GAP = 2;
const POST_ROWS = 2;
// Ten cottages leave each board about 34 pixels, too narrow for "Chief of Staff".
// Every other board stands this much higher, so wide neighbours pass above
// and below each other instead of side by side.
const RAISED_POST_ROWS = POST_ROWS + 2 * SMALL_LETTER_HEIGHT + LINE_GAP + 2 * BOARD_PADDING;
function postRowsOf(cottage: Cottage): number {
  return plazaOrderOf(cottage) % 2 === 1 ? RAISED_POST_ROWS : POST_ROWS;
}

function plazaOrderOf(cottage: Cottage): number {
  return crew.findIndex((member) => member.name === cottage.name);
}

/** The name board standing on the roof, posts left out. */
export function signBoardOf(cottage: Cottage): Rect {
  const roofTop = topLeftOf(cottage).y;
  const width = Math.max(smallTextWidth(cottage.sign), smallTextWidth(cottage.role)) + 2 * BOARD_PADDING;
  const height = 2 * SMALL_LETTER_HEIGHT + LINE_GAP + 2 * BOARD_PADDING;
  return { x: cottage.foot.x - Math.ceil(width / 2), y: roofTop - postRowsOf(cottage) - height, width, height };
}

function drawSignBoard(surface: Surface, cottage: Cottage): void {
  const board = signBoardOf(cottage);
  const bottom = board.y + board.height;
  for (const postX of [cottage.foot.x - 8, cottage.foot.x + 7]) {
    fillRect(surface, postX, bottom, 1, postRowsOf(cottage), "bark");
  }
  fillRect(surface, board.x, board.y, board.width, board.height, "ink");
  fillRect(surface, board.x + 1, board.y + 1, board.width - 2, board.height - 2, "wood");
  fillRect(surface, board.x + 1, board.y + board.height - 2, board.width - 2, 1, "bark");
  const centred = (text: string) => board.x + Math.floor((board.width - smallTextWidth(text)) / 2);
  drawSmallText(surface, cottage.sign, centred(cottage.sign), board.y + BOARD_PADDING, "cream");
  const roleTop = board.y + BOARD_PADDING + SMALL_LETTER_HEIGHT + LINE_GAP;
  drawSmallText(surface, cottage.role, centred(cottage.role), roleTop, "peach");
}

/** The cottage with its windows dark, as when its owner is out, and its name board. */
export function drawCottage(surface: Surface, cottage: Cottage): void {
  const corner = topLeftOf(cottage);
  drawSprite(surface, cottageSpriteFor(cottage.colour), corner.x, corner.y);
  drawSignBoard(surface, cottage);
}

/** A lamp on behind both panes: its owner is home. */
export function drawCottageLitWindows(surface: Surface, cottage: Cottage): void {
  for (const pane of panesOf(cottage)) {
    fillRect(surface, pane.x, pane.y, pane.width, pane.height, "lamp");
    fillRect(surface, pane.x, pane.y + pane.height - 1, pane.width, 1, "sunset");
  }
}

/** The cottages, standing in the plaza whoever is home. */
export function cottageDrawables(cottages: readonly Cottage[]): Drawable[] {
  return cottages.map((cottage) => ({ footY: cottage.foot.y, draw: (surface: Surface) => drawCottage(surface, cottage) }));
}
