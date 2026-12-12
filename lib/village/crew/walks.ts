import { AGENT_STRIDE_PART_PIXELS, type AgentLook } from "../characters/agent";
import type { ColourName, Surface } from "../engine";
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
import { hasDoor, lifeWorkPlaceOf, mainStreetPlaceNamed, placeWords, type MainStreetPlaceName } from "../street/places";
import { drawCottageLitWindows, drawCottageOutLantern } from "./cottage";
import {
  CREW_PACE,
  forgetWorkOffTheStreet,
  placeInSpell,
  roofLadderOf,
  routeThen,
  spellsAt,
  tirednessAfter,
  wayAtTheHouse,
  type CrewTask,
  type HouseWorker,
} from "./work";
import { drawCrewFigure } from "./work-draw";

// Where each crew member is. They live in their cottages and walk to a house
// when the hub says they are working in its project, and home again when it
// stops saying so. Work in a project without a house takes them to a place
// on Main Street instead. Like the rest of the handover, this is a state stepped once
// a frame: a walk keeps its route and the time it set off, and where the
// walker is comes from those and the time alone. At a house they don't go in:
// every copy at work there takes a spot around it and works on it (work.ts).

export { CREW_PACE };

/** Where the hub says a crew member should be. */
export type CrewGoal =
  | { readonly kind: "home" }
  | { readonly kind: "at work"; readonly project: string }
  | { readonly kind: "stuck"; readonly project: string }
  /** Work that isn't coding: in a project without a house, done at a place on Main Street. */
  | { readonly kind: "life work"; readonly project: string; readonly place: MainStreetPlaceName };

export type CrewWalk = { readonly route: Route; readonly setOffAtMs: number };

/** One copy of a crew member at work in a house. */
export type CrewWorker = {
  /** Village time this copy started working, for how tired it looks. */
  readonly sinceMs: number;
  /** Its walk from the cottage to the house; null when it was there from the start. */
  readonly walk: CrewWalk | null;
  /** Village time it reached the house and set to work. */
  readonly readyAtMs: number;
};

export type CrewMember = {
  readonly name: string;
  readonly goal: CrewGoal;
  /** The walk to the goal; null once they were there from the start. Over once its time is up. */
  readonly walk: CrewWalk | null;
  /** Each copy at work in the house of an "at work" goal, longest at it first; the first walks `walk`. Empty for any other goal. */
  readonly workers: readonly CrewWorker[];
  /** Copies that stopped while the others work on, on their walk home. */
  readonly leaving: readonly CrewWalk[];
  /**
   * The house of an "at work" goal as the street placed it at the last news;
   * null for any other goal, or a project with no house on the street. A
   * house that leaves the street mid-work is still known here, so its copies
   * walk off from where they stood.
   */
  readonly workHouse: PlacedHouse | null;
};

/** Before the hub's first answer everyone is home. */
export function crewStartingAtHome(cottages: readonly Cottage[] = plazaLayout.cottages): CrewMember[] {
  return cottages.map((cottage) => ({ name: cottage.name, goal: { kind: "home" }, walk: null, workers: [], leaving: [], workHouse: null }));
}

/** A house resident who is this crew member: themselves or one of their copies, "hexx 2", "hexx 3". */
function isCopyOf(resident: string, name: string): boolean {
  return resident === name || (resident.startsWith(`${name} `) && /^\d+$/.test(resident.slice(name.length + 1)));
}

/** The residents a crew member's copies can be, up to the three a house shows. */
const copyNamesOf = (name: string) => [name, `${name} 2`, `${name} 3`];

/**
 * Where the hub says one crew member should be: at work in the first house
 * where they are working, else stuck outside the first where they are in but
 * not working (build-board's stuck run), else at their place on Main Street
 * while working in a project without a house, else home. Coding work in a
 * house always comes first.
 */
