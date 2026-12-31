// How a crew job ended (step 189). The clock only ever wrote down that a job
// started, so the Jobs tab couldn't say more. Each end is read from what the run
// left behind (its done file, its last words), never guessed (H10): when nothing
// is left to read, it says so.

import { spawn as spawnChild } from "node:child_process";
import { mkdirSync, openSync } from "node:fs";
import { dirname, join } from "node:path";
import { appendCapped, jsonLinesOf } from "../../lib/hub/capped-log";
import { isSignedOutResult, SIGNED_OUT_WORDS } from "../../lib/hub/signed-out";
import { resultLineOf } from "./ask-claude";
import type { ClockJob, ClockRunning } from "./crew-clock";
import { closingWordsOf, fixRunOf, fixVerdictOf } from "./fix-report";
import { roundRunOf } from "./improve-round";
import { shortOf } from "./reply-short";
import { parallelRunOf, readJson, type LeftByRun } from "./talk-to-house";
import { limitNameOf } from "./window-budget";

export const JOB_ENDS_FILE = "ends.jsonl";
const SCRIPT_DONE_FILE = "crew-clock.script.json";
const WORDS_AT_MOST = 260;

/** `nothing`: it ran fine but had nothing to do. `going`: the clock moved on while it kept running. `unseen`: it's over, and nothing says how. */
export type JobEndHow = "finished" | "nothing" | "failed" | "out of time" | "stopped" | "going" | "unseen";
export type JobEnd = { how: JobEndHow; words: string | null; at: string | null };
export type JobEndEntry = Omit<JobEnd, "at"> & { at: string; startedAt: string; job: ClockJob };

const WORDS = {
  died: "It stopped partway, before it could say why.",
  error: "It stopped with an error.",
  limit: "Claude's limit ran out before it finished.",
};

type ScriptLeft = { pid: number; startedAt: string; exitCode?: number | null; finishedAt?: string; tail?: string };

const scriptDoneFileOf = (clockFile: string) => join(dirname(clockFile), SCRIPT_DONE_FILE);
const cut = (words: string) => (words.length <= WORDS_AT_MOST ? words : `${words.slice(0, WORDS_AT_MOST - 1).trimEnd()}…`);

/** Starts one of the clock's npm scripts so it outlives this process, logging beside the clock. Returns its process id. */
export function startClockScript(repo: string, clockFile: string, script: string, args: readonly string[]): number {
  mkdirSync(dirname(clockFile), { recursive: true });
  const log = openSync(join(dirname(clockFile), "crew-clock.log"), "a");
  const command = ["npm", "run", "--silent", script, ...(args.length === 0 ? [] : ["--", ...args])];
  const child = spawnChild(process.execPath, [join(repo, "scripts", "hub", "carry-script.mjs"), JSON.stringify({ command, doneFile: scriptDoneFileOf(clockFile) })], { cwd: repo, detached: true, stdio: ["ignore", log, log] });
  child.unref();
  if (child.pid === undefined) throw new Error(`${script} couldn't be started.`);
  return child.pid;
}

