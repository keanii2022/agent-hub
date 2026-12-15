import { execFile, execFileSync } from "node:child_process";
import { readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import type { WakeableHouseEntry } from "../../config/houses";
import { houseOfFolder } from "../../lib/feed/translators/house-folders";
import type { ChatPlan } from "../../lib/village/chat";
import { houseNotePath } from "./house-notes";

// The status strip under the chat's header (step 60b): the current step, whether the
// work is pushed, and whether a server runs from the house's folder. Worked out by
// plain commands, no model, and kept for a short while so the chat's half-second
// asking doesn't run git and lsof every time. While a Parallel run goes (step 60d),
// the strip counts the crew at work instead.

/** Runs a program in a folder and gives back what it printed; null when it fails or isn't there. */
export type CommandRunner = (program: string, args: readonly string[], folder: string) => string | null;

export const commandRunner: CommandRunner = (program, args, folder) => {
  try {
    return execFileSync(program, args, { cwd: folder, encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
};

/** A CommandRunner that doesn't hold up the process while the program runs (the phone server, step 61c). */
export type AsyncCommandRunner = (program: string, args: readonly string[], folder: string) => Promise<string | null>;

export const asyncCommandRunner: AsyncCommandRunner = (program, args, folder) =>
  new Promise((done) => {
    execFile(program, args, { cwd: folder, encoding: "utf8", timeout: 3000 }, (problem, output) => done(problem === null ? output : null));
  });

export type GitState = { changed: number; ahead: number; hasUpstream: boolean };

/** `git status --porcelain=v1 -b`: the branch line, then one line per changed file. */
export function gitStateOf(output: string): GitState | null {
  const lines = output.split("\n").filter((line) => line !== "");
  const branch = lines[0];
  if (branch === undefined || !branch.startsWith("## ")) return null;
  const ahead = /\[(?:[^\]]*\s)?ahead (\d+)/.exec(branch);
  return { changed: lines.length - 1, ahead: ahead === null ? 0 : Number(ahead[1]), hasUpstream: branch.includes("...") && !/\[gone\]\s*$/.test(branch) };
}

export function gitWordsOf(state: GitState | null): string {
  if (state === null) return "no git";
  const parts: string[] = [];
  if (state.changed > 0) parts.push(`${state.changed} changed`);
  if (!state.hasUpstream) parts.push("not pushed yet");
  else if (state.ahead > 0) parts.push(`${state.ahead} to push`);
  return parts.length === 0 ? "pushed" : parts.join(" · ");
}

/** A day as git's --date=short writes it, in local time: "2026-12-12". */
function localDayOf(ms: number): string {
  const day = new Date(ms);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
}

const DAY_MS = 86_400_000;

/**
 * Fun numbers from `git log --format=%cd --date=short` (one day per commit, newest first):
 * saves today, the run of days in a row with a save, which day of the project it is, and all saves.
 */
export function funWordsOf(log: string, now: number): string {
  const days = log.split("\n").filter((line) => /^\d{4}-\d{2}-\d{2}$/.test(line));
  if (days.length === 0) return "";
  const today = localDayOf(now);
  const saved = new Set(days);
  const parts: string[] = [];
  const todayCount = days.filter((day) => day === today).length;
  if (todayCount > 0) parts.push(`${todayCount} ${todayCount === 1 ? "save" : "saves"} today`);
  let streak = 0;
  // A streak still counts when today has no save yet: it runs up to yesterday.
  // Stepped by calendar day from noon: a 23 or 25 hour day (clock change) never skips or repeats a day.
  const at = new Date(now);
  at.setHours(12, 0, 0, 0);
  if (!saved.has(today)) at.setDate(at.getDate() - 1);
  for (; saved.has(localDayOf(at.getTime())); at.setDate(at.getDate() - 1)) streak++;
  if (streak >= 2) parts.push(`${streak}-day streak`);
  const first = days[days.length - 1]!;
  const age = Math.round((Date.parse(`${today}T12:00:00`) - Date.parse(`${first}T12:00:00`)) / DAY_MS) + 1;
  parts.push(`day ${age}`, `${days.length.toLocaleString("en-US")} ${days.length === 1 ? "save" : "saves"} total`);
  return parts.join(" · ");
}

/** `lsof -Fpn` output as one record per file: the process it belongs to and the file's name. */
function lsofRecordsOf(output: string): { pid: number; name: string }[] {
  const records: { pid: number; name: string }[] = [];
  let pid = -1;
  for (const line of output.split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1));
    else if (line.startsWith("n") && pid > 0) records.push({ pid, name: line.slice(1) });
  }
  return records;
}

/** Listening TCP ports by process, from `lsof -nP -iTCP -sTCP:LISTEN -Fpn` ("n*:3000", "n[::1]:5173"). */
export function listeningPortsOf(output: string): { pid: number; port: number }[] {
  return lsofRecordsOf(output).flatMap(({ pid, name }) => {
    const port = /:(\d+)$/.exec(name);
    return port === null ? [] : [{ pid, port: Number(port[1]) }];
  });
}

/** Each process's working folder, from `lsof -a -d cwd -p <pids> -Fpn`. */
export function workingFoldersOf(output: string): Map<number, string> {
  return new Map(lsofRecordsOf(output).map(({ pid, name }) => [pid, name]));
}

function isInside(path: string, folder: string): boolean {
  return path === folder || path.startsWith(folder.endsWith("/") ? folder : `${folder}/`);
}

/** The lowest port a process running from inside `folder` listens on; null for none. */
export function serverPortIn(folder: string, run: CommandRunner): number | null {
  const listening = listeningPortsOf(run("lsof", LISTENING_ARGS, folder) ?? "");
  if (listening.length === 0) return null;
  return lowestPortIn(listening, run("lsof", cwdArgsOf(listening), folder) ?? "", folder);
}

async function serverPortInAsync(folder: string, run: AsyncCommandRunner): Promise<number | null> {
  const listening = listeningPortsOf((await run("lsof", LISTENING_ARGS, folder)) ?? "");
  if (listening.length === 0) return null;
  return lowestPortIn(listening, (await run("lsof", cwdArgsOf(listening), folder)) ?? "", folder);
}

/** The dev server port of the house in `folder` right now, the same way the status line finds it. */
export function devServerPortOf(folder: string, run: AsyncCommandRunner = asyncCommandRunner): Promise<number | null> {
  return serverPortInAsync(realFolderOf(folder), run);
}

const LISTENING_ARGS = ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpn"];

function cwdArgsOf(listening: readonly { pid: number }[]): string[] {
  return ["-a", "-d", "cwd", "-p", [...new Set(listening.map(({ pid }) => pid))].join(","), "-Fpn"];
}

function lowestPortIn(listening: readonly { pid: number; port: number }[], cwdOutput: string, folder: string): number | null {
  const folders = workingFoldersOf(cwdOutput);
  const ports = listening.filter(({ pid }) => isInside(folders.get(pid) ?? "", folder)).map(({ port }) => port);
  return ports.length === 0 ? null : Math.min(...ports);
}

function stepWordsOf(plan: ChatPlan): string | null {
  if (plan === null) return null;
  if (plan.done === plan.total) return "all steps done";
  const step = plan.current ?? plan.next[0];
  return step === undefined ? null : `Step ${step.number}`;
}

/** The strip as one line: "Step 60 · 2 to push · server :3000 up". */
export function statusLineOf(plan: ChatPlan, git: string, port: number | null): string {
  const server = port === null ? "no server" : `server :${port} up`;
  return [stepWordsOf(plan), git, server].filter((part) => part !== null).join(" · ");
}

/**
 * How many crew runs are at work in the house right now, from the crew file the
 * village reads (crew-hook.mjs keeps it). Each copy counts: three Hexx workers are 3.
 * A run's folder decides its house, as in the village; a missing or broken file is 0.
 */
export function workingCrewIn(crewFile: string | null, project: string, houses: readonly WakeableHouseEntry[]): number {
  if (crewFile === null) return 0;
  let open: unknown;
  try {
    open = (JSON.parse(readFileSync(crewFile, "utf8")) as { open?: unknown }).open;
  } catch {
    return 0;
  }
  if (typeof open !== "object" || open === null) return 0;
  return Object.values(open).filter((run: { status?: unknown; cwd?: unknown; project?: unknown } | null) => {
    if (run?.status !== "working") return false;
    const byFolder = typeof run.cwd === "string" && run.cwd !== "" ? houseOfFolder(run.cwd, houses) : null;
    return (byFolder ?? run.project) === project;
  }).length;
}

/** The strip while a Parallel run goes: "parallel · 2 working". */
export function parallelLineOf(working: number): string {
  return `parallel · ${working} working`;
}

/** lsof gives a process's folder with links followed, so the house's folder is compared the same way. */
function realFolderOf(folder: string): string {
  try {
    return realpathSync(folder);
  } catch {
    return folder;
  }
}

/** How long a worked-out git and server state is reused, unless the chat has moved on since. */
export const STATUS_KEPT_MS = 15_000;

type KeptStatus = { key: string; at: number; git: string; port: number | null; fun?: string };

const GIT_ARGS = ["status", "--porcelain=v1", "-b"];
const LOG_ARGS = ["log", "--format=%cd", "--date=short"];

function statusFileOf(place: { chatsFolder: string; project: string }): string {
  return houseNotePath(place.chatsFolder, place.project, ".status.json");
}

/** The kept git and server state, or null when there is none, it's too old, or the chat has moved on. */
function keptStatusIn(file: string, key: string, now: number): KeptStatus | null {
  let kept: KeptStatus;
  try {
    kept = JSON.parse(readFileSync(file, "utf8")) as KeptStatus;
  } catch {
    return null;
  }
  if (kept === null || kept.key !== key || !Number.isFinite(kept.at) || now - kept.at >= STATUS_KEPT_MS || now < kept.at) return null;
  return kept;
}

function keepStatus(file: string, kept: KeptStatus): void {
  try {
    const draft = `${file}.${process.pid}.draft`;
    writeFileSync(draft, JSON.stringify(kept));
    renameSync(draft, file);
  } catch {
    // A strip that can't be kept is worked out again next time; the chat still shows it.
  }
}

/**
 * The status line for the house in `folder`. Git and the server are reused from
 * `<house>.status.json` while younger than STATUS_KEPT_MS and `key` (what the
 * chat looks like now) is the same, so a reply that ends shows fresh.
 */
export function chatStatusOf(
  place: { chatsFolder: string; project: string; folder: string },
  plan: ChatPlan,
  key: string,
  { now = Date.now(), run = commandRunner }: { now?: number; run?: CommandRunner } = {},
): string {
  const file = statusFileOf(place);
  let kept = keptStatusIn(file, key, now);
  if (kept === null) {
    kept = {
      key,
      at: now,
      git: gitWordsOf(gitStateOf(run("git", GIT_ARGS, place.folder) ?? "")),
      port: serverPortIn(realFolderOf(place.folder), run),
      fun: funWordsOf(run("git", LOG_ARGS, place.folder) ?? "", now),
    };
    keepStatus(file, kept);
  }
  return withFun(statusLineOf(plan, kept.git, kept.port), kept.fun);
}

function withFun(line: string, fun: string | undefined): string {
  return fun === undefined || fun === "" ? line : `${line} · ${fun}`;
}

/** Status lines being worked out right now, so reads that arrive together share one git and lsof run. */
const workingOut = new Map<string, Promise<KeptStatus>>();

/** chatStatusOf without blocking: the phone server answers Stop and Allow while git runs. */
export async function chatStatusOfAsync(
  place: { chatsFolder: string; project: string; folder: string },
  plan: ChatPlan,
  key: string,
  { now = Date.now(), run = asyncCommandRunner }: { now?: number; run?: AsyncCommandRunner } = {},
): Promise<string> {
  const file = statusFileOf(place);
  let kept = keptStatusIn(file, key, now);
  if (kept === null) {
    const id = `${file}\n${key}`;
    let working = workingOut.get(id);
    if (working === undefined) {
      working = Promise.all([run("git", GIT_ARGS, place.folder), serverPortInAsync(realFolderOf(place.folder), run), run("git", LOG_ARGS, place.folder)])
        .then(([git, port, log]) => {
          const fresh = { key, at: now, git: gitWordsOf(gitStateOf(git ?? "")), port, fun: funWordsOf(log ?? "", now) };
          keepStatus(file, fresh);
          return fresh;
        })
        .finally(() => workingOut.delete(id));
      workingOut.set(id, working);
    }
    kept = await working;
  }
  return withFun(statusLineOf(plan, kept.git, kept.port), kept.fun);
}
