import { createHash } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { callLogOf, type CallEvent } from "../../lib/hub/call-log";
import { allFixesIn, FINISHED, type FixRecord } from "../../lib/hub/fix-chats";
import { hubDataFolderOf, hubLogOf, type HubLogEntry } from "../../lib/hub/hub-log";
import { markReport, reportsOf } from "../../lib/hub/issue-status";
import { openFix } from "./fix-mode";
import type { ChatDesk } from "./talk-to-house";
import { limitNameOf, resetAfter, untilWordsOf, type LimitName } from "./window-budget";

// The hub's workshop (step 141): the heart building on the street. Tapping it
// shows what's broken or failing in the hub right now, read from the hub's own
// logs (runs that failed or timed out, asks nobody answered, problems the owner
// reported that aren't fixed), each with a "fix this" that opens a fix chat
// about it, so how far it got shows in the same place as every other fix.
// Step P1 adds call turns the hub turned down (data/call-log.jsonl), hub
// restarts (data/phone-hub.log), and for a usage limit what used it up.

export const WORKSHOP_PROJECT = "agent-hub";
/** How far back a failure still counts as "right now". */
export const WORKSHOP_LOOKS_BACK_MS = 3 * 24 * 60 * 60 * 1000;
const ITEMS_AT_MOST = 12;
const DETAIL_LETTERS_AT_MOST = 200;

/** `paused`: a usage limit, not a bug: the phone shows it calmly with no "fix this". `report`: the owner's own report, which they can tick off as fixed. `fix`: the open fix chat about it. */
export type WorkshopItem = { id: string; title: string; detail: string; count: number; lastAt: string; projects: string[]; paused?: boolean; report?: string; fix?: Pick<FixRecord, "id" | "state"> };
export type WorkshopNow = { items: WorkshopItem[]; checkedAt: string };

const cut = (text: string, letters: number) => (text.length <= letters ? text : `${text.slice(0, letters - 1).trimEnd()}…`);
const headlineOf = (text: string) => cut(text.split("\n")[0].replace(/\s+/g, " ").trim(), DETAIL_LETTERS_AT_MOST);
const idOf = (key: string) => createHash("sha256").update(key).digest("hex").slice(0, 12);
// Times and counts change between two lines of the same failure; the grouping ignores them.
const sameKindOf = (text: string) => text.toLowerCase().replace(/\d+/g, "#");

type Group = { key: string; title: (count: number, projects: string[]) => string; detail: string | ((now: Date) => string); at: string; project?: string; paused?: boolean };

/** Jobs whose log names aren't plain words. */
const JOB_WORDS: Record<string, string> = { "improve round": "Hub self-improve" };
const jobWordsOf = (job: string) => JOB_WORDS[job] ?? `${/^[aeiou]/i.test(job) ? "An" : "A"} ${job}`;
const USAGE_LIMIT = /hit your .*limit/i;
const inProjects = (projects: string[]) => (projects.length === 0 ? "" : ` (${projects.join(", ")})`);
/** How far back "what used it" looks from the moment a limit was hit. */
const LIMIT_SPAN_MS: Record<LimitName, number> = { weekly: 7 * 24 * 60 * 60 * 1000, "5-hour": 5 * 60 * 60 * 1000 };
const USED_IT_LISTED = 3;
const LIMIT_WORDS: Record<LimitName, string> = { weekly: "weekly usage limit", "5-hour": "5-hour usage limit" };

/** The jobs that cost the most in the span before a limit was hit, as "clock parallel in boxcutter ($51.18)". */
export function whatUsedItOf(entries: readonly HubLogEntry[], hitAt: string, spanMs: number): string[] {
  const end = Date.parse(hitAt);
  const costs = new Map<string, number>();
  for (const entry of entries) {
    const at = Date.parse(entry.at);
    if (entry.kind !== "run_finished" || typeof entry.costUsd !== "number" || entry.costUsd <= 0 || at > end || at <= end - spanMs) continue;
    const name = `${entry.job ?? "run"}${entry.project === undefined ? "" : ` in ${entry.project}`}`;
    costs.set(name, (costs.get(name) ?? 0) + entry.costUsd);
  }
  return [...costs.entries()]
    .sort((one, other) => other[1] - one[1])
    .slice(0, USED_IT_LISTED)
    .map(([name, cost]) => `${name} ($${cost.toFixed(2)})`);
}

function limitGroupOf(entry: HubLogEntry, error: string, costed: readonly HubLogEntry[]): Group {
  const limit = limitNameOf(error);
  const reset = resetAfter(error, new Date(entry.at));
  const usedIt = limit === null ? [] : whatUsedItOf(costed, entry.at, LIMIT_SPAN_MS[limit]);
  return {
    key: `limit:${limit ?? sameKindOf(error)}`,
    title: (_count, projects) => `Paused: ${limit === null ? "usage limit" : LIMIT_WORDS[limit]}${inProjects(projects)}`,
    detail: (now) => {
      const back = reset === null ? "Back when the limit resets." : reset.getTime() > now.getTime() ? `Back ${untilWordsOf(reset, now)}.` : `Was back ${untilWordsOf(reset, reset)}.`;
      return usedIt.length === 0 ? back : `${back} What used it: ${usedIt.join(", ")}.`;
    },
    at: entry.at,
    project: entry.project,
    paused: true,
  };
}

