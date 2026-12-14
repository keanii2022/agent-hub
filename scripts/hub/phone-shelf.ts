// The money crew's shelf for the phone (step 95): GET /api/shelf answers what
// the crew learned, made and saved, newest first, and how much of the cap it
// uses. Read-only, and only names inside the shelf: no folder paths.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { moneyFolderFrom } from "../../lib/money/lanes";
import { SHELF_PARTS, shelfCapFrom, shelfFilesIn, shelfFolderOf, shelfTrimOf, type ShelfPart } from "../../lib/money/shelf";

export const SHELF_ITEMS_AT_MOST = 50;
const GIST_LETTERS_AT_MOST = 160;
/** Bigger files are something the owner dropped in by hand, not a summary: no gist. */
const GIST_FILE_BYTES_AT_MOST = 1024 * 1024;

export type PhoneShelfItem = { name: string; at: string; bytes: number; gist: string | null };
export type PhoneShelf = { set: boolean; usedBytes: number; capBytes: number; overCap: boolean } & Record<ShelfPart, { items: PhoneShelfItem[]; more: number }>;

/** A summary's first line past its headings, list marks dropped: the name already says the topic. */
function gistOf(path: string, bytes: number): string | null {
  if (bytes > GIST_FILE_BYTES_AT_MOST) return null;
  let words = "";
  try {
    words = readFileSync(path, "utf8");
  } catch {
    return null;
  }
  const line = words
    .split("\n")
    .filter((each) => !each.trimStart().startsWith("#"))
    .map((each) => each.replace(/^\s*([-*>]|\d+\.)\s*/, "").trim())
    .find((each) => each !== "");
  if (line === undefined) return null;
  return line.length > GIST_LETTERS_AT_MOST ? `${line.slice(0, GIST_LETTERS_AT_MOST - 1).trimEnd()}…` : line;
}

export function phoneShelfOf(moneyFolder: string, capBytes: number): PhoneShelf {
  const shelf = shelfFolderOf(moneyFolder);
  const files = shelfFilesIn(shelf);
  // overCap means what the cap can't drop on its own still doesn't fit, not just a full shelf waiting on the next run.
  const { usedBytes, overCap } = shelfTrimOf(files, capBytes);
  const partOf = (part: ShelfPart) => {
    const newest = files.filter((file) => file.part === part).sort((a, b) => b.changedMs - a.changedMs);
    return {
      items: newest.slice(0, SHELF_ITEMS_AT_MOST).map((file) => ({
        name: file.path.slice(part.length + 1),
        at: new Date(file.changedMs).toISOString(),
        bytes: file.bytes,
        gist: part === "learned" ? gistOf(join(shelf, file.path), file.bytes) : null,
      })),
      more: Math.max(0, newest.length - SHELF_ITEMS_AT_MOST),
    };
  };
  const parts = Object.fromEntries(SHELF_PARTS.map((part) => [part, partOf(part)])) as Record<ShelfPart, { items: PhoneShelfItem[]; more: number }>;
  return { set: existsSync(shelf), usedBytes, capBytes, overCap, ...parts };
}

export function phoneShelfReadOf(environment: Record<string, string | undefined>): [number, unknown] {
  return [200, phoneShelfOf(moneyFolderFrom(environment), shelfCapFrom(environment))];
}
