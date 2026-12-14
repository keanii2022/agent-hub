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

// ---- the broken-future block (step 76f): each house's own wear, and the street's ambient life

/** A whole-number hash of a name, for picking a house's look the same way on every load. */
function nameSeedOf(name) {
  let hash = 2166136261;
  for (const letter of name) hash = Math.imul(hash ^ letter.codePointAt(0), 16777619);
  return hash | 0;
}

export const ROOF_GEAR = ["antenna", "dish", "tank", "ac"];
export const WINDOW_DAMAGE = ["boarded", "cracked", "barred"];
export const NEON_WORDS = ["BAR", "OPEN", "24H", "FIX", "EAT", "ZAP", "NOPE", "LOL", "RIP", "SOS", "BOTS", "OIL"];
export const JUNK = ["bags", "barrels", "tires", "crates"];
/** Grime washed over a house's whole picture, so no two neighbours share a colour; null leaves it as built. */
export const HOUSE_TINTS = ["#a0783a", "#3a7a62", "#8a3a3a", "#3a4f8a", "#6a6a62", "#7a3a7a", null];

/**
 * How one house has worn, picked from its name: the gear on its roof, one
 * damaged window, a graffiti tag, a neon sign (one of its letters flickers),
 * rust, sagging cables and the junk piled at its foot.
 */
export function houseLookOf(name) {
  const seed = nameSeedOf(name);
  const roll = (salt) => scatter(seed, salt);
  const pick = (list, salt) => list[Math.floor(roll(salt) * list.length)];
  const firstGear = pick(ROOF_GEAR, 1);
  const secondGear = pick(ROOF_GEAR, 3);
  const word = pick(NEON_WORDS, 10);
  return {
    gear: roll(2) < 0.55 && secondGear !== firstGear ? [firstGear, secondGear] : [firstGear],
    window: roll(4) < 0.85 ? { damage: pick(WINDOW_DAMAGE, 5), side: roll(6) < 0.5 ? "left" : "right" } : null,
    tag: roll(7) < 0.75 ? { side: roll(8) < 0.5 ? "left" : "right", colour: Math.floor(roll(9) * 4), seed } : null,
    neon: roll(11) < 0.8 ? { word, style: roll(12) < 0.6 ? "board" : "blade", flicker: Math.floor(roll(13) * word.length) } : null,
    rust: roll(14) < 0.65,
    cables: roll(15) < 0.5,
    junk: pick(JUNK, 16),
    junkSide: roll(17) < 0.5 ? "left" : "right",
    tint: pick(HOUSE_TINTS, 18),
  };
}

/** Each house's tint along the street, in order: its own, unless the house before it already wears that one, then the next free. */
export function streetTintsOf(names) {
  const tints = [];
  for (const name of names) {
    const own = HOUSE_TINTS.indexOf(houseLookOf(name).tint);
    let pick = own;
    while (tints.length > 0 && HOUSE_TINTS[pick] === tints[tints.length - 1]) pick = (pick + 1) % HOUSE_TINTS.length;
    tints.push(HOUSE_TINTS[pick]);
  }
  return tints;
}

/**
 * The open ground on each row: what's left between `left` and `right` once
 * the `blocked` stretches (houses, scaffolding, the road) are taken out.
 * Stretches narrower than `narrowest` aren't worth a scene.
 */
export function openSpansOf(rows, { left, right, narrowest = 12 }) {
  const spans = [];
  for (const { row, y, blocked } of rows) {
    let from = left;
    for (const [start, end] of [...blocked].sort((one, other) => one[0] - other[0])) {
      if (start - from >= narrowest) spans.push({ row, y, left: from, right: start, width: start - from });
      from = Math.max(from, end);
    }
    if (right - from >= narrowest) spans.push({ row, y, left: from, right, width: right - from });
  }
  return spans;
}

/** Where each hiding kid ducks, in pixels out from the wall the seeker counts at. */
export const HIDE_SPOTS = [10, 19];
const SEEK_MS = 16_000;
const KID_PACE = 40;
const COUNT_MS = 4000;
const FOUND_AT = [6600, 9600];

/** One hider's place `t` ms into a round of hide and seek. */
function hiderAt(t, which) {
  const spot = HIDE_SPOTS[which];
  const runFrom = which * 300;
  const runMs = (spot / KID_PACE) * 1000;
  const foundAt = FOUND_AT[which];
  const home = which === 0 ? 2 : -1;
  if (t < runFrom) return { out: 0, pose: "stand", facing: "out" };
  if (t < runFrom + runMs) return { out: ((t - runFrom) / runMs) * spot, pose: "run", facing: "out" };
  if (t < foundAt) return { out: spot, pose: t % 1700 < 260 ? "peek" : "hide", facing: "in" };
  if (t < foundAt + 600) return { out: spot, pose: "found", facing: "in" };
  const backMs = ((spot - home) / KID_PACE) * 1000;
  const back = t - foundAt - 600;
  if (back < backMs) return { out: spot - (back / backMs) * (spot - home), pose: "run", facing: "in" };
  return { out: home, pose: "stand", facing: "out" };
}

