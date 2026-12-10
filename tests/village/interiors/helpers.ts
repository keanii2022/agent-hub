import { houses } from "../../../config/houses";
import { createSurface, type Surface } from "../../../lib/village/engine";
import { placeHouses, villageHouses } from "../../../lib/village/houses";
import {
  AGENTS_SHARING_BUNKS_FROM,
  drawInside,
  type InsideAgent,
  type InsideInput,
  type InsideState,
} from "../../../lib/village/interiors";
import { projectsOf, villageStateAt, type ProjectState, type VillageState } from "../../../lib/village/state";
import { feedLine, momentAt } from "../../feed/lines";
import { SCREENSHOT_MS } from "../houses/helpers";

export const teamHouse = villageHouses.find((house) => house.project === "boxcutter")!;
export const houseForSale = villageHouses.find((house) => house.isForSale)!;
/** A house kept for a project still to come. The street has none now, so it is built here for the words about one. */
export const comingSoonHouse = placeHouses([{ forSale: true, comingSoon: true, lot: "left of the lower street" }])[0];

export const FROZEN_MOMENT = momentAt("08:00");

/** Invented lines: three agents in boxcutter, two working and one asking. */
export const frozenVillage: VillageState = villageStateAt({
  projects: projectsOf(houses),
  lines: [
    feedLine({ at: "01:00", project: "boxcutter", agent: "builder", step: "fix", what: "Fixed the date on the poster" }),
    feedLine({ at: "02:00", project: "boxcutter", agent: "checker", step: "ask", what: "OK to send it?", status: "needs_human" }),
    feedLine({ at: "03:00", project: "boxcutter", agent: "planner", step: "plan", what: "Writing a to-do list", request: "TASK-2" }),
  ],
  now: FROZEN_MOMENT,
});

export function withProject(project: string, change: Partial<ProjectState>): VillageState {
  return {
    ...frozenVillage,
    projects: frozenVillage.projects.map((state) => (state.project === project ? { ...state, ...change } : state)),
  };
}

/** Invented things an agent might say. Only ever used in tests. */
export const inventedJobs = [
  "Sorting letters",
  "Reading the long letter about the missing garden gnome, twice, to be sure of every word in it",
  "Is the price right? The list says 12.",
  "Writing a kind reply",
  "Carrying replies to the post box",
  "Counting stamps",
  "Drawing tomorrow's round on the big map",
  "Sweeping up",
  "Checking every door twice before the lamps go out",
  "Copying out the price list",
];

/** `count` invented agents. Every third one is between jobs. */
export function inventedAgents(count: number): InsideAgent[] {
  return Array.from({ length: count }, (_, index) => ({
    name: `agent-${index + 1}`,
    step: `step${index + 1}`,
    what: inventedJobs[index % inventedJobs.length],
    isWorking: index % 3 !== 2,
    isAway: false,
  }));
}

export function insideWith(agents: readonly InsideAgent[], change: Partial<InsideState> = {}): InsideState {
  return {
    kind: agents.length === 0 ? "nobody home" : "agents home",
    houseName: "test house",
    project: "test house",
    build: "brick office",
    sign: "blue arrow",
    agents,
    isWornOut: agents.length >= AGENTS_SHARING_BUNKS_FROM,
    sentence: "",
    ...change,
  };
}

export function pictureOfInside(inside: InsideState, timeMs: number = SCREENSHOT_MS, input?: InsideInput): Surface {
  const surface = createSurface();
  drawInside(surface, inside, timeMs, input);
  return surface;
}
