import { spriteFromRows, type ColourKey, type ColourName, type Sprite } from "../engine";

// The agents are robots, built from the same metal as the broken arms lying
// around the plaza: cloud and mist plates, stone shadows, sunset joints.

const colours: ColourKey = {
  k: "ink",
  n: "night",
  S: "slate",
  t: "stone",
  i: "mist",
  u: "cloud",
  c: "cream",
  b: "bark",
  w: "wood",
  y: "clay",
  a: "sand",
  o: "sunset",
  l: "lamp",
  E: "ember",
  P: "pine",
  I: "lime",
  m: "mauve",
  r: "rose",
  p: "plum",
  T: "teal",
};

// Letters the looks below fill in: A the antenna's bulb, e and f the upper and
// lower half of the eye, C the stripe painted across the top of the head.
const freshHeadRows = [
  "......A.......",
  "......k.......",
  "..kkkkkkkkk...",
  ".kuuuuCCCCuk..",
  ".kiiiiiikkik..",
  ".kiiiiikeekk..",
  ".kiiiiikffkk..",
  ".kiiiiiikkik..",
  ".kttttttttik..",
  "..kkkkkkkkk...",
];

// Long hours show: a bent antenna, a plaster over a dent, rust on the jaw and a dark ring under the eye.
const wornOutHeadRows = [
  ".......A......",
  "......k.......",
  "..kkkkkkkkk...",
  ".kuaauCCCCuk..",
  ".kiaaiiikkik..",
  ".kitiiikeekk..",
  ".kiiiiikffkk..",
  ".kiiiiiSSSik..",
  ".kttyytttiik..",
  "..kkkkkkkkk...",
];

const bodyRows = [
  "....kSSk......",
  "..kkkkkkkk....",
  "..kuiiiiik....",
  "..kiiiiiik....",
  "..kiiiiitk....",
  "..kiiiittkkkk.",
  "..ktttttiiiik.",
  "..kkkkkkkkkik.",
  "..........kik.",
  ".........kkkk.",
];

export type RobotEye = "wide open" | "half shut" | "shut" | "dimmed";

const eyeColours: Record<RobotEye, { upper: ColourName; lower: ColourName }> = {
  "wide open": { upper: "cyan", lower: "cyan" },
  "half shut": { upper: "stone", lower: "cyan" },
  shut: { upper: "stone", lower: "stone" },
  dimmed: { upper: "stone", lower: "teal" },
};

export type RobotLook = {
  readonly isWornOut: boolean;
  readonly eye: RobotEye;
  /** The colour of the bulb on its antenna right now. */
  readonly bulb: ColourName;
  /** The agent's own colour, painted as a stripe across the top of its head. */
  readonly stripe: ColourName;
};

const robotSprites = new Map<string, Sprite>();

/** A seated robot in profile, facing right, without its arm. Its bottom row is the floor its foot stands on. */
export function robotSprite(look: RobotLook): Sprite {
  const key = `${look.isWornOut} ${look.eye} ${look.bulb} ${look.stripe}`;
  let sprite = robotSprites.get(key);
  if (!sprite) {
    const eye = eyeColours[look.eye];
    sprite = spriteFromRows([...(look.isWornOut ? wornOutHeadRows : freshHeadRows), ...bodyRows], {
      ...colours,
      A: look.bulb,
      e: eye.upper,
      f: eye.lower,
      C: look.stripe,
    });
    robotSprites.set(key, sprite);
  }
  return sprite;
}

export type PlacedSprite = {
  readonly sprite: Sprite;
  /** Where the sprite's top left sits inside the station's box. */
  readonly x: number;
  readonly y: number;
};

/** Where the robot's box sits inside the station's box. */
export const ROBOT_AT = { x: 0, y: 2 } as const;

export const stool: PlacedSprite = {
  x: 1,
  y: 19,
  sprite: spriteFromRows(["kkkkkkkkk", "krrrrrrmk", "kkkkSkkkk"], colours),
};

export const arms = {
  handOnTheKeys: {
    x: 3,
    y: 13,
    sprite: spriteFromRows(
      [".kkk...........", "kolokkkkkkkkk..", "koookiiiiiiiuk.", ".kkkkkkkkkkkkk."],
      colours,
    ),
  },
  handLifted: {
    x: 3,
    y: 13,
    sprite: spriteFromRows(
      [".kkk.......kkk.", "kolokkkkkkkiuk.", "koookiiiiiikkk.", ".kkkkkkkkkkk..."],
      colours,
    ),
  },
  hangingDown: {
    x: 3,
    y: 13,
    sprite: spriteFromRows([".kkk.", "kolok", "koook", ".kik.", ".kik.", ".kuk.", ".kkk."], colours),
  },
} satisfies Record<string, PlacedSprite>;

export const desk: PlacedSprite = {
  x: 13,
  y: 10,
  sprite: spriteFromRows(
    [
      "kkkkkkkkkkkkkkkkkkkkkkkk",
      "kaaaaaaaaaaaaaaaaaaaaaak",
      "kyyyyyyyyyyyyyyyyyyyyyyk",
      "kyyyyyyyyyyyyyyyyyyyyyyk",
      "kyyyyyyyyyyyyyyyyyyyyyyk",
      "kyyyyyyyyyyyyyyyyyyyyyyk",
      "kwwwwwwwwwwwwwwwwwwwwwwk",
      "kkkkkkkkkkkkkkkkkkkkkkkk",
      "kwk...........kwwwwwwwwk",
      "kwk...........kwwwaawwwk",
      "kwk...........kwwwwwwwwk",
      "kkk...........kkkkkkkkkk",
    ],
    colours,
  ),
};