/** The seeker's place `t` ms into a round: counts at the wall, checks each hiding spot, walks back. */
function seekerAt(t) {
  const legs = [
    [COUNT_MS, 0, 0, "count"],
    [6000, 0, HIDE_SPOTS[0] - 6, "run"],
    [FOUND_AT[0], HIDE_SPOTS[0] - 6, HIDE_SPOTS[0] - 6, "look"],
    [FOUND_AT[0] + 800, HIDE_SPOTS[0] - 6, HIDE_SPOTS[0] - 6, "point"],
    [9000, HIDE_SPOTS[0] - 6, HIDE_SPOTS[1] - 6, "run"],
    [FOUND_AT[1], HIDE_SPOTS[1] - 6, HIDE_SPOTS[1] - 6, "look"],
    [FOUND_AT[1] + 800, HIDE_SPOTS[1] - 6, HIDE_SPOTS[1] - 6, "point"],
    [12_400, HIDE_SPOTS[1] - 6, 0, "run"],
    [SEEK_MS, 0, 0, "stand"],
  ];
  let from = 0;
  for (const [until, start, end, pose] of legs) {
    if (t < until) {
      const out = start + ((t - from) / (until - from)) * (end - start);
      return { out, pose, facing: pose === "count" ? "in" : end < start ? "in" : "out" };
    }
    from = until;
  }
  return { out: 0, pose: "stand", facing: "out" };
}

/**
 * Three kids playing hide and seek, `ms` into the game; the seeker changes
 * each round. `out` is pixels from the wall, `says` the seeker's blip.
 * Reduced motion holds one still: the seeker counting, the others hidden.
 */
export function hideAndSeekAt(ms, reduced) {
  const round = reduced ? 0 : Math.floor(ms / SEEK_MS);
  const t = reduced ? COUNT_MS - 1000 : ms % SEEK_MS;
  const seeker = round % 3;
  const kids = [];
  kids[seeker] = seekerAt(t);
  [0, 1, 2].filter((kid) => kid !== seeker).forEach((kid, which) => (kids[kid] = hiderAt(t, which)));
  const found = FOUND_AT.findIndex((at) => t >= at && t < at + 800);
  const says = t < COUNT_MS ? String(1 + Math.floor((t / COUNT_MS) * 5)) : found >= 0 ? "!" : null;
  return { seeker, kids, says };
}

const DOG_PACE = 12;
const DOG_LEGS = 6;
const SNIFF_MS = 2200;
const DOG_ACTS = [
  ["tip", 0.3, 1800],
  ["eat", 0.55, 2600],
  ["lie", 0.78, 6000],
];

/**
 * The stray's rounds: from trash pile to trash pile along the road (`roadXOf`
 * gives the road's middle at a height), a sniff at each, and sometimes a can
 * knocked over, a scrap found, or a lie-down. Worked out once per street.
 */
export function dogRouteOf(stops, roadXOf) {
  // A street with no rows yet (empty, or not measured) has no trash piles, so no dog.
  if (stops.length === 0) return null;
  const legs = [];
  let at = 0;
  for (let leg = 0; leg < DOG_LEGS; leg += 1) {
    const next = stops.length < 2 ? at : (at + 1 + Math.floor(scatter(leg, 41) * (stops.length - 1))) % stops.length;
    const from = stops[at];
    const to = stops[next];
    const points = [from, { x: roadXOf(from.y), y: from.y }];
    const step = to.y >= from.y ? 4 : -4;
    for (let y = from.y + step; step > 0 ? y < to.y : y > to.y; y += step) points.push({ x: roadXOf(y), y });
    points.push({ x: roadXOf(to.y), y: to.y }, to);
    let length = 0;
    for (let point = 1; point < points.length; point += 1) length += Math.hypot(points[point].x - points[point - 1].x, points[point].y - points[point - 1].y);
    const roll = scatter(leg, 42);
    const act = DOG_ACTS.find(([, under]) => roll < under) ?? null;
    legs.push({ points, length, walkMs: (length / DOG_PACE) * 1000, stop: next, act: act === null ? null : act[0], actMs: SNIFF_MS + (act === null ? 0 : act[2]) });
    at = next;
  }
  return { legs, periodMs: legs.reduce((sum, leg) => sum + leg.walkMs + leg.actMs, 0), home: stops[0] };
}

/** Where the stray is and what it's doing, `ms` into its rounds. Reduced motion: lying down at its first pile. */
export function dogAt(ms, route, reduced) {
  if (reduced || route.periodMs === 0) return { x: route.home.x, y: route.home.y, pose: "lie", facing: "left", into: 0, stop: 0 };
  let left = ms % route.periodMs;
  for (const leg of route.legs) {
    if (left < leg.walkMs) {
      let walked = (left / leg.walkMs) * leg.length;
      for (let point = 1; point < leg.points.length; point += 1) {
        const from = leg.points[point - 1];
        const to = leg.points[point];
        const part = Math.hypot(to.x - from.x, to.y - from.y);
        if (walked <= part || point === leg.points.length - 1) {
          const share = part === 0 ? 1 : Math.min(1, walked / part);
          return { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share, pose: "walk", facing: to.x < from.x ? "left" : "right", into: left, stop: leg.stop };
        }
        walked -= part;
      }
    }
    left -= leg.walkMs;
    if (left < leg.actMs) {
      const end = leg.points[leg.points.length - 1];
      const before = leg.points[leg.points.length - 2];
      const pose = left < SNIFF_MS ? "sniff" : leg.act;
      return { x: end.x, y: end.y, pose, facing: end.x < before.x ? "left" : "right", into: pose === "sniff" ? left : left - SNIFF_MS, stop: leg.stop };
    }
    left -= leg.actMs;
  }
  return { x: route.home.x, y: route.home.y, pose: "lie", facing: "left", into: 0, stop: 0 };
}
