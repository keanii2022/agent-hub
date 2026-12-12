// The phone street's pure parts (step 61f): the time of day, how far each
// house has grown, where the houses and the road go, and what moves in a frame.
// No page, no canvas, so vitest can load it. Sizes are village pixels.

/** @typedef {"dawn" | "day" | "dusk" | "night"} TimeOfDay */
/** @typedef {{ done: number, total: number } | null} PlanSteps */

/** The time of day from the phone's own clock. */
export function timeOfDay(date) {
  const hour = date.getHours() + date.getMinutes() / 60;
  if (hour >= 5 && hour < 7) return "dawn";
  if (hour >= 7 && hour < 18) return "day";
  if (hour >= 18 && hour < 20) return "dusk";
  return "night";
}

/** The crew's faces late at night, the desktop village's tiredness names. */
export function tirednessAt(date) {
  const hour = date.getHours();
  if (hour >= 1 && hour < 5) return "slumped";
  if (hour === 23 || hour === 0) return "bags";
  if (hour >= 21) return "droopy";
  return "fresh";
}

export const STAGES = ["tent", "cottage", "house", "manor"];

/** The building a plan earns on its own: a tent before any step, a manor once every step is done. */
function earnedStage(steps) {
  if (steps.done === 0) return 0;
  if (steps.done >= steps.total) return 3;
  return steps.done / steps.total < 0.5 ? 1 : 2;
}

/**
 * The building for a house's plan. It stands for steps done, so it never
 * shrinks: `highest` is the biggest it has stood as on this phone, and adding
 * steps to the plan leaves it as it was. No plan to read is a plain house.
 * The flag flies only while every step is done.
 */
export function planStageOf(steps, highest = 0) {
  if (steps === null || steps.total <= 0) return { stage: Math.max(2, highest), flag: false };
  return { stage: Math.max(earnedStage(steps), highest), flag: steps.done >= steps.total };
}

/** Scaffold bays shown at most, two columns of them; more steps left than this bring the crane. */
export const SCAFFOLD_MOST = 8;
const CRANE_FROM = 5;

/** The scaffolding for the steps left: one bay a step, and a little crane once there's a lot left. */
export function scaffoldOf(steps) {
  if (steps === null) return { pieces: 0, crane: false };
  const left = Math.max(0, steps.total - steps.done);
  return { pieces: Math.min(left, SCAFFOLD_MOST), crane: left >= CRANE_FROM };
}

// ---- where everything goes

export const SKY_HEIGHT = 44;
/** One house and its yard: wide enough for the widest building with its scaffolding. */
export const LOT_WIDTH = 80;
export const ROW_HEIGHT = 108;
const ROAD_WIDTH = 22;
/** The rows above the bottom of a row where the road may bend over to its next side. */
const BEND_ROWS = 26;
const EDGE = 4;

/** The whole scale that keeps the street's pixels square and its houses big enough to tap. */
export function streetScaleOf(cssWidth, cssHeight) {
  return Math.max(1, Math.min(Math.floor(cssWidth / 160), Math.floor(cssHeight / 100)));
}

/** Rows from the top of a row to the top of its house's picture: room for the manor's flag and a crane's jib. */
export const HOUSE_TOP = 12;
/** The house picture's width and height (with its chimney), as the village draws it. */
const HOUSE_WIDTH = 61;
const PICTURE_ROWS = 57;
/** Rows from the top of a row to the top of its house's sign, which hangs 2 rows under the ground. */
export const SIGN_FROM = HOUSE_TOP + PICTURE_ROWS + 1;
/** Rows between one row's sign and the next row's flag room, when rows are pulled together. */
const ROW_GAP = 3;
/** CSS pixels kept clear over the bottom bar: the street's foot fades into it. */
const FOOT_ROOM = 8;
/** Each lot keeps this much beside the house away from the road, for scaffolding. */
export const OUTER_ROOM = 14;

/**
 * The street laid out for `count` houses, in order from the top. A narrow
 * screen puts one house a row, the road swinging to the other side each row;
 * a wider one runs the road down the middle with houses on both sides. Each
 * lot's `x` is its house's left edge; `side` is the side of the road it's on.
 */
export function streetLayout(count, width, rowHeight = ROW_HEIGHT) {
  const twoSided = width >= 2 * LOT_WIDTH + ROAD_WIDTH + 2 * EDGE;
  const perSide = twoSided ? Math.max(1, Math.floor((width - ROAD_WIDTH - 2 * EDGE) / 2 / LOT_WIDTH)) : 1;
  const perRow = twoSided ? perSide * 2 : 1;
  const rows = Math.max(1, Math.ceil(count / perRow));
  const middle = Math.round(width / 2);
  const half = Math.round(ROAD_WIDTH / 2);
  const roadXs = Array.from({ length: rows + 1 }, (_, row) => {
    if (twoSided) return middle + (row % 2 === 0 ? -2 : 2);
    return row % 2 === 0 ? width - EDGE - half - 2 : EDGE + half + 2;
  });
  const houseX = (lotLeft, side) => (side === "left" ? lotLeft + OUTER_ROOM : lotLeft + LOT_WIDTH - OUTER_ROOM - HOUSE_WIDTH);
  const lots = Array.from({ length: count }, (_, at) => {
    const row = Math.floor(at / perRow);
    const cell = at % perRow;
    const y = SKY_HEIGHT + row * rowHeight;
    if (!twoSided) {
      const side = row % 2 === 0 ? "left" : "right";
      return { row, side, x: houseX(side === "left" ? EDGE : width - EDGE - LOT_WIDTH, side), y };
    }
    // Nearest the road first, a side each in turn, so a short row sits balanced on the road instead of piling up on its left.
    const side = cell % 2 === 0 ? "left" : "right";
    const out = Math.floor(cell / 2);
    const lotLeft = side === "left" ? middle - half - 2 - (out + 1) * LOT_WIDTH : middle + half + 2 + out * LOT_WIDTH;
    return { row, side, x: houseX(lotLeft, side), y };
  });
  return { twoSided, rows, width, height: SKY_HEIGHT + rows * rowHeight + 12, rowHeight, roadWidth: ROAD_WIDTH, roadXs, lots };
}

