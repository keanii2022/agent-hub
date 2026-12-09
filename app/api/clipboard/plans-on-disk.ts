import { closeSync, constants, fstatSync, openSync, readFileSync, readdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { homedir } from "node:os";
import type { WakeableHouseEntry } from "../../../config/houses";
import { fullFolder } from "../../../lib/feed/translators/house-folders";
import {
  THIS_HUB,
  boardRowFor,
  whiteboardLinesOf,
  type BoardRow,
  type BuildBoard,
  type HouseWhiteboard,
} from "../../../lib/village/clipboard";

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
function planFoldersOf(house: Exclude<WakeableHouseEntry, { forSale: true }>, places: HousePlans): string[] {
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