const monitorRows = [
  "...kkkkkkkk.",
  ".kkuuuuuuuk.",
  "kkkkkkkiiik.",
  "kiiiiikiiik.",
  "kiGGGGikiik.",
  "kiGGGGikitk.",
  "kiGGGGikitk.",
  "kiGGGGikttk.",
  "kiiiiLikttk.",
  "kkkkkkkkkk..",
  "..kttttk....",
  ".kkkkkkkk...",
];

/** An old boxy computer seen from the side, its glass facing the chair. */
export const monitor = {
  x: 24,
  y: 1,
  on: spriteFromRows(monitorRows, { ...colours, G: "pine", L: "lime" }),
  off: spriteFromRows(monitorRows, { ...colours, G: "night", L: "stone" }),
  /** The glass, measured from the monitor's top left. */
  glass: { x: 2, y: 4, width: 4, height: 4 },
} as const;

export const keyboard: PlacedSprite = {
  x: 16,
  y: 15,
  sprite: spriteFromRows(["titititi", "SSSSSSSS"], colours),
};

/** A coffee mug left on the desk by whoever has been at it too long. */
export const mug: PlacedSprite = {
  x: 21,
  y: 11,
  sprite: spriteFromRows([".bb.", "kEEk", "kEEE", ".kk."], colours),
};

/** Where the first wisp of steam leaves a robot's head, inside the station's box. */
export const STEAM_FROM = { x: 3, y: 3 } as const;

export const paperBall = spriteFromRows([".cu.", "cuic", ".ii."], colours);
export const emptyCan = spriteFromRows([".tt.", "kook", "kolk", "kook", "kkkk"], colours);
/** Paperwork that never made it off the floor. */
export const paperStack = spriteFromRows(
  ["kkkkkkkk", "kcccccck", "kuiuiuik", "kiuiuiuk", "kuiuiuik", "kiuiuiuk", "kkkkkkkk"],
  colours,
);

/** A rug under the station of an agent with a room to itself. `x`, `y` is where it lies inside the station's box. */
export const rug: PlacedSprite = {
  x: -10,
  y: 15,
  sprite: spriteFromRows(
    [
      `${".m".repeat(28)}.`,
      `k${"m".repeat(55)}k`,
      `km${"p".repeat(53)}mk`,
      `km${"prp".repeat(17)}ppmk`,
      `km${"p".repeat(53)}mk`,
      `km${"prp".repeat(17)}ppmk`,
      `km${"p".repeat(53)}mk`,
      `k${"m".repeat(55)}k`,
      `${".m".repeat(28)}.`,
    ],
    colours,
  ),
};

const shadowOf: Partial<Record<ColourName, ColourName>> = {
  ink: "ink",
  cream: "slate",
  cloud: "slate",
  mist: "slate",
  sand: "slate",
  lamp: "slate",
  peach: "slate",
};

const shadowSprites = new WeakMap<Sprite, Sprite>();

/** The same sprite as it looks with the lights out: its shape in a few dark tones. */
export function inTheDark(sprite: Sprite): Sprite {
  let dark = shadowSprites.get(sprite);
  if (!dark) {
    dark = { ...sprite, pixels: sprite.pixels.map((colour) => (colour ? (shadowOf[colour] ?? "dusk") : null)) };
    shadowSprites.set(sprite, dark);
  }
  return dark;
}

/** The art padded by one pixel all round, with ink on every see-through pixel touching it, so it reads on any wall. */
function outlined(rows: readonly string[]): Sprite {
  const art = spriteFromRows(rows, colours);
  const width = art.width + 2;
  const height = art.height + 2;
  const artAt = (x: number, y: number): ColourName | null =>
    x >= 0 && y >= 0 && x < art.width && y < art.height ? art.pixels[y * art.width + x] : null;
  const pixels = Array.from({ length: width * height }, (_, index): ColourName | null => {
    const x = (index % width) - 1;
    const y = Math.floor(index / width) - 1;
    const own = artAt(x, y);
    if (own) return own;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) if (artAt(x + dx, y + dy)) return "ink";
    return null;
  });
  return { width, height, pixels };
}

export type EmoteName = "wrench" | "pencil" | "magnifier" | "zzz" | "ask";

/** The small pictures over a head, drawn at screen size: what an agent is up to, without a word. */
export const emotes: Record<EmoteName, Sprite> = {
  wrench: outlined(["...u.u", "...uuu", "...ui.", "..ii..", ".ii...", "ii...."]),
  pencil: outlined(["....pp", "...lpp", "..lll.", ".lll..", "aal...", "ka...."]),
  magnifier: outlined(["uuuu..", "uTTu..", "uTTu..", "uuuuu.", "....tt", ".....t"]),
  zzz: outlined(["...uuu", "....u.", "...uuu", "uuuu..", "..u...", "uuuu.."]),
  ask: outlined(["..ll..", "..ll..", "..ll..", "..ll..", "......", "..ll.."]),
};
