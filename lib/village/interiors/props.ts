import { colourAt, fillRect, setPixel, type ColourName, type Surface } from "../engine";
import { grain } from "../plaza/grain";
import type { Rect } from "../plaza/layout";
import { columnOnDepthLine, dithered, glowAround, paintOnSideWall } from "./corner";
import { ROOM_HEIGHT, ROOM_WIDTH, type CornerView } from "./layout";
import type { LookPropName } from "./looks";

// The pictures a look sheet can put in a room. Each prop has its own spot:
// on the side wall, on the back wall (measured from its top, or from the
// floor, so it stands right in a room with one row of stations and in one
// with two), on the floor behind the stations, or in the front corners
// beside the cards. Every number here is in room pixels (see ROOM_ZOOM).

/** The colours a room is painted in. Props borrow a few, so they belong to the room they stand in. */
export type RoomTones = {
  readonly ceiling: ColourName;
  readonly wall: ColourName;
  /** Dithered over the wall to soften its colour. */
  readonly wallTint: ColourName;
  readonly wallTintAmount: number;
  /** The corner, and the edge under the ceiling. */
  readonly wallShade: ColourName;
  /** Cracks in plaster, or the flowers on wallpaper. */
  readonly wallFleck: ColourName;
  readonly wallLaid: "plaster" | "wallpaper";
  /** Wooden panels along the lower part of the wall; null for none. */
  readonly panel: ColourName | null;
  readonly panelSeam: ColourName;
  readonly sideWall: ColourName;
  readonly skirting: ColourName;
  readonly floor: ColourName;
  readonly floorSeam: ColourName;
  readonly floorFleck: ColourName;
  /** Dithered under things standing on the floor, and along the back of it. */
  readonly floorShade: ColourName;
  readonly floorLaid: "tiles" | "boards" | "carpet";
  /** Window frames and shelves. */
  readonly wood: ColourName;
  readonly woodShade: ColourName;
  /** The sky through the window, top to bottom. */
  readonly sky: readonly ColourName[];
  readonly isNight: boolean;
  /** The light falling in through the window. */
  readonly light: ColourName;
  readonly lightAmount: number;
  /** The glow round a hanging lamp, outside in. */
  readonly lampGlow: readonly [outer: ColourName, inner: ColourName];
  readonly lampShade: readonly [shade: ColourName, edge: ColourName];
  /** The blanket on a bed. */
  readonly blanket: ColourName;
};

export type PropRoom = {
  readonly view: CornerView;
  readonly tones: RoomTones;
  readonly window: Rect;
  readonly pinboard: Rect;
  /** Where a whiteboard hangs. Only a place without a plan puts a prop here. */
  readonly whiteboard: Rect;
  /** Two or more share the room: its corkboard has more on it than it has room for. */
  readonly isPiledUp: boolean;
  readonly pagerIsLit: boolean;
  /** The row the props on the floor behind the stations stand on. */
  readonly backFoot: number;
};

/** The row the props in the front corners stand on. */
const FRONT_FOOT = ROOM_HEIGHT - 4;

function box(surface: Surface, x: number, y: number, width: number, height: number, fill: ColourName): void {
  fillRect(surface, x, y, width, height, "ink");
  fillRect(surface, x + 1, y + 1, width - 2, height - 2, fill);
}

/** A filled oval with an ink edge, darker towards its lower right and lit at its upper left. */
function blob(
  surface: Surface,
  middle: { x: number; y: number },
  reach: { x: number; y: number },
  fill: ColourName,
  shade: ColourName,
  shine: ColourName | null = null,
): void {
  for (let y = -reach.y; y <= reach.y; y += 1) {
    for (let x = -reach.x; x <= reach.x; x += 1) {
      const away = (x / reach.x) ** 2 + (y / reach.y) ** 2;
      if (away > 1) continue;
      const nearEdge = (Math.abs(x) + 1) / reach.x > 1 || (Math.abs(y) + 1) / reach.y > 1 || away > 0.82;
      const towardsShade = x / reach.x + y / reach.y;
      let colour: ColourName = fill;
      if (towardsShade > 0.7 && dithered(middle.x + x, middle.y + y, Math.min(1, towardsShade - 0.5))) colour = shade;
      if (shine !== null && towardsShade < -0.9 && away < 0.5) colour = shine;
      setPixel(surface, middle.x + x, middle.y + y, nearEdge ? "ink" : colour);
    }
  }
}

/** A soft shadow on the floor under something standing on it. */
function shadowUnder(surface: Surface, room: PropRoom, left: number, foot: number, width: number): void {
  for (let y = foot - 1; y <= foot + 2; y += 1) {
    for (let x = left - 2; x < left + width + 2; x += 1) {
      if (dithered(x, y, 0.5)) setPixel(surface, x, y, room.tones.floorShade);
    }
  }
}

function envelope(surface: Surface, x: number, y: number, paper: ColourName = "cream"): void {
  box(surface, x, y, 9, 6, paper);
  setPixel(surface, x + 2, y + 2, "stone");
  setPixel(surface, x + 3, y + 3, "stone");
  setPixel(surface, x + 5, y + 3, "stone");
  setPixel(surface, x + 6, y + 2, "stone");
}

// ---- The window ----

const WINDOW_FRAME = 1;

function drawStars(surface: Surface, glass: Rect): void {
  for (let y = glass.y; y < glass.y + glass.height; y += 1) {
    for (let x = glass.x; x < glass.x + glass.width; x += 1) {
      if (grain(x, y, 17) < 0.025) setPixel(surface, x, y, "cream");
    }
  }
}

