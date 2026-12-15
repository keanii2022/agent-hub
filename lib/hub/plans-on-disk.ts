import { closeSync, constants, fstatSync, openSync, readFileSync, readdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { homedir } from "node:os";
import type { WakeableHouseEntry } from "../../config/houses";
import { fullFolder } from "../feed/translators/house-folders";
import {
  THIS_HUB,
  boardRowFor,
  stepsOfPlan,
  whiteboardLinesOf,
  type BoardRow,
  type BuildBoard,
  type HouseWhiteboard,
  type PlanStep,
} from "../village/clipboard";

// The only place the hub opens a project's plan. It opens `<folder>/<project>/PLAN.md`,
// and for a house's whiteboard the PLAN.md at the top of the house's own
// folders, for reading and nothing else: no other file, no link, nothing named
// "private", and it never writes (H3). The MCP server's tick (mcp/plan-tools.ts)
// finds plans through here too; its one write lives there, not here.

export const PLAN_FILE = "PLAN.md";

/** A plan is a page or two of words. Anything far bigger is not one, and is left unread. */
const PLAN_BYTES_AT_MOST = 1_000_000;

export type PlanOnDisk = { found: "text"; text: string } | { found: "nothing" } | { found: "unreadable" };

function isNoSuchFile(problem: unknown): boolean {
  const code = (problem as { code?: unknown } | null)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

export function planAt(path: string): PlanOnDisk {
  let file: number;
  try {
    // O_NOFOLLOW: a PLAN.md that is a link is refused here, so a link can never lead the hub out of the folder.
    file = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch (problem) {
    return { found: isNoSuchFile(problem) ? "nothing" : "unreadable" };
  }
  try {
    const facts = fstatSync(file);
    if (!facts.isFile() || facts.size > PLAN_BYTES_AT_MOST) return { found: "unreadable" };
    return { found: "text", text: readFileSync(file, "utf8") };
  } catch {
    return { found: "unreadable" };
  } finally {
    closeSync(file);
  }
}

export type ProjectPlan = {
  project: string;
  plan: { path: string; text: string; steps: PlanStep[] } | "missing" | "unreadable";
};

const PLAN_PLACES = [PLAN_FILE, join("docs", PLAN_FILE)];

// Like build-board, a "Later" or "Parked" list is future ideas, not steps, so nothing counts or ticks it.
const LATER = /^## (?:Later|Parked)\b/m;

// A plan that kept growing after its Later list: a rule line, then steps again straight under it.
const STEPS_PICK_UP = /^---[ \t]*\r?\n(?:[ \t]*\r?\n)*(?=- \[[ xX]\] \*\*Step [^:*]+:|#{2,3} [A-Za-z]{0,2}[0-9]+[a-z0-9]*(?:\.[0-9]+)?\. )/m;

/** Where the Later list sits: from its heading to the end, or to the rule line that steps pick up after. Null when there is none. */
export function laterListOf(text: string): { start: number; end: number } | null {
  const later = LATER.exec(text);
  if (later === null) return null;
  const pickUp = STEPS_PICK_UP.exec(text.slice(later.index));
  return { start: later.index, end: pickUp === null ? text.length : later.index + pickUp.index };
}

export function stepsBeforeLater(text: string): PlanStep[] {
  const later = laterListOf(text);
  return stepsOfPlan(later === null ? text : text.slice(0, later.start) + text.slice(later.end));
}

/** A project's plan with its steps: its PLAN.md, then docs/PLAN.md, the first with steps in it. */
export function projectPlanOf(project: string, folder: string): ProjectPlan {
  let fallback: ProjectPlan["plan"] = "missing";
  for (const path of PLAN_PLACES.map((place) => join(folder, place))) {
    const found = planAt(path);
    if (found.found === "unreadable" && fallback === "missing") fallback = "unreadable";
    if (found.found !== "text") continue;
    const plan = { path, text: found.text, steps: stepsBeforeLater(found.text) };
    if (plan.steps.length > 0) return { project, plan };
    if (typeof fallback === "string") fallback = plan;
  }
  return { project, plan: fallback };
}

function rowFor(project: string, planPath: string): BoardRow {
  const plan = planAt(planPath);
  if (plan.found === "nothing") return { project, plan: "missing" };
  if (plan.found === "unreadable") return { project, plan: "unreadable" };
  return boardRowFor(project, plan.text);
}

function isNamedPrivate(name: string): boolean {
  return name.toLowerCase() === "private";
}

function inNameOrder(first: string, second: string): number {
  const [a, b] = [first.toLowerCase(), second.toLowerCase()];
  if (a !== b) return a < b ? -1 : 1;
  return first < second ? -1 : first > second ? 1 : 0;
}

export type PlansOnDisk = {
  /** The folder whose direct subfolders are projects, or null when the hub was told about none. */
  plansFolder: string | null;
  /** Where the hub itself runs: its own plan is here, and a folder not given in full is looked for from here. */
  hubFolder: string;
};

export type ProjectFolders = {
  from: BuildBoard["from"];
  cannotOpenFolder: boolean;
  /** Each project's own folder, in name order. */
  projects: { project: string; folder: string }[];
};

/** The project folders the board reads: the plans folder's direct subfolders, or just this hub's own. */
export function projectFoldersOf({ plansFolder, hubFolder }: PlansOnDisk): ProjectFolders {
  if (plansFolder === null) {
    return { from: "this hub only", cannotOpenFolder: false, projects: [{ project: THIS_HUB, folder: hubFolder }] };
  }

  const folder = resolve(hubFolder, plansFolder);
  const nothingRead: ProjectFolders = { from: "plans folder", cannotOpenFolder: true, projects: [] };
  if (isNamedPrivate(basename(folder))) return nothingRead;

  let projectNames: string[];
  try {
    projectNames = readdirSync(folder, { withFileTypes: true })
      // A link to a folder is not a folder here, so it is never followed.
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && !isNamedPrivate(entry.name))
      .map((entry) => entry.name)
      .sort(inNameOrder);
  } catch {
    return nothingRead;
  }

  return {
    from: "plans folder",
    cannotOpenFolder: false,
    projects: projectNames.map((project) => ({ project, folder: join(folder, project) })),
  };
}

/**
 * The build board, read fresh from the plans. One project's missing, odd or
 * unreadable plan never stops the others (H9): it gets its own row saying so.
 */
export function readBuildBoard(places: PlansOnDisk): BuildBoard {
  const { from, cannotOpenFolder, projects } = projectFoldersOf(places);
  return {
    from,
    cannotOpenFolder,
    projects: projects.map(({ project, folder }) => rowFor(project, join(folder, PLAN_FILE))),
  };
}

export type HousePlans = {
  plansFolder: string | null;
  hubFolder: string;
  houses: readonly WakeableHouseEntry[];
  /** What "~" in a house's folders stands for. */
  home?: string;
};

/**
 * Where a house's plan may be, first place first: its project in the plans
 * folder (where the build board finds it), the folder its run button wakes it
 * in, then each folder the house lists.
 */
export function planFoldersOf(house: Exclude<WakeableHouseEntry, { forSale: true }>, places: HousePlans): string[] {
  const home = places.home ?? homedir();
  const folders: string[] = [];
  if (places.plansFolder !== null) folders.push(join(resolve(places.hubFolder, places.plansFolder), house.project));
  if (house.wake) folders.push(fullFolder(house.wake.folder, home));
  for (const listed of house.folders ?? []) folders.push(fullFolder(listed, home));
  return folders.filter((folder) => !isNamedPrivate(basename(folder)));
}

/**
 * Each house's whiteboard, read fresh: the steps still to do in the first plan
 * found with steps in it, or no lines when there is none (H9: a missing or
 * unreadable plan is just "no plan yet", never a stop).
 */
export function readWhiteboards(places: HousePlans): HouseWhiteboard[] {
  return places.houses.flatMap((house): HouseWhiteboard[] => {
    if ("forSale" in house) return [];
    // Some projects keep their plan in docs/ (approval-desk does), so that spot is tried second.
    for (const planPath of planFoldersOf(house, places).flatMap((folder) => [join(folder, PLAN_FILE), join(folder, "docs", PLAN_FILE)])) {
      const plan = planAt(planPath);
      const lines = plan.found === "text" ? whiteboardLinesOf(plan.text) : null;
      if (lines !== null) return [{ project: house.project, lines }];
    }
    return [{ project: house.project, lines: null }];
  });
}

/** The plan a house's whiteboard reads, with the folder it sits in; null when the house has none with steps. */
export function housePlanOf(
  house: Exclude<WakeableHouseEntry, { forSale: true }>,
  places: HousePlans,
): { folder: string; path: string; text: string; steps: PlanStep[] } | null {
  for (const folder of planFoldersOf(house, places)) {
    for (const path of [join(folder, PLAN_FILE), join(folder, "docs", PLAN_FILE)]) {
      const plan = planAt(path);
      if (plan.found !== "text") continue;
      const steps = stepsBeforeLater(plan.text);
      if (steps.length > 0) return { folder, path, text: plan.text, steps };
    }
  }
  return null;
}
