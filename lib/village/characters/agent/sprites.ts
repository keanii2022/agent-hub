import { spriteFromRows, type ColourKey, type ColourName, type Sprite } from "../../engine";
import { robotSprite } from "./robot";
import type { StridePart } from "../../routes";

// An agent out of its house: the robot that sits at a station inside, standing
// up. Seen from the side its head is the very one painted inside, so the same
// agent is the same robot wherever it is: the same metal, the same wear, and
// its own colour striped across the top of its head.

/** The box a walking agent is drawn in. Its bottom row is the ground it stands on. */
export const AGENT_WIDTH = 20;
export const AGENT_HEIGHT = 24;

/** Offsets inside the agent's box that other things line up with. Seen from the side it faces right. */
export const agentPoints = {
  /** The middle of its feet, on the ground. */
  feet: { x: 8, y: 23 },
  /** The front of its shoulders seen from the side, where an arm reaching forward starts. */
  shoulder: { x: 11, y: 11 },
  /** The middle of the paperwork it holds out in front, seen from the side. */
  paperworkInHand: { x: 16, y: 14 },
  /** The stripe of its own colour across the top of its head: its left end and how long it is. */
  stripe: { side: { x: 8, y: 3, length: 4 }, down: { x: 6, y: 3, length: 5 }, up: { x: 6, y: 3, length: 5 } },
  /** The bulb on its antenna. Worn out, the antenna is bent a pixel forward. */
  bulb: { x: 8, y: 0 },
  /** The glowing end of its cigarette, by the way it faces. From behind it is hidden: the smoke rises over its head. */
  cigaretteTip: { side: { x: 15, y: 8 }, down: { x: 12, y: 8 }, up: { x: 8, y: 0 } },
  /** Its hand at work: held out level and raised high seen from the side, and up at its mouth seen from the front. */
  hand: { out: { x: 13, y: 14 }, up: { x: 13, y: 8 }, atMouth: { x: 11, y: 8 } },
  /** Its mouth seen from the front. */
  mouth: { x: 8, y: 8 },
} as const;

/** How long hours at one job show: fresh, droopy eyes, then bags under them, then slumped. */
export type Tiredness = "fresh" | "droopy" | "bags" | "slumped";

const colours: ColourKey = {
  k: "ink",
  S: "slate",
  t: "stone",
  i: "mist",
  u: "cloud",
  c: "cream",
  a: "sand",
  y: "clay",
  o: "sunset",
  l: "lamp",
  E: "ember",
};

export type AgentLook = {
  /** The agent's own colour: the stripe across the top of its head, as inside its house. */
  readonly stripe: ColourName;
  /** It shares its house and shows the long hours, as it does inside. */
  readonly isWornOut: boolean;
  /** The colour of the bulb on its antenna right now. */
  readonly bulb: ColourName;
  /** Left out, it looks fresh. */
  readonly tiredness?: Tiredness;
  /** The tint of its body plates, so copies of one crew member read as several. Left out, plain metal. */
  readonly shirt?: ColourName;
};

type Part = {
  readonly sprite: Sprite;
  /** Where the part's top left sits inside the agent's box. */
  readonly x: number;
  readonly y: number;
};

function part(rows: readonly string[], x: number, y: number, key: ColourKey = colours): Part {
  return { sprite: spriteFromRows(rows, key), x, y };
}

function mirrored(rows: readonly string[]): string[] {
  return rows.map((row) => [...row].reverse().join(""));
}

function lowered(given: Part, rows: number = 1): Part {
  return { ...given, y: given.y + rows };
}

/** Rows of its body below the head, striding or not, legs left out. */
const SHIRT_ROWS = { top: 11, bottom: 18 } as const;

function withShirt(sprite: Sprite, shirt: ColourName | undefined): Sprite {
  if (shirt === undefined) return sprite;
  const pixels = sprite.pixels.map((colour, index) => {
    const row = Math.floor(index / sprite.width);
    return colour === "mist" && row >= SHIRT_ROWS.top && row <= SHIRT_ROWS.bottom ? shirt : colour;
  });
  return { ...sprite, pixels };
}