export function crewGoalOf(name: string, village: VillageState): CrewGoal {
  const inHouses = village.projects.flatMap((project) =>
    project.agents.filter((agent) => isCopyOf(agent.name, name)).map((agent) => ({ project: project.project, agent })),
  );
  const working = inHouses.find((found) => found.agent.isWorking);
  if (working) return { kind: "at work", project: working.project };
  const stuck = inHouses[0];
  if (stuck) return { kind: "stuck", project: stuck.project };
  for (const project of village.withoutHouse ?? []) {
    if (!project.agents.some((agent) => isCopyOf(agent.name, name) && agent.isWorking)) continue;
    const place = lifeWorkPlaceOf(name, project.project);
    if (place) return { kind: "life work", project: project.project, place: place.place };
  }
  return { kind: "home" };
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
  if (goal.kind === "life work") return mainStreetPlaceNamed(goal.place)?.doorstep ?? cottage.doorstep;
  const house = houseOf(goal.project, houses);
  if (!house) return cottage.doorstep;
  return goal.kind === "at work"
    ? house.doorstep
    : { x: house.doorstep.x - STUCK_STANDS_LEFT_OF_DOOR, y: house.doorstep.y + (PATH_WIDTH - 1) / 2 };
}

/** At work at a place with no door, so out front and facing it. */
function standsOutFront(goal: CrewGoal): boolean {
  return goal.kind === "life work" && !hasDoor(goal.place);
}

const walkEndsAt = (walk: CrewWalk) => walk.setOffAtMs + msToWalk(walk.route, CREW_PACE);

function walkIsOver(member: CrewMember, atMs: number): boolean {
  return member.walk === null || atMs >= walkEndsAt(member.walk);
}

const isOnTheWay = (walk: CrewWalk | null, atMs: number) => walk !== null && atMs < walkEndsAt(walk);

function isSameGoal(first: CrewGoal, second: CrewGoal): boolean {
  if (first.kind === "home" || second.kind === "home") return first.kind === second.kind;
  if (first.kind === "life work" || second.kind === "life work") {
    return first.kind === "life work" && second.kind === "life work" && first.project === second.project && first.place === second.place;
  }
  return first.kind === second.kind && first.project === second.project;
}

/** Where a crew member's walk has them at `atMs`, and which way they look. At work, that is the house's doorstep; their job at it is `crewFiguresAt`'s. */
export function crewPlaceAt(
  member: CrewMember,
  atMs: number,
  cottage: Cottage,
  houses: readonly PlacedHouse[],
): { at: Point; facing: Facing; walked: number | null } {
  if (walkIsOver(member, atMs)) {
    return { at: spotOf(member.goal, cottage, houses), facing: standsOutFront(member.goal) ? "up" : "down", walked: null };
  }
  const walk = member.walk as CrewWalk;
  const place = walkerAt(walk.route, atMs - walk.setOffAtMs, CREW_PACE);
  return { at: place.at, facing: place.facing, walked: place.walked };
}

const workerKeyOf = (name: string, copy: number) => `${name}#${copy}`;

/** Every copy of the crew at work in one house, as the job loop knows them. */
function houseWorkersOf(crew: readonly CrewMember[], project: string): HouseWorker[] {
  return crew.flatMap((member) =>
    member.goal.kind === "at work" && member.goal.project === project
      ? member.workers.map((worker, copy) => ({
          key: workerKeyOf(member.name, copy),
          sinceMs: worker.sinceMs,
          readyAtMs: worker.readyAtMs,
        }))
      : [],
  );
}

// Worked out once per crew, not once a frame: the crew only changes with news.
let workersKeptFor: readonly CrewMember[] | null = null;
const workersByProject = new Map<string, HouseWorker[]>();

function houseWorkersKept(crew: readonly CrewMember[], project: string): HouseWorker[] {
  if (workersKeptFor !== crew) {
    workersKeptFor = crew;
    workersByProject.clear();
  }
  let workers = workersByProject.get(project);
  if (!workers) {
    workers = houseWorkersOf(crew, project);
    workersByProject.set(project, workers);
  }
  return workers;
}

