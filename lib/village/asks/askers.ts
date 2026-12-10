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
import { drawSprite, type Sprite, type Surface } from "../engine";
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
// an ask waiting for the owner. The "!" is yellow, or red when an ask is urgent. They stand on the street just past
// the house's right wall, so neither they nor their mark cover a window, and
// the agent the manager knocks for (left of the door) never stands on them.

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
/** More would stand in the next house's yard. The rest wait with the last one. */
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
  const askers: Asker[] = [];
  for (const ask of asks) {
    const house = houses.find((placed) => placed.project === ask.project);
    if (!house || agentsAway(ask.project).includes(ask.line.agent)) continue;
    const key = `${ask.project}/${ask.from}`;
    const same = askers.find((asker) => asker.key === key);
    if (same) {
      same.asks.push(ask);
      continue;
    }
    const neighbours = askers.filter((asker) => asker.project === ask.project);
    if (neighbours.length === ASKERS_PER_HOUSE) {
      neighbours[neighbours.length - 1].asks.push(ask);
      continue;
    }
    const home = agentsAtHome(ask.project);
    askers.push({
      key,
      project: ask.project,
      agent: ask.from,
      house,
      at: {
        x: house.body.x + house.body.width + FIRST_ASKER_PAST_THE_WALL + neighbours.length * ASKERS_APART,
        y: house.doorstep.y,
      },
      look: {
        stripe: colourOfAgentAt(Math.max(0, home.indexOf(ask.from))),
        isWornOut: home.length > 1,
        bulb: "lamp",
      },
      asks: [ask],
    });
  }
  return askers;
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
  const box = agentBoxAt(asker.at, "down");
  const top = box.y - deskMark.height - MARK_ABOVE_HEAD - 1;
  return { x: box.x, y: top, width: AGENT_WIDTH, height: asker.at.y + 2 - top };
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
