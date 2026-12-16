import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { hubLogOf, type HubLogEntry } from "../../lib/hub/hub-log";
import { reportsOf } from "../../lib/hub/issue-status";
import { sendToHouse, type ChatDesk, type ChatOutcome } from "./talk-to-house";

// The hub's workshop (step 141): the heart building on the street. Tapping it
// shows what's broken or failing in the hub right now, read from the hub's own
// logs (runs that failed or timed out, asks nobody answered, problems the owner
// reported that aren't fixed), each with a "fix this" that starts a chat with
// agent-hub's crew about it. The owner's "something's off" goes the same way.

export const WORKSHOP_PROJECT = "agent-hub";
/** How far back a failure still counts as "right now". */
export const WORKSHOP_LOOKS_BACK_MS = 3 * 24 * 60 * 60 * 1000;
const ITEMS_AT_MOST = 12;
const DETAIL_LETTERS_AT_MOST = 200;
const OFF_LETTERS_AT_MOST = 1000;

/** `paused`: a usage limit, not a bug: the phone shows it calmly with no "fix this". */
export type WorkshopItem = { id: string; title: string; detail: string; count: number; lastAt: string; projects: string[]; paused?: boolean };
export type WorkshopNow = { items: WorkshopItem[]; checkedAt: string };

const cut = (text: string, letters: number) => (text.length <= letters ? text : `${text.slice(0, letters - 1).trimEnd()}…`);
const headlineOf = (text: string) => cut(text.split("\n")[0].replace(/\s+/g, " ").trim(), DETAIL_LETTERS_AT_MOST);
const idOf = (key: string) => createHash("sha256").update(key).digest("hex").slice(0, 12);
// Times and counts change between two lines of the same failure; the grouping ignores them.
const sameKindOf = (text: string) => text.toLowerCase().replace(/\d+/g, "#");

type Group = { key: string; title: (count: number, projects: string[]) => string; detail: string; at: string; project?: string; paused?: boolean };

/** Jobs whose log names aren't plain words. */
const JOB_WORDS: Record<string, string> = { "improve round": "Hub self-improve" };
const jobWordsOf = (job: string) => JOB_WORDS[job] ?? `${/^[aeiou]/i.test(job) ? "An" : "A"} ${job}`;
const USAGE_LIMIT = /hit your .*limit/i;
/** "You've hit your 5-hour limit · resets 12:30am (America/Los_Angeles)" -> "12:30am". */
const resetOf = (error: string) => /resets\s+([^(·]+?)\s*(?:\(|·|$)/i.exec(error)?.[1] ?? null;
const inProjects = (projects: string[]) => (projects.length === 0 ? "" : ` (${projects.join(", ")})`);

function groupsOf(entries: readonly HubLogEntry[]): Group[] {
  return entries.flatMap((entry): Group[] => {
    if (entry.kind === "run_finished" && (entry.outcome === "failed" || entry.outcome === "timed_out")) {
      const job = entry.job ?? "run";
      const error = headlineOf(entry.error ?? "");
      const how = entry.outcome === "failed" ? "failed" : "ran out of time";
      if (USAGE_LIMIT.test(error)) {
        const reset = resetOf(error);
        return [{
          key: `limit:${sameKindOf(error)}`,
          title: (_count, projects) => `Paused: usage limit${inProjects(projects)}`,
          detail: reset === null ? "Back when the limit resets." : `Back at ${reset}.`,
          at: entry.at,
          project: entry.project,
          paused: true,
        }];
      }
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

/** What's broken or failing in the hub now, newest first. */
export function workshopOf(dataFolder: string, now: Date): WorkshopNow {
  const since = new Date(now.getTime() - WORKSHOP_LOOKS_BACK_MS);
  const merged = new Map<string, { group: Group; count: number; lastAt: string; projects: Set<string> }>();
  for (const group of groupsOf(hubLogOf(dataFolder, since))) {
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
    return { id: idOf(group.key), title: group.title(count, named), detail: group.detail, count, lastAt, projects: named, ...(group.paused ? { paused: true } : {}) };
  });
  const reported = reportsOf(dataFolder)
    .filter((report) => report.status !== "fixed")
    .map((report): WorkshopItem => ({ id: idOf(`report:${report.id}`), title: `You reported: ${cut(report.text.replace(/\s+/g, " ").trim(), 80)}`, detail: `On the ${report.screen} screen. ${report.note}`, count: 1, lastAt: report.at, projects: [] }));
  const items = [...fromLogs, ...reported].sort((one, other) => other.lastAt.localeCompare(one.lastAt)).slice(0, ITEMS_AT_MOST);
  return { items, checkedAt: now.toISOString() };
}

/** The message that starts agent-hub's chat on one item. */
export function fixMessageOf(item: WorkshopItem): string {
  const where = item.projects.length === 0 ? "" : ` It happened in ${item.projects.join(", ")}.`;
  return [
    `From the workshop: ${item.title}.`,
    `What the hub's log says: ${item.detail}${where} Seen ${item.count === 1 ? "once" : `${item.count} times`}, last at ${item.lastAt}.`,
    "Find the cause in agent-hub, fix it if it's the hub's to fix, and tell me in plain words what was wrong and what you changed. If it isn't something code can fix (like a usage limit), just say so.",
  ].join("\n");
}

/** The owner's own words from "something's off". */
export function offMessageOf(text: string): string {
  return `From the workshop, something's off in the hub: ${text}\nFind out what's going on, fix it if it's the hub's to fix, and tell me in plain words what you found.`;
}

/**
 * The desk with agent-hub's house on it: the workshop's chats run in the hub's
 * own folder even while agent-hub isn't one of the houses on the street.
 */
export function withWorkshopHouse(desk: ChatDesk, hubFolder: string): ChatDesk {
  if (desk.street.some((house) => house.project === WORKSHOP_PROJECT)) return desk;
  return { ...desk, street: [...desk.street, { project: WORKSHOP_PROJECT, folder: realpathSync(hubFolder) }] };
}

export type WorkshopFixOutcome = ChatOutcome & { house?: string };

/** "Fix this" on an item, or the owner's own "something's off": one message to agent-hub's crew. */
export function startWorkshopFix(desk: ChatDesk, dataFolder: string, hubFolder: string, asked: { id?: unknown; text?: unknown }): WorkshopFixOutcome {
  let message: string;
  if (typeof asked.id === "string") {
    const item = workshopOf(dataFolder, desk.now).items.find((each) => each.id === asked.id);
    if (item === undefined) return { sent: false, reason: "That one isn't on the workshop's list any more." };
    message = fixMessageOf(item);
  } else if (typeof asked.text === "string") {
    const text = asked.text.replace(/\s+/g, " ").trim();
    if (text === "") return { sent: false, reason: "Say what's off first." };
    if (text.length > OFF_LETTERS_AT_MOST) return { sent: false, reason: `That fits in ${OFF_LETTERS_AT_MOST} letters.` };
    message = offMessageOf(text);
  } else return { sent: false, reason: "The workshop sent something the hub didn't understand." };
  const outcome = sendToHouse(withWorkshopHouse(desk, hubFolder), WORKSHOP_PROJECT, message);
  return outcome.sent ? { ...outcome, house: WORKSHOP_PROJECT } : outcome;
}
