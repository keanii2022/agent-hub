// The mailbox and "send to…" on the phone (step 73a): the crew's letters, which
// ones the phone has read, "Send the bots" for one house, and the last message
// given to another crew member. Every call names a house and an agent from the
// hub's own lists; nothing the phone sends becomes a command, a path or a message.

import { spawn } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { mailFolderOf, readMailboxes } from "../../lib/hub/mailboxes";
import { PARALLEL_MESSAGE } from "../../lib/village/chat";
import type { MailLetter } from "../../lib/village/mail";
import { hubDataFolderOf } from "../../lib/hub/hub-log";
import { crewOf } from "./crew";
import { readAheadForSearch } from "./crew-notebook";
import { chatOfHouse, sendToHouse, stopHouseChat, type ChatDesk, type ChatOutcome } from "./talk-to-house";

export const MAIL_ACTIONS = ["send-bots"] as const;
export type MailAction = (typeof MAIL_ACTIONS)[number];
const READ_FILE_NAME = "phone-mail-read.json";
const NAME_LETTERS_AT_MOST = 200;
const WORDS_AT_MOST = 300;
const LINES_AT_MOST = 8;
/** How long "send to…" waits for the reply it stopped to end before the message goes again. */
export const STOP_WAIT_MS = 8000;
const STOP_CHECK_MS = 200;
const HUB_FOLDER = resolve(import.meta.dirname, "..", "..");
const UNKNOWN = { reason: "The phone sent something the hub didn't understand." };

export type PhoneLetter = {
  id: string;
  project: string;
  letter: MailLetter | null;
  unread: boolean;
  botsOut: boolean;
};

export type PhoneMailOptions = {
  /** The pairing token's file: it sits beside the hub's record, so its folder holds the mail folder too. */
  tokenFile: string;
  /** Starts one mail round for a house; by default `npm run hub:mail -- <project>` in its own process. */
  sendBots?: (project: string) => void;
  stopWaitMs?: number;
};

type Reply = [number, unknown];

function sendBotsFor(project: string): void {
  const round = spawn(
    process.execPath,
    ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--disable-warning=ExperimentalWarning", "--import", "./scripts/hub/find-typescript.ts", "scripts/hub/mail.ts", project],
    { cwd: HUB_FOLDER, detached: true, stdio: "ignore" },
  );
  round.unref();
}

function readFileOf(tokenFile: string): string {
  return join(dirname(tokenFile), READ_FILE_NAME);
}

/** Each house's letter the phone has opened, by its `writtenAt`; a broken or missing record counts as none. */
export function readOnPhone(tokenFile: string): Record<string, string> {
  try {
    const saved: unknown = JSON.parse(readFileSync(readFileOf(tokenFile), "utf8"));
    if (typeof saved !== "object" || saved === null || Array.isArray(saved)) return {};
    return Object.fromEntries(Object.entries(saved).filter(([, writtenAt]) => typeof writtenAt === "string"));
  } catch {
    return {};
  }
}

function markReadOnPhone(tokenFile: string, project: string, writtenAt: string): void {
  const file = readFileOf(tokenFile);
  const draft = `${file}.${process.pid}.draft`;
  writeFileSync(draft, `${JSON.stringify({ ...readOnPhone(tokenFile), [project]: writtenAt })}\n`);
  renameSync(draft, file);
}

function clip(text: string | null): string | null {
  return text === null ? null : text.slice(0, WORDS_AT_MOST);
}

function clipLines(lines: unknown): string[] {
  return Array.isArray(lines) ? lines.filter((line): line is string => typeof line === "string").slice(0, LINES_AT_MOST).map((line) => line.slice(0, WORDS_AT_MOST)) : [];
}

// A letter file can be edited by hand, so what goes to the phone is cut to the sizes the crew is asked for.
function shortLetter(letter: MailLetter): MailLetter {
  return {
    project: letter.project,
    writtenAt: letter.writtenAt,
    what: clip(typeof letter.what === "string" ? letter.what : null),
    youCan: clipLines(letter.youCan),
    cantYet: clipLines(letter.cantYet),
    waitingOnYou: clipLines(letter.waitingOnYou),
    now: clip(typeof letter.now === "string" ? letter.now : null),
    next: clipLines(letter.next),
    done: Number.isFinite(letter.done) ? letter.done : 0,
    total: Number.isFinite(letter.total) ? letter.total : 0,
    planNotes: clipLines(letter.planNotes),
  };
}