/** One picture of the whole agent from its parts, back to front: a later part covers an earlier one. */
function pictureOf(parts: readonly Part[]): Sprite {
  const pixels: (ColourName | null)[] = Array.from({ length: AGENT_WIDTH * AGENT_HEIGHT }, () => null);
  for (const { sprite, x, y } of parts) {
    if (x < 0 || y < 0 || x + sprite.width > AGENT_WIDTH || y + sprite.height > AGENT_HEIGHT) {
      throw new Error("A part of the walking agent does not fit in its box");
    }
    sprite.pixels.forEach((colour, index) => {
      if (colour === null) return;
      const column = index % sprite.width;
      const row = (index - column) / sprite.width;
      pixels[(y + row) * AGENT_WIDTH + x + column] = colour;
    });
  }
  return { width: AGENT_WIDTH, height: AGENT_HEIGHT, pixels };
}

const HEAD_ROWS = 10;
const HEAD_AT = { x: 2, y: 0 } as const;
const TORSO_Y = HEAD_ROWS + 1;

/** The head of the robot painted at a station inside: the top rows of that very picture. */
function headFromTheSide(look: AgentLook): Part {
  const tiredness = look.tiredness ?? "fresh";
  const seated = robotSprite({
    isWornOut: look.isWornOut,
    eye: look.isWornOut || tiredness === "droopy" || tiredness === "bags" ? "half shut" : tiredness === "slumped" ? "dimmed" : "wide open",
    bulb: look.bulb,
    stripe: look.stripe,
  });
  const pixels = seated.pixels.slice(0, seated.width * HEAD_ROWS);
  if (hasBags(tiredness)) pixels[SIDE_BAG.y * seated.width + SIDE_BAG.x] = "slate";
  return { sprite: { width: seated.width, height: HEAD_ROWS, pixels }, ...HEAD_AT };
}

const SIDE_BAG = { x: 7, y: 7 } as const;
const FRONT_BAGS_ROW = 7;
const frontBagsRow = ".kiSSiiiSSik..";

const hasBags = (tiredness: Tiredness) => tiredness === "bags" || tiredness === "slumped";

/** Head rows with dark rings under the eyes, when it is tired enough to have them. */
function withBags(rows: readonly string[], tiredness: Tiredness): readonly string[] {
  return hasBags(tiredness) ? rows.map((row, index) => (index === FRONT_BAGS_ROW ? frontBagsRow : row)) : rows;
}

// Letters the looks fill in: A the antenna's bulb, e and f the upper and lower
// half of each eye, C the stripe.
const freshHeadFromTheFront = [
  "......A.......",
  "......k.......",
  "..kkkkkkkkk...",
  ".kuuCCCCCuuk..",
  ".kikkiiikkik..",
  ".kkeekikeekk..",
  ".kkffkikffkk..",
  ".kikkiiikkik..",
  ".ktttttttttk..",
  "..kkkkkkkkk...",
];

// The same wear as inside: a bent antenna, a plaster over a dent, rust on the jaw and dark rings under the eyes.
const wornOutHeadFromTheFront = [
  ".......A......",
  "......k.......",
  "..kkkkkkkkk...",
  ".kaaCCCCCuuk..",
  ".kaakiiikkik..",
  ".kkeekikeekk..",
  ".kkffkikffkk..",
  ".kiSSiiiSSik..",
  ".ktyytttttik..",
  "..kkkkkkkkk...",
];

// The back of its head is one plate with a hatch in it: nothing there that could be taken for a face.
const freshHeadFromBehind = [
  "......A.......",
  "......k.......",
  "..kkkkkkkkk...",
  ".kuuCCCCCuuk..",
  ".kiiiiiiiiik..",
  ".kiikkkkkiik..",
  ".kiiktttkiik..",
  ".kiikkkkkiik..",
  ".ktttttttttk..",
  "..kkkkkkkkk...",
];

const wornOutHeadFromBehind = [
  ".....A........",
  "......k.......",
  "..kkkkkkkkk...",
  ".kuuCCCCCaak..",
  ".kiiiiiiiaak..",
  ".kiikkkkkiik..",
  ".kiiktttkiik..",
  ".kiikkkkkiik..",
  ".kttttttyytk..",
  "..kkkkkkkkk...",
];

function headKeyFor(look: AgentLook): ColourKey {
  const tiredness = look.tiredness ?? "fresh";
  return {
    ...colours,
    A: look.bulb,
    C: look.stripe,
    e: look.isWornOut || tiredness !== "fresh" ? "stone" : "cyan",
    f: tiredness === "slumped" ? "teal" : "cyan",
  };
}

const neckFromTheSide = part(["kSSk"], 6, HEAD_ROWS);
const neckFromTheFront = part(["kSk"], 7, HEAD_ROWS);

