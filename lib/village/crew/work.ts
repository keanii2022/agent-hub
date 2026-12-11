import type { Tiredness } from "../characters/agent";
import type { PlacedHouse } from "../houses/place";
import type { Point } from "../plaza/layout";
import { msToWalk, placeAlong, type Facing, type Route } from "../routes";

// What a crew member does at the house they work on. Each copy at work takes
// a spot around the house and goes from job to job, a few seconds each, with
// breaks that come more often the longer the run goes. Like their walks, the
// whole loop comes from who is there, since when, and the time alone: the
// same moment always finds the same worker on the same job.

/** Village pixels a second, walking to work and between jobs: brisk. */
export const CREW_PACE = 33;

export const CREW_TASKS = [
  "hammering",
  "painting",
  "sawing",
  "carrying",
  "reading the blueprint",
  "welding",
  "sweeping",
  "measuring",
  "coffee break",
  "smoke break",
  "yawning",
  "wiping sweat",
  "stretching",
  "checking the phone",
] as const;
export type CrewTask = (typeof CREW_TASKS)[number];

/** The breaks that come more often the longer a worker has been at it. */
export const CREW_BREAKS: readonly CrewTask[] = ["coffee break", "smoke break", "checking the phone", "yawning"];

export const CREW_STATIONS = [
  "roof",
  "left wall",
  "right wall",
  "front yard",
  "beside the door",
  "far left",
  "far right",
] as const;
export type CrewStation = (typeof CREW_STATIONS)[number];

/** Where each job is done. A job left out is done wherever the worker already stands. */
const stationsOf: Partial<Record<CrewTask, readonly CrewStation[]>> = {
  hammering: ["roof"],
  painting: ["left wall", "right wall"],
  sawing: ["front yard", "far left", "far right"],
  carrying: ["front yard", "far left", "far right"],
  "reading the blueprint": ["beside the door", "front yard", "far left", "far right"],
  welding: ["right wall", "left wall"],
  sweeping: ["beside the door", "front yard", "far right", "far left"],
  measuring: ["left wall", "right wall", "roof"],
};

/** Where a worker who has just walked up goes for a job done where they stand. */
const GROUND_STATIONS: readonly CrewStation[] = ["front yard", "beside the door", "far left", "far right"];

const TASK_SHORTEST_MS = 6000;
const TASK_LONGEST_MS = 15000;

const MINUTE_MS = 60_000;

/** How worn a worker looks after so long at it: tired after 10 minutes, wrecked after 30. */
export function tirednessAfter(workedMs: number): Tiredness {
  if (workedMs < 10 * MINUTE_MS) return "fresh";
  if (workedMs < 20 * MINUTE_MS) return "droopy";
  if (workedMs < 30 * MINUTE_MS) return "bags";
  return "slumped";
}

const breakWeightOf: Record<Tiredness, number> = { fresh: 0.3, droopy: 1, bags: 1.4, slumped: 2.5 };
const WORK_WEIGHT = 1;
/** Wiping sweat and stretching: neither work nor a break. */
const BODY_WEIGHT = 0.6;

function weightOf(task: CrewTask, tiredness: Tiredness): number {
  if (CREW_BREAKS.includes(task)) return breakWeightOf[tiredness];
  return stationsOf[task] ? WORK_WEIGHT : BODY_WEIGHT;
}

export type TaskPick = { readonly task: CrewTask; readonly station: CrewStation };

export type TaskChoice = {
  /** The job the worker just finished; null on their first. */
  readonly previous: CrewTask | null;
  /** Where they stand now; null until their first job. */
  readonly station: CrewStation | null;
  /** The jobs their housemates are on right now. */
  readonly busyTasks: readonly CrewTask[];
  /** Where their housemates stand or are headed right now. */
  readonly busyStations: readonly CrewStation[];
  readonly workedMs: number;
  /** A number from 0 up to 1. */
  readonly random: number;
};

function stationFor(task: CrewTask, choice: TaskChoice): CrewStation | null {
  const free = (station: CrewStation) => !choice.busyStations.includes(station);
  const places = stationsOf[task];
  if (!places) return choice.station ?? GROUND_STATIONS.find(free) ?? null;
  if (choice.station !== null && places.includes(choice.station)) return choice.station;
  return places.find(free) ?? null;
}

/**
 * The next job for one worker: never the one they just did, never one a
 * housemate is on, and only where nobody else stands. Breaks weigh more the
 * longer they have worked.
 */
export function pickTask(choice: TaskChoice): TaskPick {
  const tiredness = tirednessAfter(choice.workedMs);
  let total = 0;
  for (const task of CREW_TASKS) {
    if (isOpen(task, choice)) total += weightOf(task, tiredness);
  }
  let left = choice.random * total;
  for (const task of CREW_TASKS) {
    if (!isOpen(task, choice)) continue;
    left -= weightOf(task, tiredness);
    if (left < 0) return { task, station: stationFor(task, choice)! };
  }
  return crowdedPick(choice);
}

