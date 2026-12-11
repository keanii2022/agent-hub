import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { tunnelLinkOf } from "../../lib/village/chat";
import type { ChatTurn } from "./talk-to-house";
import { houseNotePath } from "./house-notes";

// The phone link pinned at the top of a house's chat (step 60b): the newest tunnel
// link a crew reply gave, kept in <house>.pinned.json. The owner's × hides it until a
// different link comes.

type PinnedFile = { link: string; hidden: boolean };

function pinnedFileOf(chatsFolder: string, project: string): string {
  return houseNotePath(chatsFolder, project, ".pinned.json");
}

function readPinned(file: string): PinnedFile | null {
  try {
    const pinned = JSON.parse(readFileSync(file, "utf8")) as PinnedFile;
    return typeof pinned.link === "string" ? pinned : null;
  } catch {
    return null;
  }
}

function writePinned(file: string, pinned: PinnedFile): void {
  mkdirSync(dirname(file), { recursive: true });
  const draft = `${file}.${process.pid}.draft`;
  writeFileSync(draft, JSON.stringify(pinned));
  renameSync(draft, file);
}

/** The newest tunnel link in the crew's replies; null when none gave one. */
export function newestTunnelLinkOf(turns: readonly ChatTurn[]): string | null {
  for (let at = turns.length - 1; at >= 0; at -= 1) {
    const turn = turns[at];
    const link = turn.who === "agent" ? tunnelLinkOf(turn.text) : null;
    if (link !== null) return link;
  }
  return null;
}

/**
 * The link to pin, or null. A newer link than the one kept replaces it and
 * shows even if the last was hidden. Only finished replies count, so a link
 * still being written never pins half of itself.
 */
export function pinnedLinkOf(chatsFolder: string, project: string, turns: readonly ChatTurn[], running: boolean): string | null {
  const file = pinnedFileOf(chatsFolder, project);
  const kept = readPinned(file);
  const newest = running ? null : newestTunnelLinkOf(turns);
  if (newest !== null && newest !== kept?.link) {
    writePinned(file, { link: newest, hidden: false });
    return newest;
  }
  return kept === null || kept.hidden ? null : kept.link;
}

/** The owner's ×: the pinned link goes until another one comes. */
export function unpinLink(chatsFolder: string, project: string): { unpinned: boolean } {
  const file = pinnedFileOf(chatsFolder, project);
  const kept = readPinned(file);
  if (kept === null || kept.hidden) return { unpinned: false };
  writePinned(file, { ...kept, hidden: true });
  return { unpinned: true };
}