const torsoFromTheSide = part(
  ["kkkkkkkk", "kuiiiiik", "kiiiiiik", "kiiiiiik", "kiiiiitk", "kttttttk", "kkkkkkkk"],
  4,
  TORSO_Y,
);

/** With an arm hanging at each side, each from an orange shoulder joint. */
const torsoFromTheFront = part(
  [
    "..kkkkkkkkk..",
    "kokuuiiiiikok",
    "kikuiiiiiikik",
    "kikiiiiiiikik",
    "kikiiiiiitkik",
    "kukiiiiittkuk",
    ".kkkkkkkkkkk.",
  ],
  2,
  TORSO_Y,
);

const torsoFromBehind = part(
  [
    "..kkkkkkkkk..",
    "kokuiiiiiikok",
    "kikiiSSSiikik",
    "kikiiiiiiikik",
    "kikiiSSSiikik",
    "kukittttttkuk",
    ".kkkkkkkkkkk.",
  ],
  2,
  TORSO_Y,
);

const SIDE_ARM_Y = TORSO_Y + 1;
const armSwungForwardRows = [".kkk...", "kolok..", "koookk.", ".kkiik.", "...kuk.", "...kkk."];
const sideArms = {
  hangingDown: part([".kkk.", "kolok", "koook", ".kik.", ".kuk.", ".kkk."], 6, SIDE_ARM_Y),
  swungForward: part(armSwungForwardRows, 6, SIDE_ARM_Y),
  swungBack: part(mirrored(armSwungForwardRows), 4, SIDE_ARM_Y),
  /** Reaching forward with a wad of paperwork in its hand. */
  holdingPaperwork: part(
    [".kkk...kkkkkk", "kolok..kcccck", "koookkkkuuuuk", ".kkiiiiukccck", "...kkkkkkkkkk"],
    6,
    SIDE_ARM_Y,
  ),
};

/** Held across its chest with both hands. */
const paperworkFromTheFront = part(
  ["kkkkkkkkkkk", "kccccccccck", "ukuuuuuuuku", "kccccccccck", "kkkkkkkkkkk"],
  3,
  TORSO_Y + 2,
);
/** From behind only the end of it shows, past its elbow. */
const paperworkFromBehind = part(["kkkk", "kcck", "kuuk", "kcck", "kkkk"], 14, TORSO_Y + 2);

/** Held out level in front, as for a saw, a roller or a tape. */
const armOutRows = [".kkk.....", "kolokkkkk", "koooiiiuk", ".kkkkkkkk"];
/** Raised high in front, as for a hammer about to come down. Drawn over the jaw. */
const armUpRows = ["......kkk", ".....kiuk", "....kiik.", "...kiik..", ".kkkik...", "kolok....", "koook....", ".kkk....."];
const workingSideArms = { out: part(armOutRows, 6, SIDE_ARM_Y), up: part(armUpRows, 6, SIDE_ARM_Y - 5) };

/** From the front with its right arm off the torso: that arm is drawn bent up to its mouth. */
const torsoFromTheFrontOneArm = part(
  [
    "..kkkkkkkkk..",
    "kokuuiiiiik..",
    "kikuiiiiiik..",
    "kikiiiiiiik..",
    "kikiiiiiitk..",
    "kukiiiiittk..",
    ".kkkkkkkkk...",
  ],
  2,
  TORSO_Y,
);
const armToTheMouth = part(["kkkk.", "kuuk.", "kkikk", "..kik", "..kik", "..kok", "..kkk"], 10, 7);

/** From the front with both arms off the torso: they are drawn reaching up over its head. */
const torsoFromTheFrontNoArms = part(
  [
    "..kkkkkkkkk..",
    ".kkuuiiiiikk.",
    "..kuiiiiiik..",
    "..kiiiiiiik..",
    "..kiiiiiitk..",
    "..kiiiiittk..",
    "..kkkkkkkkk..",
  ],
  2,
  TORSO_Y,
);
const armUpOverTheHeadRows = ["kkk", "kuk", "kik", "kik", "kik", "kik", "kik", "kik", "kik", "kik", "kok", "kkk"];
const armsOverTheHead = [part(armUpOverTheHeadRows, 1, 1), part(armUpOverTheHeadRows, 14, 1)];

const cigaretteFromTheSide = part(["cE"], 14, 8);
const cigaretteFromTheFront = part(["ccE"], 10, 8);