/** The view out: day sky with a cloud, sun, or night with the moon, then the window's crossbars. */
function drawWindow(surface: Surface, room: PropRoom): void {
  const { window, tones } = room;
  const glass: Rect = {
    x: window.x + WINDOW_FRAME,
    y: window.y + WINDOW_FRAME,
    width: window.width - 2 * WINDOW_FRAME,
    height: window.height - 2 * WINDOW_FRAME,
  };
  box(surface, window.x - 1, window.y - 1, window.width + 2, window.height + 2, tones.wood);
  for (let row = 0; row < glass.height; row += 1) {
    const band = (row * tones.sky.length) / glass.height;
    const lower = tones.sky[Math.floor(band)];
    const upper = tones.sky[Math.max(0, Math.floor(band) - 1)];
    for (let x = glass.x; x < glass.x + glass.width; x += 1) {
      // The bands blend into each other over their top rows.
      setPixel(surface, x, glass.y + row, dithered(x, row, 1 - (band % 1) * 2) && row > 0 ? upper : lower);
    }
  }
  if (tones.isNight) {
    drawStars(surface, glass);
    const moon = { x: glass.x + glass.width - 9, y: glass.y + 6 };
    glowAround(surface, moon, [{ reach: 7, colour: "stone", amount: 0.3 }]);
    blob(surface, moon, { x: 4, y: 4 }, "cream", "cloud");
    // The blinds: slats across the top two thirds, one pulled up crooked.
    for (let slat = glass.y; slat < glass.y + (glass.height * 2) / 3; slat += 3) {
      fillRect(surface, glass.x, slat, glass.width, 1, "mist");
      fillRect(surface, glass.x, slat + 1, glass.width, 1, "stone");
    }
    fillRect(surface, glass.x + glass.width - 6, glass.y, 1, glass.height - 6, "cloud");
  } else {
    const sun = tones.light === "lamp";
    if (sun) {
      const disc = { x: glass.x + 7, y: glass.y + glass.height - 9 };
      glowAround(surface, disc, [
        { reach: 9, colour: "cream", amount: 0.35 },
        { reach: 5, colour: "cream", amount: 0.7 },
      ]);
      blob(surface, disc, { x: 3, y: 3 }, "lamp", "peach");
    }
    for (const cloud of [
      { x: glass.x + glass.width - 11, y: glass.y + 4, length: 8 },
      { x: glass.x + 3, y: glass.y + 9, length: 6 },
    ]) {
      fillRect(surface, cloud.x + 2, cloud.y - 1, cloud.length - 5, 1, "cream");
      fillRect(surface, cloud.x, cloud.y, cloud.length, 2, "cream");
      fillRect(surface, cloud.x + 1, cloud.y + 2, cloud.length - 2, 1, "cloud");
    }
    // Rooftops across the street.
    for (let x = glass.x; x < glass.x + glass.width; x += 1) {
      const rise = 2 + (Math.floor((x - glass.x) / 6) % 3);
      fillRect(surface, x, glass.y + glass.height - rise, 1, rise, (x - glass.x) % 6 === 0 ? "slate" : "stone");
    }
  }
  fillRect(surface, glass.x + Math.floor(glass.width / 2), glass.y, 1, glass.height, tones.wood);
  fillRect(surface, glass.x, glass.y + Math.floor(glass.height * 0.45), glass.width, 1, tones.wood);
  fillRect(surface, window.x - 3, window.y + window.height, window.width + 6, 3, "ink");
  fillRect(surface, window.x - 2, window.y + window.height, window.width + 4, 1, tones.wood);
  fillRect(surface, window.x - 2, window.y + window.height + 1, window.width + 4, 1, tones.woodShade);

  if (tones.light === "lamp") drawCurtains(surface, window);
}

const CURTAIN_WIDTH = 8;

function drawCurtains(surface: Surface, window: Rect): void {
  fillRect(surface, window.x - 5, window.y - 3, window.width + 10, 2, "ink");
  fillRect(surface, window.x - 4, window.y - 3, window.width + 8, 1, "sand");
  for (const left of [window.x - 4, window.x + window.width + 4 - CURTAIN_WIDTH]) {
    const bottom = window.y + window.height + 5;
    for (let y = window.y - 1; y < bottom; y += 1) {
      for (let x = left; x < left + CURTAIN_WIDTH; x += 1) {
        const fold = (x - left) % 3;
        const colour: ColourName = fold === 0 ? "rose" : fold === 2 && dithered(x, y, 0.5) ? "peach" : "cream";
        setPixel(surface, x, y, x === left || x === left + CURTAIN_WIDTH - 1 ? "rose" : colour);
      }
    }
    fillRect(surface, left, bottom, CURTAIN_WIDTH, 1, "rose");
  }
}

// ---- On the back wall ----

type PinnedNote = { x: number; y: number; width: number; height: number; paper: ColourName };

const tidyNotes: readonly PinnedNote[] = [
  { x: 2, y: 2, width: 7, height: 6, paper: "cream" },
  { x: 11, y: 3, width: 7, height: 6, paper: "peach" },
  { x: 5, y: 10, width: 8, height: 5, paper: "cloud" },
];

/** The board of a shared room: more lists than it has room for, pinned over one another. */
const piledUpNotes: readonly PinnedNote[] = [
  { x: 2, y: 2, width: 6, height: 5, paper: "cream" },
  { x: 6, y: 4, width: 6, height: 5, paper: "peach" },
  { x: 11, y: 2, width: 5, height: 5, paper: "cloud" },
  { x: 15, y: 3, width: 5, height: 5, paper: "lamp" },
  { x: 3, y: 9, width: 6, height: 5, paper: "cloud" },
  { x: 9, y: 10, width: 6, height: 5, paper: "peach" },
  { x: 15, y: 9, width: 5, height: 6, paper: "sand" },
];

const notePins: readonly ColourName[] = ["ember", "teal", "lamp", "pink"];

/** The corkboard, with notes and a photo pinned to it. */
function drawCorkboard(surface: Surface, board: Rect, isPiledUp: boolean): void {
  fillRect(surface, board.x - 1, board.y - 1, board.width + 2, board.height + 2, "ink");
  fillRect(surface, board.x, board.y, board.width, board.height, "wood");
  for (let y = board.y + 1; y < board.y + board.height - 1; y += 1) {
    for (let x = board.x + 1; x < board.x + board.width - 1; x += 1) {
      setPixel(surface, x, y, grain(x, y, 23) < 0.18 ? "sand" : "clay");
    }
  }
  (isPiledUp ? piledUpNotes : tidyNotes).forEach((note, index) => {
    const height = Math.min(note.height, board.height - 2 - note.y);
    const width = Math.min(note.width, board.width - 2 - note.x);
    if (height < 4 || width < 4) return;
    const left = board.x + note.x;
    const top = board.y + note.y;
    fillRect(surface, left + 1, top + 1, width, height, "bark");
    fillRect(surface, left, top, width, height, note.paper);
    for (let line = 2; line < height - 1; line += 2) fillRect(surface, left + 1, top + line, width - 2 - (line % 4), 1, "stone");
    setPixel(surface, left + Math.floor(width / 2), top, notePins[index % notePins.length]);
  });
}

