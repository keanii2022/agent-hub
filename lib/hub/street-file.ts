import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { houseLooks, plainHouseLooks, startingStreet, type LookedHouseEntry } from "../../config/houses";
import { hubDatabasePath } from "./running";
import { HUB_PLANS_FOLDER_VARIABLE, THIS_HUB } from "../village/clipboard";
import { placeHouses } from "../village/houses/place";
import { STREET_HOLDS, streetHoldsFor, streetOf, type StreetHouse } from "../village/houses/street";

// The owner's pick of houses, kept in the hub's own state file next to its
// record, so it survives a restart. Moving a house in or out only changes this
// file: a project's folder and repo are never opened, moved or deleted, and its
// record lines and chats stay where they are for when it moves back in.

/** The folders whose subfolders the "+" offers, joined like PATH. Set it empty to offer none. */
export const HUB_PROJECTS_FOLDERS_VARIABLE = "HUB_PROJECTS_FOLDERS";

const STREET_FILE_NAME = "street.json";

/** The phone's alert taps open the classroom on this name, so no project may take it as a house. */
export const CLASSROOM_HOUSE = "classroom";

type Environment = Record<string, string | undefined>;

/** The state file of the hub whose record is at `databasePath`. */
export function streetFileOf(databasePath: string): string {
  return join(dirname(databasePath), STREET_FILE_NAME);
}

/**
 * Where the projects are: the setting, else the plans folder, else the
 * Projects folder in the home folder. Never a path written into the repo.
 */
