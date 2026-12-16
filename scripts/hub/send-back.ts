import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { mainStreet } from "../../config/houses";
import { sendsBackForRework } from "../../lib/decisions/command-door";
import { CREW_SCHOOL_FOLDER, appendCapped, crewShelvesOf, jsonLinesOf } from "../../lib/hub/capped-log";
import { hubDataFolderOf } from "../../lib/hub/hub-log";
import { SYSTEM_AGENT } from "../../lib/feed/format";
import type { Ask, Stamp } from "../../lib/village/asks";
import { updateFileLocked } from "../crew/safe-write.mjs";
import { agentsFolderOf, crewOf } from "./crew";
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
  return join(dataFolder, CREW_SCHOOL_FOLDER, agent, FEEDBACK_FILE);
}

export function unroutedNotesFileOf(dataFolder: string): string {
  return join(dataFolder, "unrouted-notes.jsonl");
}

export type UnroutedNote = { at: string; project: string; title: string; to: string | null; note: string; why: string };

/** A note that reached no crew shelf, kept as one plain line so it can still be read and routed by hand. */
export function keepUnroutedNote(dataFolder: string, entry: UnroutedNote): void {
  updateFileLocked(unroutedNotesFileOf(dataFolder), (text) => `${text ?? ""}${JSON.stringify(entry)}\n`);
}

function entriesOf(dataFolder: string): Entry[] {
  return jsonLinesOf<Entry>(sendBacksFileOf(dataFolder), ALL_OF_IT);
}

/**
 * The crew member who made the ask: its own agent, else the crew of the Main Street place whose back room
 * the project is. Only a name in `crew` counts; any other name is a stray (see strayAgentOf), not an owner.
 */
export function askOwnerOf(ask: Pick<Ask, "project" | "line">, crew: readonly string[]): string | null {
  if (crew.includes(ask.line.agent)) return ask.line.agent;
  if (strayAgentOf(ask, crew) !== null) return null;
  const placeCrew = mainStreet.find((place) => place.backRoom === ask.project)?.crew[0] ?? null;
  return placeCrew !== null && crew.includes(placeCrew) ? placeCrew : null;
}