/** Where one copy at work is at `atMs`: on its walk there, at the doorstep until its first job, or at its job. */
function workerPlaceAt(
  crew: readonly CrewMember[],
  member: CrewMember,
  copy: number,
  house: PlacedHouse,
  atMs: number,
): { at: Point; facing: Facing; walked: number | null; task: CrewTask | null; msIntoTask: number } {
  const worker = member.workers[copy];
  const walk = copy === 0 ? member.walk : worker.walk;
  if (walk !== null && isOnTheWay(walk, atMs)) {
    const place = walkerAt(walk.route, atMs - walk.setOffAtMs, CREW_PACE);
    return { ...place, task: null, msIntoTask: 0 };
  }
  const workers = houseWorkersKept(crew, house.project ?? "");
  const index = workers.findIndex((given) => given.key === workerKeyOf(member.name, copy));
  const spell = index < 0 ? null : spellsAt(house, workers, atMs)[index];
  if (spell === null) return { at: house.doorstep, facing: "down", walked: null, task: null, msIntoTask: 0 };
  const place = placeInSpell(spell, atMs);
  const msIntoTask = atMs - spell.startMs - spell.moveMs;
  if (place.walked !== null) return { ...place, task: null, msIntoTask: 0 };
  if (spell.task === "carrying") return { ...carryingPlace(place.at, place.facing, msIntoTask), task: spell.task, msIntoTask };
  return { ...place, task: spell.task, msIntoTask };
}

const CARRY_SPAN = 28;
const CARRY_PAUSE_MS = 500;

/** Carrying a board to and fro along the front of the yard, a pause at each end to put it down and pick it up. */
function carryingPlace(spot: Point, facing: Facing, msIntoTask: number): { at: Point; facing: Facing; walked: number | null } {
  const outward = facing === "left" ? -1 : 1;
  const legMs = (CARRY_SPAN / CREW_PACE) * 1000;
  const roundMs = 2 * (legMs + CARRY_PAUSE_MS);
  const msIntoRound = msIntoTask % roundMs;
  const goingBack = msIntoRound >= legMs + CARRY_PAUSE_MS;
  const msIntoLeg = goingBack ? msIntoRound - legMs - CARRY_PAUSE_MS : msIntoRound;
  const moving = msIntoLeg < legMs;
  const across = Math.min(CARRY_SPAN, (msIntoLeg / 1000) * CREW_PACE);
  const fromSpot = goingBack ? CARRY_SPAN - across : across;
  const walkedSoFar = Math.floor(msIntoTask / roundMs) * 2 * CARRY_SPAN + (goingBack ? CARRY_SPAN : 0) + across;
  return {
    at: { x: spot.x + outward * fromSpot, y: spot.y },
    facing: goingBack === (outward === 1) ? "left" : "right",
    walked: moving ? walkedSoFar : null,
  };
}

/** Where a copy at work in `house` is now, to walk home from. */
function workSpotNow(
  crew: readonly CrewMember[],
  member: CrewMember,
  copy: number,
  house: PlacedHouse | null,
  houses: readonly PlacedHouse[],
  atMs: number,
  cottage: Cottage,
): Point {
  if (!house) return crewPlaceAt(member, atMs, cottage, houses).at;
  return workerPlaceAt(crew, member, copy, house, atMs).at;
}

/** A walk from wherever a copy is at a house to `to`: off the roof and out of the yard first. */
function walkAwayFrom(from: Point, house: PlacedHouse | null, to: Point, atMs: number): CrewWalk {
  const route = house ? routeThen(wayAtTheHouse(from, house.doorstep, house), routeBetween(house.doorstep, to)) : routeBetween(from, to);
  return { route, setOffAtMs: atMs };
}

// Copies of one crew member who set off together walk in a line, this far apart.
const COPY_FOLLOWS_MS = 700;

// The page's clock and the hub's never line up exactly (fetch latency), so a
// copy's start comes out a little different at each news. Within this it is
// the same start, and the job loop, which keys on it, carries on.
const SINCE_JITTER_MS = 5000;

