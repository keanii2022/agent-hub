// The crew's share of each 5-hour usage window (step 68). The hub never reads
// the account's usage directly: every `claude -p` run prints a rate_limit_event
// with the five-hour window's use so far, and the newest one seen is the
// reading. Past the share, no new crew work starts until the window resets,
// so the rest stays free for the owner's own Claude use.

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { jsonLinesOf } from "../../lib/hub/capped-log";
import { hubLogFileOf, type HubLogEntry } from "../../lib/hub/hub-log";
import { hubDatabasePath } from "../../lib/hub/running";

/** How much of each 5-hour window the crew may use. Tweak once it's been lived with. */
export const CREW_SHARE_OF_WINDOW = 0.6;

/** `used` runs 0 to 1; `resetsAt` is when the window starts over, in seconds since 1970; `readAt` is when a run said so. */
export type WindowUse = { used: number; resetsAt: number; readAt?: string };

/** `pushed` is the owner letting the crew past its share for this window only; the account's own limit still stops it. */
export type CrewWindow = { used: number; share: number; resetsAt: number | null; paused: boolean; pushed: boolean };

const SAVED_FILE = "window-use.json";
const SAVED_WEEK_FILE = "week-use.json";
const PUSH_FILE = "window-push.json";
const STREAM_ENDING = ".stream.jsonl";

type WindowName = "five_hour" | "seven_day";