/** Call turns the hub heard from the owner but sent to nobody (the crew resting, the hall busy): dead air on a call. */
function refusedTurnsOf(events: readonly CallEvent[]): Group[] {
  return events.flatMap((event): Group[] => {
    if (event.from !== "mac" || event.kind !== "heard" || event.sent !== false || typeof event.reason !== "string" || event.reason.trim() === "") return [];
    const reason = headlineOf(event.reason);
    return [{
      key: `call:${sameKindOf(reason)}`,
      title: (count) => `${count === 1 ? "A call turn" : `${count} call turns`} got no answer`,
      detail: `The hub told the call: ${reason}`,
      at: event.at,
    }];
  });
}

/** Written each time the hub starts (scripts/hub/hub-agent.ts sends its output to data/phone-hub.log). */
const HUB_START_LINE = /^Phone hub on /;

/** How often the hub restarted, from its own output. The log has no times, so its last write stands in for the latest one. */
function restartsOf(dataFolder: string): WorkshopItem[] {
  const file = join(dataFolder, "phone-hub.log");
  let text: string;
  let written: { since: Date; last: Date };
  try {
    text = readFileSync(file, "utf8");
    const stats = statSync(file);
    written = { since: stats.birthtime.getTime() > 0 ? stats.birthtime : stats.mtime, last: stats.mtime };
  } catch {
    return [];
  }
  const restarts = text.split("\n").filter((line) => HUB_START_LINE.test(line)).length - 1;
  if (restarts < 1) return [];
  const since = written.since.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return [{
    id: idOf(`restarts:${restarts}`),
    title: `The hub restarted ${restarts === 1 ? "once" : `${restarts} times`}`,
    detail: `Counted from its log since ${since}. The log has no times, so when each one happened isn't known.`,
    count: restarts,
    lastAt: written.last.toISOString(),
    projects: [],
  }];
}

function groupsOf(entries: readonly HubLogEntry[], costed: readonly HubLogEntry[]): Group[] {
  return entries.flatMap((entry): Group[] => {
    if (entry.kind === "run_finished" && (entry.outcome === "failed" || entry.outcome === "timed_out")) {
      const job = entry.job ?? "run";
      const error = headlineOf(entry.error ?? "");
      const how = entry.outcome === "failed" ? "failed" : "ran out of time";
      if (USAGE_LIMIT.test(error)) return [limitGroupOf(entry, error, costed)];
      return [{
        key: error === "" ? `run:${entry.outcome}:${entry.project}:${job}` : `run:${entry.outcome}:${sameKindOf(error)}`,
        title: (count, projects) => `${count === 1 ? jobWordsOf(job) : `${count} runs`} ${how}${inProjects(projects)}`,
        detail: error === "" ? `No error was logged. Job: ${job}.` : error,
        at: entry.at,
        project: entry.project,
      }];
    }
    if (entry.kind === "timed_out") {
      return [{
        key: `ask:${entry.project}`,
        title: (count, projects) => `${count === 1 ? "An ask" : `${count} asks`} timed out with nobody answering${projects.length === 0 ? "" : ` (${projects.join(", ")})`}`,
        detail: headlineOf(entry.words ?? ""),
        at: entry.at,
        project: entry.project,
      }];
    }
    if (entry.kind === "note_unrouted") {
      return [{
        key: `note:${entry.project}`,
        title: (count, projects) => `${count === 1 ? "A note of yours" : `${count} notes of yours`} reached nobody on the crew${inProjects(projects)}`,
        detail: headlineOf(entry.words ?? ""),
        at: entry.at,
        project: entry.project,
      }];
    }
    return [];
  });
}

/** Ties each line to the fix that's on it. One that went live since the line was last seen takes it off the list. */
function withFixes(items: readonly WorkshopItem[], fixes: readonly FixRecord[]): WorkshopItem[] {
  const listed = new Set(items.map((item) => item.id));
  return items.flatMap((item): WorkshopItem[] => {
    const own = fixes.find((fix) => fix.id === item.report);
    // Opening a fix also writes a report: with the line it came from still up, that would be the same thing twice.
    if (own?.about !== undefined && listed.has(own.about)) return [];
    const about = [...fixes.filter((fix) => fix.about === item.id), ...(own === undefined ? [] : [own])];
    if (about.some((fix) => fix.state === "live" && fix.updatedAt >= item.lastAt)) return [];
    const open = about.find((fix) => !FINISHED.includes(fix.state));
    return [open === undefined ? item : { ...item, fix: { id: open.id, state: open.state } }];
  });
}

