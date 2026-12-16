// Need-to-know log, like a school office's record of who opened a child's
// file. A member reading its own shelf, or the hub filing and scoring, isn't
// logged; anyone else reading a shelf (a judge, the owner's phone) is, one line
// in data/crew-school/access.jsonl. Its own file so then-vs-now.ts and
// office.ts can both log without importing each other.

import { join } from "node:path";
import { updateFileLocked } from "./safe-write.mjs";

export const ACCESS_FILE = "access.jsonl";
export const HUB_READER = "hub";

export type ShelfRead = { member: string; reader: string; what: readonly string[]; via: string; at?: Date };
export type AccessLine = { at: string; member: string; reader: string; what: string[]; via: string };

/** Appends one line unless the reader is the member or the hub; true when it logged. */
export function logShelfRead(schoolFolder: string, read: ShelfRead): boolean {
  if (read.reader === read.member || read.reader === HUB_READER) return false;
  const line: AccessLine = { at: (read.at ?? new Date()).toISOString(), member: read.member, reader: read.reader, what: [...read.what], via: read.via };
  updateFileLocked(join(schoolFolder, ACCESS_FILE), (current: string | null) => `${current ?? ""}${JSON.stringify(line)}\n`);
  return true;
}