function useOfEvent(line: string, name: WindowName): WindowUse | null {
  if (!line.includes("rate_limit_event")) return null;
  try {
    const event = JSON.parse(line) as { type?: unknown; rate_limit_info?: Record<string, any> };
    if (event.type !== "rate_limit_event" || typeof event.rate_limit_info !== "object" || event.rate_limit_info === null) return null;
    const info = event.rate_limit_info;
    const window = info.unifiedWindows?.[name] ?? (info.rateLimitType === name ? info : null);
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

/** The newest five-hour reading in a run's stream-json output, or the weekly one when asked for. */
export function windowUseInStream(text: string, name: WindowName = "five_hour"): WindowUse | null {
  let newest: WindowUse | null = null;
  for (const line of text.split("\n")) newest = newerUse(newest, useOfEvent(line, name));
  return newest;
}

function readText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

function savedUse(chatsFolder: string, file = SAVED_FILE): WindowUse | null {
  try {
    const saved = JSON.parse(readText(join(chatsFolder, file))) as WindowUse;
    return typeof saved.used === "number" && typeof saved.resetsAt === "number" ? saved : null;
  } catch {
    return null;
  }
}

/** Keeps a stream's reading before the stream is emptied for the next reply. */
export function rememberWindowUse(chatsFolder: string, streamText: string): void {
  for (const [file, name] of [[SAVED_FILE, "five_hour"], [SAVED_WEEK_FILE, "seven_day"]] as const) {
    const saved = savedUse(chatsFolder, file);
    const newest = newerUse(saved, windowUseInStream(streamText, name));
    if (newest === null || newest === saved || !existsSync(chatsFolder)) continue;
    // The stream may be hours old by now, so its own file says when the reading was taken.
    const stream = streamsOf(chatsFolder).find((path) => readText(path) === streamText);
    const readAt = stream === undefined ? undefined : changedAtOf(stream);
    writeFileSync(join(chatsFolder, file), JSON.stringify({ ...newest, readAt }));
  }
}

function streamsOf(chatsFolder: string): string[] {
  const hallStream = join(dirname(chatsFolder), "hall", "reply.stream.jsonl");
  try {
    return [...readdirSync(chatsFolder).filter((name) => name.endsWith(STREAM_ENDING)).map((name) => join(chatsFolder, name)), hallStream];
  } catch {
    return [hallStream];
  }
}

function changedAtOf(path: string): string | undefined {
  return statSync(path, { throwIfNoEntry: false })?.mtime.toISOString();
}

/** The newest reading the hub has and when it was taken, even from a window that has since reset; null when no run has said. */
export function newestReadingOf(chatsFolder: string, name: WindowName): WindowUse | null {
  const file = name === "five_hour" ? SAVED_FILE : SAVED_WEEK_FILE;
  const saved = savedUse(chatsFolder, file);
  let newest = saved === null ? null : { ...saved, readAt: saved.readAt ?? changedAtOf(join(chatsFolder, file)) };
  for (const stream of streamsOf(chatsFolder)) {
    const use = windowUseInStream(readText(stream), name);
    if (use === null) continue;
    const reading = { ...use, readAt: changedAtOf(stream) };
    const isSameUse = newest?.used === reading.used && newest.resetsAt === reading.resetsAt;
    if (isSameUse ? (reading.readAt ?? "") > (newest?.readAt ?? "") : newerUse(newest, reading) === reading) newest = reading;
  }
  return newest;
}

/** The newest reading from the saved one and every reply stream; a window that has reset reads as unused. */
export function crewWindowOf(chatsFolder: string, now: Date, share = CREW_SHARE_OF_WINDOW): CrewWindow {
  let newest = savedUse(chatsFolder);
  for (const stream of streamsOf(chatsFolder)) newest = newerUse(newest, windowUseInStream(readText(stream)));
  if (newest === null || newest.resetsAt * 1000 <= now.getTime()) return { used: 0, share, resetsAt: null, paused: false, pushed: false };
  const pushed = pushedWindowOf(chatsFolder) === newest.resetsAt;
  return { used: newest.used, share, resetsAt: newest.resetsAt, paused: newest.used >= (pushed ? 1 : share), pushed };
}

/** How much of the week's usage is gone, 0 to 1; 0 when no run has said or the week has started over. */
export function weekUsedOf(chatsFolder: string, now: Date): number {
  let newest = savedUse(chatsFolder, SAVED_WEEK_FILE);
  for (const stream of streamsOf(chatsFolder)) newest = newerUse(newest, windowUseInStream(readText(stream), "seven_day"));
  return newest === null || newest.resetsAt * 1000 <= now.getTime() ? 0 : newest.used;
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
  const limit = restingNow(dirname(chatsFolder), now);
  if (limit !== null) return limit.reason;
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
  const limit = restingNow(dirname(chatsFolder), now);
  if (limit !== null) return limit.reason;
  const window = crewWindowOf(chatsFolder, now, 1);
  if (!window.paused || window.resetsAt === null) return null;
  return `This 5-hour window is used up. It picks back up at ${clockWordsOf(window.resetsAt)}.`;
}

// The account's own limits (weekly and 5-hour). A run that hits one ends with
// claude's words, "You've hit your weekly limit · resets 6pm (America/Los_Angeles)",
// which the carrier writes into the hub log. That line is the record: the hub
// rests until the time it names, so the crew clock and improve rounds stop
// instead of failing again every tick.

export type LimitName = "weekly" | "5-hour";
export type Resting = { until: string; limit: LimitName; reason: string };

const HIT_LIMIT = /hit your (weekly|5-hour|five-hour|session) limit/i;
/** "resets 6pm", "resets 12:30am", "resets Dec 20, 6pm", "resets Dec 20 at 6:15pm", each maybe with "(Zone/Name)" after. */
const RESETS = /resets\s+(?:([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\s*(?:\(([^)]+)\))?/i;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** When the words name no reset time, the hub tries again after this long rather than every tick. */
export const UNKNOWN_RESET_REST_MS = 60 * 60 * 1000;
const LIMIT_LOOKS_BACK_MS = 8 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function zoneOrLocal(zone: string | undefined): string | undefined {
  if (zone === undefined) return undefined;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return zone;
  } catch {
    return undefined;
  }
}

/** The wall clock in `zone` at `ms`: year, month (1-12), day, hour, minute. */
function wallClockOf(ms: number, zone: string | undefined): number[] {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(new Date(ms));
  const part = (type: string) => Number(parts.find((each) => each.type === type)?.value);
  return [part("year"), part("month"), part("day"), part("hour"), part("minute")];
}

/** The moment `zone`'s wall clock reads this date and time. Checked twice so a daylight-saving change lands right. */
function momentOf(year: number, month: number, day: number, hour: number, minute: number, zone: string | undefined): number {
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  let guess = wanted;
  for (let pass = 0; pass < 2; pass += 1) {
    const [y, mo, d, h, mi] = wallClockOf(guess, zone);
    guess += wanted - Date.UTC(y, mo - 1, d, h, mi);
  }
  return guess;
}

/** When a limit named in claude's words resets: the first such moment after the run ended. Null when the words name no time. */
export function resetAfter(words: string, endedAt: Date): Date | null {
  const found = RESETS.exec(words);
  if (found === null) return null;
  const [, monthName, dayWord, hourWord, minuteWord, half, zoneWord] = found;
  const zone = zoneOrLocal(zoneWord?.trim());
  const hour = (Number(hourWord) % 12) + (half.toLowerCase() === "pm" ? 12 : 0);
  const minute = minuteWord === undefined ? 0 : Number(minuteWord);
  const month = monthName === undefined ? -1 : MONTHS.indexOf(monthName.toLowerCase()) + 1;
  if (hour > 23 || minute > 59 || month === 0) return null;
  const start = endedAt.getTime();
  for (let days = 0; days <= 366; days += 1) {
    const [year, onMonth, onDay] = wallClockOf(start + days * DAY_MS, zone);
    if (month > 0 && (onMonth !== month || onDay !== Number(dayWord))) continue;
    const at = momentOf(year, onMonth, onDay, hour, minute, zone);
    if (at > start) return new Date(at);
    if (month > 0) return null;
  }
  return null;
}

export function limitNameOf(words: string): LimitName | null {
  const hit = HIT_LIMIT.exec(words);
  if (hit === null) return null;
  return hit[1].toLowerCase() === "weekly" ? "weekly" : "5-hour";
}

/** "at 6:00 PM" when it's within the day, else "Friday at 6:00 PM", on the Mac's clock. */
export function untilWordsOf(until: Date, now: Date): string {
  const clock = clockWordsOf(until.getTime() / 1000);
  if (until.getTime() - now.getTime() < 20 * 60 * 60 * 1000) return `at ${clock}`;
  return `${until.toLocaleDateString("en-US", { weekday: "long" })} at ${clock}`;
}

/** The account limit the hub is resting on, from the newest run that hit one, or null when nothing has run fine since or its reset has passed. */
export function restingFrom(entries: readonly HubLogEntry[], now: Date): Resting | null {
  const runs = entries.filter((entry) => entry.kind === "run_finished" && Date.parse(entry.at) <= now.getTime()).sort((one, other) => one.at.localeCompare(other.at));
  for (let index = runs.length - 1; index >= 0; index -= 1) {
    const run = runs[index];
    if (run.outcome === "ok") return null;
    const limit = limitNameOf(run.error ?? "");
    if (limit === null) continue;
    const endedAt = new Date(run.at);
    const reset = resetAfter(run.error ?? "", endedAt);
    const until = reset ?? new Date(endedAt.getTime() + UNKNOWN_RESET_REST_MS);
    if (until.getTime() <= now.getTime()) return null;
    const which = limit === "weekly" ? "The weekly usage limit" : "The 5-hour usage limit";
    const when = reset === null ? `The hub tries again ${untilWordsOf(until, now)}.` : `It picks back up ${untilWordsOf(until, now)}.`;
    return { until: until.toISOString(), limit, reason: `${which} is used up, so the crew's resting. ${when}` };
  }
  return null;
}

/** The account limit the hub is resting on right now, read from the hub log in `dataFolder` (the live hub's data folder when not given). */
export function restingNow(dataFolder: string = dirname(hubDatabasePath()), now: Date = new Date()): Resting | null {
  return restingFrom(jsonLinesOf<HubLogEntry>(hubLogFileOf(dataFolder), new Date(now.getTime() - LIMIT_LOOKS_BACK_MS)), now);
}