/** A pipe along the top of the back wall, down past the window and into the floor. */
function drawPipes(surface: Surface, room: PropRoom): void {
  const { view } = room;
  const top = view.wallTop + 1;
  const downAt = room.window.x - 5;
  fillRect(surface, view.cornerX, top - 1, downAt - view.cornerX + 4, 4, "ink");
  fillRect(surface, view.cornerX, top, downAt - view.cornerX + 3, 1, "cloud");
  fillRect(surface, view.cornerX, top + 1, downAt - view.cornerX + 3, 1, "mist");
  fillRect(surface, downAt - 1, top - 1, 4, view.floorTop - top + 1, "ink");
  fillRect(surface, downAt, top, 1, view.floorTop - top, "cloud");
  fillRect(surface, downAt + 1, top, 1, view.floorTop - top, "mist");
  for (let x = view.cornerX + 12; x < downAt; x += 26) fillRect(surface, x, top - 2, 2, 6, "stone");
  for (let y = top + 12; y < view.floorTop - 4; y += 14) fillRect(surface, downAt - 2, y, 6, 2, "stone");
}

const GAP_SPOT_X = 126;

/** Close up, the wall is tall enough to hang the coats low, over the bed. */
const COATS_OVER_BED = { left: 70, aboveFloor: 46 } as const;

/** A rail with three coats hanging from it. */
function drawCoatRack(surface: Surface, room: PropRoom): void {
  const lowRail = room.view.floorTop - COATS_OVER_BED.aboveFloor;
  const hangsLow = lowRail > room.view.wallTop + 11;
  const railY = hangsLow ? lowRail : room.view.wallTop + 11;
  const left = hangsLow ? COATS_OVER_BED.left : GAP_SPOT_X;
  fillRect(surface, left - 1, railY - 1, 32, 3, "ink");
  fillRect(surface, left, railY, 30, 1, "wood");
  for (const bracket of [left + 1, left + 27]) fillRect(surface, bracket, railY - 3, 2, 3, "ink");
  const coats: readonly { left: number; length: number; cloth: ColourName; fold: ColourName }[] = [
    { left: left + 1, length: 20, cloth: "mist", fold: "stone" },
    { left: left + 11, length: 23, cloth: "sunset", fold: "clay" },
    { left: left + 20, length: 18, cloth: "wood", fold: "bark" },
  ];
  for (const coat of coats) {
    setPixel(surface, coat.left + 4, railY + 1, "ink");
    for (let row = 0; row < coat.length; row += 1) {
      const spread = Math.min(5, 2 + Math.floor(row / 3));
      const y = railY + 2 + row;
      const middle = coat.left + 4;
      for (let x = middle - spread; x <= middle + spread; x += 1) {
        const edge = x === middle - spread || x === middle + spread || row === coat.length - 1;
        const colour = x === middle ? coat.fold : x > middle + 2 && dithered(x, y, 0.5) ? coat.fold : coat.cloth;
        setPixel(surface, x, y, edge ? "ink" : colour);
      }
    }
    fillRect(surface, coat.left + 3, railY + 3, 3, 2, "cream");
  }
}

/** A hanging lamp, its glow on the wall round it. */
function drawCeilingLamp(surface: Surface, room: PropRoom): void {
  const { view, tones } = room;
  const middle = GAP_SPOT_X + 15;
  const shadeTop = view.wallTop + 1;
  glowAround(
    surface,
    { x: middle, y: shadeTop + 6 },
    [
      { reach: 18, colour: tones.lampGlow[0], amount: 0.2 },
      { reach: 10, colour: tones.lampGlow[1], amount: 0.35 },
    ],
    0.8,
  );
  fillRect(surface, middle, view.ceilingTop, 1, shadeTop - view.ceilingTop, "ink");
  for (let row = 0; row < 5; row += 1) {
    const spread = 1 + row;
    fillRect(surface, middle - spread - 1, shadeTop + row, 2 * spread + 3, 1, "ink");
    fillRect(surface, middle - spread, shadeTop + row, 2 * spread + 1, 1, row === 4 ? tones.lampShade[1] : tones.lampShade[0]);
  }
  fillRect(surface, middle - 2, shadeTop + 5, 5, 1, "lamp");
}

/** A tall film poster: a dark sky, a figure, a red glow and a title. */
function drawMoviePoster(surface: Surface, room: PropRoom): void {
  const top = room.view.wallTop + 5;
  const poster: Rect = { x: GAP_SPOT_X + 3, y: top, width: 22, height: 32 };
  box(surface, poster.x, poster.y, poster.width, poster.height, "night");
  for (let y = poster.y + 1; y < poster.y + poster.height - 1; y += 1) {
    for (let x = poster.x + 1; x < poster.x + poster.width - 1; x += 1) {
      const fromBottom = poster.y + poster.height - y;
      if (fromBottom < 12 && dithered(x, y, (12 - fromBottom) / 18)) setPixel(surface, x, y, "ember");
    }
  }
  fillRect(surface, poster.x + 3, poster.y + 3, poster.width - 6, 4, "lamp");
  fillRect(surface, poster.x + 5, poster.y + 4, poster.width - 10, 1, "sunset");
  blob(surface, { x: poster.x + 11, y: poster.y + 13 }, { x: 3, y: 3 }, "slate", "ink");
  fillRect(surface, poster.x + 7, poster.y + 16, 9, 12, "slate");
  fillRect(surface, poster.x + 7, poster.y + 16, 1, 12, "ink");
  fillRect(surface, poster.x + 15, poster.y + 16, 1, 12, "ink");
  fillRect(surface, poster.x + 4, poster.y + poster.height - 5, poster.width - 8, 1, "cloud");
}

/** A round clock with a peach rim. */
function drawWallClock(surface: Surface, room: PropRoom): void {
  const middle = { x: GAP_SPOT_X + 15, y: room.view.wallTop + 20 };
  blob(surface, middle, { x: 8, y: 8 }, "peach", "clay");
  blob(surface, middle, { x: 6, y: 6 }, "cream", "cloud");
  for (const [x, y] of [
    [0, -5],
    [5, 0],
    [0, 5],
    [-5, 0],
  ]) {
    setPixel(surface, middle.x + x, middle.y + y, "stone");
  }
  fillRect(surface, middle.x, middle.y - 4, 1, 5, "ink");
  fillRect(surface, middle.x, middle.y, 3, 1, "ink");
}

/** Pale grey fins under the window, warm from the sun. */
function drawRadiator(surface: Surface, room: PropRoom): void {
  const { window, view } = room;
  const left = window.x + 4;
  const width = window.width - 8;
  const top = view.floorTop - 15;
  box(surface, left, top, width, 12, "cloud");
  for (let x = left + 3; x < left + width - 2; x += 3) fillRect(surface, x, top + 2, 1, 8, "mist");
  fillRect(surface, left - 4, top + 8, 4, 3, "ink");
  fillRect(surface, left - 3, top + 9, 3, 1, "mist");
  fillRect(surface, left + 2, top + 12, 2, view.floorTop - top - 10, "ink");
  fillRect(surface, left + width - 4, top + 12, 2, view.floorTop - top - 10, "ink");
}

