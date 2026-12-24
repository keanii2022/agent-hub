// A crew member's whole school life, Pre-K to career, kept like a cumulative
// folder: one ongoing file (data/crew-school/stage-history.jsonl) that only the
// hub writes, outside every member's own shelf. Each band asks more before a
// lesson counts as "had" (the bar), and a member moves up a stage only at the
// end of a checkpoint window, once every current goal reached its target and
// it showed the band's bar. Keani (the principal) can hold a member back or
// move one up:
//
//   npm run crew:stage -- <member> up|hold|release [why, plain words]

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { unknownMemberLine } from "./goals";
import { localDayOf } from "./role-check";
import { appendLinesLocked } from "./safe-write.mjs";

const HUB_FOLDER = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCHOOL_FOLDER = join(HUB_FOLDER, "data", "crew-school");
export const STAGE_HISTORY_FILE = "stage-history.jsonl";

export type Band = "Early" | "Elementary" | "Middle" | "High" | "College" | "Career";
export type Stage = { name: string; band: Band };

export const STAGES: readonly Stage[] = [
  { name: "Pre-K", band: "Early" },
  { name: "Kindergarten", band: "Early" },
  { name: "Grade 1", band: "Early" },
  ...[2, 3, 4, 5].map((grade): Stage => ({ name: `Grade ${grade}`, band: "Elementary" })),
  ...[6, 7, 8].map((grade): Stage => ({ name: `Grade ${grade}`, band: "Middle" })),
  ...[9, 10, 11, 12].map((grade): Stage => ({ name: `Grade ${grade}`, band: "High" })),
  ...[1, 2, 3, 4].map((year): Stage => ({ name: `College Year ${year}`, band: "College" })),
  ...["Apprentice", "Professional", "Senior", "Mentor"].map((name): Stage => ({ name, band: "Career" })),
];
export const FIRST_STAGE = STAGES[0];
export const MENTOR = "Mentor";

/**
 * When a lesson counts as had: `uses` separate real uses on `jobTypes`
 * different jobs; `fixCounts` lets a use Keani had to correct still count.
 * `sharedRule`: another member also used one of this member's rules.
 */
export type Bar = { uses: number; jobTypes: number; fixCounts: boolean; sharedRule: boolean };

const BARS: Record<Band, Bar> = {
  Early: { uses: 2, jobTypes: 1, fixCounts: true, sharedRule: false },
  Elementary: { uses: 2, jobTypes: 1, fixCounts: false, sharedRule: false },
  Middle: { uses: 2, jobTypes: 2, fixCounts: false, sharedRule: false },
  High: { uses: 2, jobTypes: 2, fixCounts: false, sharedRule: false },
  College: { uses: 3, jobTypes: 3, fixCounts: false, sharedRule: false },
  Career: { uses: 3, jobTypes: 3, fixCounts: false, sharedRule: false },
};

export function barOf(stage: Stage): Bar {
  return stage.name === MENTOR ? { ...BARS.Career, sharedRule: true } : BARS[stage.band];
}

export function stageNamed(name: string): Stage | undefined {
  return STAGES.find((stage) => stage.name === name);
}

export function nextStageOf(stage: Stage): Stage | null {
  return STAGES[STAGES.findIndex((each) => each.name === stage.name) + 1] ?? null;
}

export function previousStageOf(stage: Stage): Stage | null {
  return STAGES[STAGES.findIndex((each) => each.name === stage.name) - 1] ?? null;
}

/** `start`: the first line for a member. `promoted`: moved up a stage. `moved-back`: Keani took a move up back. `held`/`released`: Keani's hold on moving up. */
export type StageEvent = { at: string; member: string; kind: "start" | "promoted" | "moved-back" | "held" | "released"; from: string | null; to: string; reason: string; by: "hub" | "keani" };
export type StageNow = { name: string; band: Band; since: string };

export function stageHistoryIn(schoolFolder: string, member?: string): StageEvent[] {
  const path = join(schoolFolder, STAGE_HISTORY_FILE);
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").split("\n").flatMap((line) => {
    try {
      const event = JSON.parse(line) as StageEvent;
      return typeof event?.member === "string" && typeof event.to === "string" && stageNamed(event.to) !== undefined && (member === undefined || event.member === member) ? [event] : [];
    } catch {
      return [];
    }
  });
}

/** Where the member is now: the newest start, promotion or move back, or null before school started. */
export function stageOf(schoolFolder: string, member: string): StageNow | null {
  const moved = stageHistoryIn(schoolFolder, member).filter((event) => event.kind === "start" || event.kind === "promoted" || event.kind === "moved-back").at(-1);
  if (moved === undefined) return null;
  const stage = stageNamed(moved.to) as Stage;
  return { name: stage.name, band: stage.band, since: moved.at };
}

