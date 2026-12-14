// The crew clock (step 92): one clock runs the crew's whole day inside the
// step 68 share. launchd starts `npm run crew:clock` every few minutes
// (crew-clock-agent.ts); each tick starts at most one job, and only when the
// share is free and nothing the clock started is still running. A window that
// resets frees the share, so the next tick starts work again by itself.
// The clock never answers an approval: one nobody answers is denied when its
// time runs out (chat-approvals.ts), and the clock moves on.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { hubDatabasePath, hubFrozenAt } from "../../lib/hub";
import { projectPlanOf } from "../../lib/hub/plans-on-disk";
import { deskNow } from "./chat-read";
import { frozenProjects, isRoundRunning, roundableHouses, startRound } from "./improve-round";
import { projectFoldersUnder, projectsFoldersFrom } from "../../lib/hub/street-file";
import type { StreetHouse } from "../../lib/village/houses/street";
import { chatOfHouse, chatsFolderOf, isParallelRunning, runParallel, type ChatDesk } from "./talk-to-house";
import { crewPausedWords } from "./window-budget";

export const PULSE_EVERY_MS = 2 * 60 * 60 * 1000;
/** A script the clock started that still looks alive after this long is taken as gone (its pid was reused). */
export const SCRIPT_RUNS_AT_MOST_MS = 60 * 60 * 1000;
export const MONEY_SCRIPT = "money:run";
export const PULSE_SCRIPT = "crew:pulse";
/** Outreach by the hour of day it's due (steps 93 and 94). A missed slot still runs later the same day. */
export const OUTREACH_SLOTS: readonly { script: string; hour: number }[] = [
  { script: "crew:outreach", hour: 9 },
  { script: "crew:email", hour: 9 },
  { script: "crew:email", hour: 15 },
];

export type ClockJob = { kind: "build"; project: string } | { kind: "round"; project: string } | { kind: "script"; script: string };

export type ClockRunning = { job: ClockJob; startedAt: string; pid: number | null };

export type ClockState = {
  lastPulseAt: string | null;
  /** Each outreach slot ("crew:email@15") with the day it last ran ("2026-12-14"). */
  slotsRan: Record<string, string>;
  running: ClockRunning | null;
  /** When each project's last improvement round (step 67) started. */
  lastRoundAt: Record<string, string>;
  /** When the money crew last started: rounds and money take turns once nothing is left to build. */
  lastMoneyAt: string | null;
  /** When each project's last /parallel was sent, so projects take turns and one that stops right away (a messy folder) isn't resent every tick. */
  lastBuildAt?: Record<string, string>;
};

/** A run that ends early gets another go only after this, while the other projects have theirs. */
export const BUILD_AGAIN_AFTER_MS = 6 * 60 * 60 * 1000;

/** What the clock can see right now: the houses /parallel could build, the houses done enough for a round, and package.json's script names. */
export type ClockWorld = { buildable: readonly string[]; roundable: readonly string[]; scripts: ReadonlySet<string> };

export const EMPTY_CLOCK_STATE: ClockState = { lastPulseAt: null, slotsRan: {}, running: null, lastRoundAt: {}, lastMoneyAt: null };

