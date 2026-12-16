import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { mainStreet } from "../../config/houses";
import { sendsBackForRework } from "../../lib/decisions/command-door";
import { appendCapped, jsonLinesOf } from "../../lib/hub/capped-log";
import { hubDataFolderOf } from "../../lib/hub/hub-log";
import { SYSTEM_AGENT } from "../../lib/feed/format";
import type { Ask, Stamp } from "../../lib/village/asks";
import { crewOf } from "./crew";
import { logHubEvent } from "./hub-events";
import { sendToHouse, type ChatDesk } from "./talk-to-house";

// Step 136: an EDIT or a HOLD with the owner's note goes back to the agent who
// made the ask. The agent gets a house-chat run (the same path a typed message
// takes) to rework it: a rewrite for an edit, a better draft or pick for a no.
// What it puts back up comes in as a fresh card that says which version it is
// and the note it came from. Every send-back is kept in data/send-backs.jsonl
// and in the hub's diary, and the note lands in the agent's crew-school shelf
// (feedback.jsonl), which its next school run turns into a rule to prove.

export type SentBack = {
  at: string;
  kind: "sent_back";
  id: string;
  project: string;
  /** The project's own id for the thing asked about (a Notion row): a reworked ask keeps it. */
  request: string;
  askLineId: string;
  title: string;
  choice: string;
  stamp: "edit" | "no";
  note: string;
  /** The crew member it went to, or null when the house's chat picked one. */
  agent: string | null;
  to: string;
  fromVersion: number;
  toVersion: number;
  outcome: "reworking" | "not sent";
  reason?: string;
};

export type ReworkArrived = { at: string; kind: "arrived"; id: string; project: string; lineId: string; version: number };

type Entry = SentBack | ReworkArrived;

export type Redraft = { version: number; note: string; stamp: "edit" | "no" };

export type SendBackReply = { to: string; words: string; fromVersion: number; toVersion: number; sent: boolean };

const ALL_OF_IT = new Date(0);

export function sendBacksFileOf(dataFolder: string): string {
  return join(dataFolder, "send-backs.jsonl");
}

const FEEDBACK_FILE = "feedback.jsonl";
/** The shelf stays lean: only the newest notes matter to the next school run. */
const FEEDBACK_MAX_BYTES = 256 * 1024;

export function crewFeedbackFileOf(dataFolder: string, agent: string): string {
  return join(dataFolder, "crew-school", agent, FEEDBACK_FILE);
}

function entriesOf(dataFolder: string): Entry[] {
  return jsonLinesOf<Entry>(sendBacksFileOf(dataFolder), ALL_OF_IT);
}

/** The crew member who made the ask: its own agent, else the crew of the Main Street place whose back room the project is. */
export function askOwnerOf(ask: Pick<Ask, "project" | "line">): string | null {
  if (ask.line.agent !== SYSTEM_AGENT && /^[a-z][a-z0-9-]*$/.test(ask.line.agent)) return ask.line.agent;
  return mainStreet.find((place) => place.backRoom === ask.project)?.crew[0] ?? null;
}

export function reworkMessageOf(sent: Pick<SentBack, "stamp" | "title" | "project" | "request" | "note" | "fromVersion" | "toVersion">, display: string | null): string {
  const what = sent.stamp === "edit" ? "asked for changes on" : "said no to";
  const job =
    sent.stamp === "edit"
      ? "Rewrite the draft the way the note says"
      : "Rework it the way the note says: a better draft, or for a lead a better pick in its place";
  return [
    `${display === null ? "" : `${display}, `}Keani ${what} your draft "${sent.title}" (${sent.project}, row ${sent.request}, version ${sent.fromVersion}).`,
    `Keani's note: "${sent.note}"`,
    `${job}, then put it back up for approval the usual way (same row), as version ${sent.toVersion}. Draft only: never send, submit or post anything.`,
    "Keep what this note teaches you for your next drafts too.",
  ].join("\n");
}

/**
 * After the project took an EDIT or a HOLD with a note: sends the note back to
 * the agent for rework, keeps it on record and in the agent's shelf. Null when
 * there's nothing to send back (no note, or a go), so the answer stays as it was.
 */