/** The bar the member is held to now; before school started, the first stage's. */
export function barNowOf(schoolFolder: string, member: string): Bar {
  return barOf(stageNamed(stageOf(schoolFolder, member)?.name ?? "") ?? FIRST_STAGE);
}

export function isHeld(schoolFolder: string, member: string): boolean {
  return stageHistoryIn(schoolFolder, member).filter((event) => event.kind === "held" || event.kind === "released").at(-1)?.kind === "held";
}

function addEvent(schoolFolder: string, event: StageEvent): void {
  appendLinesLocked(join(schoolFolder, STAGE_HISTORY_FILE), [JSON.stringify(event)]);
}

/** Starts a member at Pre-K once; a member already in school is left as is. */
export function startSchool(schoolFolder: string, member: string, at: Date, reason: string): StageNow {
  const now = stageOf(schoolFolder, member);
  if (now !== null) return now;
  addEvent(schoolFolder, { at: at.toISOString(), member, kind: "start", from: null, to: FIRST_STAGE.name, reason, by: "hub" });
  return { name: FIRST_STAGE.name, band: FIRST_STAGE.band, since: at.toISOString() };
}

/** What the hub knows at a window's end, worked out by the school run. */
export type StageEvidence = { windowEnded: string | null; goalsTotal: number; goalsAtTarget: number; barMet: string | null; sharedRule: string | null };

/**
 * The move-up for a member at a window's end, or null. Needs: a window that
 * ended after it reached this stage, every current goal at its target, the
 * band's bar met (`barMet` names the lesson), Mentor also a rule another
 * member used, and no hold from Keani.
 */
export function promotionOf(stage: StageNow, evidence: StageEvidence, held: boolean): { to: Stage; reason: string } | null {
  const current = stageNamed(stage.name);
  const next = current === undefined ? null : nextStageOf(current);
  if (next === null || held || evidence.windowEnded === null || evidence.windowEnded <= localDayOf(stage.since)) return null;
  if (evidence.goalsTotal === 0 || evidence.goalsAtTarget < evidence.goalsTotal || evidence.barMet === null) return null;
  if (barOf(next).sharedRule && evidence.sharedRule === null) return null;
  const shared = barOf(next).sharedRule ? ` Another member used their rule "${evidence.sharedRule}".` : "";
  return {
    to: next,
    reason: `Window ending ${evidence.windowEnded}: all ${evidence.goalsTotal} goals reached their targets, and "${evidence.barMet}" met the ${stage.band} bar.${shared}`,
  };
}

export function promote(schoolFolder: string, member: string, from: StageNow, to: Stage, at: Date, reason: string, by: "hub" | "keani"): StageNow {
  addEvent(schoolFolder, { at: at.toISOString(), member, kind: "promoted", from: from.name, to: to.name, reason, by });
  return { name: to.name, band: to.band, since: at.toISOString() };
}

const STAGE_USAGE = "Use: npm run crew:stage -- <member> up|down|hold|release [why]";

/** Keani's call: `up` moves the member up now, `down` takes a move up back, `hold` stops automatic moves, `release` lifts the hold. Returns the line to print. */
export function principalCall(schoolFolder: string, member: string, call: string, why: string, at: Date): string {
  const now = stageOf(schoolFolder, member);
  if (now === null) return unknownMemberLine(schoolFolder, member) ?? `${member} hasn't started school yet.`;
  const reason = why === "" ? "Keani's call." : `Keani's call: ${why}`;
  if (call === "up") {
    const next = nextStageOf(stageNamed(now.name) as Stage);
    if (next === null) return `${member} is already a ${now.name}, the last stage.`;
    promote(schoolFolder, member, now, next, at, reason, "keani");
    return `${member}: ${now.name} -> ${next.name}.`;
  }
  if (call === "down") {
    const previous = previousStageOf(stageNamed(now.name) as Stage);
    if (previous === null) return `${member} is already at ${now.name}, the first stage. Nothing changed.`;
    addEvent(schoolFolder, { at: at.toISOString(), member, kind: "moved-back", from: now.name, to: previous.name, reason: why === "" ? "Moved back by Keani." : `Moved back by Keani: ${why}`, by: "keani" });
    return `${member}: ${now.name} -> back to ${previous.name}.`;
  }
  if (call === "hold" || call === "release") {
    addEvent(schoolFolder, { at: at.toISOString(), member, kind: call === "hold" ? "held" : "released", from: now.name, to: now.name, reason, by: "keani" });
    return call === "hold" ? `${member} stays at ${now.name} until released.` : `${member} can move up again.`;
  }
  return STAGE_USAGE;
}

function main(): void {
  const [member = "", call = "", ...why] = process.argv.slice(2);
  console.log(/^[a-z][a-z0-9-]*$/.test(member) ? principalCall(SCHOOL_FOLDER, member, call, why.join(" "), new Date()) : STAGE_USAGE);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