/** Since when each working copy of a crew member in a project has been at it, in village time, longest first. */
function workingSincesOf(name: string, project: string, village: VillageState, atMs: number): number[] {
  const villageNowMs = Date.parse(village.asOf);
  const agents = village.projects.find((found) => found.project === project)?.agents ?? [];
  return agents
    .filter((agent) => agent.isWorking && isCopyOf(agent.name, name))
    .map((agent) => Date.parse(agent.homeSince) - villageNowMs + atMs)
    .sort((first, second) => first - second);
}

/** The copies at work after news: those already there keep going, new ones walk over from the cottage, and the rest go home. */
function workersAfterNews(
  member: CrewMember,
  sinces: readonly number[],
  walk: CrewWalk | null,
  atMs: number,
  isFirstNews: boolean,
  from: Point,
  to: Point,
): CrewWorker[] {
  return sinces.map((given, copy) => {
    const kept = member.workers[copy];
    // A time the hub can't read counts from when the copy first showed up.
    const sinceMs = Number.isFinite(given) ? given : kept?.sinceMs ?? atMs;
    if (kept) return Math.abs(kept.sinceMs - sinceMs) < SINCE_JITTER_MS ? kept : { ...kept, sinceMs };
    if (copy === 0) return { sinceMs, walk, readyAtMs: walk === null ? atMs : walkEndsAt(walk) };
    if (isFirstNews) return { sinceMs, walk: null, readyAtMs: atMs };
    const own = { route: routeBetween(from, to), setOffAtMs: atMs + copy * COPY_FOLLOWS_MS };
    return { sinceMs, walk: own, readyAtMs: walkEndsAt(own) };
  });
}

const sameWorkers = (first: readonly CrewWorker[], second: readonly CrewWorker[]) =>
  first.length === second.length && first.every((worker, index) => worker === second[index]);

/**
 * The crew after news from the hub at `atMs`. On the first news everyone is
 * simply where it says: nobody was watching them walk there. After that, a
 * changed goal sets them walking from wherever they are. Each copy at work
 * in a house is its own figure: one more working sends one more over, one
 * fewer sends one home.
 */
export function crewAfterNews(
  crew: readonly CrewMember[],
  village: VillageState,
  atMs: number,
  isFirstNews: boolean,
  houses: readonly PlacedHouse[],
  cottages: readonly Cottage[] = plazaLayout.cottages,
): CrewMember[] {
  const after = crew.map((member, index) => {
    const cottage = cottages[index];
    const goal = crewGoalOf(member.name, village);
    const sinces = goal.kind === "at work" ? workingSincesOf(member.name, goal.project, village, atMs) : [];
    const oldHouse = member.goal.kind === "at work" ? houseOf(member.goal.project, houses) ?? member.workHouse : null;
    const workHouse = goal.kind === "at work" ? houseOf(goal.project, houses) : null;
    const goingHome = (copy: number) =>
      walkAwayFrom(workSpotNow(crew, member, copy, oldHouse, houses, atMs, cottage), oldHouse, cottage.doorstep, atMs);
    const leaving = member.leaving.filter((walk) => isOnTheWay(walk, atMs));

    if (isSameGoal(goal, member.goal)) {
      const to = spotOf(goal, cottage, houses);
      const workers = workersAfterNews(member, sinces, member.walk, atMs, isFirstNews, cottage.doorstep, to);
      const stopped = isFirstNews ? [] : member.workers.slice(workers.length).map((_, extra) => goingHome(workers.length + extra));
      const unchanged =
        sameWorkers(workers, member.workers) && stopped.length === 0 && leaving.length === member.leaving.length && workHouse === member.workHouse;
      if (unchanged) return member;
      return { ...member, workers, leaving: [...leaving, ...stopped], workHouse };
    }

    const sentHome = isFirstNews ? [] : member.workers.slice(1).map((_, extra) => goingHome(extra + 1));
    const fresh: CrewMember = { ...member, goal, workers: [], leaving: [...leaving, ...sentHome], workHouse };
    const to = spotOf(goal, cottage, houses);
    const walk = isFirstNews
      ? null
      : oldHouse
        ? walkAwayFrom(workSpotNow(crew, member, 0, oldHouse, houses, atMs, cottage), oldHouse, to, atMs)
        : { route: routeBetween(crewPlaceAt(member, atMs, cottage, houses).at, to), setOffAtMs: atMs };
    return { ...fresh, walk, workers: workersAfterNews(fresh, sinces, walk, atMs, isFirstNews, cottage.doorstep, to) };
  });
  // After the walks home: they read where the copies stood from the job loops.
  forgetWorkOffTheStreet(houses);
  return after;
}