export function sendBack(desk: ChatDesk, ask: Ask, stamp: Stamp, note: string, makeId: () => string = randomUUID): SendBackReply | null {
  if (note === "" || !sendsBackForRework(stamp.role)) return null;
  const role = stamp.role as "edit" | "no";
  const dataFolder = hubDataFolderOf(desk.chatsFolder);
  const owner = askOwnerOf(ask);
  const crew = crewOf(desk.claudeHome);
  const display = owner === null ? null : (crew.find((member) => member.name === owner)?.display ?? owner);
  const earlier = entriesOf(dataFolder).filter(
    (entry): entry is SentBack => entry.kind === "sent_back" && entry.project === ask.project && entry.request === ask.line.request && entry.outcome === "reworking",
  );
  const fromVersion = earlier.length + 1;
  const draft = {
    stamp: role,
    title: ask.title ?? ask.line.what.split("\n")[0].slice(0, 120),
    project: ask.project,
    request: ask.line.request,
    note,
    fromVersion,
    toVersion: fromVersion + 1,
  };
  const outcome = sendToHouse(desk, ask.project, reworkMessageOf(draft, display), { unattended: true, makeId });
  const agent = owner ?? (outcome.sent ? (outcome.answering?.agent ?? null) : null);
  const to = display ?? (outcome.sent && outcome.answering !== undefined ? outcome.answering.display : `${ask.project}'s crew`);
  const at = desk.now.toISOString();
  const record: SentBack = {
    at,
    kind: "sent_back",
    id: makeId(),
    askLineId: ask.lineId,
    choice: stamp.choice.id,
    agent,
    to,
    ...draft,
    outcome: outcome.sent ? "reworking" : "not sent",
    ...(!outcome.sent && { reason: outcome.reason }),
  };
  appendCapped(sendBacksFileOf(dataFolder), record);
  if (agent !== null) {
    appendCapped(crewFeedbackFileOf(dataFolder, agent), { at, project: ask.project, title: draft.title, stamp: role, note }, FEEDBACK_MAX_BYTES);
  }
  const versions = `v${fromVersion}→v${fromVersion + 1}`;
  logHubEvent(desk.chatsFolder, {
    at,
    kind: "sent_back",
    project: ask.project,
    words: `${stamp.words} note to ${to} on "${draft.title}" (${versions}): "${note}". ${outcome.sent ? "Reworking." : `Not sent: ${outcome.reason}`}`,
    to,
    note,
    askLineId: ask.lineId,
    fromVersion,
    toVersion: fromVersion + 1,
    outcome: record.outcome,
  });
  const words = outcome.sent
    ? `Sent back to ${to} — ${role === "edit" ? "rewriting" : "reworking it with your reason"}.`
    : `Your note is kept, but ${to} couldn't start on it: ${outcome.reason}`;
  return { to, words, fromVersion, toVersion: fromVersion + 1, sent: outcome.sent };
}

/**
 * The send-back a fresh ask came from: the same project row, put back up as a
 * new line after the owner's note. The first time it shows, its arrival goes on
 * record. Null for an ask nobody sent back.
 */
export function redraftOf(desk: Pick<ChatDesk, "chatsFolder" | "now">, ask: Pick<Ask, "project" | "lineId" | "line">): Redraft | null {
  const dataFolder = hubDataFolderOf(desk.chatsFolder);
  const entries = entriesOf(dataFolder);
  const sent = entries.findLast(
    (entry): entry is SentBack =>
      entry.kind === "sent_back" && entry.project === ask.project && entry.request === ask.line.request && entry.outcome === "reworking" && entry.askLineId !== ask.lineId,
  );
  if (sent === undefined) return null;
  const arrived = entries.some((entry) => entry.kind === "arrived" && entry.id === sent.id);
  if (!arrived) {
    const at = desk.now.toISOString();
    appendCapped(sendBacksFileOf(dataFolder), { at, kind: "arrived", id: sent.id, project: ask.project, lineId: ask.lineId, version: sent.toVersion } satisfies ReworkArrived);
    logHubEvent(desk.chatsFolder, { at, kind: "rework_arrived", project: ask.project, words: `${sent.to} put "${sent.title}" back up as v${sent.toVersion}, from your note: "${sent.note}"`, version: sent.toVersion, lineId: ask.lineId });
  }
  return { version: sent.toVersion, note: sent.note, stamp: sent.stamp };
}

/** The latest notes from Keani in a crew member's shelf, newest last, for its next school run. */
export function crewFeedbackIn(shelf: string, atMost = 8): string[] {
  return jsonLinesOf<{ at: string; project: string; title: string; stamp: string; note: string }>(join(shelf, FEEDBACK_FILE), ALL_OF_IT)
    .slice(-atMost)
    .map((entry) => `${entry.at.slice(0, 10)} ${entry.stamp === "edit" ? "EDIT" : "HOLD"} on "${entry.title}" (${entry.project}): ${entry.note}`);
}
