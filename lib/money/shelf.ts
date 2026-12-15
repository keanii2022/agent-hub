// The money crew's knowledge shelf (step 95): everything the crew learns lands
// in <money folder>/shelf/, in three parts. research/ holds saved sources, one
// folder per topic; learned/ holds the crew's short summaries, learned/<topic>.md
// for each topic; made/ holds the crew's own work. The shelf has a byte cap:
// raw research that already has its summary goes first, then the oldest
// research. Summaries and made work are never dropped on their own.
// Since step 113 new learning goes to the crew's library instead
// (libraryPathOf); this shelf keeps what was saved before and direction.md.

import { existsSync, mkdirSync, readdirSync, renameSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, extname, join } from "node:path";

export const SHELF_PARTS = ["research", "learned", "made"] as const;
export type ShelfPart = (typeof SHELF_PARTS)[number];

export const SHELF_CAP_VARIABLE = "HUB_SHELF_CAP_MB";
export const SHELF_CAP_DEFAULT_MB = 500;
const MB = 1024 * 1024;

/** A path the crew may save on the shelf: research/<topic>/<name>, learned/<name> or made/<name>, text only. */
export const SHELF_PATH = /^(research\/[a-z0-9][a-z0-9-]{0,40}\/|learned\/|made\/)[a-z0-9][a-z0-9._-]{0,60}\.(md|txt|csv|svg|py)$/;

export const shelfFolderOf = (moneyFolder: string) => join(moneyFolder, "shelf");

const LIBRARY_PART_OF: Record<ShelfPart, string> = { research: "research", learned: "summaries", made: "creations" };

/** Where a shelf path (SHELF_PATH) lands in the crew's one library (lib/crew/library.ts): the member's research/, summaries/ or creations/. */
export function libraryPathOf(member: string, shelfPath: string): string {
  const [part, ...rest] = shelfPath.split("/");
  return [member, LIBRARY_PART_OF[part as ShelfPart], ...rest].join("/");
}

/** The shelf's cap in bytes: the setting in MB, else 500 MB. */
export function shelfCapFrom(environment: Record<string, string | undefined> = process.env): number {
  const chosen = Number(environment[SHELF_CAP_VARIABLE]?.trim());
  return Number.isFinite(chosen) && chosen > 0 ? Math.round(chosen * MB) : SHELF_CAP_DEFAULT_MB * MB;
}

/** One file on the shelf; `path` is relative to the shelf folder, with forward slashes. */
export type ShelfFile = { part: ShelfPart; path: string; bytes: number; changedMs: number };

function filesUnder(folder: string, relative: string): { path: string; bytes: number; changedMs: number }[] {
  const here = join(folder, relative);
  if (!existsSync(here)) return [];
  return readdirSync(here, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name.startsWith(".")) return [];
    const path = `${relative}/${entry.name}`;
    if (entry.isDirectory()) return filesUnder(folder, path);
    if (!entry.isFile()) return [];
    const stats = statSync(join(folder, path));
    return [{ path, bytes: stats.size, changedMs: stats.mtimeMs }];
  });
}

export function shelfFilesIn(shelf: string): ShelfFile[] {
  return SHELF_PARTS.flatMap((part) => filesUnder(shelf, part).map((file) => ({ part, ...file })));
}

/** A research file's topic: its folder under research/, or its own name when it sits loose in research/. */
export function topicOf(researchPath: string): string {
  const [, folder, ...rest] = researchPath.split("/");
  return rest.length > 0 ? folder : basename(folder, extname(folder));
}

export type ShelfTrim = { drop: string[]; usedBytes: number; usedAfterBytes: number; capBytes: number; overCap: boolean };

/** What to drop so the shelf fits under `capBytes`; overCap when summaries and made work alone still don't fit. */
export function shelfTrimOf(files: readonly ShelfFile[], capBytes: number): ShelfTrim {
  const usedBytes = files.reduce((sum, file) => sum + file.bytes, 0);
  const summarized = new Set(files.filter((file) => file.part === "learned").map((file) => basename(file.path, extname(file.path))));
  const research = files
    .filter((file) => file.part === "research")
    .map((file) => ({ file, summarized: summarized.has(topicOf(file.path)) }))
    .sort((a, b) => Number(b.summarized) - Number(a.summarized) || a.file.changedMs - b.file.changedMs);
  const drop: string[] = [];
  let left = usedBytes;
  for (const { file } of research) {
    if (left <= capBytes) break;
    drop.push(file.path);
    left -= file.bytes;
  }
  return { drop, usedBytes, usedAfterBytes: left, capBytes, overCap: left > capBytes };
}

export type Trash = (path: string) => boolean;

/** Moves a file into ~/.Trash, under a new name when one by that name is already there. */
export function moveToTrash(path: string, home: string = homedir()): boolean {
  const trash = join(home, ".Trash");
  try {
    mkdirSync(trash, { recursive: true });
    const name = basename(path);
    const free = existsSync(join(trash, name)) ? `${basename(name, extname(name))} ${Date.now()}${extname(name)}` : name;
    renameSync(path, join(trash, free));
    return true;
  } catch {
    return false;
  }
}

/** Keeps the shelf under its cap by moving dropped research to the Trash. Answers what it trimmed and what's left. */
export function trimShelf(shelf: string, capBytes: number, trash: Trash = moveToTrash): ShelfTrim {
  const trim = shelfTrimOf(shelfFilesIn(shelf), capBytes);
  const trashed = trim.drop.filter((path) => trash(join(shelf, path)));
  if (trashed.length === trim.drop.length) return trim;
  // Whatever didn't reach the Trash still takes room.
  const kept = shelfFilesIn(shelf).reduce((sum, file) => sum + file.bytes, 0);
  return { ...trim, drop: trashed, usedAfterBytes: kept, overCap: kept > capBytes };
}