/** A skateboard leaning on the wall below the window. */
function drawSkateboard(surface: Surface, room: PropRoom): void {
  const foot = room.view.floorTop + 4;
  const left = room.window.x - 9;
  const length = 24;
  for (let along = 0; along < length; along += 1) {
    const x = left + Math.round(along * 0.3);
    const y = foot - along;
    const stripe: ColourName = along % 6 < 2 ? "pink" : along % 6 < 4 ? "violet" : "cyan";
    fillRect(surface, x - 1, y, 5, 1, "ink");
    fillRect(surface, x, y, 3, 1, along < 2 || along > length - 3 ? "ink" : stripe);
  }
  for (const along of [4, length - 5]) {
    const x = left + Math.round(along * 0.3);
    fillRect(surface, x + 3, foot - along - 1, 2, 2, "sand");
  }
}

// ---- Where a whiteboard would hang: only for a place without a plan ----

/** A tall set of wooden shelves, loaded with parcels and bundles of letters. */
function drawSortingShelves(surface: Surface, room: PropRoom): void {
  const { tones, view } = room;
  const unit: Rect = { x: room.whiteboard.x, y: room.whiteboard.y - 2, width: room.whiteboard.width, height: view.floorTop + 2 - room.whiteboard.y };
  box(surface, unit.x, unit.y, unit.width, unit.height, tones.woodShade);
  const shelfCount = 3;
  const gap = Math.floor((unit.height - 4) / shelfCount);
  for (let shelf = 0; shelf < shelfCount; shelf += 1) {
    const floorOfShelf = unit.y + 2 + (shelf + 1) * gap;
    let x = unit.x + 3;
    let item = shelf * 5;
    while (x < unit.x + unit.width - 12) {
      const kind = item % 4;
      if (kind === 3) {
        // A bundle of letters, tied with red string.
        const height = 5 + (item % 3);
        fillRect(surface, x, floorOfShelf - height, 8, height, "ink");
        for (let row = 1; row < height; row += 2) fillRect(surface, x + 1, floorOfShelf - height + row, 6, 1, row % 4 === 1 ? "cream" : "cloud");
        fillRect(surface, x + 3, floorOfShelf - height, 1, height, "ember");
        x += 10;
      } else {
        const width = 8 + ((item * 7) % 7);
        const height = Math.min(gap - 4, 6 + ((item * 5) % 5));
        box(surface, x, floorOfShelf - height, width, height, kind === 1 ? "clay" : "sand");
        fillRect(surface, x + Math.floor(width / 2) - 1, floorOfShelf - height + 1, 2, height - 2, "peach");
        if (kind === 0) fillRect(surface, x + 2, floorOfShelf - height + 2, 3, 2, "cream");
        x += width + 2;
      }
      item += 1;
    }
    fillRect(surface, unit.x + 1, floorOfShelf, unit.width - 2, 2, "ink");
    fillRect(surface, unit.x + 1, floorOfShelf, unit.width - 2, 1, tones.wood);
  }
  fillRect(surface, unit.x + 1, unit.y + 1, unit.width - 2, 1, tones.wood);
}

/** A metal bunk bed, made up but empty. */
function drawEmptyBunkBed(surface: Surface, room: PropRoom): void {
  const { view } = room;
  const left = room.whiteboard.x + 2;
  const width = 54;
  const foot = view.floorTop + 4;
  const top = foot - 44;
  for (const postX of [left, left + width - 3]) {
    fillRect(surface, postX, top, 3, foot - top, "ink");
    fillRect(surface, postX + 1, top + 1, 1, foot - top - 1, "cloud");
  }
  for (const deckY of [top + 15, foot - 9]) {
    fillRect(surface, left + 3, deckY + 4, width - 6, 3, "ink");
    fillRect(surface, left + 3, deckY + 5, width - 6, 1, "mist");
    // The duvet, pink and rumpled, over a mattress.
    for (let y = deckY - 3; y < deckY + 4; y += 1) {
      for (let x = left + 3; x < left + width - 3; x += 1) {
        const rumple = grain(Math.floor(x / 3), y, 31) < 0.3;
        setPixel(surface, x, y, y === deckY - 3 ? "ink" : rumple && dithered(x, y, 0.5) ? "rose" : "pink");
      }
    }
    box(surface, left + 4, deckY - 6, 12, 5, "cream");
    for (let x = left + 20; x < left + width - 5; x += 7) {
      setPixel(surface, x, deckY, "cream");
      setPixel(surface, x + 1, deckY + 1, "cream");
    }
  }
  fillRect(surface, left, top + 4, width, 2, "ink");
  fillRect(surface, left + 1, top + 4, width - 2, 1, "cloud");
  const ladder = left + width - 11;
  for (const railX of [ladder, ladder + 6]) fillRect(surface, railX, top + 10, 1, foot - top - 10, "stone");
  for (let rung = top + 13; rung < foot - 2; rung += 5) fillRect(surface, ladder, rung, 7, 1, "cloud");
}

// ---- On the side wall ----

const bookColours: readonly ColourName[] = ["ember", "teal", "sand", "leaf", "cream", "plum", "sunset", "stone", "cloud", "pine"];

/** Shelves up the side wall, crammed with books, folders and loose paper. */
function drawBookshelf(surface: Surface, room: PropRoom): void {
  const shelves = 4;
  paintOnSideWall(surface, room.view, { left: 2, right: 23, top: 0.14, bottom: 1.02 }, (across, down, x) => {
    if (across < 0.06 || across > 0.94 || down < 0.03) return across < 0.02 || across > 0.98 || down < 0.01 ? "ink" : "cloud";
    const band = Math.min(shelves - 1, Math.floor(down * shelves));
    const inBand = down * shelves - band;
    if (inBand > 0.86) return inBand > 0.95 ? "ink" : "mist";
    const book = Math.floor(across * 9) + band * 5;
    const tallness = 0.3 + ((book * 37) % 60) / 100;
    if (book % 7 === 3) return inBand > 0.62 ? (x % 2 === 0 ? "cream" : "cloud") : "stone";
    if (inBand < 1 - tallness) return "stone";
    return bookColours[book % bookColours.length];
  });
  // Boxes and a lamp left on top.
  paintOnSideWall(surface, room.view, { left: 5, right: 14, top: 0.06, bottom: 0.14 }, (across, down) =>
    across < 0.06 || across > 0.94 || down < 0.1 ? "ink" : "sand",
  );
}

