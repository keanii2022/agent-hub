import {
  AGENT_STRIDE_PART_PIXELS,
  AGENT_WIDTH,
  agentBoxAt,
  agentPicturesFor,
  colourOfAgentAt,
  drawWalkingAgent,
  type AgentLook,
} from "../characters/agent";
import { deskMark } from "../delivery/sprites";
import { SCREEN_WIDTH, drawSprite, type Sprite, type Surface } from "../engine";
import type { PlacedHouse } from "../houses/place";
import type { Drawable } from "../plaza/draw";
import type { Point, Rect } from "../plaza/layout";
import type { StridePart } from "../routes/route";
import { agentsAtHomeOf } from "../delivery/state";
import { villageHouses } from "../houses/village";
import type { VillageState } from "../state/village-state";
import { asksFrom, type Ask } from "./asks";
import { urgentMark } from "./sprites";

// The agents standing outside their house with a "!" over their head: each has
// an ask waiting for the owner. The "!" is yellow, or red when an ask is urgent. They stand on the street beside
// the house's walls, never in front of it, so neither they nor their mark cover a window, and
// the agent the manager knocks for (left of the door) never stands on them. Nor
// do they stand on a neighbour's house or off the picture.

export type Asker = {
  /** The project and the agent: one figure each. */
  key: string;
  project: string;
  agent: string;
  house: PlacedHouse;
  /** The middle of its feet before it walks up. */
  at: Point;
  look: AgentLook;
  /** Its asks, in the desk's order. The first is the one it brings. */
  asks: Ask[];
};

/** True when any of its asks is urgent: its "!" is red. */
export function askerIsUrgent(asker: Asker): boolean {
  return asker.asks.some((ask) => ask.isUrgent);
}

/** How far past the house's right wall the first asker stands, and how far apart they stand. */
const FIRST_ASKER_PAST_THE_WALL = 8;
const ASKERS_APART = 13;
/** At most this many beside one house, room allowing. The rest wait with its last one. */
export const ASKERS_PER_HOUSE = 3;

export const WALK_UP_PIXELS = 12;
export const WALK_UP_MS = 600;
const MARK_BOB_MS = 500;
const MARK_ABOVE_HEAD = 2;

/**
 * One figure per agent with an ask, outside its own house. An agent away from
 * home (walking paperwork over) has no figure until it is back; an ask from a
 * project with no house in the village stays on the desk only.
 */
export function askersOf(
  asks: readonly Ask[],
  houses: readonly PlacedHouse[],
  agentsAtHome: (project: string) => readonly string[],
  agentsAway: (project: string) => readonly string[] = () => [],
): Asker[] {
  const waiting: { key: string; ask: Ask; house: PlacedHouse }[] = [];
  for (const ask of asks) {
    const house = houses.find((placed) => placed.project === ask.project);
    if (!house || agentsAway(ask.project).includes(ask.line.agent)) continue;
    waiting.push({ key: `${ask.project}/${ask.from}`, ask, house });
  }
  const agentsOf = new Map<PlacedHouse, string[]>();
  for (const { key, house } of waiting) {
    const agents = agentsOf.get(house) ?? [];
    if (!agents.includes(key)) agentsOf.set(house, [...agents, key]);
  }

  const spots = spotsBesideEachHouse([...agentsOf.keys()], houses);
  const askers = new Map<string, Asker>();
  for (let round = 0; round < ASKERS_PER_HOUSE; round += 1) {
    for (const [house, agents] of agentsOf) {
      const key = agents[round];
      if (key === undefined) continue;
      const taken = [...askers.values()].map((asker) => asker.at);
      const free = spots.get(house)!.find((spot) => taken.every((at) => at.y !== spot.y || Math.abs(at.x - spot.x) >= ASKERS_APART));
      // The first asker always stands, even with no free room, so no house's asks go unseen.
      const at = free ?? (round === 0 ? (spots.get(house)![0] ?? rightOf(house, 0)) : undefined);
      if (at === undefined) continue;
      const first = waiting.find((one) => one.key === key)!.ask;
      const home = agentsAtHome(first.project);
      askers.set(key, {
        key,
        project: first.project,
        agent: first.from,
        house,
        at,
        look: {
          stripe: colourOfAgentAt(Math.max(0, home.indexOf(first.from))),
          isWornOut: home.length > 1,
          bulb: "lamp",
        },
        asks: [],
      });
    }
  }
  for (const { key, ask, house } of waiting) {
    const own = askers.get(key) ?? [...askers.values()].filter((asker) => asker.house === house).at(-1)!;
    own.asks.push(ask);
  }
  const inAskOrder: Asker[] = [];
  for (const { key } of waiting) {
    const asker = askers.get(key);
    if (asker !== undefined && !inAskOrder.includes(asker)) inAskOrder.push(asker);
  }
  return inAskOrder;
}

function rightOf(house: PlacedHouse, place: number): Point {
  return { x: house.body.x + house.body.width + FIRST_ASKER_PAST_THE_WALL + place * ASKERS_APART, y: house.doorstep.y };
}

function leftOf(house: PlacedHouse, place: number): Point {
  const reachEndsPastFeet = reachAt({ x: 0, y: 0 }).x + AGENT_WIDTH;
  return { x: house.body.x - reachEndsPastFeet - place * ASKERS_APART, y: house.doorstep.y };
}