/**
 * The biggest street that shows every house at once, so home never scrolls.
 * Pixel sizes step by whole device pixels (`pixel / pixelRatio` CSS pixels),
 * so the art stays crisp between 1x and 2x; rows close up to just clear each
 * sign. `signHeightOf(signScale, scale)` is a sign's CSS height, Infinity when
 * its name can't fit on one line at that size. Bigger houses beat bigger signs.
 * When even 1x won't fit (a long street), the street scrolls as it did in 61f.
 */
export function streetFitOf({ count, cssWidth, cssHeight, pixelRatio, signHeightOf }) {
  const ratio = Math.max(1, Math.round(pixelRatio));
  const most = streetScaleOf(cssWidth, cssHeight) * ratio;
  for (let pixel = most; pixel >= ratio; pixel -= 1) {
    const scale = pixel / ratio;
    const width = Math.floor(cssWidth / scale);
    for (const signScale of [2, 1]) {
      const signRows = Math.ceil(signHeightOf(signScale, scale) / scale);
      if (!Number.isFinite(signRows)) continue;
      const rowHeight = Math.min(ROW_HEIGHT, SIGN_FROM + signRows + ROW_GAP);
      const rows = streetLayout(count, width, rowHeight).rows;
      const bottom = SKY_HEIGHT + (rows - 1) * rowHeight + SIGN_FROM + signRows;
      if (bottom * scale + FOOT_ROOM <= cssHeight) return { scale, signScale, signRows, rowHeight, fits: true };
    }
  }
  return { scale: most / ratio, signScale: 2, signRows: ROW_HEIGHT - SIGN_FROM, rowHeight: ROW_HEIGHT, fits: false };
}

const smooth = (t) => t * t * (3 - 2 * t);

/** Where the middle of the road is on one row of the street. */
export function roadXAt(layout, y) {
  const into = y - SKY_HEIGHT;
  if (into <= 0) return layout.roadXs[0];
  const row = Math.min(layout.rows - 1, Math.floor(into / layout.rowHeight));
  const bendFrom = (row + 1) * layout.rowHeight - BEND_ROWS;
  if (into < bendFrom) return layout.roadXs[row];
  const t = Math.min(1, (into - bendFrom) / BEND_ROWS);
  return Math.round(layout.roadXs[row] + (layout.roadXs[row + 1] - layout.roadXs[row]) * smooth(t));
}

// ---- what moves

/** Street rows for each firefly at night. */
const ROWS_A_FIREFLY = 36;
const CLOUDS = [
  { x: 10, y: 8, speed: 3 },
  { x: 90, y: 18, speed: 2 },
  { x: 160, y: 5, speed: 4 },
];

/** A whole-number hash of a few numbers: the same scatter every frame and every load. */
export function scatter(...numbers) {
  let hash = 2166136261;
  for (const number of numbers) {
    hash ^= number | 0;
    hash = Math.imul(hash, 16777619);
  }
  // FNV alone leaves neighbouring numbers in lines; this mixes every bit through.
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return (hash >>> 0) / 4294967296;
}

/**
 * The sky and the night's little lives at one moment. `reduced` is the still
 * scene for reduced motion: clouds where they start, the lamps steady, no fireflies.
 */
export function lifeAt({ time, ms, width, height, reduced }) {
  const clouds =
    time === "day" || time === "dawn"
      ? CLOUDS.map((cloud) => ({ x: reduced ? cloud.x % width : Math.round((cloud.x + (ms / 1000) * cloud.speed) % (width + 40)) - 20, y: cloud.y }))
      : [];
  const fireflies =
    time === "night" && !reduced
      ? Array.from({ length: Math.ceil(Math.max(0, height - SKY_HEIGHT) / ROWS_A_FIREFLY) }, (_, at) => {
          const baseX = scatter(at, 1) * width;
          const baseY = SKY_HEIGHT + scatter(at, 2) * Math.max(0, height - SKY_HEIGHT);
          const phase = scatter(at, 3) * Math.PI * 2;
          const seconds = ms / 1000;
          return {
            x: Math.round(baseX + Math.sin(seconds * 0.7 + phase) * 9),
            y: Math.round(baseY + Math.sin(seconds * 1.1 + phase * 2) * 5),
            lit: Math.sin(seconds * 2.3 + phase) > -0.2,
          };
        })
      : [];
  // At dusk the lamps stutter on: mostly lit, dark for a beat now and then.
  const lampsLit = time === "night" || time === "dawn" || (time === "dusk" && (reduced || scatter(Math.floor(ms / 120)) > 0.12));
  return { clouds, fireflies, lampsLit };
}

/** What a house's crew is doing, from its light. */
export function crewTaskOf(light) {
  if (light === "working") return "hammering";
  if (light === "idle") return "smoke break";
  if (light === "needs-you") return "waiting";
  return null;
}

/**
 * Whether the next frame can differ from this one; when not, the loop sleeps.
 * Out of reduced motion something always moves (clouds by day, stuttering
 * lamps at dusk, fireflies at night), so the street sleeps only when still or grey.
 */
export function streetMoves({ reduced, offline, opening }) {
  if (opening) return true;
  return !reduced && !offline;
}