/** Jobs done wherever the worker stands, so any spot will do for them. */
const STAND_ANYWHERE_TASKS = CREW_TASKS.filter((task) => !stationsOf[task]);

/**
 * A crowd at one house can leave nothing open. Then a job done where they
 * stand, never the last one: one nobody is on if there is one, at a spot
 * nobody holds (their own first) if there is one, else the least crowded.
 */
function crowdedPick(choice: TaskChoice): TaskPick {
  const allowed = STAND_ANYWHERE_TASKS.filter((task) => task !== choice.previous);
  const free = allowed.filter((task) => !choice.busyTasks.includes(task));
  const from = free.length > 0 ? free : allowed;
  const task = from[Math.min(from.length - 1, Math.floor(choice.random * from.length))];
  const freeStation = CREW_STATIONS.find((station) => !choice.busyStations.includes(station));
  const own = choice.station;
  return { task, station: own !== null && !choice.busyStations.includes(own) ? own : freeStation ?? leastCrowded(choice.busyStations) };
}

function leastCrowded(busyStations: readonly CrewStation[]): CrewStation {
  const crowdOf = (station: CrewStation) => busyStations.filter((busy) => busy === station).length;
  return CREW_STATIONS.reduce((best, station) => (crowdOf(station) < crowdOf(best) ? station : best));
}

function isOpen(task: CrewTask, choice: TaskChoice): boolean {
  return task !== choice.previous && !choice.busyTasks.includes(task) && stationFor(task, choice) !== null;
}

/** One job of one worker, from when they set off for its station until it is done. */
export type WorkSpell = {
  readonly task: CrewTask;
  readonly station: CrewStation;
  readonly startMs: number;
  readonly endMs: number;
  /** From where the last job left them to this one's station; one point when they stay put. */
  readonly move: Route;
  readonly moveMs: number;
};

/** A copy of a crew member at work in a house. */
export type HouseWorker = {
  /** Who, unique in the house: the crew member's name and which copy. */
  readonly key: string;
  /** Village time they started working, for how tired they are. */
  readonly sinceMs: number;
  /** Village time they reached the house and set to their first job. */
  readonly readyAtMs: number;
};

type Track = { readonly worker: HouseWorker; spells: number; current: WorkSpell | null };
type HouseWork = { readonly house: PlacedHouse; readonly tracks: Track[] };

const ROOF_FEET_ROW = 20;
/** The ladder up to the roof leans on the wall this far in from its left end. */
const LADDER_IN_FROM_LEFT = 4;

/** Where a worker's feet are at a station, and which way they face the work. */
export function stationSpot(station: CrewStation, house: PlacedHouse): Point {
  const { body, doorstep } = house;
  switch (station) {
    case "roof":
      return { x: body.x + 13, y: body.y + ROOF_FEET_ROW };
    case "left wall":
      return { x: body.x - 5, y: doorstep.y };
    case "right wall":
      return { x: body.x + body.width + 4, y: doorstep.y };
    case "front yard":
      return { x: doorstep.x - 17, y: doorstep.y };
    case "beside the door":
      return { x: doorstep.x + 13, y: doorstep.y };
    case "far left":
      return { x: doorstep.x - 24, y: doorstep.y + 7 };
    case "far right":
      return { x: doorstep.x + 24, y: doorstep.y + 7 };
  }
}

export function stationFacing(station: CrewStation): Facing {
  return station === "right wall" || station === "beside the door" || station === "far right" ? "left" : "right";
}

/** The ladder up to the roof: its column and its top and bottom rows. */
export function roofLadderOf(house: PlacedHouse): { x: number; top: number; bottom: number } {
  return { x: house.body.x + LADDER_IN_FROM_LEFT, top: house.body.y + ROOF_FEET_ROW, bottom: house.doorstep.y };
}

function withoutRepeats(points: readonly Point[]): Point[] {
  const kept: Point[] = [];
  for (const point of points) {
    const last = kept[kept.length - 1];
    if (!last || last.x !== point.x || last.y !== point.y) kept.push(point);
  }
  return kept;
}

function routeOf(points: readonly Point[]): Route {
  const kept = withoutRepeats(points.map((point) => ({ x: Math.round(point.x), y: Math.round(point.y) })));
  const length = kept.slice(1).reduce((sum, point, index) => sum + Math.abs(point.x - kept[index].x) + Math.abs(point.y - kept[index].y), 0);
  return { points: kept, length };
}

/** Up off the ground means on the roof or its ladder. */
function isUpOffTheGround(point: Point, house: PlacedHouse): boolean {
  return point.y < house.doorstep.y - 1;
}

/**
 * A worker's way between two spots at a house: along the ground across then
 * along, and by the ladder to or from the roof.
 */
export function wayAtTheHouse(from: Point, to: Point, house: PlacedHouse): Route {
  const ladder = roofLadderOf(house);
  const points: Point[] = [from];
  let at = from;
  if (isUpOffTheGround(from, house)) {
    points.push({ x: ladder.x, y: from.y }, { x: ladder.x, y: ladder.bottom });
    at = { x: ladder.x, y: ladder.bottom };
  }
  if (isUpOffTheGround(to, house)) {
    points.push({ x: ladder.x, y: at.y }, { x: ladder.x, y: to.y }, to);
  } else {
    points.push({ x: to.x, y: at.y }, to);
  }
  return routeOf(points);
}