/** Legs always end on the ground, however many rows they are. */
function legs(rows: readonly string[], x: number): Part {
  return part(rows, x, AGENT_HEIGHT - rows.length);
}

const SIDE_LEGS_X = 3;
const legsFromTheSide = {
  standing: legs(
    ["...kook...", "...kiik...", "...kiik...", "...kiik...", "...kttkk..", "...kkkkk.."],
    SIDE_LEGS_X,
  ),
  // One row shorter than the others: with its legs wide apart the whole robot rides a pixel lower.
  apart: legs(["...kook...", "..kikkik..", ".kik..kik.", "kttk..kttk", "kkkk..kkkk"], SIDE_LEGS_X),
  passing: legs(
    ["...kook...", "...kiik...", "..kkiik...", ".kttkik...", ".kkkkttk..", "....kkkk.."],
    SIDE_LEGS_X,
  ),
};

const FRONT_LEGS_X = 4;
const steppingRows = [".kok.kok.", ".kik.kik.", ".kik.kik.", "kkik.kttk", "kttk.kkkk", "kkkk....."];
/** The same legs serve from the front and from behind: at this size feet look alike both ways. */
const legsFromTheFront = {
  standing: legs(
    [".kok.kok.", ".kik.kik.", ".kik.kik.", "kkik.kikk", "kttkkkttk", "kkkkkkkkk"],
    FRONT_LEGS_X,
  ),
  leftFootDown: legs(steppingRows, FRONT_LEGS_X),
  rightFootDown: legs(mirrored(steppingRows), FRONT_LEGS_X),
};

type Views = { readonly side: Sprite; readonly down: Sprite; readonly up: Sprite };
type WalkingViews = {
  readonly side: Record<StridePart, Sprite>;
  readonly down: Record<StridePart, Sprite>;
  readonly up: Record<StridePart, Sprite>;
};
type Poses = { readonly standing: Views; readonly walking: WalkingViews };

/** Every picture of one walking agent. The ones from the side face right; mirror them for left. */
export type AgentPictures = {
  readonly emptyHanded: Poses;
  /** With urgent paperwork in its hands and a cigarette lit. */
  readonly carrying: Poses;
};

/** A crew member standing at a job: arms from the side facing right, mirror them for left, and from the front. */
export type AgentWorkPictures = {
  readonly armOut: Sprite;
  readonly armUp: Sprite;
  readonly handToMouth: Sprite;
  readonly armsUp: Sprite;
};

function fromTheSide(head: Part, arms: Record<StridePart | "standing", Part>, held: readonly Part[]) {
  const upper = (arm: Part): Part[] => [torsoFromTheSide, neckFromTheSide, arm, head, ...held];
  const striding = (arm: Part): Sprite =>
    pictureOf([legsFromTheSide.apart, ...upper(arm).map((given) => lowered(given))]);
  const passing = (arm: Part): Sprite => pictureOf([legsFromTheSide.passing, ...upper(arm)]);
  return {
    standing: pictureOf([legsFromTheSide.standing, ...upper(arms.standing)]),
    walking: { 0: striding(arms[0]), 1: passing(arms[1]), 2: striding(arms[2]), 3: passing(arms[3]) },
  };
}

function upOrDown(head: Part, torso: Part, held: readonly Part[]) {
  const upper = [torso, neckFromTheFront, head, ...held];
  const standing = pictureOf([legsFromTheFront.standing, ...upper]);
  const stepping = (legsPart: Part): Sprite => pictureOf([legsPart, ...upper.map((given) => lowered(given))]);
  return {
    standing,
    walking: {
      0: stepping(legsFromTheFront.leftFootDown),
      1: standing,
      2: stepping(legsFromTheFront.rightFootDown),
      3: standing,
    },
  };
}

function posesOf(
  side: ReturnType<typeof fromTheSide>,
  down: ReturnType<typeof upOrDown>,
  up: ReturnType<typeof upOrDown>,
): Poses {
  return {
    standing: { side: side.standing, down: down.standing, up: up.standing },
    walking: { side: side.walking, down: down.walking, up: up.walking },
  };
}

function headsOf(look: AgentLook): { side: Part; front: Part; back: Part } {
  const tiredness = look.tiredness ?? "fresh";
  // Slumped, its head sinks a row onto its shoulders.
  const sunk = (head: Part): Part => (tiredness === "slumped" ? lowered(head) : head);
  const key = headKeyFor(look);
  const frontRows = withBags(look.isWornOut ? wornOutHeadFromTheFront : freshHeadFromTheFront, tiredness);
  return {
    side: sunk(headFromTheSide(look)),
    front: sunk(part(frontRows, HEAD_AT.x, HEAD_AT.y, key)),
    back: sunk(part(look.isWornOut ? wornOutHeadFromBehind : freshHeadFromBehind, HEAD_AT.x, HEAD_AT.y, key)),
  };
}