/** The lines a script ended on, without the log's times, stack traces or npm's own words. */
function linesOf(tail: string): string[] {
  return tail
    .split("\n")
    .map((line) => line.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z\s+/, "").trim())
    .filter((line) => line !== "" && !/^(at |npm |node:|Node\.js v|\(Use `node|[{}^~\s]+$)/.test(line));
}

const LEARNED = /^crew school: (\S+) (?:learned (.+?)|studied)(?:, made (.+?))?(?: \(missing: .*?\))?(?: Notion .*| New rule earned: .*)?$/;
const NOTHING_LEARNED = /^crew school: \S+ made nothing this time/;
const SAT_OUT = /\bskipped\b|sits this one out|nobody|no crew members/i;

export type ClassLeft = { member: string; learned: string | null; made: string[] };

/** What a finished class said it learned and made; null for any other line. */
export function classLeftOf(line: string): ClassLeft | null {
  const match = LEARNED.exec(line);
  if (match === null) return null;
  // "creations/click-steps/see-the-chair.md" is a file's place; the piece's name is enough on a phone.
  const made = (match[3] ?? "").split(", ").filter((path) => path !== "").map((path) => (path.split("/").at(-1) ?? path).replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " "));
  return { member: match[1], learned: match[2] ?? null, made };
}

function classWordsOf({ learned, made }: ClassLeft): string {
  return [learned === null ? null : `Learned: ${learned}`, made.length === 0 ? null : `Made: ${made.join(", ")}.`].filter(Boolean).join(" ") || "Studied.";
}

export function scriptEndOf(left: ScriptLeft | null, running: Pick<ClockRunning, "pid" | "startedAt">): JobEnd {
  if (left === null || left.pid !== running.pid) return { how: "unseen", words: null, at: null };
  if (left.finishedAt === undefined) return { how: "failed", words: WORDS.died, at: null };
  const at = left.finishedAt;
  const lines = linesOf(left.tail ?? "");
  if (left.exitCode !== 0) {
    const said = lines.join("\n");
    return { how: "failed", words: limitNameOf(said) !== null ? WORDS.limit : WORDS.error, at };
  }
  const learned = lines.map(classLeftOf).find((each) => each !== null);
  if (learned !== undefined && learned !== null) return { how: "finished", words: cut(classWordsOf(learned)), at };
  if (lines.some((line) => NOTHING_LEARNED.test(line))) return { how: "failed", words: "The class made nothing this time, so nothing was saved.", at };
  if (lines.length > 0 && lines.every((line) => SAT_OUT.test(line))) return { how: "nothing", words: cut(lines.join(" ")), at };
  return { how: "finished", words: lines.length === 0 ? null : cut(lines.at(-1)!), at };
}

export function claudeRunEndOf(left: LeftByRun | null, running: Pick<ClockRunning, "startedAt">): JobEnd {
  // A newer run in the same project writes over the older one's files.
  if (left === null || Math.abs(Date.parse(left.startedAt) - Date.parse(running.startedAt)) > 60_000) return { how: "unseen", words: null, at: null };
  const { ended } = left;
  if (ended === null) return { how: "failed", words: WORDS.died, at: null };
  const at = ended.finishedAt ?? null;
  if (ended.stopped === "timeout") return { how: "out of time", words: null, at };
  if (ended.stopped === "owner") return { how: "stopped", words: null, at };
  const resultLine = resultLineOf(left.stream);
  const closing = closingWordsOf(left.stream);
  const failed = ended.exitCode !== 0 || saysError(resultLine);
  if (!failed) return { how: "finished", words: cut(shortOf(closing).split("\n").join(" ")) || null, at };
  if (isSignedOutResult(resultLine)) return { how: "failed", words: SIGNED_OUT_WORDS, at };
  if (limitNameOf(`${closing}\n${left.log}`) !== null) return { how: "failed", words: WORDS.limit, at };
  return { how: "failed", words: cut(shortOf(closing).split("\n")[0]) || WORDS.error, at };
}

/** A fix closes on its own FIXED or NEEDS YOU line, which says more than its exit code. */
function fixEndOf(left: LeftByRun | null, running: Pick<ClockRunning, "startedAt">): JobEnd {
  const end = claudeRunEndOf(left, running);
  const verdict = left === null || end.how !== "finished" ? null : fixVerdictOf(closingWordsOf(left.stream));
  return verdict === null ? end : { ...end, how: verdict.fixed ? "finished" : "failed", words: cut(verdict.note) };
}

function saysError(resultLine: string | null): boolean {
  if (resultLine === null) return false;
  try {
    return (JSON.parse(resultLine) as { is_error?: unknown } | null)?.is_error === true;
  } catch {
    return false;
  }
}

/** How a job that isn't running any more ended. */
export function jobEndOf(chatsFolder: string, clockFile: string, running: ClockRunning): JobEnd {
  const { job } = running;
  if (job.kind === "build") return claudeRunEndOf(parallelRunOf(chatsFolder, job.project), running);
  if (job.kind === "round") return claudeRunEndOf(roundRunOf(chatsFolder, job.project), running);
  if (job.kind === "fix") return fixEndOf(fixRunOf(chatsFolder), running);
  return scriptEndOf(readJson<ScriptLeft>(scriptDoneFileOf(clockFile)), running);
}

export function logJobEnd(movesFolder: string, running: ClockRunning, end: JobEnd): void {
  mkdirSync(movesFolder, { recursive: true });
  appendCapped(join(movesFolder, JOB_ENDS_FILE), { ...end, at: end.at ?? new Date().toISOString(), startedAt: running.startedAt, job: running.job } satisfies JobEndEntry);
}

/** What's known of each job started by the clock, by when it started: still going, or how it ended. */
export type JobOutcomes = ReadonlyMap<string, "running" | JobEnd>;

export function jobOutcomesOf(places: { chatsFolder: string; clockFile: string; movesFolder: string }, running: ClockRunning | null, stillRunning: (running: ClockRunning) => boolean, since: Date): JobOutcomes {
  const outcomes = new Map<string, "running" | JobEnd>(jobEndsSince(places.movesFolder, since).map(({ startedAt, how, words, at }) => [startedAt, { how, words, at }]));
  // The clock only notices an end at its next tick, up to 15 minutes on, so the newest job is read right now.
  if (running !== null) outcomes.set(running.startedAt, stillRunning(running) ? "running" : jobEndOf(places.chatsFolder, places.clockFile, running));
  return outcomes;
}

export function jobEndsSince(movesFolder: string, since: Date): JobEndEntry[] {
  return jsonLinesOf<JobEndEntry>(join(movesFolder, JOB_ENDS_FILE), since);
}