/** Every house's mailbox: letters newest first, then the houses with none yet. A letter's id is its house. */
export function phoneLettersOf(desk: ChatDesk, tokenFile: string): PhoneLetter[] {
  const read = readOnPhone(tokenFile);
  const projects = desk.street.map((house) => house.project);
  return readMailboxes(mailFolderOf(tokenFile), projects, desk.now)
    .map(({ project, letter, fetching }) => ({
      id: project,
      project,
      letter: letter === null ? null : shortLetter(letter),
      unread: letter !== null && read[project] !== letter.writtenAt,
      botsOut: fetching,
    }))
    .sort((one, other) => (other.letter?.writtenAt ?? "").localeCompare(one.letter?.writtenAt ?? ""));
}

function isName(value: unknown): value is string {
  return typeof value === "string" && value !== "" && value.length <= NAME_LETTERS_AT_MOST;
}

function isAction(value: unknown): value is MailAction {
  return MAIL_ACTIONS.includes(value as MailAction);
}

/** The owner's last plain message in the house, the one "send to…" gives someone else; null for a screenshot or Parallel. */
function lastPlainMessage(desk: ChatDesk, project: string): string | null {
  const turns = chatOfHouse(desk, project).turns;
  const last = turns.findLast((turn) => turn.who === "you");
  if (last === undefined || last.who !== "you" || last.screenshot !== undefined) return null;
  const text = last.text.trim();
  return text === "" || text.startsWith(PARALLEL_MESSAGE) ? null : text;
}

/**
 * The last message again, to `agent` of the house's crew. A reply still
 * coming for it is stopped first, and the hub waits for it to end, as the
 * widget does, since a house answers one message at a time.
 */
export async function sendToAgent(desk: ChatDesk, project: string, agent: string, stopWaitMs = STOP_WAIT_MS): Promise<Reply> {
  if (!desk.street.some((house) => house.project === project)) return [404, { sent: false, reason: `${project} has no house on the street.` }];
  const member = crewOf(desk.claudeHome).find((each) => each.name === agent);
  if (member === undefined) return [404, { sent: false, reason: "That isn't one of the crew." }];
  const message = lastPlainMessage(desk, project);
  if (message === null) return [409, { sent: false, reason: "There's no message to send again." }];
  if (chatOfHouse(desk, project).running) {
    stopHouseChat(desk, project);
    const until = Date.now() + stopWaitMs;
    while (chatOfHouse(desk, project).running && Date.now() < until) await wait(STOP_CHECK_MS);
  }
  // The widget's resentMessageFor words: the name first is how the crew router picks who answers.
  const words = `${member.display}, ${message}`;
  await readAheadForSearch(hubDataFolderOf(desk.chatsFolder), words);
  const outcome: ChatOutcome = sendToHouse(desk, project, words);
  return [outcome.sent ? 200 : 409, outcome];
}

/**
 * The mail and "send to…" calls, or null when `path` is none of them:
 * GET /api/mail, POST /api/mail/read {id}, POST /api/mail/act {id, action, confirm},
 * POST /api/send-to {project, agent}.
 */
export async function phoneMailCall(
  method: string,
  path: string,
  readBody: () => Promise<Record<string, unknown> | null>,
  deskNow: () => ChatDesk,
  { tokenFile, sendBots = sendBotsFor, stopWaitMs = STOP_WAIT_MS }: PhoneMailOptions,
): Promise<Reply | null> {
  if (path !== "/api/mail" && path !== "/api/mail/read" && path !== "/api/mail/act" && path !== "/api/send-to") return null;
  const desk = deskNow();
  if (path === "/api/mail") {
    if (method !== "GET") return [404, UNKNOWN];
    const letters = phoneLettersOf(desk, tokenFile);
    return [200, { letters, unread: letters.filter((each) => each.unread).length }];
  }
  if (method !== "POST") return [404, UNKNOWN];
  const body = await readBody();
  if (body === null) return [400, UNKNOWN];
  if (path === "/api/send-to") {
    if (!isName(body.project) || !isName(body.agent)) return [400, UNKNOWN];
    return sendToAgent(desk, body.project, body.agent, stopWaitMs);
  }
  if (!isName(body.id)) return [400, UNKNOWN];
  const mailbox = phoneLettersOf(desk, tokenFile).find((each) => each.id === body.id);
  if (mailbox === undefined) return [404, { reason: "That letter isn't in any mailbox." }];
  if (path === "/api/mail/read") {
    if (mailbox.letter === null) return [404, { reason: "That mailbox has no letter yet." }];
    markReadOnPhone(tokenFile, mailbox.project, mailbox.letter.writtenAt);
    return [200, { read: true }];
  }
  if (!isAction(body.action)) return [400, UNKNOWN];
  if (body.confirm !== true) return [400, { sent: false, reason: "Sending the bots needs a yes first." }];
  if (mailbox.botsOut) return [409, { sent: false, reason: `The bots are already out for ${mailbox.project}.` }];
  sendBots(mailbox.project);
  return [200, { sent: true }];
}
