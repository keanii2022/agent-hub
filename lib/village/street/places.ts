import type { MainStreetEntry } from "../../../config/houses";
import { plazaLayout, type MainStreetPlace } from "../plaza/layout";
import type { CrewGoal } from "../crew/walks";
import type { VillageState } from "../state/village-state";

// Which place on Main Street a piece of work that isn't coding goes to, and
// what the post office's pager has to say. Plain data, read off the village.

export type MainStreetPlaceName = MainStreetEntry["place"];

/**
 * Where a crew member's work in a project without a house happens: the place
 * whose back room the project is, else the crew member's own place. Null when
 * Main Street has no place for it.
 */
export function lifeWorkPlaceOf(
  name: string,
  project: string,
  places: readonly MainStreetPlace[] = plazaLayout.mainStreet,
): MainStreetPlace | null {
  return places.find((place) => place.backRoom === project) ?? places.find((place) => place.crew.includes(name)) ?? null;
}

export function mainStreetPlaceNamed(
  name: MainStreetPlaceName,
  places: readonly MainStreetPlace[] = plazaLayout.mainStreet,
): MainStreetPlace | null {
  return places.find((place) => place.place === name) ?? null;
}

/** The notice board has no door: whoever works there stands out front, where they can be seen. */
export function hasDoor(place: MainStreetPlaceName): boolean {
  return place !== "notice board";
}

/** The place in a sentence: "in the post office", "at the notice board". */
export function placeWords(place: MainStreetPlaceName): string {
  return `${hasDoor(place) ? "in" : "at"} the ${place}`;
}

/** True while the post office's back room has anything waiting for the owner: its pager lights up. */
export function pagerHasNews(village: VillageState, places: readonly MainStreetPlace[] = plazaLayout.mainStreet): boolean {
  const backRoom = mainStreetPlaceNamed("post office", places)?.backRoom;
  const state = village.withoutHouse?.find((project) => project.project === backRoom);
  return state !== undefined && state.waiting.length + state.ready.length > 0;
}

/**
 * The places someone is using: wherever a crew member's work that isn't coding
 * has them, and the post office while its pager has news. The rest are scenery.
 */
export function placesInUse(goals: readonly CrewGoal[], pagerIsLit: boolean): MainStreetPlaceName[] {
  const inUse = new Set<MainStreetPlaceName>(pagerIsLit ? ["post office"] : []);
  for (const goal of goals) if (goal.kind === "life work") inUse.add(goal.place);
  return [...inUse];
}