function picturesOf(look: AgentLook): AgentPictures {
  const { side: sideHead, front: frontHead, back: backHead } = headsOf(look);
  const { hangingDown, swungBack, swungForward, holdingPaperwork } = sideArms;

  return {
    emptyHanded: posesOf(
      fromTheSide(sideHead, { standing: hangingDown, 0: swungBack, 1: hangingDown, 2: swungForward, 3: hangingDown }, []),
      upOrDown(frontHead, torsoFromTheFront, []),
      upOrDown(backHead, torsoFromBehind, []),
    ),
    carrying: posesOf(
      fromTheSide(
        sideHead,
        { standing: holdingPaperwork, 0: holdingPaperwork, 1: holdingPaperwork, 2: holdingPaperwork, 3: holdingPaperwork },
        [cigaretteFromTheSide],
      ),
      upOrDown(frontHead, torsoFromTheFront, [paperworkFromTheFront, cigaretteFromTheFront]),
      upOrDown(backHead, torsoFromBehind, [paperworkFromBehind]),
    ),
  };
}

function workPicturesOf(look: AgentLook): AgentWorkPictures {
  const heads = headsOf(look);
  const sideStanding = [legsFromTheSide.standing, torsoFromTheSide, neckFromTheSide];
  const frontStanding = [legsFromTheFront.standing, neckFromTheFront];
  return {
    armOut: pictureOf([...sideStanding, workingSideArms.out, heads.side]),
    armUp: pictureOf([...sideStanding, heads.side, workingSideArms.up]),
    handToMouth: pictureOf([...frontStanding, torsoFromTheFrontOneArm, heads.front, armToTheMouth]),
    armsUp: pictureOf([...frontStanding, torsoFromTheFrontNoArms, heads.front, ...armsOverTheHead]),
  };
}

const picturesByLook = new Map<string, AgentPictures>();

/** The pictures of an agent with this look, painted once and kept. */
export function agentPicturesFor(look: AgentLook): AgentPictures {
  const key = lookKeyOf(look);
  let pictures = picturesByLook.get(key);
  if (!pictures) {
    pictures = shirted(picturesOf(look), look.shirt);
    picturesByLook.set(key, pictures);
  }
  return pictures;
}

const lookKeyOf = (look: AgentLook) =>
  `${look.stripe} ${look.isWornOut} ${look.bulb} ${look.tiredness ?? "fresh"} ${look.shirt ?? "plain"}`;

function shirted(pictures: AgentPictures, shirt: ColourName | undefined): AgentPictures {
  if (shirt === undefined) return pictures;
  const views = (given: Views): Views => ({ side: withShirt(given.side, shirt), down: withShirt(given.down, shirt), up: withShirt(given.up, shirt) });
  const cycle = (given: Record<StridePart, Sprite>): Record<StridePart, Sprite> => ({
    0: withShirt(given[0], shirt),
    1: withShirt(given[1], shirt),
    2: withShirt(given[2], shirt),
    3: withShirt(given[3], shirt),
  });
  const poses = (given: Poses): Poses => ({
    standing: views(given.standing),
    walking: { side: cycle(given.walking.side), down: cycle(given.walking.down), up: cycle(given.walking.up) },
  });
  return { emptyHanded: poses(pictures.emptyHanded), carrying: poses(pictures.carrying) };
}

const workPicturesByLook = new Map<string, AgentWorkPictures>();

/** The pictures of a crew member with this look standing at a job, painted once and kept. */
export function agentWorkPicturesFor(look: AgentLook): AgentWorkPictures {
  const key = lookKeyOf(look);
  let pictures = workPicturesByLook.get(key);
  if (!pictures) {
    const plain = workPicturesOf(look);
    pictures = {
      armOut: withShirt(plain.armOut, look.shirt),
      armUp: withShirt(plain.armUp, look.shirt),
      handToMouth: withShirt(plain.handToMouth, look.shirt),
      armsUp: withShirt(plain.armsUp, look.shirt),
    };
    workPicturesByLook.set(key, pictures);
  }
  return pictures;
}