function dayOf(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function slotKeyOf(slot: { script: string; hour: number }): string {
  return `${slot.script}@${slot.hour}`;
}

function dueSlots(state: ClockState, now: Date, scripts: ReadonlySet<string>) {
  return OUTREACH_SLOTS.filter((slot) => scripts.has(slot.script) && now.getHours() >= slot.hour && state.slotsRan[slotKeyOf(slot)] !== dayOf(now));
}

/** The project whose last round is oldest; one that never had a round comes first. */
function roundProjectOf(state: ClockState, roundable: readonly string[]): string | undefined {
  const startedAt = (project: string) => (state.lastRoundAt[project] === undefined ? -Infinity : Date.parse(state.lastRoundAt[project]));
  return [...roundable].sort((one, other) => startedAt(one) - startedAt(other))[0];
}

/** The buildable project sent /parallel longest ago (never first, street order breaking ties), skipping any sent too recently. */
function buildProjectOf(state: ClockState, now: Date, buildable: readonly string[]): string | undefined {
  const sentAt = (project: string) => {
    const at = state.lastBuildAt?.[project];
    return at === undefined ? -Infinity : Date.parse(at);
  };
  return [...buildable].filter((project) => now.getTime() - sentAt(project) >= BUILD_AGAIN_AFTER_MS).sort((one, other) => sentAt(one) - sentAt(other))[0];
}

function lastAnyRoundAt(state: ClockState): number | null {
  const times = Object.values(state.lastRoundAt).map((at) => Date.parse(at));
  return times.length === 0 ? null : Math.max(...times);
}

/**
 * The one job the clock starts now: pulse when due, then an outreach slot that's
 * due, then build, then an improvement round or the money crew, taking turns
 * (money first when neither has run).
 */
export function nextJob(state: ClockState, now: Date, world: ClockWorld): ClockJob | null {
  if (world.scripts.has(PULSE_SCRIPT) && (state.lastPulseAt === null || now.getTime() - Date.parse(state.lastPulseAt) >= PULSE_EVERY_MS)) {
    return { kind: "script", script: PULSE_SCRIPT };
  }
  const slot = dueSlots(state, now, world.scripts)[0];
  if (slot !== undefined) return { kind: "script", script: slot.script };
  const build = buildProjectOf(state, now, world.buildable);
  if (build !== undefined) return { kind: "build", project: build };
  const round = roundProjectOf(state, world.roundable);
  const money = world.scripts.has(MONEY_SCRIPT);
  if (round === undefined) return money ? { kind: "script", script: MONEY_SCRIPT } : null;
  const lastRound = lastAnyRoundAt(state);
  const roundsTurn = !money || (state.lastMoneyAt !== null && (lastRound === null || lastRound <= Date.parse(state.lastMoneyAt)));
  return roundsTurn ? { kind: "round", project: round } : { kind: "script", script: MONEY_SCRIPT };
}

function roundStamped(state: ClockState, project: string, now: Date): ClockState {
  return { ...state, lastRoundAt: { ...state.lastRoundAt, [project]: now.toISOString() } };
}

/** The state after `job` started: a pulse is stamped, and every due slot of the same script counts as run today. */
export function startedState(state: ClockState, job: ClockJob, now: Date, pid: number | null, scripts: ReadonlySet<string>): ClockState {
  const running: ClockRunning = { job, startedAt: now.toISOString(), pid };
  if (job.kind === "build") return { ...state, running };
  if (job.kind === "round") return { ...roundStamped(state, job.project, now), running };
  if (job.script === MONEY_SCRIPT) return { ...state, lastMoneyAt: now.toISOString(), running };
  if (job.script === PULSE_SCRIPT) return { ...state, lastPulseAt: now.toISOString(), running };
  const slotsRan = { ...state.slotsRan };
  for (const slot of dueSlots(state, now, scripts)) if (slot.script === job.script) slotsRan[slotKeyOf(slot)] = dayOf(now);
  return { ...state, slotsRan, running };
}

export type ClockDoors = {
  now: Date;
  state: ClockState;
  world: () => ClockWorld;
  /** Why crew work can't start now (the step 68 gate), or null when it can. */
  resting: () => string | null;
  stillRunning: (running: ClockRunning, now: Date) => boolean;
  startBuild: (project: string) => { started: true } | { started: false; reason: string };
  startRound: (project: string) => { started: true } | { started: false; reason: string };
  startScript: (script: string) => number;
  save: (state: ClockState) => void;
};

export type ClockOutcome =
  | { outcome: "started"; job: ClockJob; words: string }
  | { outcome: "busy" | "resting" | "idle" | "not_started"; words: string };

function jobWords(job: ClockJob): string {
  if (job.kind === "build") return `/parallel in ${job.project}`;
  return job.kind === "round" ? `an improvement round in ${job.project}` : job.script;
}

/** One tick of the clock: starts at most one job. */
export function tickClock(doors: ClockDoors): ClockOutcome {
  const { now } = doors;
  const running = doors.state.running;
  if (running !== null && doors.stillRunning(running, now)) return { outcome: "busy", words: `${jobWords(running.job)} is still running.` };
  const state = running === null ? doors.state : { ...doors.state, running: null };
  // A finished run is forgotten even on a tick that starts nothing.
  const forgetFinished = () => {
    if (running !== null) doors.save(state);
  };
  const resting = doors.resting();
  if (resting !== null) {
    forgetFinished();
    return { outcome: "resting", words: resting };
  }
  const world = doors.world();
  const job = nextJob(state, now, world);
  if (job === null) {
    forgetFinished();
    return { outcome: "idle", words: "Nothing to start: no house has a step ready or is done enough for a round, and no crew script is set up." };
  }
  let pid: number | null = null;
  if (job.kind === "build") {
    const sent = doors.startBuild(job.project);
    const stamped = { ...state, lastBuildAt: { ...state.lastBuildAt, [job.project]: now.toISOString() } };
    if (!sent.started) {
      doors.save(stamped);
      return { outcome: "not_started", words: sent.reason };
    }
    doors.save(startedState(stamped, job, now, pid, world.scripts));
    return { outcome: "started", job, words: `Started ${jobWords(job)}.` };
  } else if (job.kind === "round") {
    const sent = doors.startRound(job.project);
    if (!sent.started) {
      // Stamped anyway, so one project that can't take a round doesn't block the others.
      doors.save(roundStamped(state, job.project, now));
      return { outcome: "not_started", words: sent.reason };
    }
  } else {
    pid = doors.startScript(job.script);
  }
  doors.save(startedState(state, job, now, pid, world.scripts));
  return { outcome: "started", job, words: `Started ${jobWords(job)}.` };
}

export function clockStateFileOf(chatsFolder: string): string {
  return join(dirname(chatsFolder), "crew-clock.json");
}

export function readClockState(file: string): ClockState {
  if (!existsSync(file)) return EMPTY_CLOCK_STATE;
  try {
    return { ...EMPTY_CLOCK_STATE, ...(JSON.parse(readFileSync(file, "utf8")) as Partial<ClockState>) };
  } catch {
    return EMPTY_CLOCK_STATE;
  }
}

/**
 * Every project the clock looks after: the street's houses first, then each
 * other project folder (the street only holds a few), never a frozen one.
 */
export function clockStreetOf(street: readonly StreetHouse[], others: readonly StreetHouse[], frozen: ReadonlySet<string>): StreetHouse[] {
  const named = new Set(street.map((house) => house.project));
  return [...street, ...others.filter((house) => !named.has(house.project))].filter((house) => !frozen.has(house.project));
}

/** A house /parallel can build now: some step is still to build (one built and waiting for the owner to try doesn't hold up the rest), and its chat is quiet. */
export function buildableHouses(desk: ChatDesk): string[] {
  return desk.street.flatMap((house) => {
    if (house.folder === undefined) return [];
    const { plan } = projectPlanOf(house.project, house.folder);
    if (typeof plan === "string") return [];
    if (!plan.steps.some((step) => step.state === "current" || step.state === "not yet")) return [];
    const chat = chatOfHouse(desk, house.project);
    return chat.running || chat.approvals.length > 0 ? [] : [house.project];
  });
}

function scriptNamesOf(repo: string): Set<string> {
  return new Set(Object.keys((JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts));
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const now = hubFrozenAt() ?? new Date();
  const chatsFolder = chatsFolderOf(hubDatabasePath());
  const stateFile = clockStateFileOf(chatsFolder);
  const repo = process.cwd();
  const live = deskNow();
  const desk = { ...live, now, street: clockStreetOf(live.street, projectFoldersUnder(projectsFoldersFrom()), frozenProjects()) };
  try {
    const outcome = tickClock({
      now,
      state: readClockState(stateFile),
      world: () => ({ buildable: buildableHouses(desk), roundable: roundableHouses(desk), scripts: scriptNamesOf(repo) }),
      resting: () => crewPausedWords(chatsFolder, now),
      stillRunning: (running, at) => {
        if (running.job.kind === "build") return isParallelRunning(chatsFolder, running.job.project);
        if (running.job.kind === "round") return isRoundRunning(chatsFolder, running.job.project);
        return running.pid !== null && pidAlive(running.pid) && at.getTime() - Date.parse(running.startedAt) < SCRIPT_RUNS_AT_MOST_MS;
      },
      startBuild: (project) => {
        const sent = runParallel(desk, project);
        return sent.sent ? { started: true } : { started: false, reason: sent.reason };
      },
      startRound: (project) => {
        const sent = startRound(desk, project);
        return sent.started ? { started: true } : { started: false, reason: sent.reason };
      },
      startScript: (script) => {
        mkdirSync(dirname(stateFile), { recursive: true });
        const log = openSync(join(dirname(stateFile), "crew-clock.log"), "a");
        const child = spawn("npm", ["run", "--silent", script], { cwd: repo, detached: true, stdio: ["ignore", log, log] });
        child.unref();
        if (child.pid === undefined) throw new Error(`${script} couldn't be started.`);
        return child.pid;
      },
      save: (state) => {
        mkdirSync(dirname(stateFile), { recursive: true });
        writeFileSync(stateFile, `${JSON.stringify(state, null, 2)}\n`);
      },
    });
    console.log(`${now.toISOString()} ${JSON.stringify(outcome)}`);
  } catch (problem) {
    console.error(problem instanceof Error ? problem.message : String(problem));
    process.exitCode = 1;
  }
}