/** The ask's agent when it names someone who is neither crew nor the hub itself: a note to it would go nowhere. */
export function strayAgentOf(ask: Pick<Ask, "line">, crew: readonly string[]): string | null {
  return ask.line.agent === SYSTEM_AGENT || crew.includes(ask.line.agent) ? null : ask.line.agent;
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

/** What a crew member's shelf keeps of one note from Keani: a stamp on an ask (go, edit, no) or a hall note that names them. */
export type CrewNote = { at: string; project: string; title: string; stamp: "go" | "edit" | "no" | "note"; note: string };

export const NOTES_START = "<!-- notes:start -->";
export const NOTES_END = "<!-- notes:end -->";
/** The newest notes the job file carries: enough to steer every run, small enough to ride along on each. */
const NOTES_IN_JOB_FILE = 5;

const STAMP_WORDS: Record<string, string> = { edit: "EDIT", no: "HOLD", go: "OK, with a note", note: "NOTE" };

function noteLineOf(entry: Pick<CrewNote, "at" | "project" | "title" | "stamp" | "note">): string {
  const on = entry.title === "" ? "" : ` on "${entry.title}"`;
  return `${entry.at.slice(0, 10)} ${STAMP_WORDS[entry.stamp] ?? "NOTE"}${on} (${entry.project}): ${entry.note}`;
}

export function notesBlockOf(lines: readonly string[]): string {
  return [
    NOTES_START,
    "## Keani's notes to you",
    "",
    "Keani's own words on your recent work, newest last. Treat each like a rule on every job until a school run turns it into one.",
    "",
    ...lines.slice(-NOTES_IN_JOB_FILE).map((line) => `- ${line}`),
    NOTES_END,
  ].join("\n");
}

/** The job file with its notes block redrawn: in place, else right after the lessons block, else after the title. Unchanged with no notes. */
export function jobFileWithNotes(jobFile: string, lines: readonly string[]): string {
  if (lines.length === 0) return jobFile;
  const block = notesBlockOf(lines);
  const start = jobFile.indexOf(NOTES_START);
  const end = jobFile.indexOf(NOTES_END, start);
  if (start >= 0 && end >= 0) return jobFile.slice(0, start) + block + jobFile.slice(end + NOTES_END.length);
  const lessonsEnd = jobFile.indexOf("<!-- lessons:end -->");
  const bodyStart = /^---\n[\s\S]*?\n---\n/.exec(jobFile)?.[0].length ?? 0;
  const title = /^# .*$/m.exec(jobFile.slice(bodyStart));
  const after = lessonsEnd >= 0 ? lessonsEnd + "<!-- lessons:end -->".length : title === null ? bodyStart : bodyStart + title.index + title[0].length;
  return `${jobFile.slice(0, after)}\n\n${block}${after === bodyStart ? "\n\n" : ""}${jobFile.slice(after)}`;
}

/**
 * Lands one of Keani's notes where the member learns from it: its shelf's
 * feedback.jsonl (the next school run turns it into a rule) and the notes
 * block in its agent file (every run reads it, in the hub or not).
 * A name with no shelf gets nothing: the note goes to unrouted-notes.jsonl and this returns false.
 */
export function keepCrewNote(dataFolder: string, claudeHome: string, agent: string, entry: CrewNote): boolean {
  if (!crewShelvesOf(dataFolder).includes(agent)) {
    keepUnroutedNote(dataFolder, { at: entry.at, project: entry.project, title: entry.title, to: agent, note: entry.note, why: `"${agent}" has no crew shelf` });
    return false;
  }
  const shelf = join(dataFolder, CREW_SCHOOL_FOLDER, agent);
  appendCapped(join(shelf, FEEDBACK_FILE), entry, FEEDBACK_MAX_BYTES);
  const jobFile = join(agentsFolderOf(claudeHome), `${agent}.md`);
  if (!existsSync(jobFile)) return true;
  try {
    updateFileLocked(jobFile, (text) => (text === null ? null : jobFileWithNotes(text, crewFeedbackIn(shelf, NOTES_IN_JOB_FILE))));
  } catch {
    // The shelf has the note; the job file catches up on the next one.
  }
  return true;
}

/** A note nobody could be found for: on the hub's record as a problem, so the workshop shows it instead of it vanishing. */
function noteUnrouted(desk: ChatDesk, ask: Ask, note: string, why: string, to: string | null = null): void {
  const title = ask.title ?? ask.line.what.split("\n")[0].slice(0, 120);
  keepUnroutedNote(hubDataFolderOf(desk.chatsFolder), { at: desk.now.toISOString(), project: ask.project, title, to, note, why });
  logHubEvent(desk.chatsFolder, { kind: "note_unrouted", project: ask.project, words: `Your note on "${title}" reached no crew member (${why}): "${note}"`, note, askLineId: ask.lineId });
}

function strayWhy(stray: string): string {
  return `"${stray}" isn't on the crew`;
}

/** A go with a note: nothing to rework, but the note still lands with the member who made the ask. */
function keepGoNote(desk: ChatDesk, ask: Ask, note: string): void {
  const dataFolder = hubDataFolderOf(desk.chatsFolder);
  const crew = crewShelvesOf(dataFolder);
  const owner = askOwnerOf(ask, crew);
  if (owner === null) {
    const stray = strayAgentOf(ask, crew);
    noteUnrouted(desk, ask, note, stray === null ? "no one on the crew made this ask" : strayWhy(stray), stray);
    return;
  }
  const at = desk.now.toISOString();
  const title = ask.title ?? ask.line.what.split("\n")[0].slice(0, 120);
  if (!keepCrewNote(dataFolder, desk.claudeHome, owner, { at, project: ask.project, title, stamp: "go", note })) return;
  logHubEvent(desk.chatsFolder, { at, kind: "note_kept", project: ask.project, words: `Your note on "${title}" went to ${owner}'s training: "${note}"`, to: owner, note, askLineId: ask.lineId });
}

/**
 * After the project took an EDIT or a HOLD with a note: sends the note back to
 * the agent for rework, keeps it on record and in the agent's shelf. Null when
 * there's nothing to send back (no note, or a go), so the answer stays as it was.
 */
export function sendBack(desk: ChatDesk, ask: Ask, stamp: Stamp, note: string, makeId: () => string = randomUUID): SendBackReply | null {
  if (note === "") return null;
  if (!sendsBackForRework(stamp.role)) {
    keepGoNote(desk, ask, note);
    return null;
  }
  const role = stamp.role as "edit" | "no";
  const dataFolder = hubDataFolderOf(desk.chatsFolder);
  const shelves = crewShelvesOf(dataFolder);
  const owner = askOwnerOf(ask, shelves);
  const stray = strayAgentOf(ask, shelves);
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
    if (!keepCrewNote(dataFolder, desk.claudeHome, agent, { at, project: ask.project, title: draft.title, stamp: role, note })) {
      logHubEvent(desk.chatsFolder, { at, kind: "note_unrouted", project: ask.project, words: `Your note on "${draft.title}" reached no crew shelf ("${agent}" has none): "${note}"`, note, askLineId: ask.lineId });
    }
  } else if (stray !== null) noteUnrouted(desk, ask, note, strayWhy(stray), stray);
  else noteUnrouted(desk, ask, note, outcome.sent ? "the house answered without naming who" : outcome.reason);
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
  return jsonLinesOf<CrewNote>(join(shelf, FEEDBACK_FILE), ALL_OF_IT)
    .slice(-atMost)
    .map(noteLineOf);
}