export function projectsFoldersFrom(environment: Environment = process.env, home: string = homedir()): string[] {
  const chosen = environment[HUB_PROJECTS_FOLDERS_VARIABLE];
  if (chosen !== undefined) {
    return chosen
      .split(delimiter)
      .map((folder) => folder.trim())
      .filter((folder) => folder !== "")
      .map((folder) => resolve(folder));
  }
  const plans = environment[HUB_PLANS_FOLDER_VARIABLE]?.trim();
  return [plans ? resolve(plans) : join(home, "Projects")];
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function visibleEntries(folder: string): string[] | null {
  try {
    return readdirSync(folder).filter((name) => !name.startsWith("."));
  } catch {
    return null;
  }
}

/** A folder that only holds other folders, such as one grouping several projects. */
function isGroupFolder(folder: string): boolean {
  const entries = visibleEntries(folder);
  return entries !== null && entries.length > 0 && entries.every((name) => isFolder(join(folder, name)));
}

const PROJECT_MARKERS = [".git", "PLAN.md", "CLAUDE.md", "package.json"];

function looksLikeProject(folder: string): boolean {
  return PROJECT_MARKERS.some((marker) => existsSync(join(folder, marker)));
}

function isOffered(name: string, folder: string): boolean {
  return name !== THIS_HUB && !name.startsWith(".") && !/scratch/i.test(name) && isFolder(folder) && !isGroupFolder(folder) && looksLikeProject(folder);
}

/** Every project folder under `projectsFolders`, by name, the first of a name winning, in name order. */
export function projectFoldersUnder(projectsFolders: readonly string[]): StreetHouse[] {
  const found = new Map<string, string>();
  for (const projectsFolder of projectsFolders) {
    for (const name of visibleEntries(projectsFolder) ?? []) {
      const folder = join(projectsFolder, name);
      if (!found.has(name) && isOffered(name, folder)) found.set(name, folder);
    }
  }
  return [...found]
    .map(([project, folder]) => ({ project, folder }))
    .sort((first, second) => first.project.toLowerCase().localeCompare(second.project.toLowerCase()));
}

function startingStreetIn(projectsFolders: readonly string[]): StreetHouse[] {
  return startingStreet.map((project) => {
    const folder = projectsFolders.map((projectsFolder) => join(projectsFolder, project)).find(isFolder);
    return folder === undefined ? { project } : { project, folder };
  });
}

function streetFrom(text: string): StreetHouse[] | null {
  const body: unknown = JSON.parse(text);
  if (typeof body !== "object" || body === null || !Array.isArray((body as { street?: unknown }).street)) return null;
  const street: StreetHouse[] = [];
  for (const entry of (body as { street: unknown[] }).street) {
    if (typeof entry !== "object" || entry === null) continue;
    const { project, folder } = entry as { project?: unknown; folder?: unknown };
    if (typeof project !== "string" || project === "" || project === THIS_HUB || project === CLASSROOM_HOUSE || street.some((house) => house.project === project)) continue;
    street.push(typeof folder === "string" ? { project, folder } : { project });
  }
  return street.slice(0, STREET_HOLDS);
}

/**
 * The street as the owner last left it. Without a state file yet, it is the
 * starting street. A file the hub can't read counts as no file, never a stop.
 */
export function readStreet(file: string, projectsFolders: readonly string[]): StreetHouse[] {
  try {
    return streetFrom(readFileSync(file, "utf8")) ?? startingStreetIn(projectsFolders);
  } catch {
    return startingStreetIn(projectsFolders);
  }
}

function writeStreet(file: string, street: readonly StreetHouse[]): void {
  mkdirSync(dirname(file), { recursive: true });
  const fresh = `${file}.${process.pid}.new`;
  writeFileSync(fresh, `${JSON.stringify({ street }, null, 2)}\n`);
  // A rename replaces the file whole, so a refresh never reads half a list.
  renameSync(fresh, file);
}

/** The house list for a picked street, on its lots, with each house's looks. */
export function houseListOf(street: readonly StreetHouse[]): LookedHouseEntry[] {
  return streetOf(street, houseLooks, plainHouseLooks);
}

function canStand(street: readonly StreetHouse[]): boolean {
  try {
    placeHouses(houseListOf(street));
    return true;
  } catch {
    return false;
  }
}

/** The folders the "+" offers: projects not on the street whose house the village can build. Empty when the street is full. */
export function foldersToMoveIn(street: readonly StreetHouse[], projectsFolders: readonly string[]): StreetHouse[] {
  if (street.length >= streetHoldsFor(street, houseLooks)) return [];
  return projectFoldersUnder(projectsFolders).filter(
    (offered) =>
      offered.project !== CLASSROOM_HOUSE &&
      !street.some((house) => house.project === offered.project) &&
      street.length < streetHoldsFor([...street, offered], houseLooks) &&
      canStand([...street, offered]),
  );
}

export type Moving = { moved: true; street: StreetHouse[] } | { moved: false; reason: string };

export const STREET_IS_FULL_WORDS = "The street is full. Move a house out first.";

/** Moves the project in `folder` onto the street's next lot. Only a folder the "+" offers can move in. */
export function moveIn(file: string, folder: string, projectsFolders: readonly string[]): Moving {
  const street = readStreet(file, projectsFolders);
  if (street.length >= streetHoldsFor(street, houseLooks)) return { moved: false, reason: STREET_IS_FULL_WORDS };
  const wanted = resolve(folder);
  const offered = foldersToMoveIn(street, projectsFolders).find((candidate) => candidate.folder === wanted);
  if (offered === undefined) {
    return { moved: false, reason: `${basename(wanted)} isn't a project folder the street can take, so nothing moved.` };
  }
  const moved = [...street, offered];
  writeStreet(file, moved);
  return { moved: true, street: moved };
}

/** Takes `project`'s house off the street; the houses after it each move up a lot. */
export function moveOut(file: string, project: string, projectsFolders: readonly string[]): Moving {
  const street = readStreet(file, projectsFolders);
  if (!street.some((house) => house.project === project)) {
    return { moved: false, reason: `${project} has no house on the street, so nothing moved.` };
  }
  const left = street.filter((house) => house.project !== project);
  writeStreet(file, left);
  return { moved: true, street: left };
}

/** The folders that could take `project`'s lot: projects not on the street whose house the village can build in its place. */
export function foldersToSwapIn(street: readonly StreetHouse[], project: string, projectsFolders: readonly string[]): StreetHouse[] {
  if (!street.some((house) => house.project === project)) return [];
  return projectFoldersUnder(projectsFolders).filter((offered) => {
    if (offered.project === CLASSROOM_HOUSE) return false;
    if (street.some((house) => house.project === offered.project)) return false;
    const swapped = street.map((house) => (house.project === project ? offered : house));
    // A swap never pushes a house off the end of the street, which bringing a heart onto a full street would.
    return streetHoldsFor(swapped, houseLooks) >= Math.min(swapped.length, streetHoldsFor(street, houseLooks)) && canStand(swapped);
  });
}

/** Puts the project in `folder` on `project`'s lot, in its place on the street: a full street can still change houses. */
export function swapHouse(file: string, project: string, folder: string, projectsFolders: readonly string[]): Moving {
  const street = readStreet(file, projectsFolders);
  const wanted = resolve(folder);
  const offered = foldersToSwapIn(street, project, projectsFolders).find((candidate) => candidate.folder === wanted);
  if (offered === undefined) {
    return { moved: false, reason: `${basename(wanted)} can't take ${project}'s place, so nothing moved.` };
  }
  const swapped = street.map((house) => (house.project === project ? offered : house));
  writeStreet(file, swapped);
  return { moved: true, street: swapped };
}

export type LiveStreet = {
  file: string;
  projectsFolders: string[];
  street: StreetHouse[];
  /** The street as the house list the rest of the hub reads. */
  houses: LookedHouseEntry[];
};

/** The street of the hub these settings name, read fresh. */
export function liveStreet(environment: Environment = process.env): LiveStreet {
  const file = streetFileOf(hubDatabasePath(environment));
  const projectsFolders = projectsFoldersFrom(environment);
  const street = readStreet(file, projectsFolders);
  return { file, projectsFolders, street, houses: houseListOf(street) };
}
