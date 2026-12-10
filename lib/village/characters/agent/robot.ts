import { spriteFromRows, type ColourKey, type ColourName, type Sprite } from "../../engine";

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

/**
 * Each agent of a house gets the next colour, so housemates can be told
 * apart. None of them is a colour that already means something: the yellow
 * of work, the cyan of an open eye, the green of a screen, the sand of a plaster.
 */
export const agentColours: readonly ColourName[] = [
  "pink",
  "violet",
  "sunset",
  "grass",
  "rose",
  "peach",
  "ember",
  "teal",
  "mauve",
  "leaf",
];