/** Two band posters on the side wall, each a row of figures under a title. */
function drawBandPosters(surface: Surface, room: PropRoom): void {
  const posters = [
    { left: 2, right: 12, top: 0.12, bottom: 0.5, ground: "plum" as ColourName, title: "rose" as ColourName },
    { left: 14, right: 23, top: 0.18, bottom: 0.52, ground: "night" as ColourName, title: "lamp" as ColourName },
  ];
  for (const poster of posters) {
    paintOnSideWall(surface, room.view, poster, (across, down) => {
      if (across < 0.05 || across > 0.95 || down < 0.04 || down > 0.96) return "ink";
      if (down < 0.22) return down > 0.08 && across > 0.15 && across < 0.85 ? poster.title : poster.ground;
      for (const figure of [0.28, 0.5, 0.72]) {
        const off = Math.abs(across - figure);
        if (down > 0.33 && down < 0.43 && off < 0.07) return "sand";
        if (down >= 0.43 && off < 0.11) return "slate";
      }
      return poster.ground;
    });
  }
}

/** Bright posters and a photo on the side wall. */
function drawPinkPosters(surface: Surface, room: PropRoom): void {
  paintOnSideWall(surface, room.view, { left: 2, right: 13, top: 0.1, bottom: 0.44 }, (across, down) => {
    if (across < 0.05 || across > 0.95 || down < 0.04 || down > 0.96) return "ink";
    const star = Math.abs(across - 0.5) + Math.abs(down - 0.55) * 0.8;
    if (star < 0.16) return "lamp";
    if (down < 0.2) return "cream";
    return across + down > 1.1 ? "mauve" : "rose";
  });
  paintOnSideWall(surface, room.view, { left: 15, right: 23, top: 0.16, bottom: 0.46 }, (across, down) => {
    if (across < 0.06 || across > 0.94 || down < 0.04 || down > 0.96) return "ink";
    if (down > 0.32 && down < 0.75 && Math.abs(across - 0.5) < 0.2) return down < 0.45 ? "sand" : "pink";
    return down < 0.18 ? "plum" : "cream";
  });
  paintOnSideWall(surface, room.view, { left: 6, right: 12, top: 0.52, bottom: 0.66 }, (across, down) =>
    across < 0.1 || across > 0.9 || down < 0.08 || down > 0.92 ? "cream" : down > 0.6 ? "leaf" : "cyan",
  );
}

const letterPapers: readonly ColourName[] = ["cream", "cloud", "peach", "cream", "sand"];

/** Pigeonholes up the side wall, most with letters in them. */
function drawPigeonholes(surface: Surface, room: PropRoom): void {
  const { tones } = room;
  const columns = 3;
  const rows = 5;
  paintOnSideWall(surface, room.view, { left: 2, right: 23, top: 0.08, bottom: 0.8 }, (across, down) => {
    const column = Math.min(columns - 1, Math.floor(across * columns));
    const row = Math.min(rows - 1, Math.floor(down * rows));
    const inColumn = across * columns - column;
    const inRow = down * rows - row;
    if (inColumn < 0.12 || inRow > 0.85) return inRow > 0.94 || inColumn < 0.04 ? "ink" : tones.wood;
    if (across > 0.97 || down < 0.02) return "ink";
    const cell = row * columns + column;
    if (cell % 5 === 2) return tones.woodShade;
    return inRow > 0.35 ? letterPapers[cell % letterPapers.length] : tones.woodShade;
  });
}

// ---- On the floor: behind the stations, or in the front corners beside the cards ----

/** A rug lying along the floor, its edges running with the floor's lines. */
const RUG_ROWS = 34;

function drawRug(surface: Surface, room: PropRoom): void {
  const { view } = room;
  const top = view.floorTop + 4;
  const bottom = top + RUG_ROWS;
  for (let y = top; y <= bottom; y += 1) {
    const left = columnOnDepthLine(view, 18, y);
    const right = columnOnDepthLine(view, 70, y);
    for (let x = left; x <= right; x += 1) {
      const border = x - left < 2 || right - x < 2 || y - top < 1 || bottom - y < 1;
      const colour: ColourName = border ? (dithered(x, y, 0.5) ? "peach" : "sunset") : grain(x, y, 41) < 0.06 ? "clay" : "sunset";
      setPixel(surface, x, y, colour);
    }
    if (y % 2 === 0) setPixel(surface, left - 1, y, "peach");
  }
  drawDroppedJacket(surface, { x: columnOnDepthLine(view, 30, top + 14), y: top + 14 });
}

/** A jacket dropped in a heap: a sleeve thrown out to one side, the collar up. */
function drawDroppedJacket(surface: Surface, at: { x: number; y: number }): void {
  blob(surface, { x: at.x + 8, y: at.y + 4 }, { x: 9, y: 5 }, "slate", "night", "stone");
  for (let along = 0; along < 9; along += 1) {
    const x = at.x + 15 + along;
    const y = at.y + 6 + Math.round(along / 3);
    fillRect(surface, x, y - 1, 1, 4, "ink");
    fillRect(surface, x, y, 1, 2, dithered(x, y, 0.3) ? "night" : "slate");
  }
  fillRect(surface, at.x + 4, at.y, 6, 2, "stone");
  setPixel(surface, at.x + 7, at.y + 4, "lamp");
  setPixel(surface, at.x + 7, at.y + 7, "lamp");
}

/** A round rug, seen at the floor's slant. */
function drawRoundRug(surface: Surface, room: PropRoom): void {
  const middle = { x: 96, y: 116 };
  const reach = { x: 60, y: 16 };
  for (let y = -reach.y; y <= reach.y; y += 1) {
    for (let x = -reach.x; x <= reach.x; x += 1) {
      const away = (x / reach.x) ** 2 + (y / reach.y) ** 2;
      if (away > 1) continue;
      const ring = away > 0.8 ? "rose" : away > 0.62 ? "cream" : away > 0.5 ? "rose" : "mauve";
      const colour: ColourName = ring === "mauve" && dithered(middle.x + x, middle.y + y, 0.25) ? "rose" : ring;
      setPixel(surface, middle.x + x, middle.y + y, colour);
    }
  }
  shadowUnder(surface, room, middle.x - 56, middle.y + reach.y, 112);
}

