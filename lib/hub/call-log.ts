import { join } from "node:path";
import { appendCapped, jsonLinesOf } from "./capped-log";
import { ownerLogOf } from "./owner-log";

// The call log (step 114): every small thing that happens on a hall call, from
// the phone (mic, turns, mutes, phases, what came back) and from the Mac (what
// whisper wrote, how long a line took to make, a voice falling back). The
// owner's problem reports land next to it with the moments before them, so a
// bad call can be read back afterwards. Local only: data/ is never committed.

export type CallEvent = { at: string; call: string; from: "phone" | "mac"; kind: string } & Record<string, string | number | boolean | null>;
export type IssueReport = { at: string; text: string; screen: string; recent: unknown[] };

const KIND_LETTERS_AT_MOST = 40;
const VALUE_LETTERS_AT_MOST = 400;
const DETAILS_AT_MOST = 16;
const EVENTS_PER_POST_AT_MOST = 200;
const REPORT_LETTERS_AT_MOST = 2000;
/** A report carries what happened in the minutes before it. */
const REPORT_LOOKS_BACK_MS = 10 * 60 * 1000;
const REPORT_EVENTS_AT_MOST = 120;

export function callLogFileOf(dataFolder: string): string {
  return join(dataFolder, "call-log.jsonl");
}

export function issueLogFileOf(dataFolder: string): string {
  return join(dataFolder, "issues.jsonl");
}

const plain = (value: unknown, letters: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, letters) : "");

function detailsOf(raw: Record<string, unknown>): Record<string, string | number | boolean | null> {
  const details: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(raw).slice(0, DETAILS_AT_MOST + 4)) {
    if (["at", "call", "from", "kind"].includes(key) || !/^[a-zA-Z]\w{0,30}$/.test(key)) continue;
    if (typeof value === "number" && Number.isFinite(value)) details[key] = Math.round(value * 1000) / 1000;
    else if (typeof value === "boolean" || value === null) details[key] = value;
    else if (typeof value === "string") details[key] = value.slice(0, VALUE_LETTERS_AT_MOST);
    if (Object.keys(details).length >= DETAILS_AT_MOST) break;
  }
  return details;
}

/** One thing that happened on a call. Never throws. */
export function logCallEvent(dataFolder: string, call: string, from: "phone" | "mac", kind: string, details: Record<string, unknown> = {}, now: Date = new Date()): void {
  const name = plain(kind, KIND_LETTERS_AT_MOST);
  if (name === "") return;
  appendCapped(callLogFileOf(dataFolder), { at: now.toISOString(), call: plain(call, 40) || "none", from, kind: name, ...detailsOf(details) });
}

/** A batch the phone sent: { call, events: [{ kind, atMs?, ...details }] }. Answers how many were kept. */
export function logPhoneCallEvents(dataFolder: string, body: Record<string, unknown>, now: Date = new Date()): number {
  const events = Array.isArray(body.events) ? body.events.slice(0, EVENTS_PER_POST_AT_MOST) : [];
  let kept = 0;
  for (const event of events) {
    if (typeof event !== "object" || event === null) continue;
    const { kind, atMs, ...details } = event as Record<string, unknown>;
    const at = typeof atMs === "number" && Math.abs(atMs - now.getTime()) < 24 * 60 * 60 * 1000 ? new Date(atMs) : now;
    if (plain(kind, KIND_LETTERS_AT_MOST) === "") continue;
    logCallEvent(dataFolder, String(body.call ?? ""), "phone", String(kind), details, at);
    kept += 1;
  }
  return kept;
}

export function callLogOf(dataFolder: string, since: Date): CallEvent[] {
  return jsonLinesOf<CallEvent>(callLogFileOf(dataFolder), since);
}

/** The owner's "something's wrong": their words, plus the call log and owner log from the minutes before. False when they wrote nothing. */
export function reportIssue(dataFolder: string, report: { text: unknown; screen: unknown }, now: Date = new Date()): boolean {
  const text = typeof report.text === "string" ? report.text.trim().slice(0, REPORT_LETTERS_AT_MOST) : "";
  if (text === "") return false;
  const since = new Date(now.getTime() - REPORT_LOOKS_BACK_MS);
  const recent = [...callLogOf(dataFolder, since), ...ownerLogOf(dataFolder, since)]
    .sort((one, other) => one.at.localeCompare(other.at))
    .slice(-REPORT_EVENTS_AT_MOST);
  appendCapped(issueLogFileOf(dataFolder), { at: now.toISOString(), text, screen: plain(report.screen, 80), recent } satisfies IssueReport);
  return true;
}
