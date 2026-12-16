// The crew's share of each 5-hour usage window (step 68). The hub never reads
// the account's usage directly: every `claude -p` run prints a rate_limit_event
// with the five-hour window's use so far, and the newest one seen is the
// reading. Past the share, no new crew work starts until the window resets,
// so the rest stays free for the owner's own Claude use.

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** How much of each 5-hour window the crew may use. Tweak once it's been lived with. */
export const CREW_SHARE_OF_WINDOW = 0.6;

/** `used` runs 0 to 1; `resetsAt` is when the window starts over, in seconds since 1970. */
export type WindowUse = { used: number; resetsAt: number };

/** `pushed` is the owner letting the crew past its share for this window only; the account's own limit still stops it. */
export type CrewWindow = { used: number; share: number; resetsAt: number | null; paused: boolean; pushed: boolean };

const SAVED_FILE = "window-use.json";
const PUSH_FILE = "window-push.json";
const STREAM_ENDING = ".stream.jsonl";

function useOfEvent(line: string): WindowUse | null {
  if (!line.includes("rate_limit_event")) return null;
  try {
    const event = JSON.parse(line) as { type?: unknown; rate_limit_info?: Record<string, any> };
    if (event.type !== "rate_limit_event" || typeof event.rate_limit_info !== "object" || event.rate_limit_info === null) return null;
    const info = event.rate_limit_info;
    const window = info.unifiedWindows?.five_hour ?? (info.rateLimitType === "five_hour" ? info : null);
    if (window === null || typeof window !== "object" || typeof window.resetsAt !== "number") return null;
    const used = window.status === "rejected" ? 1 : window.utilization;
    if (typeof used !== "number" || !Number.isFinite(used)) return null;
    return { used: Math.min(Math.max(used, 0), 1), resetsAt: window.resetsAt };
  } catch {
    return null;
  }
}

/** A window's use only climbs, so the later window wins, then the higher reading within one. */
export function newerUse(a: WindowUse | null, b: WindowUse | null): WindowUse | null {
  if (a === null) return b;
  if (b === null) return a;
  if (a.resetsAt !== b.resetsAt) return a.resetsAt > b.resetsAt ? a : b;
  return a.used >= b.used ? a : b;
}

/** The newest five-hour reading in a run's stream-json output. */
export function windowUseInStream(text: string): WindowUse | null {
  let newest: WindowUse | null = null;
  for (const line of text.split("\n")) newest = newerUse(newest, useOfEvent(line));
  return newest;
}

function readText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

function savedUse(chatsFolder: string): WindowUse | null {
  try {
    const saved = JSON.parse(readText(join(chatsFolder, SAVED_FILE))) as WindowUse;
    return typeof saved.used === "number" && typeof saved.resetsAt === "number" ? saved : null;
  } catch {
    return null;
  }
}

/** Keeps a stream's reading before the stream is emptied for the next reply. */
export function rememberWindowUse(chatsFolder: string, streamText: string): void {
  const saved = savedUse(chatsFolder);
  const newest = newerUse(saved, windowUseInStream(streamText));
  if (newest !== null && newest !== saved && existsSync(chatsFolder)) writeFileSync(join(chatsFolder, SAVED_FILE), JSON.stringify(newest));
}

function streamsOf(chatsFolder: string): string[] {
  const hallStream = join(dirname(chatsFolder), "hall", "reply.stream.jsonl");
  try {
    return [...readdirSync(chatsFolder).filter((name) => name.endsWith(STREAM_ENDING)).map((name) => join(chatsFolder, name)), hallStream];
  } catch {
    return [hallStream];
  }
}

/** The newest reading from the saved one and every reply stream; a window that has reset reads as unused. */
export function crewWindowOf(chatsFolder: string, now: Date, share = CREW_SHARE_OF_WINDOW): CrewWindow {
  let newest = savedUse(chatsFolder);
  for (const stream of streamsOf(chatsFolder)) newest = newerUse(newest, windowUseInStream(readText(stream)));
  if (newest === null || newest.resetsAt * 1000 <= now.getTime()) return { used: 0, share, resetsAt: null, paused: false, pushed: false };
  const pushed = pushedWindowOf(chatsFolder) === newest.resetsAt;
  return { used: newest.used, share, resetsAt: newest.resetsAt, paused: newest.used >= (pushed ? 1 : share), pushed };
}

function pushedWindowOf(chatsFolder: string): number | null {
  try {
    const saved = JSON.parse(readText(join(chatsFolder, PUSH_FILE))) as { resetsAt?: unknown };
    return typeof saved.resetsAt === "number" ? saved.resetsAt : null;
  } catch {
    return null;
  }
}

/** Lets the crew past its share until the current window resets; null when there's no window reading to push. */
export function pushCrewWindow(chatsFolder: string, now: Date, share = CREW_SHARE_OF_WINDOW): CrewWindow | null {
  const window = crewWindowOf(chatsFolder, now, share);
  if (window.resetsAt === null) return null;
  mkdirSync(chatsFolder, { recursive: true });
  writeFileSync(join(chatsFolder, PUSH_FILE), JSON.stringify({ resetsAt: window.resetsAt }));
  return crewWindowOf(chatsFolder, now, share);
}

export function unpushCrewWindow(chatsFolder: string, now: Date, share = CREW_SHARE_OF_WINDOW): CrewWindow {
  rmSync(join(chatsFolder, PUSH_FILE), { force: true });
  return crewWindowOf(chatsFolder, now, share);
}

export function clockWordsOf(resetsAt: number): string {
  return new Date(resetsAt * 1000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

/** Why new crew work can't start now, or null when it can. */
export function crewPausedWords(chatsFolder: string, now: Date, share = CREW_SHARE_OF_WINDOW): string | null {
  const window = crewWindowOf(chatsFolder, now, share);
  if (!window.paused || window.resetsAt === null) return null;
  if (window.pushed) return `This 5-hour window is used up, so the crew's resting. It picks back up at ${clockWordsOf(window.resetsAt)}.`;
  return `The crew's used its ${Math.round(share * 100)}% of this 5-hour window, so it's resting. It picks back up at ${clockWordsOf(window.resetsAt)}.`;
}

/**
 * Why Keani's own hall or house message can't start now, or null when it can.
 * The crew's share only saves room for Keani's own use, so this stops only
 * when the whole window is used up.
 */
export function ownerPausedWords(chatsFolder: string, now: Date): string | null {
  const window = crewWindowOf(chatsFolder, now, 1);
  if (!window.paused || window.resetsAt === null) return null;
  return `This 5-hour window is used up. It picks back up at ${clockWordsOf(window.resetsAt)}.`;
}

/** When the crew is out of usage and resting, until when and which limit; null while it can work. */
export type Resting = { until: string; limit: "weekly" | "5-hour"; reason: string };

// Stub: swarm/limits replaces this with the real reading.
export function restingNow(): Resting | null {
  return null;
}