function drawDuffelBag(surface: Surface, room: PropRoom): void {
  const middle = { x: 29, y: FRONT_FOOT - 8 };
  shadowUnder(surface, room, middle.x - 17, FRONT_FOOT, 34);
  blob(surface, middle, { x: 18, y: 8 }, "sunset", "clay", "peach");
  for (let x = middle.x - 13; x < middle.x + 13; x += 1) setPixel(surface, x, middle.y - 4 + Math.round(Math.abs(x - middle.x) / 7), "clay");
  for (let step = 0; step < 11; step += 1) {
    const x = middle.x - 5 + step;
    setPixel(surface, x, middle.y - 9 - Math.round(3 * Math.sin((step / 10) * Math.PI)), "ink");
  }
  fillRect(surface, middle.x + 10, middle.y - 1, 3, 4, "bark");
}

function drawClothesOnTheFloor(surface: Surface, room: PropRoom): void {
  const foot = room.view.floorTop + 34;
  const left = 136;
  shadowUnder(surface, room, left, foot, 40);
  blob(surface, { x: left + 30, y: foot - 4 }, { x: 11, y: 4 }, "cloud", "mist", "cream");
  for (const leg of [0, 5]) {
    for (let along = 0; along < 24; along += 1) {
      const x = left + 1 + along;
      const y = foot - 9 + leg + Math.round(2 * Math.sin(along / 4 + leg));
      fillRect(surface, x, y - 1, 1, 5, "ink");
      fillRect(surface, x, y, 1, 3, along % 6 === 0 ? "pine" : dithered(x, y, 0.3) ? "cyan" : "teal");
    }
  }
}

function drawBottle(surface: Surface, x: number, foot: number, height: number, glass: ColourName): void {
  fillRect(surface, x, foot - height, 6, height, "ink");
  fillRect(surface, x + 1, foot - height + 3, 4, height - 4, glass);
  fillRect(surface, x + 2, foot - height - 3, 2, 4, "ink");
  setPixel(surface, x + 2, foot - height - 2, glass);
  fillRect(surface, x + 1, foot - height + 4, 1, height - 7, "cloud");
  fillRect(surface, x + 1, foot - height + 7, 4, 2, "cream");
}

function drawBottles(surface: Surface, room: PropRoom): void {
  const left = 148;
  shadowUnder(surface, room, left, FRONT_FOOT, 34);
  const bottles: readonly [number, number, ColourName][] = [
    [left + 1, 15, "leaf"],
    [left + 8, 18, "teal"],
    [left + 15, 13, "cloud"],
    [left + 22, 17, "sand"],
    [left + 29, 14, "leaf"],
  ];
  for (const [x, height, glass] of bottles) drawBottle(surface, x, FRONT_FOOT, height, glass);
  // One rolled over on the floor.
  fillRect(surface, left + 4, FRONT_FOOT - 26, 13, 5, "ink");
  fillRect(surface, left + 5, FRONT_FOOT - 25, 9, 3, "leaf");
  fillRect(surface, left + 5, FRONT_FOOT - 25, 9, 1, "grass");
  fillRect(surface, left + 14, FRONT_FOOT - 24, 3, 1, "ink");
}

/** An old TV on a low stand, a games console on the floor in front, its cables trailing. */
function drawOldTv(surface: Surface, room: PropRoom): void {
  const stand: Rect = { x: 1, y: room.backFoot + 3 - 14, width: 26, height: 14 };
  const tv: Rect = { x: 3, y: stand.y - 18, width: 22, height: 19 };
  const screen: Rect = { x: tv.x + 2, y: tv.y + 3, width: 14, height: 12 };
  if (room.tones.isNight) {
    glowAround(surface, { x: screen.x + 7, y: screen.y + 6 }, [
      { reach: 26, colour: "teal", amount: 0.12 },
      { reach: 17, colour: "teal", amount: 0.22 },
    ]);
  }
  shadowUnder(surface, room, stand.x, stand.y + stand.height, stand.width);
  box(surface, stand.x, stand.y, stand.width, stand.height, "wood");
  fillRect(surface, stand.x + 1, stand.y + 1, stand.width - 2, 1, "clay");
  box(surface, stand.x + 2, stand.y + 3, 11, 9, "bark");
  box(surface, stand.x + 13, stand.y + 3, 11, 9, "bark");
  for (let tape = 0; tape < 3; tape += 1) box(surface, stand.x + 3 + tape * 3, stand.y + 6, 3, 6, tape % 2 === 0 ? "ink" : "slate");
  // The TV: grey casing, glass showing a game, knobs on the side, aerials on top.
  box(surface, tv.x, tv.y, tv.width, tv.height, "stone");
  fillRect(surface, tv.x + 1, tv.y + 1, tv.width - 2, 1, "mist");
  box(surface, screen.x - 1, screen.y - 1, screen.width + 2, screen.height + 2, "ink");
  for (let y = screen.y; y < screen.y + screen.height; y += 1) {
    const ground = y > screen.y + screen.height - 4;
    fillRect(surface, screen.x, y, screen.width, 1, ground ? (y === screen.y + screen.height - 3 ? "grass" : "leaf") : "cyan");
  }
  for (let row = 1; row < screen.height - 3; row += 2) fillRect(surface, screen.x, screen.y + row, screen.width, 1, "teal");
  fillRect(surface, screen.x + 2, screen.y + 2, 4, 1, "cream");
  fillRect(surface, screen.x + 8, screen.y + 1, 4, 1, "cream");
  fillRect(surface, screen.x + 4, screen.y + 6, 2, 3, "ember");
  fillRect(surface, screen.x + 10, screen.y + 7, 2, 2, "lamp");
  for (const knobY of [tv.y + 5, tv.y + 9]) blob(surface, { x: tv.x + 19, y: knobY }, { x: 1, y: 1 }, "slate", "ink");
  fillRect(surface, tv.x + 18, tv.y + 13, 3, 1, "slate");
  fillRect(surface, tv.x + 18, tv.y + 15, 3, 1, "slate");
  for (let step = 0; step < 8; step += 1) {
    setPixel(surface, tv.x + 9 - Math.round(step * 0.6), tv.y - 1 - step, "mist");
    setPixel(surface, tv.x + 13 + Math.round(step * 0.8), tv.y - 1 - step, "mist");
  }
  // The console on the floor beside it, and two pads.
  const consoleX = 30;
  const consoleFoot = room.backFoot - 4;
  shadowUnder(surface, room, consoleX, consoleFoot, 18);
  box(surface, consoleX, consoleFoot - 6, 18, 6, "cloud");
  fillRect(surface, consoleX + 2, consoleFoot - 4, 8, 1, "stone");
  fillRect(surface, consoleX + 12, consoleFoot - 4, 1, 1, "ember");
  fillRect(surface, consoleX + 14, consoleFoot - 4, 1, 1, "violet");
  for (const pad of [
    { x: 52, y: consoleFoot - 3 },
    { x: 38, y: consoleFoot + 2 },
  ]) {
    box(surface, pad.x, pad.y, 8, 4, "mist");
    setPixel(surface, pad.x + 2, pad.y + 1, "ink");
    setPixel(surface, pad.x + 5, pad.y + 1, "ember");
    for (let along = 0; along < 6; along += 1) setPixel(surface, pad.x - along, pad.y + 2 + Math.round(Math.sin(along / 2)), "stone");
  }
}

