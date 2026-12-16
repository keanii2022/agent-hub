import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { frozenProjects } from "./improve-round";
import { readJson, sendToHouse, writeWhole, type ChatDesk } from "./talk-to-house";

// Handing off a job from the hall (step 99). The room never works on a project
// itself: when the owner asks for work, it adds one `HANDOFF: <project> | <job>`
// line. The hub turns that into a hand-off waiting on the phone, and only the
// owner's Yes sends the job to that project's house chat, as if they'd typed it.

export type HandoffState = "waiting" | "sent" | "dropped" | "refused";

/** A hand-off in the hall's talk; `id`, `state` and `reason` come from the hub, never from the room's words. */
export type HallHandoffTurn = { who: "handoff"; project: string; job: string; text: string; at: string; id?: string; state?: HandoffState; reason?: string };

export type HandoffAnswerOutcome = { answered: true; sent: boolean } | { answered: false; reason: string };

type HandoffRecord = { id: string; project: string; job: string; at: string; state: Exclude<HandoffState, "refused">; answeredAt?: string };

const HANDOFF_LINE = /^\s*([^|:]+?)\s*[|:]\s*(.+?)\s*$/;
const GONE = "That hand-off isn't waiting any more.";

/** Where the hand-offs are kept, in the hall's folder next to the house chats. */
function handoffsFileOf(chatsFolder: string): string {
  return join(dirname(chatsFolder), "hall", "handoffs.json");
}

function recordsOf(chatsFolder: string): HandoffRecord[] {
  const saved = readJson<{ handoffs?: HandoffRecord[] }>(handoffsFileOf(chatsFolder))?.handoffs;
  return Array.isArray(saved) ? saved.filter((record) => typeof record?.id === "string" && typeof record.project === "string" && typeof record.job === "string") : [];
}

function saveRecords(chatsFolder: string, handoffs: HandoffRecord[]): void {
  const file = handoffsFileOf(chatsFolder);
  mkdirSync(dirname(file), { recursive: true });
  writeWhole(file, { handoffs });
}

/** The words after `HANDOFF:` as a hand-off turn: "boxcutter | fix the footer". Null when they don't name a project and a job. */
export function handoffTurnOf(words: string, at: string): HallHandoffTurn | null {
  const parts = HANDOFF_LINE.exec(words.replace(/\s+/g, " "));
  if (parts === null) return null;
  const [, project, job] = parts;
  return { who: "handoff", project, job, text: `${project}: ${job}`, at };
}

function plainName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** The street's project the room named, by its name written any which way; or why it can't take work. */
function projectFor(desk: Pick<ChatDesk, "street" | "environment">, named: string): { project: string } | { reason: string } {
  const frozen = [...frozenProjects(desk.environment)].find((project) => plainName(project) === plainName(named));
  if (frozen !== undefined) return { reason: `${frozen} is frozen, so nothing was handed off.` };
  const house = desk.street.find((each) => plainName(each.project) === plainName(named));
  if (house === undefined) return { reason: `${named} isn't one of your projects, so nothing was handed off.` };
  return { project: house.project };
}

function idOf(topicId: string, asked: number, project: string, job: string): string {
  return createHash("sha256").update(`${topicId}\n${asked}\n${project}\n${job}`).digest("hex").slice(0, 16);
}

/**
 * The topic's turns with each hand-off resolved: a known, unfrozen project's is
 * kept (once) as waiting, or shows how the owner answered it; any other is
 * refused. The id counts the owner's messages before it, so the same job asked
 * again later is a new hand-off, while the same reply read twice is not.
 */
export function withHandoffs<Turn extends { who: string }>(desk: Pick<ChatDesk, "chatsFolder" | "street" | "environment" | "now">, topicId: string, turns: readonly (Turn | HallHandoffTurn)[]): (Turn | HallHandoffTurn)[] {
  const records = recordsOf(desk.chatsFolder);
  const added: HandoffRecord[] = [];
  let asked = 0;
  const resolved = turns.map((turn) => {
    if (turn.who === "you") asked += 1;
    if (turn.who !== "handoff") return turn;
    const handoff = turn as HallHandoffTurn;
    const picked = projectFor(desk, handoff.project);
    if ("reason" in picked) return { ...handoff, state: "refused" as const, reason: picked.reason };
    const id = idOf(topicId, asked, picked.project, handoff.job);
    let record = records.find((each) => each.id === id) ?? added.find((each) => each.id === id);
    if (record === undefined) {
      record = { id, project: picked.project, job: handoff.job, at: desk.now.toISOString(), state: "waiting" };
      added.push(record);
    }
    return { ...handoff, project: picked.project, text: `${picked.project}: ${handoff.job}`, id, state: record.state };
  });
  if (added.length > 0) saveRecords(desk.chatsFolder, [...records, ...added]);
  return resolved;
}

/** The owner's Yes or No on a waiting hand-off: Yes sends the job to the project's house chat, No drops it. */
export function answerHallHandoff(desk: ChatDesk, id: string, choice: string): HandoffAnswerOutcome {
  if (choice !== "yes" && choice !== "no") return { answered: false, reason: "A hand-off takes Yes or No." };
  const records = recordsOf(desk.chatsFolder);
  const record = records.find((each) => each.id === id);
  if (record === undefined || record.state !== "waiting") return { answered: false, reason: GONE };
  const answered = (state: HandoffRecord["state"]) => saveRecords(desk.chatsFolder, records.map((each) => (each.id === id ? { ...each, state, answeredAt: desk.now.toISOString() } : each)));
  if (choice === "no") {
    answered("dropped");
    return { answered: true, sent: false };
  }
  // The street or the frozen list can change while it waits.
  const picked = projectFor(desk, record.project);
  if ("reason" in picked) {
    answered("dropped");
    return { answered: false, reason: picked.reason };
  }
  const outcome = sendToHouse(desk, picked.project, record.job);
  if (!outcome.sent) return { answered: false, reason: outcome.reason };
  answered("sent");
  return { answered: true, sent: true };
}

/** What the room is told about handing off, with the projects it can name and the frozen ones it must refuse. */
export function handoffVoiceOf(desk: Pick<ChatDesk, "street" | "environment">, onCall = false): string {
  const frozen = frozenProjects(desk.environment);
  const open = desk.street.map((house) => house.project).filter((project) => !frozen.has(project));
  return [
    "",
    "Handing off a job (the owner's rule):",
    "- When the owner asks for work on one of their projects (\"have boxcutter fix the footer\"), the hall doesn't do it. The lead line says which project it goes to and who there would take it.",
    "- Then add one line `HANDOFF: <project> | <the job in plain words, the way the owner would type it into that project's chat>`. The hub puts it on the owner's phone with Yes and No, and nothing starts until they tap Yes. Never say it's started or done.",
    `- Projects that can take a job: ${open.length === 0 ? "none right now" : open.join(", ")}.`,
    `- Frozen, never handed off: ${[...frozen].join(", ")}. For a frozen project or one not on that list, say so in one line and write no HANDOFF line.`,
    ...(onCall ? ["- On a call the HANDOFF line is the one extra line allowed, and the hub says the waiting-on-your-yes part out loud, so don't."] : []),
  ].join("\n");
}