/** What's broken or failing in the hub now, newest first. */
export function workshopOf(dataFolder: string, now: Date): WorkshopNow {
  const since = new Date(now.getTime() - WORKSHOP_LOOKS_BACK_MS);
  const costed = hubLogOf(dataFolder, new Date(since.getTime() - LIMIT_SPAN_MS.weekly));
  const recent = costed.filter((entry) => Date.parse(entry.at) > since.getTime());
  const merged = new Map<string, { group: Group; count: number; lastAt: string; projects: Set<string> }>();
  for (const group of [...groupsOf(recent, costed), ...refusedTurnsOf(callLogOf(dataFolder, since))]) {
    const seen = merged.get(group.key) ?? { group, count: 0, lastAt: group.at, projects: new Set<string>() };
    seen.count += 1;
    if (group.at >= seen.lastAt) {
      seen.lastAt = group.at;
      seen.group = group;
    }
    if (group.project !== undefined) seen.projects.add(group.project);
    merged.set(group.key, seen);
  }
  const fromLogs = [...merged.values()].map(({ group, count, lastAt, projects }): WorkshopItem => {
    const named = [...projects].sort();
    const detail = typeof group.detail === "string" ? group.detail : group.detail(now);
    return { id: idOf(group.key), title: group.title(count, named), detail, count, lastAt, projects: named, ...(group.paused ? { paused: true } : {}) };
  });
  const reported = reportsOf(dataFolder)
    .filter((report) => report.status !== "fixed")
    .map((report): WorkshopItem => ({ id: idOf(`report:${report.id}`), title: `You reported: ${cut(report.text.replace(/\s+/g, " ").trim(), 80)}`, detail: `On the ${report.screen} screen. ${report.note}`, count: 1, lastAt: report.at, projects: [], report: report.id }));
  const items = withFixes([...fromLogs, ...restartsOf(dataFolder), ...reported], allFixesIn(dataFolder)).sort((one, other) => other.lastAt.localeCompare(one.lastAt)).slice(0, ITEMS_AT_MOST);
  return { items, checkedAt: now.toISOString() };
}

/** What a fix chat opens with when it starts from one of the list's lines. */
export function fixWordsOf(item: WorkshopItem): string {
  const where = item.projects.length === 0 ? "" : ` It happened in ${item.projects.join(", ")}.`;
  return `${item.title}. ${item.detail}${where} Seen ${item.count === 1 ? "once" : `${item.count} times`}, last ${new Date(item.lastAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}.`;
}

/**
 * The desk with agent-hub's house on it: the workshop's chats run in the hub's
 * own folder even while agent-hub isn't one of the houses on the street.
 */
export function withWorkshopHouse(desk: ChatDesk, hubFolder: string): ChatDesk {
  if (desk.street.some((house) => house.project === WORKSHOP_PROJECT)) return desk;
  return { ...desk, street: [...desk.street, { project: WORKSHOP_PROJECT, folder: realpathSync(hubFolder) }] };
}

/** `marked`: the owner ticked their own report off as fixed; no fix starts. `fix`: the fix chat that's on it. */
export type WorkshopFixOutcome = { sent: true; fix: string } | { sent: false; marked?: true; reason: string };

export const OWNER_FIXED_NOTE = "You ticked it off as fixed.";
const NOT_LISTED = { sent: false, reason: "That one isn't on the workshop's list any more." } as const;

/**
 * "Fix this" on an item: opens a fix chat about it (step 190), or gives back the one already open.
 * `fixed` with an item's id ticks the owner's own report off instead.
 */
export function startWorkshopFix(chatsFolder: string, asked: { id?: unknown; fixed?: unknown }, now: Date): WorkshopFixOutcome {
  const dataFolder = hubDataFolderOf(chatsFolder);
  const itemOf = (id: string) => workshopOf(dataFolder, now).items.find((each) => each.id === id);
  if (typeof asked.fixed === "string") {
    const report = itemOf(asked.fixed)?.report;
    if (report === undefined) return NOT_LISTED;
    markReport(dataFolder, report, "fixed", OWNER_FIXED_NOTE, now);
    return { sent: false, marked: true, reason: "Ticked off as fixed." };
  }
  if (typeof asked.id !== "string") return { sent: false, reason: "The workshop sent something the hub didn't understand." };
  const item = itemOf(asked.id);
  if (item === undefined || item.paused === true) return NOT_LISTED;
  if (item.fix !== undefined) return { sent: true, fix: item.fix.id };
  const fix = openFix(chatsFolder, { text: fixWordsOf(item), screen: "Something's off", about: item.id }, now);
  return fix === null ? { sent: false, reason: "The fix couldn't be opened." } : { sent: true, fix: fix.id };
}