function drawPizzaBox(surface: Surface, room: PropRoom): void {
  const left = 116;
  const foot = room.backFoot - 2;
  shadowUnder(surface, room, left, foot, 24);
  // The lid, propped open behind.
  for (let row = 0; row < 7; row += 1) {
    const shift = Math.round(row / 3);
    fillRect(surface, left + 3 - shift, foot - 15 + row, 20, 1, row === 0 ? "ink" : "sand");
    setPixel(surface, left + 2 - shift, foot - 15 + row, "ink");
    setPixel(surface, left + 23 - shift, foot - 15 + row, "ink");
  }
  box(surface, left, foot - 8, 24, 8, "sand");
  fillRect(surface, left + 1, foot - 7, 22, 1, "cream");
  for (let row = 0; row < 5; row += 1) {
    fillRect(surface, left + 3 + row, foot - 6 + row, 10 - 2 * row, 1, row === 0 ? "clay" : dithered(row, left, 0.4) ? "ember" : "sunset");
  }
  setPixel(surface, left + 6, foot - 4, "ember");
  setPixel(surface, left + 9, foot - 5, "ember");
  fillRect(surface, left + 15, foot - 4, 6, 2, "clay");
}

function drawCan(surface: Surface, x: number, foot: number, paint: ColourName, isLyingDown: boolean): void {
  if (isLyingDown) {
    box(surface, x, foot - 4, 7, 4, paint);
    fillRect(surface, x + 5, foot - 3, 1, 2, "mist");
    return;
  }
  box(surface, x, foot - 6, 5, 6, paint);
  fillRect(surface, x + 1, foot - 5, 3, 1, "mist");
  fillRect(surface, x + 1, foot - 4, 1, 2, "cloud");
}

function drawCans(surface: Surface, room: PropRoom): void {
  const cans: readonly [number, number, ColourName, boolean][] = [
    [62, 62, "ember", false],
    [100, 68, "cloud", true],
    [146, 64, "leaf", false],
    [186, 104, "ember", true],
    [58, 102, "cloud", false],
  ];
  for (const [x, foot, paint, isLyingDown] of cans) {
    shadowUnder(surface, room, x, foot, isLyingDown ? 7 : 5);
    drawCan(surface, x, foot, paint, isLyingDown);
  }
}

function drawBoomBox(surface: Surface, room: PropRoom): void {
  const left = 160;
  const foot = room.view.floorTop + 12;
  const top = foot - 12;
  shadowUnder(surface, room, left, foot, 28);
  fillRect(surface, left + 6, top - 4, 16, 1, "ink");
  fillRect(surface, left + 6, top - 4, 1, 4, "ink");
  fillRect(surface, left + 21, top - 4, 1, 4, "ink");
  box(surface, left, top, 28, 12, "slate");
  fillRect(surface, left + 1, top + 1, 26, 1, "stone");
  for (const speaker of [left + 6, left + 22]) {
    blob(surface, { x: speaker, y: top + 7 }, { x: 4, y: 4 }, "ink", "night");
    blob(surface, { x: speaker, y: top + 7 }, { x: 1, y: 1 }, "stone", "slate");
  }
  box(surface, left + 11, top + 3, 7, 5, "night");
  fillRect(surface, left + 12, top + 4, 5, 2, "cyan");
  for (let x = left + 11; x < left + 18; x += 2) setPixel(surface, x, top + 9, "mist");
}

function drawPlushToys(surface: Surface, room: PropRoom): void {
  const bear = { x: 160, y: FRONT_FOOT - 10 };
  shadowUnder(surface, room, bear.x - 12, FRONT_FOOT, 42);
  blob(surface, { x: bear.x, y: bear.y + 3 }, { x: 9, y: 7 }, "sand", "clay", "cream");
  blob(surface, { x: bear.x - 5, y: bear.y - 11 }, { x: 2, y: 2 }, "sand", "clay");
  blob(surface, { x: bear.x + 5, y: bear.y - 11 }, { x: 2, y: 2 }, "sand", "clay");
  blob(surface, { x: bear.x, y: bear.y - 7 }, { x: 6, y: 5 }, "sand", "clay", "cream");
  blob(surface, { x: bear.x, y: bear.y - 5 }, { x: 2, y: 1 }, "cream", "sand");
  setPixel(surface, bear.x - 2, bear.y - 8, "ink");
  setPixel(surface, bear.x + 2, bear.y - 8, "ink");
  setPixel(surface, bear.x, bear.y - 5, "ink");
  fillRect(surface, bear.x - 3, bear.y - 1, 7, 1, "pink");
  const bunny = { x: 180, y: FRONT_FOOT - 7 };
  blob(surface, { x: bunny.x, y: bunny.y + 2 }, { x: 6, y: 5 }, "cream", "cloud");
  blob(surface, { x: bunny.x, y: bunny.y - 5 }, { x: 4, y: 4 }, "cream", "cloud");
  for (const earX of [bunny.x - 3, bunny.x + 1]) {
    fillRect(surface, earX, bunny.y - 16, 3, 8, "ink");
    fillRect(surface, earX + 1, bunny.y - 15, 1, 6, "pink");
  }
  setPixel(surface, bunny.x - 2, bunny.y - 6, "ink");
  setPixel(surface, bunny.x + 2, bunny.y - 6, "ink");
}

function drawBooks(surface: Surface, room: PropRoom): void {
  const left = 8;
  shadowUnder(surface, room, left, FRONT_FOOT, 24);
  const pile: readonly [number, number, ColourName][] = [
    [0, 22, "teal"],
    [2, 19, "ember"],
    [1, 20, "lamp"],
    [3, 16, "leaf"],
  ];
  pile.forEach(([shift, width, cover], index) => {
    const top = FRONT_FOOT - (index + 1) * 4;
    box(surface, left + shift, top, width, 4, cover);
    fillRect(surface, left + shift + width - 3, top + 1, 2, 2, "cream");
  });
  // An open one lying beside the pile.
  const openX = 34;
  box(surface, openX, FRONT_FOOT - 5, 20, 6, "cream");
  fillRect(surface, openX + 10, FRONT_FOOT - 5, 1, 6, "stone");
  for (let row = 2; row < 5; row += 2) {
    fillRect(surface, openX + 2, FRONT_FOOT - 5 + row, 7, 1, "mist");
    fillRect(surface, openX + 12, FRONT_FOOT - 5 + row, 6, 1, "mist");
  }
}

