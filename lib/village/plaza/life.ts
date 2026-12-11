import { plazaLayout, type Point } from "./layout";

// The small life that only shows while the village is moving: petals falling
// off the blossom tree, and now and then a bird crossing the sunset. Worked out
// from the clock alone, into a point the caller keeps, so a frame makes no
// new objects.

export type MovingPoint = { x: number; y: number };

export const PETALS = 4;
const PETAL_LIFE_MS = 5200;
/** How far a petal falls, from the crown to the grass. */
const PETAL_FALL_ROWS = 20;
const PETAL_DRIFT_COLUMNS = 9;
/** Where each petal lets go, across the crown from the trunk. */
const petalStarts = [-7, -2, 3, 8] as const;

const blossom: Point | null = plazaLayout.trees.find((tree) => tree.kind === "blossom")?.at ?? null;
const CROWN_ROWS_ABOVE_FOOT = 17;

/**
 * Puts petal `index` (0 up to `PETALS`) where it is at `timeMs`. False while
 * it is between falls, or when the plaza has no blossom tree.
 */
export function petalAt(index: number, timeMs: number, into: MovingPoint): boolean {
  if (blossom === null) return false;
  const time = Math.max(0, timeMs);
  const age = (time + (index * PETAL_LIFE_MS) / PETALS + index * 311) % PETAL_LIFE_MS;
  const part = age / PETAL_LIFE_MS;
  // A petal rests on the branch for a while before it lets go.
  const fall = (part - 0.3) / 0.7;
  if (fall < 0) return false;
  into.x = Math.round(blossom.x + petalStarts[index % petalStarts.length] + fall * PETAL_DRIFT_COLUMNS + Math.sin(fall * 7 + index) * 1.5);
  into.y = Math.round(blossom.y - CROWN_ROWS_ABOVE_FOOT + fall * PETAL_FALL_ROWS);
  return true;
}

export const BIRD_EVERY_MS = 21000;
export const BIRD_FLIGHT_MS = 7000;
const WING_BEAT_MS = 180;
/** The bird flies the sunset band, behind the signs and the houses. */
const BIRD_HEIGHTS = [27, 22, 31] as const;
const BIRD_DIP_ROWS = 2;

export type Bird = MovingPoint & { wingsUp: boolean };

/** Puts the bird where it is at `timeMs`. False while the sky is empty, which is most of the time. */
export function birdAt(timeMs: number, into: Bird): boolean {
  const time = Math.max(0, timeMs);
  const flight = Math.floor(time / BIRD_EVERY_MS);
  // The first one waits a while, so a fresh page opens on a still sky.
  const sinceTakeOff = (time % BIRD_EVERY_MS) - (BIRD_EVERY_MS - BIRD_FLIGHT_MS);
  if (sinceTakeOff < 0) return false;
  const part = sinceTakeOff / BIRD_FLIGHT_MS;
  const goesRight = flight % 2 === 0;
  const across = -4 + part * (plazaLayout.width + 8);
  into.x = Math.round(goesRight ? across : plazaLayout.width - 1 - across);
  into.y = BIRD_HEIGHTS[flight % BIRD_HEIGHTS.length] + Math.round(Math.sin(part * Math.PI * 3) * BIRD_DIP_ROWS);
  into.wingsUp = Math.floor(sinceTakeOff / WING_BEAT_MS) % 2 === 0;
  return true;
}
