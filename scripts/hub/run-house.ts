import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { HouseWake, WakeableHouseEntry } from "../../config/houses";
import { hubDatabasePath } from "../../lib/hub";
import { isForSale } from "../../lib/village/houses/list";
import { houseNotePath } from "./house-notes";

// What `npm run hub:run` does, kept apart from the command so tests can hand
// it their own houses, runs folder and launcher. Nothing here runs by itself:
// a run starts only when the owner presses a house's run button (H1).
// It keeps its own small notes in the hub's runs folder and never touches the
// project: it only starts the project's own door (H3).

export type RunOutcome = {
  outcome: "started" | "still_running" | "no_way_to_wake" | "not_understood" | "not_started" | "resting";
  words: string;
};

export type RunStatus = { project: string; lastRanAt: string | null; running: boolean };

/** One run to start: what to run, where, and where the run's end gets written. */
export type RunToLaunch = {
  runId: string;
  folder: string;
  command: readonly string[];
  doneFile: string;
  logFile: string;
};

/** Starts a run without waiting for it and returns the process id that watches it until it ends. */
export type RunLauncher = (run: RunToLaunch) => number;

export type RunDesk = {
  houses: readonly WakeableHouseEntry[];
  runsFolder: string;
  launch: RunLauncher;
  now: Date;
  /** Why no new crew work may start now (the crew's window share is used), or null. */
  resting?: () => string | null;
};

type StartedRun = { runId: string; startedAt: string; pid: number };
type EndedRun = { runId: string };

/** The hub's own notes about runs, next to its record (git-ignored with it). */
export function hubRunsFolder(): string {
  return join(dirname(hubDatabasePath()), "runs");
}

export const NOT_UNDERSTOOD_WORDS = "The run button sent something the hub didn't understand, so nothing was started.";

function runFiles(runsFolder: string, project: string) {
  return {
    started: houseNotePath(runsFolder, project, ".started.json"),
    done: houseNotePath(runsFolder, project, ".done.json"),
    log: houseNotePath(runsFolder, project, ".log"),
    starting: houseNotePath(runsFolder, project, ".starting"),
  };
}

function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return null;
  }
}

function writeWhole(path: string, body: unknown): void {
  const draft = `${path}.draft`;
  writeFileSync(draft, JSON.stringify(body));
  renameSync(draft, path);
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (problem) {
    // EPERM: the process is there, it just belongs to someone else.
    return (problem as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** A run is still going while its end isn't written and whatever watches it is alive. */
function isRunning(started: StartedRun | null, ended: EndedRun | null): boolean {
  if (started === null) return false;
  if (ended?.runId === started.runId) return false;
  return isAlive(started.pid);
}

function wakeOf(houses: readonly WakeableHouseEntry[], project: string): HouseWake | null {
  const house = houses.find((entry) => !isForSale(entry) && entry.project === project);
  return house?.wake ?? null;
}

/** The command a wake runs. A Claude session is started headless, in the project's folder, with the house's prompt. */
export function commandOfWake(wake: HouseWake): readonly string[] {
  return wake.kind === "claude session" ? ["claude", "-p", wake.prompt] : wake.command;
}

/** When each house that can be woken last ran, and whether a run is going. Only reads. */
export function runStatus(houses: readonly WakeableHouseEntry[], runsFolder: string): RunStatus[] {
  return houses.flatMap((entry) => {
    if (isForSale(entry) || entry.wake === undefined) return [];
    const files = runFiles(runsFolder, entry.project);
    const started = readJson<StartedRun>(files.started);
    return [{ project: entry.project, lastRanAt: started?.startedAt ?? null, running: isRunning(started, readJson<EndedRun>(files.done)) }];
  });
}

/** One press: starts one run of the house's own door, unless one is still going. */
export function startRun(desk: RunDesk, args: readonly string[]): RunOutcome {
  if (args.length !== 1 || typeof args[0] !== "string") return { outcome: "not_understood", words: NOT_UNDERSTOOD_WORDS };
  const project = args[0];
  const resting = desk.resting?.() ?? null;
  if (resting !== null) return { outcome: "resting", words: resting };
  const wake = wakeOf(desk.houses, project);
  if (wake === null) {
    return { outcome: "no_way_to_wake", words: `${project} has no way to wake its agent, so nothing was started.` };
  }

  mkdirSync(desk.runsFolder, { recursive: true });
  const files = runFiles(desk.runsFolder, project);
  const stillRunning: RunOutcome = { outcome: "still_running", words: `${project}'s agent is still running. Nothing new was started.` };
  try {
    // Making a folder either works or fails as one step, so two presses at once can't both get past here.
    mkdirSync(files.starting);
  } catch {
    return stillRunning;
  }
  try {
    if (isRunning(readJson<StartedRun>(files.started), readJson<EndedRun>(files.done))) return stillRunning;
    const runId = randomUUID();
    const pid = desk.launch({ runId, folder: wake.folder, command: commandOfWake(wake), doneFile: files.done, logFile: files.log });
    writeWhole(files.started, { runId, startedAt: desk.now.toISOString(), pid } satisfies StartedRun);
    return { outcome: "started", words: `${project}'s agent is running.` };
  } finally {
    rmdirSync(files.starting);
  }
}

// Like the other scripts, this works from the repo's top folder.
const CARRIER = join(process.cwd(), "scripts", "hub", "carry-run.mjs");

/** The launcher the command uses: a detached watcher (carry-run.mjs) starts the agent and writes its end. */
export function carryingLauncher(environment: NodeJS.ProcessEnv = process.env): RunLauncher {
  return ({ runId, folder, command, doneFile, logFile }) => {
    const carrier = spawn(process.execPath, [CARRIER, JSON.stringify({ runId, folder, command, doneFile, logFile })], {
      detached: true,
      stdio: "ignore",
      env: environment,
    });
    carrier.unref();
    if (carrier.pid === undefined) throw new Error("The run couldn't be started.");
    return carrier.pid;
  };
}
