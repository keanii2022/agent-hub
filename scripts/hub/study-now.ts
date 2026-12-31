// Study now (step 174): Keani taps a button in the Classroom to send a member to class
// right away. The tap goes through the clock's own state, so the clock sees the
// crew busy and waits, and it counts as that member's study for their picks.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { SCHOOL_SCRIPT, dayOf, jobWords, readClockState, type ClockJob, type ClockRunning, type ClockState } from "./crew-clock";
import { afterTick, moveWordsOf, readMovesState, saveMoves, type PickedJob } from "./crew-moves";

export const SENT_WORDS = "You sent them to class.";

/** Each tap is a Claude run on Keani's plan. */
export const STUDY_NOW_PER_DAY = 3;

export type StudyNowDoors = {
  now: Date;
  clockFile: string;
  movesFolder: string;
  crew: readonly string[];
  /** Words when the crew is resting (Keani's pause or an account limit), else null. */
  paused: () => string | null;
  stillRunning: (running: ClockRunning) => boolean;
  start: (member: string) => number;
  /** Writes down how the clock's last job ended: this tap takes its place before the clock's next look. */
  jobEnded?: (running: ClockRunning) => void;
};

export type StudyNowView = { left: number; busy: string | null; inClass: string | null };
export type StudyNowAnswer = { started: true; left: number; words: string } | { started: false; reason: string };

function tapsToday(state: ClockState, now: Date): number {
  return state.studyNow?.day === dayOf(now) ? state.studyNow.taps : 0;
}

const nameOf = (agent: string) => agent.charAt(0).toUpperCase() + agent.slice(1);

function busyWordsOf(running: ClockRunning): string {
  const job = running.job;
  if (job.kind === "script" && job.script === SCHOOL_SCRIPT && job.member !== undefined) return `${nameOf(job.member)} is in class right now.`;
  return `The crew is busy: ${jobWords(job)} is still running.`;
}

/** What the Classroom needs before a tap: taps left today, why it can't go now, and who's in class. */
export function studyNowOf(doors: Omit<StudyNowDoors, "start" | "crew" | "movesFolder">): StudyNowView {
  const state = readClockState(doors.clockFile);
  const running = state.running;
  const job = running !== null && doors.stillRunning(running) ? running.job : null;
  const busy = doors.paused() ?? (running !== null && job !== null ? busyWordsOf(running) : null);
  const inClass = job?.kind === "script" && job.script === SCHOOL_SCRIPT ? (job.member ?? null) : null;
  return { left: Math.max(0, STUDY_NOW_PER_DAY - tapsToday(state, doors.now)), busy, inClass };
}

export function startStudyNow(doors: StudyNowDoors, member: unknown): StudyNowAnswer {
  if (typeof member !== "string" || !doors.crew.includes(member)) return { started: false, reason: "No one on the crew by that name." };
  const paused = doors.paused();
  if (paused !== null) return { started: false, reason: paused };
  const state = readClockState(doors.clockFile);
  if (state.running !== null && doors.stillRunning(state.running)) return { started: false, reason: busyWordsOf(state.running) };
  const taps = tapsToday(state, doors.now);
  if (taps >= STUDY_NOW_PER_DAY) return { started: false, reason: `That's all ${STUDY_NOW_PER_DAY} for today. More tomorrow.` };
  const job: ClockJob = { kind: "script", script: SCHOOL_SCRIPT, member };
  // Before the start: the new class writes over what the last one left.
  if (state.running !== null) doors.jobEnded?.(state.running);
  const pid = doors.start(member);
  const at = doors.now.toISOString();
  mkdirSync(dirname(doors.clockFile), { recursive: true });
  writeFileSync(doors.clockFile, `${JSON.stringify({ ...state, running: { job, startedAt: at, pid }, studyNow: { day: dayOf(doors.now), taps: taps + 1 } }, null, 2)}\n`);
  // A Study pick of theirs that was waiting is done now, so they don't go again an hour later.
  const moves = readMovesState(doors.movesFolder);
  const waiting = moves.queue.find((queued) => queued.agent === member && queued.move === "study");
  const picked: PickedJob | null = waiting === undefined ? null : { agent: member, move: "study", job };
  const after = afterTick(moves, { outcome: "started", job, words: SENT_WORDS }, picked, doors.crew, doors.now);
  const entries = waiting === undefined ? [...after.entries, { at, agent: member, kind: "ran" as const, move: "study", words: moveWordsOf("study"), reason: SENT_WORDS }] : after.entries;
  saveMoves(doors.movesFolder, after.state, entries);
  return { started: true, left: STUDY_NOW_PER_DAY - taps - 1, words: `${nameOf(member)} is off to class.` };
}
