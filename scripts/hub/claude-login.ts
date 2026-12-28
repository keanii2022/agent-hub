// What the hub knows about the Mac's Claude login. It never sees or keeps the login itself: it reads how its own
// runs ended, and asks `claude auth status`, which costs nothing. Signing in is always the owner's to do.

import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { appendCapped, jsonLinesOf } from "../../lib/hub/capped-log";
import { hubLogFileOf, type HubLogEntry } from "../../lib/hub/hub-log";
import { isSignedOutResult, SIGNED_OUT_NOTICE, SIGNED_OUT_WORDS, signedOutFrom, type SignedOut } from "../../lib/hub/signed-out";
import type { PushPayload } from "./push";
import { crewPausedWords, ownerPausedWords } from "./window-budget";

/** How runs that never reach the hub log ended (school, the money crew, outreach, the crew's picks), only when it says something new about the login. */
const LOGIN_LOG = "claude-login.jsonl";
const SAID_OUT_FILE = "claude-login-said-out.json";
const TOLD_FILE = "claude-login-told.json";
const LOOKS_BACK_MS = 8 * 24 * 60 * 60 * 1000;
const STATUS_TIMEOUT_MS = 15_000;
/** When `claude auth status` can't be trusted to notice, one run is let through this often to find out. */
export const SIGNED_OUT_RETRY_MS = 60 * 60 * 1000;

const LOGIN_ASKED_AT_MOST_EVERY_MS = 30_000;
let lastAsked: { at: number; signedIn: boolean | null } | null = null;

/** The same answer for a few seconds: the phone asks on every look, and the command holds the hub up while it runs. */
function claudeSaidSignedIn(): boolean | null {
  if (lastAsked === null || Date.now() - lastAsked.at > LOGIN_ASKED_AT_MOST_EVERY_MS) lastAsked = { at: Date.now(), signedIn: claudeSaysSignedIn() };
  return lastAsked.signedIn;
}

export function signedOutNow(dataFolder: string, now: Date = new Date()): SignedOut | null {
  const since = new Date(now.getTime() - LOOKS_BACK_MS);
  const runs = jsonLinesOf<HubLogEntry>(hubLogFileOf(dataFolder), since).filter((entry) => entry.kind === "run_finished");
  return signedOutFrom([...runs, ...jsonLinesOf<HubLogEntry>(join(dataFolder, LOGIN_LOG), since)]);
}

/** Notes what a run outside the hub log says about the login, from its result line (`resultLineOf` in ask-claude.ts). */
export function noteLoginOf(dataFolder: string, line: string | null, now: Date = new Date()): void {
  if (line === null) return;
  const note = (outcome: "ok" | "failed", error?: string) => appendCapped(join(dataFolder, LOGIN_LOG), { at: now.toISOString(), kind: "claude_login", outcome, ...(error !== undefined && { error }) });
  let ended: { is_error?: unknown; result?: unknown } | null;
  try {
    ended = JSON.parse(line) as typeof ended;
  } catch {
    return;
  }
  if (isSignedOutResult(line)) note("failed", String(ended?.result).slice(0, 300));
  else if (ended?.is_error === false && signedOutNow(dataFolder, now) !== null) note("ok");
}

/** What `claude auth status` says, or null when it can't be read. */
export function claudeSaysSignedIn(environment: NodeJS.ProcessEnv = process.env): boolean | null {
  const run = spawnSync("claude", ["auth", "status"], { encoding: "utf8", timeout: STATUS_TIMEOUT_MS, env: environment });
  try {
    const { loggedIn } = JSON.parse(run.stdout ?? "") as { loggedIn?: unknown };
    return typeof loggedIn === "boolean" ? loggedIn : null;
  } catch {
    return null;
  }
}

function savedTime(file: string): string {
  try {
    const { at } = JSON.parse(readFileSync(file, "utf8")) as { at?: unknown };
    return typeof at === "string" ? at : "";
  } catch {
    return "";
  }
}

function saveTime(file: string, now: Date): boolean {
  try {
    writeFileSync(file, JSON.stringify({ at: now.toISOString() }));
    return true;
  } catch {
    return false;
  }
}

/**
 * Why the crew clock shouldn't start a Claude run because of the login, or null when it can. Once the status has
 * said "signed out" and then says "signed in", work goes on at once. A status that says "signed in" while runs
 * keep failing isn't believed: then one try an hour finds out.
 */
export function signedOutPause(dataFolder: string, now: Date, saysSignedIn: () => boolean | null = claudeSaysSignedIn): string | null {
  const out = signedOutNow(dataFolder, now);
  if (out === null) return null;
  const saidOutFile = join(dataFolder, SAID_OUT_FILE);
  const signedIn = saysSignedIn();
  if (signedIn === false) {
    saveTime(saidOutFile, now);
    return SIGNED_OUT_WORDS;
  }
  if (signedIn === true && savedTime(saidOutFile) > out.lastAt) return null;
  return now.getTime() - Date.parse(out.lastAt) >= SIGNED_OUT_RETRY_MS ? null : SIGNED_OUT_WORDS;
}

export const SIGNED_OUT_PUSH: PushPayload = { title: "The hub is signed out of Claude", body: `Its jobs can't run. ${SIGNED_OUT_NOTICE.fix} ${SIGNED_OUT_NOTICE.command}.`, house: "" };

/** True once per sign-out, even when the hub restarts in between. One it can't write down isn't told, or it would buzz on every check. */
export function shouldTellSignedOut(dataFolder: string, out: SignedOut, now: Date = new Date()): boolean {
  const file = join(dataFolder, TOLD_FILE);
  return savedTime(file) < out.since && saveTime(file, now);
}

/** The sign-in half on its own, for a run that keeps its own words about the limits. */
export function signedOutWait(chatsFolder: string, now: Date): string | null {
  return signedOutPause(dirname(chatsFolder), now, claudeSaidSignedIn);
}

/** Why a run Keani taps for can't start now, or null when it can: said before it starts, not after it fails. */
export function ownRunPausedWords(chatsFolder: string, now: Date): string | null {
  return signedOutWait(chatsFolder, now) ?? ownerPausedWords(chatsFolder, now);
}

/** The same for a crew job, which also keeps to the crew's share. */
export function crewRunPausedWords(chatsFolder: string, now: Date): string | null {
  return signedOutWait(chatsFolder, now) ?? crewPausedWords(chatsFolder, now);
}
