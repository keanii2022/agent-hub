import { agentBoxAt, agentPicturesFor, AGENT_STRIDE_PART_PIXELS, type AgentLook } from "../characters/agent";
import { drawSprite, type Surface } from "../engine";
import type { PlacedHouse } from "../houses/place";
import { PATH_WIDTH, plazaLayout, type Cottage, type Point } from "../plaza/layout";
import type { Drawable } from "../plaza/draw";
import {
  msToWalk,
  routeBetween,
  stridePartAt,
  walkerAt,
  type Facing,
  type Route,
  type StridePart,
} from "../routes";
import type { VillageState } from "../state/village-state";
import { drawCottageLitWindows } from "./cottage";

// Where each crew member is. They live in their cottages and walk to a house
// when the hub says they are working in its project, and home again when it
// stops saying so. Like the rest of the handover, this is a state stepped once
// a frame: a walk keeps its route and the time it set off, and where the
// walker is comes from those and the time alone.

/** Village pixels a second: the manager's own unhurried pace. */
export const CREW_PACE = 22;

/** Where the hub says a crew member should be. */
export type CrewGoal =
  | { readonly kind: "home" }
  | { readonly kind: "at work"; readonly project: string }
  | { readonly kind: "stuck"; readonly project: string };

export type CrewWalk = { readonly route: Route; readonly setOffAtMs: number };

export type CrewMember = {
  readonly name: string;
  readonly goal: CrewGoal;
  /** The walk to the goal; null once they were there from the start. Over once its time is up. */
  readonly walk: CrewWalk | null;
};

/** Before the hub's first answer everyone is home. */
export function crewStartingAtHome(cottages: readonly Cottage[] = plazaLayout.cottages): CrewMember[] {
  return cottages.map((cottage) => ({ name: cottage.name, goal: { kind: "home" }, walk: null }));
}

/**
 * Where the hub says one crew member should be: at work in the first house
 * where they are working, else stuck outside the first where they are in but
 * not working (build-board's stuck run), else home. A project without a
 * house never reaches the village, so a job there leaves them home.
 */
export function crewGoalOf(name: string, village: VillageState): CrewGoal {
  const inHouses = village.projects.flatMap((project) =>
    project.agents.filter((agent) => agent.name === name).map((agent) => ({ project: project.project, agent })),
  );
  const working = inHouses.find((found) => found.agent.isWorking);
  if (working) return { kind: "at work", project: working.project };
  const stuck = inHouses[0];
  return stuck ? { kind: "stuck", project: stuck.project } : { kind: "home" };
}

// Out on the street left of the door: props stand right of a door, and the
// handover at the door happens nearer it than this.
const STUCK_STANDS_LEFT_OF_DOOR = 24;

function houseOf(project: string, houses: readonly PlacedHouse[]): PlacedHouse | null {
  return houses.find((house) => house.project === project) ?? null;
}

/** Where a crew member's feet are once they have reached a goal. */
export function spotOf(goal: CrewGoal, cottage: Cottage, houses: readonly PlacedHouse[]): Point {
  if (goal.kind === "home") return cottage.doorstep;
  const house = houseOf(goal.project, houses);
  if (!house) return cottage.doorstep;
  return goal.kind === "at work"
    ? house.doorstep
    : { x: house.doorstep.x - STUCK_STANDS_LEFT_OF_DOOR, y: house.doorstep.y + (PATH_WIDTH - 1) / 2 };
}

function walkIsOver(member: CrewMember, atMs: number): boolean {
  return member.walk === null || atMs >= member.walk.setOffAtMs + msToWalk(member.walk.route, CREW_PACE);
}

function isSameGoal(first: CrewGoal, second: CrewGoal): boolean {
  if (first.kind === "home" || second.kind === "home") return first.kind === second.kind;
  return first.kind === second.kind && first.project === second.project;
}

/** Where a crew member is standing or walking at `atMs`, and which way they look. */
export function crewPlaceAt(
  member: CrewMember,
  atMs: number,
  cottage: Cottage,
  houses: readonly PlacedHouse[],
): { at: Point; facing: Facing; walked: number | null } {
  if (walkIsOver(member, atMs)) return { at: spotOf(member.goal, cottage, houses), facing: "down", walked: null };
  const walk = member.walk as CrewWalk;
  const place = walkerAt(walk.route, atMs - walk.setOffAtMs, CREW_PACE);
  return { at: place.at, facing: place.facing, walked: place.walked };
}

/**
 * The crew after news from the hub at `atMs`. On the first news everyone is
 * simply where it says: nobody was watching them walk there. After that, a
 * changed goal sets them walking from wherever they are.
 */