/**
 * Out of the house they work in: from the moment they leave home, all the
 * while they work on it from outside, or waiting outside it. Every copy's
 * resident counts, so none of them shows at a station inside.
 */
export function crewAwayFrom(crew: readonly CrewMember[], project: string, atMs: number): string[] {
  return crew.flatMap((member) => {
    if (member.goal.kind === "home" || member.goal.project !== project) return [];
    if (member.goal.kind === "at work") return copyNamesOf(member.name);
    return member.goal.kind === "stuck" || !walkIsOver(member, atMs) ? [member.name] : [];
  });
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
      // The sign shows only the name; whoever can't see it hears the role too.
      const name = `${cottages[index].sign} the ${cottages[index].role.toLowerCase()}`;
      const walking = !walkIsOver(member, atMs);
      if (member.goal.kind === "home") return walking ? [`${name} is walking home.`] : [];
      if (member.goal.kind === "life work") {
        return [walking ? `${name} is walking to the ${member.goal.place}.` : `${name} is at work ${placeWords(member.goal.place)}.`];
      }
      const house = houseNameOf(member.goal.project, houses);
      if (walking) return [`${name} is walking to ${house}.`];
      if (member.goal.kind === "stuck") return [`${name} is waiting outside ${house}.`];
      const copies = member.workers.length;
      return [copies > 1 ? `${copies} ${name} are at work on ${house}.` : `${name} is at work in ${house}.`];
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
  /** The job they are at, once at its station; null otherwise. */
  readonly task: CrewTask | null;
  readonly msIntoTask: number;
  /** Drawn as though standing on this row: in front of the house they climb. */
  readonly depthY: number;
  /** The ladder up the house they are on the roof of, or climbing; null on the ground. */
  readonly ladder: { readonly x: number; readonly top: number; readonly bottom: number } | null;
};

/** Each copy's body plates, so three of one crew member read as three. The first is plain metal. */
const copyShirts: readonly (ColourName | undefined)[] = [undefined, "cloud", "peach"];

function walkingFigure(name: string, walk: CrewWalk, atMs: number, look: AgentLook): CrewFigure {
  const place = walkerAt(walk.route, atMs - walk.setOffAtMs, CREW_PACE);
  return {
    name,
    at: place.at,
    facing: place.facing,
    stride: stridePartAt(place.walked, AGENT_STRIDE_PART_PIXELS),
    look,
    task: null,
    msIntoTask: 0,
    depthY: Math.round(place.at.y),
    ladder: null,
  };
}

function workerFigures(crew: readonly CrewMember[], member: CrewMember, cottage: Cottage, house: PlacedHouse, atMs: number): CrewFigure[] {
  return member.workers.flatMap((worker, copy) => {
    const walk = copy === 0 ? member.walk : worker.walk;
    if (walk !== null && atMs < walk.setOffAtMs) return [];
    const place = workerPlaceAt(crew, member, copy, house, atMs);
    const isUp = place.at.y < house.doorstep.y - 1;
    const atTheHouse = walk === null || !isOnTheWay(walk, atMs);
    return [
      {
        name: copy === 0 ? member.name : `${member.name} ${copy + 1}`,
        at: place.at,
        facing: place.facing,
        stride: place.walked === null ? null : stridePartAt(place.walked, AGENT_STRIDE_PART_PIXELS),
        look: {
          stripe: cottage.colour,
          bulb: cottage.colour,
          isWornOut: false,
          tiredness: tirednessAfter(atMs - worker.sinceMs),
          shirt: copyShirts[copy],
        },
        task: place.task,
        msIntoTask: place.msIntoTask,
        depthY: atTheHouse ? Math.max(Math.round(place.at.y), house.footY + 1) : Math.round(place.at.y),
        ladder: isUp ? roofLadderOf(house) : null,
      },
    ];
  });
}

