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

export type ClockJob = { kind: "build"; project: string } | { kind: "script"; script: string };

export type ClockRunning = { job: ClockJob; startedAt: string; pid: number | null };

export type ClockState = {
  lastPulseAt: string | null;
  /** Each outreach slot ("crew:email@15") with the day it last ran ("2026-12-14"). */
  slotsRan: Record<string, string>;
  running: ClockRunning | null;
};

/** What the clock can see right now: the houses /parallel could build, and package.json's script names. */
export type ClockWorld = { buildable: readonly string[]; scripts: ReadonlySet<string> };

export const EMPTY_CLOCK_STATE: ClockState = { lastPulseAt: null, slotsRan: {}, running: null };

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

/** The one job the clock starts now: pulse when due, then an outreach slot that's due, then build, then the money crew. */
export function nextJob(state: ClockState, now: Date, world: ClockWorld): ClockJob | null {
  if (world.scripts.has(PULSE_SCRIPT) && (state.lastPulseAt === null || now.getTime() - Date.parse(state.lastPulseAt) >= PULSE_EVERY_MS)) {
    return { kind: "script", script: PULSE_SCRIPT };
  }
  const slot = dueSlots(state, now, world.scripts)[0];
  if (slot !== undefined) return { kind: "script", script: slot.script };
  // Step 67's rounds take over here once they exist; until then build means /parallel.
  if (world.buildable.length > 0) return { kind: "build", project: world.buildable[0] };
  if (world.scripts.has(MONEY_SCRIPT)) return { kind: "script", script: MONEY_SCRIPT };
  return null;
}

/** The state after `job` started: a pulse is stamped, and every due slot of the same script counts as run today. */
export function startedState(state: ClockState, job: ClockJob, now: Date, pid: number | null, scripts: ReadonlySet<string>): ClockState {
  const running: ClockRunning = { job, startedAt: now.toISOString(), pid };
  if (job.kind === "build") return { ...state, running };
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
  startScript: (script: string) => number;
  save: (state: ClockState) => void;
};

export type ClockOutcome =
  | { outcome: "started"; job: ClockJob; words: string }
  | { outcome: "busy" | "resting" | "idle" | "not_started"; words: string };

function jobWords(job: ClockJob): string {
  return job.kind === "build" ? `/parallel in ${job.project}` : job.script;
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
    return { outcome: "idle", words: "Nothing to start: no house has a step ready and no crew script is set up." };
  }
  let pid: number | null = null;
  if (job.kind === "build") {
    const sent = doors.startBuild(job.project);
    if (!sent.started) {
      forgetFinished();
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

/** A house /parallel can build now: its next step not done is ready (not waiting on the owner), and its chat is quiet. */
export function buildableHouses(desk: ChatDesk): string[] {
  return desk.street.flatMap((house) => {
    if (house.folder === undefined) return [];
    const { plan } = projectPlanOf(house.project, house.folder);
    if (typeof plan === "string") return [];
    const next = plan.steps.find((step) => step.state !== "done");
    if (next === undefined || next.state === "waiting") return [];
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
  const desk = { ...deskNow(), now };
  try {
    const outcome = tickClock({
      now,
      state: readClockState(stateFile),
      world: () => ({ buildable: buildableHouses(desk), scripts: scriptNamesOf(repo) }),
      resting: () => crewPausedWords(chatsFolder, now),
      stillRunning: (running, at) =>
        running.job.kind === "build"
          ? isParallelRunning(chatsFolder, running.job.project)
          : running.pid !== null && pidAlive(running.pid) && at.getTime() - Date.parse(running.startedAt) < SCRIPT_RUNS_AT_MOST_MS,
      startBuild: (project) => {
        const sent = runParallel(desk, project);
        return sent.sent ? { started: true } : { started: false, reason: sent.reason };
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