export function crewAfterNews(
  crew: readonly CrewMember[],
  village: VillageState,
  atMs: number,
  isFirstNews: boolean,
  houses: readonly PlacedHouse[],
  cottages: readonly Cottage[] = plazaLayout.cottages,
): CrewMember[] {
  return crew.map((member, index) => {
    const goal = crewGoalOf(member.name, village);
    if (isSameGoal(goal, member.goal)) return member;
    if (isFirstNews) return { ...member, goal, walk: null };
    const cottage = cottages[index];
    const from = crewPlaceAt(member, atMs, cottage, houses).at;
    return { ...member, goal, walk: { route: routeBetween(from, spotOf(goal, cottage, houses)), setOffAtMs: atMs } };
  });
}

/** Out of the house they work in, from the moment they leave home until they are through its door, or waiting outside it. */
export function crewAwayFrom(crew: readonly CrewMember[], project: string, atMs: number): string[] {
  return crew.flatMap((member) =>
    member.goal.kind !== "home" && member.goal.project === project && (member.goal.kind === "stuck" || !walkIsOver(member, atMs))
      ? [member.name]
      : [],
  );
}

function houseNameOf(project: string, houses: readonly PlacedHouse[]): string {
  return houseOf(project, houses)?.name ?? project;
}

/** What each crew member out of their cottage is doing, one plain sentence each. Empty when everyone is home. */
export function describeCrew(
  crew: readonly CrewMember[],
  atMs: number,
  houses: readonly PlacedHouse[],
  cottages: readonly Cottage[] = plazaLayout.cottages,
): string {
  return crew
    .flatMap((member, index) => {
      const name = cottages[index].sign;
      const walking = !walkIsOver(member, atMs);
      if (member.goal.kind === "home") return walking ? [`${name} is walking home.`] : [];
      const house = houseNameOf(member.goal.project, houses);
      if (walking) return [`${name} is walking to ${house}.`];
      return member.goal.kind === "at work" ? [`${name} is at work in ${house}.`] : [`${name} is waiting outside ${house}.`];
    })
    .join(" ");
}

/** A crew member out in the plaza at one moment, as plain data. Drawing reads this and nothing else. */
export type CrewFigure = {
  readonly name: string;
  readonly at: Point;
  readonly facing: Facing;
  /** Where the legs are in the walk cycle; null while standing. */
  readonly stride: StridePart | null;
  readonly look: AgentLook;
};

/** Everyone of the crew who can be seen: walking, or waiting outside a house. Nobody at home or at work shows. */
export function crewFiguresAt(
  crew: readonly CrewMember[],
  atMs: number,
  houses: readonly PlacedHouse[],
  cottages: readonly Cottage[] = plazaLayout.cottages,
): CrewFigure[] {
  return crew.flatMap((member, index) => {
    const cottage = cottages[index];
    const place = crewPlaceAt(member, atMs, cottage, houses);
    const isStuck = member.goal.kind === "stuck";
    if (place.walked === null && !isStuck) return [];
    return [
      {
        name: member.name,
        at: place.at,
        facing: place.facing,
        stride: place.walked === null ? null : stridePartAt(place.walked, AGENT_STRIDE_PART_PIXELS),
        look: { stripe: cottage.colour, bulb: cottage.colour, isWornOut: isStuck },
      },
    ];
  });
}

/** True while any crew member is still on a walk. */
export function crewIsWalking(crew: readonly CrewMember[], atMs: number): boolean {
  return crew.some((member) => !walkIsOver(member, atMs));
}

/** Who is home right now: their cottage's lamps are on. */
export function crewAtHome(crew: readonly CrewMember[], atMs: number): string[] {
  return crew.filter((member) => member.goal.kind === "home" && walkIsOver(member, atMs)).map((member) => member.name);
}

function drawCrewFigure(surface: Surface, figure: CrewFigure): void {
  const pictures = agentPicturesFor(figure.look).emptyHanded;
  const view = figure.facing === "up" || figure.facing === "down" ? figure.facing : "side";
  const picture = figure.stride === null ? pictures.standing[view] : pictures.walking[view][figure.stride];
  const box = agentBoxAt(figure.at, figure.facing);
  drawSprite(surface, picture, box.x, box.y, { flipX: figure.facing === "left" });
}

/** The lamps on in the cottages of whoever is home, and every crew member out in the plaza. */
export function crewDrawables(
  atHome: readonly string[],
  figures: readonly CrewFigure[],
  cottages: readonly Cottage[] = plazaLayout.cottages,
): Drawable[] {
  return [
    // Same foot as the cottage, and later in the list: drawn straight after it.
    ...cottages
      .filter((cottage) => atHome.includes(cottage.name))
      .map((cottage) => ({ footY: cottage.foot.y, draw: (surface: Surface) => drawCottageLitWindows(surface, cottage) })),
    ...figures.map((figure) => ({ footY: Math.round(figure.at.y), draw: (surface: Surface) => drawCrewFigure(surface, figure) })),
  ];
}