/** Everyone of the crew who can be seen: walking, at work on a house, waiting outside one, or at the notice board. Nobody at home shows. */
export function crewFiguresAt(
  crew: readonly CrewMember[],
  atMs: number,
  houses: readonly PlacedHouse[],
  cottages: readonly Cottage[] = plazaLayout.cottages,
): CrewFigure[] {
  return crew.flatMap((member, index) => {
    const cottage = cottages[index];
    const plain: AgentLook = { stripe: cottage.colour, bulb: cottage.colour, isWornOut: false };
    const leaving = member.leaving
      .filter((walk) => atMs >= walk.setOffAtMs && isOnTheWay(walk, atMs))
      .map((walk) => walkingFigure(member.name, walk, atMs, plain));
    const house = member.goal.kind === "at work" ? houseOf(member.goal.project, houses) : null;
    if (house && member.workers.length > 0) return [...workerFigures(crew, member, cottage, house, atMs), ...leaving];

    const place = crewPlaceAt(member, atMs, cottage, houses);
    const isStuck = member.goal.kind === "stuck";
    if (place.walked === null && !isStuck && !standsOutFront(member.goal)) return leaving;
    return [
      {
        name: member.name,
        at: place.at,
        facing: place.facing,
        stride: place.walked === null ? null : stridePartAt(place.walked, AGENT_STRIDE_PART_PIXELS),
        look: { ...plain, isWornOut: isStuck },
        task: null,
        msIntoTask: 0,
        depthY: Math.round(place.at.y),
        ladder: null,
      },
      ...leaving,
    ];
  });
}

/** True while any crew member or copy is on a walk or at work on a house on the street: either way the picture moves. */
export function crewIsWalking(crew: readonly CrewMember[], atMs: number): boolean {
  return crew.some(
    (member) =>
      (member.workers.length > 0 && member.workHouse !== null) ||
      !walkIsOver(member, atMs) ||
      member.workers.some((worker) => isOnTheWay(worker.walk, atMs)) ||
      member.leaving.some((walk) => isOnTheWay(walk, atMs)),
  );
}

/** Who is home right now: their cottage's lamps are on. */
export function crewAtHome(crew: readonly CrewMember[], atMs: number): string[] {
  return crew.filter((member) => member.goal.kind === "home" && walkIsOver(member, atMs)).map((member) => member.name);
}

/** Who is out on a job, or on the way to one: anyone whose goal isn't home. */
export function crewAtWork(crew: readonly CrewMember[]): string[] {
  return crew.filter((member) => member.goal.kind !== "home").map((member) => member.name);
}

/**
 * The lamps on in the cottages of whoever is home, the lantern by the door of
 * whoever is out at work, and every crew member out in the plaza.
 */
export function crewDrawables(
  atHome: readonly string[],
  figures: readonly CrewFigure[],
  atWork: readonly string[] = [],
  cottages: readonly Cottage[] = plazaLayout.cottages,
): Drawable[] {
  return [
    // Same foot as the cottage, and later in the list: drawn straight after it.
    ...cottages
      .filter((cottage) => atHome.includes(cottage.name))
      .map((cottage) => ({ footY: cottage.foot.y, draw: (surface: Surface) => drawCottageLitWindows(surface, cottage) })),
    ...cottages
      .filter((cottage) => atWork.includes(cottage.name))
      .map((cottage) => ({ footY: cottage.foot.y, draw: (surface: Surface) => drawCottageOutLantern(surface, cottage) })),
    ...figures.map((figure) => ({ footY: figure.depthY, draw: (surface: Surface) => drawCrewFigure(surface, figure) })),
  ];
}