function drawMailSacks(surface: Surface, room: PropRoom): void {
  const foot = room.backFoot + 6;
  shadowUnder(surface, room, 2, foot, 56);
  const sacks: readonly { x: number; y: number; reachX: number; reachY: number }[] = [
    { x: 17, y: foot - 11, reachX: 15, reachY: 11 },
    { x: 43, y: foot - 7, reachX: 12, reachY: 7 },
  ];
  for (const sack of sacks) {
    blob(surface, { x: sack.x, y: sack.y }, { x: sack.reachX, y: sack.reachY }, "sand", "clay", "cream");
    const neckY = sack.y - sack.reachY;
    fillRect(surface, sack.x - 3, neckY - 2, 7, 4, "ink");
    fillRect(surface, sack.x - 2, neckY - 1, 5, 2, "sand");
    fillRect(surface, sack.x - 3, neckY + 1, 7, 1, "bark");
    envelope(surface, sack.x - 9, neckY - 5);
    envelope(surface, sack.x + 1, neckY - 7, "peach");
    fillRect(surface, sack.x - 5, sack.y, 10, 1, "clay");
  }
}

function drawParcels(surface: Surface, room: PropRoom): void {
  const foot = room.backFoot + 6;
  shadowUnder(surface, room, 146, foot, 44);
  const parcels: readonly [number, number, number, number][] = [
    [156, foot - 12, 16, 12],
    [172, foot - 14, 17, 14],
    [159, foot - 22, 12, 10],
    [174, foot - 23, 12, 9],
    [146, foot - 7, 10, 7],
  ];
  parcels.forEach(([x, y, width, height], index) => {
    box(surface, x, y, width, height, index % 2 === 0 ? "sand" : "clay");
    fillRect(surface, x + 1, y + 1, width - 2, 1, index % 2 === 0 ? "cream" : "sand");
    fillRect(surface, x + Math.floor(width / 2) - 1, y + 1, 2, height - 2, "peach");
    if (index < 3) fillRect(surface, x + 2, y + 3, 5, 3, "cream");
  });
}

function drawLetters(surface: Surface, room: PropRoom): void {
  const letters: readonly [number, number][] = [
    [60, 62],
    [74, 70],
    [96, 63],
    [116, 71],
    [130, 64],
    [62, 76],
  ];
  letters.forEach(([x, y], index) => {
    shadowUnder(surface, room, x, y + 6, 9);
    envelope(surface, x, y, letterPapers[index % letterPapers.length]);
    if (index % 3 === 0) setPixel(surface, x + 7, y + 1, "ember");
  });
}

/** The counter along the right wall, a pager, a scale and a stamp on it. */
function drawCounter(surface: Surface, room: PropRoom): void {
  const { view, tones } = room;
  const left = room.window.x - 14;
  const width = ROOM_WIDTH - left + 2;
  const top = view.floorTop - 14;
  shadowUnder(surface, room, left, view.floorTop + 5, width);
  box(surface, left, top + 3, width, view.floorTop + 6 - top - 3, tones.wood);
  for (let x = left + 4; x < left + width - 4; x += 12) box(surface, x, top + 7, 9, view.floorTop - top - 4, tones.woodShade);
  fillRect(surface, left - 2, top, width + 2, 4, "ink");
  fillRect(surface, left - 1, top + 1, width, 1, "peach");
  fillRect(surface, left - 1, top + 2, width, 1, "sand");
  // The scale.
  box(surface, left + 3, top - 3, 11, 3, "mist");
  fillRect(surface, left + 6, top - 5, 5, 2, "stone");
  // The rubber stamp and its pad.
  box(surface, left + 17, top - 2, 8, 2, "ember");
  fillRect(surface, left + 19, top - 6, 3, 4, "wood");
  fillRect(surface, left + 18, top - 7, 5, 1, "ink");
  // The pager: its little screen lights up while something waits for the owner.
  const pager: Rect = { x: left + 29, y: top - 7, width: 14, height: 7 };
  if (room.pagerIsLit) glowAround(surface, { x: pager.x + 6, y: pager.y + 3 }, [{ reach: 8, colour: "lime", amount: 0.2 }]);
  box(surface, pager.x, pager.y, pager.width, pager.height, "slate");
  fillRect(surface, pager.x + 2, pager.y + 2, 8, 3, room.pagerIsLit ? "lime" : "pine");
  setPixel(surface, pager.x + 11, pager.y + 2, room.pagerIsLit ? "ember" : "bark");
  if (room.pagerIsLit) fillRect(surface, pager.x + 3, pager.y + 3, 5, 1, "pine");
}

const pictureProps: Record<Exclude<LookPropName, "corkboard">, (surface: Surface, room: PropRoom) => void> = {
  window: drawWindow,
  "ceiling lamp": drawCeilingLamp,
  pipes: drawPipes,
  bookshelf: drawBookshelf,
  "coat rack": drawCoatRack,
  rug: drawRug,
  "duffel bag": drawDuffelBag,
  "clothes on the floor": drawClothesOnTheFloor,
  bottles: drawBottles,
  "band posters": drawBandPosters,
  "movie poster": drawMoviePoster,
  skateboard: drawSkateboard,
  "old tv": drawOldTv,
  "pizza box": drawPizzaBox,
  cans: drawCans,
  "boom box": drawBoomBox,
  "pink posters": drawPinkPosters,
  "empty bunk bed": drawEmptyBunkBed,
  radiator: drawRadiator,
  "round rug": drawRoundRug,
  "plush toys": drawPlushToys,
  books: drawBooks,
  pigeonholes: drawPigeonholes,
  "sorting shelves": drawSortingShelves,
  "wall clock": drawWallClock,
  counter: drawCounter,
  "mail sacks": drawMailSacks,
  parcels: drawParcels,
  letters: drawLetters,
};

/** Draws one prop in its own spot. */
export function drawProp(surface: Surface, prop: LookPropName, room: PropRoom): void {
  if (prop === "corkboard") drawCorkboard(surface, room.pinboard, room.isPiledUp);
  else pictureProps[prop](surface, room);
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