/** Two routes one after the other: the first must end where the second starts. */
export function routeThen(first: Route, second: Route): Route {
  return { points: [...first.points, ...second.points.slice(1)], length: first.length + second.length };
}

function hashOf(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Two numbers from 0 up to 1 for one job of one worker: what it is and how long it lasts. */
function randomsFor(key: string, spell: number): [number, number] {
  let state = hashOf(`${key}#${spell}`);
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  return [next(), next()];
}

function nextSpell(work: HouseWork, track: Track, atMs: number): WorkSpell {
  const busyTasks: CrewTask[] = [];
  const busyStations: CrewStation[] = [];
  for (const other of work.tracks) {
    if (other === track || other.current === null) continue;
    busyTasks.push(other.current.task);
    busyStations.push(other.current.station);
  }
  const previous = track.current;
  const [random, length] = randomsFor(track.worker.key, track.spells);
  const pick = pickTask({
    previous: previous?.task ?? null,
    station: previous?.station ?? null,
    busyTasks,
    busyStations,
    workedMs: atMs - track.worker.sinceMs,
    random,
  });
  const from = previous ? stationSpot(previous.station, work.house) : work.house.doorstep;
  const move = wayAtTheHouse(from, stationSpot(pick.station, work.house), work.house);
  const lastsMs = Math.round(TASK_SHORTEST_MS + length * (TASK_LONGEST_MS - TASK_SHORTEST_MS));
  return { ...pick, startMs: atMs, endMs: atMs + lastsMs, move, moveMs: msToWalk(move, CREW_PACE) };
}

function nextChangeOf(track: Track): number {
  return track.current === null ? track.worker.readyAtMs : track.current.endMs;
}

/** Moves every worker on to the job they are on at `atMs`, in time order, so each pick sees what the others are doing then. */
function advance(work: HouseWork, atMs: number): void {
  for (;;) {
    let soonest: Track | null = null;
    for (const track of work.tracks) {
      if (soonest === null || nextChangeOf(track) < nextChangeOf(soonest)) soonest = track;
    }
    if (soonest === null || nextChangeOf(soonest) > atMs) return;
    soonest.current = nextSpell(work, soonest, nextChangeOf(soonest));
    soonest.spells += 1;
  }
}

const workByHouse = new Map<string, { signature: string; work: HouseWork }>();

const workKeyOf = (house: PlacedHouse) => house.project ?? house.name;

let streetLastSeen: readonly PlacedHouse[] | null = null;

/** Lets go of the job loops of houses no longer on the street. */
export function forgetWorkOffTheStreet(houses: readonly PlacedHouse[]): void {
  if (houses === streetLastSeen) return;
  streetLastSeen = houses;
  const onTheStreet = new Set(houses.map(workKeyOf));
  for (const key of workByHouse.keys()) if (!onTheStreet.has(key)) workByHouse.delete(key);
}

function signatureOf(workers: readonly HouseWorker[]): string {
  return workers.map((worker) => `${worker.key}@${worker.sinceMs}@${worker.readyAtMs}`).join("|");
}

/**
 * The job each worker in a house is on at `atMs`, in the order given; null
 * for one who hasn't reached the house yet. Kept between frames and worked
 * forward; worked out again from the start when the workers change or the
 * time goes back.
 */
export function spellsAt(house: PlacedHouse, workers: readonly HouseWorker[], atMs: number): readonly (WorkSpell | null)[] {
  const project = workKeyOf(house);
  const signature = signatureOf(workers);
  let kept = workByHouse.get(project);
  const wentBack = kept?.work.tracks.some((track) => track.current !== null && track.current.startMs > atMs) ?? false;
  if (!kept || kept.signature !== signature || kept.work.house !== house || wentBack) {
    // A ready time that isn't a number would never come round and the loop would never end: such a worker starts now.
    const tracks = workers.map((worker) => ({
      worker: Number.isFinite(worker.readyAtMs) ? worker : { ...worker, readyAtMs: atMs },
      spells: 0,
      current: null,
    }));
    kept = { signature, work: { house, tracks } };
    workByHouse.set(project, kept);
  }
  advance(kept.work, atMs);
  return kept.work.tracks.map((track) => (track.current !== null && track.current.startMs <= atMs ? track.current : null));
}

/** Where a worker is on a job at `atMs`: walking to its station, or there at work. */
export function placeInSpell(spell: WorkSpell, atMs: number): { at: Point; facing: Facing; walked: number | null } {
  const msIn = atMs - spell.startMs;
  if (msIn < spell.moveMs) {
    const place = placeAlong(spell.move, (msIn / 1000) * CREW_PACE);
    return { at: place.at, facing: place.facing, walked: place.walked };
  }
  return { at: spell.move.points[spell.move.points.length - 1], facing: stationFacing(spell.station), walked: null };
}
