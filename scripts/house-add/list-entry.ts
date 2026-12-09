import { homedir } from "node:os";
import { basename, relative, resolve, sep } from "node:path";
import { fullFolder } from "../../lib/feed/translators/house-folders";
import { signStyleNames, type SignStyleName } from "../../lib/village/houses/signs";

// The text work behind `npm run house:add`: one new entry in the house list,
// put where the first empty lot stands. Nothing else in the file changes.

export type NewHouse = {
  /** The project's own folder. */
  folder: string;
  /** The name on the sign. Empty means the folder's own name. */
  project: string;
  sign: SignStyleName;
  /** More folders that count as the house, besides its own. */
  extraFolders: readonly string[];
};

// Every new house starts as the same plain build; the owner can swap it in the list.
const NEW_HOUSE_BUILD = "plaster cottage";

const EMPTY_LOT = /^( *)\{ forSale: true, lot: ("[^"]*")(?:, build: "[^"]*")? \},\n/m;

export class HouseListError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HouseListError";
  }
}

/** A folder the way the list writes it: under the home folder it starts with "~", so no one's user name is in the list. */
export function listedFolder(folder: string, home: string = homedir()): string {
  const full = fullFolder(folder, home);
  if (full === home) return "~";
  const inHome = relative(home, full);
  return inHome.startsWith("..") || inHome.startsWith(sep) ? full : `~/${inHome.split(sep).join("/")}`;
}

/** The project's name: the one given, else the last part of its folder. */
export function projectNameOf(house: Pick<NewHouse, "folder" | "project">): string {
  return house.project.trim() || basename(resolve(house.folder));
}

/** The sign style a typed answer means, by its number in `signStyleNames` (from 1) or its name, or null. */
export function signStyleOf(answer: string): SignStyleName | null {
  const typed = answer.trim();
  const byNumber = signStyleNames[Number(typed) - 1];
  if (/^\d+$/.test(typed) && byNumber !== undefined) return byNumber;
  return signStyleNames.find((name) => name === typed) ?? null;
}

/**
 * `source` (the house list's file) with the new house in the first empty lot.
 * Throws `HouseListError` when no lot is free or the name is taken.
 */
export function withHouseAdded(source: string, house: NewHouse, takenNames: readonly string[], home?: string): string {
  const project = projectNameOf(house);
  if (takenNames.includes(project)) throw new HouseListError(`There is already a house called ${project}.`);
  const lot = EMPTY_LOT.exec(source);
  if (lot === null) throw new HouseListError("Every lot has a house on it, so there is nowhere to put a new one.");

  const [, indent, lotName] = lot;
  const folders = [house.folder, ...house.extraFolders].map((folder) => JSON.stringify(listedFolder(folder, home)));
  const fields = [
    `project: ${JSON.stringify(project)},`,
    `lot: ${lotName},`,
    `build: ${JSON.stringify(NEW_HOUSE_BUILD)},`,
    `sign: ${JSON.stringify(house.sign)},`,
    "props: [],",
    'data: "real",',
    `folders: [${folders.join(", ")}],`,
  ];
  const entry = [`${indent}{`, ...fields.map((field) => `${indent}  ${field}`), `${indent}},`, ""].join("\n");
  return source.slice(0, lot.index) + entry + source.slice(lot.index + lot[0].length);
}