/**
 * Where each house's askers may stand, best first: past its right wall, then
 * past its left wall, wherever an asker and its mark touch no house and stay
 * on the picture. Houses with the fewest such spots come first, so a house
 * squeezed between neighbours still gets one before the roomy ones fill up.
 */
function spotsBesideEachHouse(asking: readonly PlacedHouse[], houses: readonly PlacedHouse[]): Map<PlacedHouse, Point[]> {
  const fits = (at: Point) => {
    const reach = reachAt(at);
    return reach.x >= 0 && reach.x + reach.width <= SCREEN_WIDTH && houses.every((house) => !overlaps(reach, house.body));
  };
  const places = Array.from({ length: ASKERS_PER_HOUSE }, (_, place) => place);
  const spotsOf = asking.map((house) => ({
    house,
    spots: [...places.map((place) => rightOf(house, place)), ...places.map((place) => leftOf(house, place))].filter(fits),
  }));
  return new Map(
    spotsOf
      .map((entry, order) => ({ ...entry, order }))
      .sort((first, second) => first.spots.length - second.spots.length || first.order - second.order)
      .map(({ house, spots }) => [house, spots]),
  );
}

function overlaps(first: Rect, second: Rect): boolean {
  return first.x < second.x + second.width && second.x < first.x + first.width && first.y < second.y + second.height && second.y < first.y + first.height;
}

const NOTHING_ANSWERED: ReadonlySet<string> = new Set();
const askersByVillage = new WeakMap<VillageState, { answered: ReadonlySet<string>; askers: Asker[] }>();

/**
 * The askers for one village state, leaving out the asks in `answered` (by
 * desk key): a request gets one answer (H6), so it has nothing left to ask.
 * Worked out once per state, so the picture can ask on every frame.
 */
export function askersInVillage(
  village: VillageState,
  answered: ReadonlySet<string> = NOTHING_ANSWERED,
  houses: readonly PlacedHouse[] = villageHouses,
): Asker[] {
  const kept = askersByVillage.get(village);
  if (kept?.answered === answered) return kept.askers;
  const atHome = agentsAtHomeOf(village);
  const askers = askersOf(
    asksFrom(village).filter((ask) => !answered.has(ask.key)),
    houses,
    (project) => atHome.get(project) ?? [],
  );
  askersByVillage.set(village, { answered, askers });
  return askers;
}

/** Where the asker walking up stands, `walkedMs` after the owner picked it. */
export function walkedUpTo(asker: Asker, walkedMs: number): Point {
  const part = Math.min(1, Math.max(0, walkedMs / WALK_UP_MS));
  return { x: asker.at.x, y: asker.at.y + part * WALK_UP_PIXELS };
}

/** Where a click or a press reaches an asker: its body and the mark over it. */
export function askerReach(asker: Asker): Rect {
  return reachAt(asker.at);
}

function reachAt(at: Point): Rect {
  const box = agentBoxAt(at, "down");
  const top = box.y - deskMark.height - MARK_ABOVE_HEAD - 1;
  return { x: box.x, y: top, width: AGENT_WIDTH, height: at.y + 2 - top };
}

function drawAsker(surface: Surface, asker: Asker, timeMs: number, walkedMs: number | null): void {
  const at = walkedMs === null ? asker.at : walkedUpTo(asker, walkedMs);
  const isWalking = walkedMs !== null && walkedMs < WALK_UP_MS;
  const stride = isWalking ? (Math.floor((at.y - asker.at.y) / AGENT_STRIDE_PART_PIXELS) % 4) as StridePart : null;
  drawWalkingAgent(surface, {
    activity: isWalking ? "walking" : "waiting",
    doing: "",
    at,
    facing: "down",
    stride,
    handOnShoulder: false,
    name: asker.agent,
    home: asker.house,
    carriesPaperwork: false,
    smoke: [],
    look: asker.look,
  });
  // Once picked, it is talking: the mark has done its job.
  if (walkedMs !== null) return;
  const bob = Math.floor(Math.max(0, timeMs) / MARK_BOB_MS) % 2;
  const head = agentBoxAt(at, "down");
  const mark = askerIsUrgent(asker) ? urgentMark : deskMark;
  const markX = Math.round(at.x) - Math.floor(mark.width / 2);
  drawSprite(surface, mark, markX, head.y - mark.height - MARK_ABOVE_HEAD - bob);
}

/**
 * The askers to mix in with the rest of the plaza. `walkingUp` is the one the
 * owner picked and how long ago: it steps toward the owner and its mark goes.
 */
export function askerDrawables(
  askers: readonly Asker[],
  timeMs: number,
  walkingUp: { key: string; walkedMs: number } | null = null,
): Drawable[] {
  return askers.map((asker) => {
    const walkedMs = walkingUp?.key === asker.key ? walkingUp.walkedMs : null;
    const at = walkedMs === null ? asker.at : walkedUpTo(asker, walkedMs);
    return { footY: Math.round(at.y), draw: (surface: Surface) => drawAsker(surface, asker, timeMs, walkedMs) };
  });
}

/** The agent's face for the dialog's portrait: the same robot, facing the owner. */
export function portraitOf(look: AgentLook): Sprite {
  return agentPicturesFor(look).emptyHanded.standing.down;
}
