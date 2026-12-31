import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { FixProgress } from "./fix-progress";

// Fix mode (step 179): what the owner says is wrong, the talk about it, and
// where the fix stands. The report itself stays in issues.jsonl; this is one
// folder per fix beside it, data/fix-mode/<report id>/, holding fix.json and
// the before and after pictures. A folder here also tells the crew clock the
// report isn't its to pick up.

export type FixState = "saved" | "working" | "ready" | "going-live" | "live" | "needs-you" | "dropped";
export type FixMessage = { who: "you" | "crew"; text: string; at: string };
export type FixPicture = "before" | "after";

export type FixRecord = {
  id: string;
  text: string;
  screen: string;
  /** The line in "Something's off" it was started from, by its id. */
  about?: string;
  at: string;
  updatedAt: string;
  state: FixState;
  /** One plain line on where it stands. */
  note: string;
  waitsFor: string | null;
  messages: FixMessage[];
  /** What the owner said that no run has been given yet. */
  unheard: string[];
  /** What the hub itself asks the next run for, like carrying on after a cut-off. */
  nudge: string | null;
  /** Runs started again by the hub since the owner last spoke, so a run that keeps dying stops being retried. */
  retries: number;
  sessionId: string | null;
  runId: string | null;
  /** The commit the fix's copy was made from. */
  base: string | null;
  /** The commit the owner's yes puts on the phone. */
  commit: string | null;
  /** When Claude's limit cut a run off: no new run before this. */
  heldUntil: string | null;
  goingLiveAt: string | null;
  /** Whether a live fix also reached the branch checked out in the hub's folder. */
  inBranch: boolean | null;
};

/** What the phone gets. */
export type Fix = Pick<FixRecord, "id" | "text" | "screen" | "at" | "updatedAt" | "state" | "note" | "waitsFor" | "messages"> & { progress: FixProgress | null; pictures: Record<FixPicture, string | null> };

const FIX_ID = /^r[0-9a-z]{6,12}$/;
export const FINISHED: readonly FixState[] = ["live", "dropped"];
const FINISHED_SHOWN_AT_MOST = 5;

export function isFixId(id: string): boolean {
  return FIX_ID.test(id);
}

export function fixModeFolderOf(dataFolder: string): string {
  return join(dataFolder, "fix-mode");
}

export function fixFolderOf(dataFolder: string, id: string): string {
  if (!isFixId(id)) throw new Error("That isn't a fix's id.");
  return join(fixModeFolderOf(dataFolder), id);
}

export function readFix(dataFolder: string, id: string): FixRecord | null {
  if (!isFixId(id)) return null;
  try {
    return JSON.parse(readFileSync(join(fixFolderOf(dataFolder, id), "fix.json"), "utf8")) as FixRecord;
  } catch {
    return null;
  }
}

export function saveFix(dataFolder: string, fix: FixRecord): void {
  const file = join(fixFolderOf(dataFolder, fix.id), "fix.json");
  const draft = `${file}.${process.pid}.draft`;
  writeFileSync(draft, `${JSON.stringify(fix, null, 2)}\n`);
  renameSync(draft, file);
}

/** Changes a saved fix and answers it as it is now. */
export function changeFix(dataFolder: string, id: string, change: Partial<FixRecord>, now: Date): FixRecord {
  const fix = readFix(dataFolder, id);
  if (fix === null) throw new Error(`Fix ${id} can't be read.`);
  const changed = { ...fix, ...change, updatedAt: now.toISOString() };
  saveFix(dataFolder, changed);
  return changed;
}

/** Takes a new fix's folder; false when another fix already has that id. */
export function claimFixFolder(dataFolder: string, id: string): boolean {
  mkdirSync(fixModeFolderOf(dataFolder), { recursive: true });
  try {
    mkdirSync(fixFolderOf(dataFolder, id));
    return true;
  } catch (problem) {
    if ((problem as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw problem;
  }
}

function fixIdsIn(dataFolder: string): string[] {
  try {
    return readdirSync(fixModeFolderOf(dataFolder)).filter(isFixId);
  } catch {
    return [];
  }
}

/** The reports fix mode looks after, which the crew clock leaves alone. */
export function fixModeReportsIn(dataFolder: string): ReadonlySet<string> {
  return new Set(fixIdsIn(dataFolder));
}

/** Every fix, oldest first. */
export function allFixesIn(dataFolder: string): FixRecord[] {
  return fixIdsIn(dataFolder)
    .flatMap((id) => readFix(dataFolder, id) ?? [])
    .sort((one, other) => one.at.localeCompare(other.at));
}

/** Every open fix and the last few finished ones, newest first. */
export function fixesToShow(dataFolder: string): FixRecord[] {
  const all = allFixesIn(dataFolder);
  const finished = all
    .filter((fix) => FINISHED.includes(fix.state))
    .sort((one, other) => other.updatedAt.localeCompare(one.updatedAt))
    .slice(0, FINISHED_SHOWN_AT_MOST);
  return [...all.filter((fix) => !FINISHED.includes(fix.state)), ...finished].sort((one, other) => other.at.localeCompare(one.at));
}

/** The first fix on the phone that the commit being installed doesn't have, so an install can't quietly undo it. */
export function liveFixMissingFrom(dataFolder: string, isInCommit: (commit: string) => boolean): FixRecord | null {
  return allFixesIn(dataFolder).find((fix) => fix.state === "live" && fix.commit !== null && !isInCommit(fix.commit)) ?? null;
}

/** Fixes that started waiting on the owner after `since`, oldest first. */
export function fixesWaitingSince(dataFolder: string, since: string): FixRecord[] {
  return allFixesIn(dataFolder)
    .filter((fix) => (fix.state === "ready" || fix.state === "needs-you") && fix.updatedAt > since)
    .sort((one, other) => one.updatedAt.localeCompare(other.updatedAt));
}

/** The phone alert when a fix waits on the owner. */
export function fixWaitingPushOf(fix: Pick<FixRecord, "state" | "text" | "note">): { title: string; body: string; house: string } {
  const title = fix.state === "ready" ? "A fix is ready for your yes" : "A fix needs you";
  return { title, body: `"${fix.text.replace(/\s+/g, " ").slice(0, 80)}": ${fix.note}`.slice(0, 240), house: "" };
}
