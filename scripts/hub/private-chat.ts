import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { CREW_MISSION } from "../../config/crew-mission";
import { OWNER_SAID_VARIABLE, crewTools, type CrewTools } from "../../config/crew-tools";
import { hubDataFolderOf, hubLogPlaceOf } from "../../lib/hub/hub-log";
import { logOwnerSaid } from "../../lib/hub/owner-log";
import { projectsFoldersFrom } from "../../lib/hub/street-file";
import { crewOf, type CrewAgent } from "./crew";
import { hallSelvesOf, type HallSelf } from "./crew-card";
import { withMedia, withoutMedia, type Attached, type MediaToSend } from "./chat-media";
import type { MemberMoves } from "./crew-moves";
import { notebookBlockOf } from "./crew-notebook";
import { CREW_SPIRIT, HALL_ALLOWED_TOOLS, HALL_TIMEOUT_MS, hallArgsFor, hallCurrentNoteFileOf, hallFolderOf, hallNameOf, hallRoleOf, memberVoiceOf, movesTodayFor, movesVoiceOf, withoutIntro, withoutResends, type HallOptions, type HallReach } from "./hall";
import { keepCrewNote } from "./send-back";
import {
  MESSAGE_LETTERS_AT_MOST,
  carrierTokenOf,
  chatEnvironment,
  endedNoteOf,
  isRunning,
  linesOf,
  liveReplyOf,
  readJson,
  readText,
  sessionFileOf,
  tookStartingLock,
  turnsOfSession,
  writeWhole,
  type ChatDesk,
  type EndedChat,
} from "./talk-to-house";
import { ownerPausedWords, rememberWindowUse } from "./window-budget";

// A crew member's private chat: the owner and one member, in a session of their
// own under hall/private/<agent>/. Nothing said here shows in the Hall, its
// topics, its notes or the notebook the whole crew reads.

export type PrivateTurn = { who: "you" | "agent"; text: string; at: string; attached?: Attached };
/** `note`: why the last reply isn't there. */
export type PrivateChat = { turns: PrivateTurn[]; answering: boolean; note?: string };
export type PrivateSendOptions = HallOptions & { media?: MediaToSend };
export type PrivateSendOutcome = { sent: true } | { sent: false; reason: string };

/** `kept`: the "remember this" lines already on the member's shelf, so each lands once. */
type PrivateState = { sessionId: string; kept: string[] };
type PrivateStarted = { runId: string; startedAt: string; pid: number; message: string; linesBefore: number; carrier?: string };

const HUB_FOLDER = process.cwd();
const TURNS_AT_MOST = 80;
/** Enough for "yeah, do it" to count, short enough that an old mention doesn't. */
const OWNER_MESSAGES_PASSED = 3;
const NOTED_LINE = /^NOTED:\s*(.+)$/;

function privateFiles(chatsFolder: string, agent: string) {
  const folder = join(hallFolderOf(chatsFolder), "private", agent);
  return {
    folder,
    state: join(folder, "state.json"),
    started: join(folder, "reply.started.json"),
    done: join(folder, "reply.done.json"),
    stream: join(folder, "reply.stream.jsonl"),
    log: join(folder, "reply.log"),
    starting: join(folder, "reply.starting"),
  };
}

/** How one member talks when it's just them and the owner. */
export function privateVoiceOf(agent: CrewAgent, self: HallSelf | undefined, moves: MemberMoves | undefined, hallNote: string): string {
  const name = hallNameOf(agent.name);
  return [
    `You are ${name}, ${hallRoleOf(agent.description)}, on the owner's crew. This is a private chat: just you and the owner, Keani. Nobody else on the crew sees it.`,
    CREW_MISSION,
    "Who you are, from your own file:",
    ...memberVoiceOf(agent, self),
    ...movesVoiceOf(agent.name, moves),
    "",
    "How you reply:",
    "- Talk as yourself, in your own voice, straight to Keani. Only the words: no name in front, no other crew member's lines, no headers.",
    "- Answer what Keani just said, first. Two to four casual sentences unless they ask for more. A greeting gets a short, warm one back.",
    "- Build on what the two of you already said here, and move it one concrete step.",
    "- You can look things up right here: web search, reading pages, reading the owner's files. Bring back what you found with sources.",
    "- When Keani asks why you picked something, answer from your own reason in the list above. A move that's waiting hasn't run yet; say so. Never invent a move or a reason that isn't listed.",
    "- When Keani asks you to remember something, add one last line `NOTED: <the note, one or two plain sentences>`. The hub saves it to your own notes. It's the only thing you can save.",
    `- If Keani brings up something from the Hall, the crew's group chat, read its current topic first: ${hallNote}`,
    "- You can't write or edit files, start a build, a school run or a send, or buy anything from here. Say so plainly when it comes up: work on a project goes through that project's own chat.",
    "- Never claim to have done work you didn't do here.",
    "",
    ...CREW_SPIRIT,
  ].join("\n");
}

function stateOf(chatsFolder: string, agent: string): PrivateState | null {
  const state = readJson<PrivateState>(privateFiles(chatsFolder, agent).state);
  return state !== null && typeof state === "object" && typeof state.sessionId === "string" ? { sessionId: state.sessionId, kept: Array.isArray(state.kept) ? state.kept : [] } : null;
}

function startedOf(chatsFolder: string, agent: string): PrivateStarted | null {
  const started = readJson<PrivateStarted>(privateFiles(chatsFolder, agent).started);
  return started !== null && typeof started === "object" && typeof started.runId === "string" ? started : null;
}

function isAnswering(chatsFolder: string, agent: string): boolean {
  return isRunning(startedOf(chatsFolder, agent), readJson<EndedChat>(privateFiles(chatsFolder, agent).done));
}

/** A reply as its bubble: no name in front, and what it saved said in plain words. */
function saidBy(agent: CrewAgent, text: string): string {
  const names = [agent.name, hallNameOf(agent.name), ...agent.callNames];
  const withoutName = text.trim().replace(new RegExp(`^@${agent.name}:\\s*`, "i"), "");
  return withoutIntro(withoutName, names, hallRoleOf(agent.description))
    .split("\n")
    .map((line) => line.trim().replace(NOTED_LINE, "Noted: $1"))
    .join("\n")
    .trim();
}

function notedIn(lines: readonly string[]): string[] {
  return turnsOfSession(lines).flatMap((turn) => (turn.who === "you" ? [] : turn.text.split("\n").flatMap((line) => NOTED_LINE.exec(line.trim())?.[1].trim() ?? [])));
}

function youTurnOf(message: string, at: string): PrivateTurn {
  const { text, attached } = withoutMedia(message.trim());
  return { who: "you", text: text.trim(), at, ...(attached !== undefined && { attached }) };
}

function turnsOfLines(lines: readonly string[], agent: CrewAgent): PrivateTurn[] {
  return withoutResends(turnsOfSession(lines))
    .flatMap((turn): PrivateTurn[] => (turn.who === "clock" ? [] : [turn.who === "you" ? youTurnOf(turn.text, turn.at) : { who: "agent", text: saidBy(agent, turn.text), at: turn.at }]))
    .filter((turn) => turn.text !== "");
}

function chatWith(desk: ChatDesk, hubFolder: string, agent: CrewAgent, state: PrivateState): PrivateChat {
  const lines = linesOf(readText(sessionFileOf(desk.claudeHome, hubFolder, state.sessionId)));
  const started = startedOf(desk.chatsFolder, agent.name);
  const answering = isAnswering(desk.chatsFolder, agent.name);
  if (!answering) keepNotes(desk, agent, state, notedIn(lines));
  if (started === null) return { turns: turnsOfLines(lines, agent), answering };
  const note = answering ? null : endedNoteOf(started.runId, privateFiles(desk.chatsFolder, agent.name));
  const why = note === null ? {} : { note };
  if (!answering && lines.length > started.linesBefore) return { turns: turnsOfLines(lines, agent), answering, ...why };
  // One bubble per reply, shown whole: half a sentence would jump around as it grows.
  const live = liveReplyOf(linesOf(readText(privateFiles(desk.chatsFolder, agent.name).stream)));
  const said = live.finished || !answering ? saidBy(agent, live.text) : "";
  return {
    turns: [...turnsOfLines(lines.slice(0, started.linesBefore), agent), youTurnOf(started.message, started.startedAt), ...(said === "" ? [] : [{ who: "agent" as const, text: said, at: started.startedAt }])],
    answering,
    ...why,
  };
}

function keepNotes(desk: ChatDesk, agent: CrewAgent, state: PrivateState, noted: readonly string[]): void {
  const fresh = [...new Set(noted)].filter((note) => !state.kept.includes(note));
  if (fresh.length === 0) return;
  writeWhole(privateFiles(desk.chatsFolder, agent.name).state, { ...state, kept: [...state.kept, ...fresh] } satisfies PrivateState);
  for (const note of fresh) keepCrewNote(hubDataFolderOf(desk.chatsFolder), desk.claudeHome, agent.name, { at: desk.now.toISOString(), project: "private chat", title: "", stamp: "note", note });
}

/** Every private chat that has started, by agent name. */
export function privateChatsOf(desk: ChatDesk, { hubFolder = HUB_FOLDER }: HallOptions = {}): Record<string, PrivateChat> {
  const chats: Record<string, PrivateChat> = {};
  for (const agent of crewOf(desk.claudeHome)) {
    const state = stateOf(desk.chatsFolder, agent.name);
    if (state === null) continue;
    const chat = chatWith(desk, hubFolder, agent, state);
    chats[agent.name] = { ...chat, turns: chat.turns.slice(-TURNS_AT_MOST) };
  }
  return chats;
}

/** The tools a project hands this member, when that project is on this machine. */
function toolsOf(desk: ChatDesk, agent: string): (CrewTools & { file: string }) | null {
  const tools = Object.hasOwn(crewTools, agent) ? crewTools[agent] : undefined;
  if (tools === undefined) return null;
  const file = join(tools.folder.replace(/^~(?=\/)/, desk.environment.HOME ?? homedir()), tools.script);
  return existsSync(file) ? { ...tools, file } : null;
}

function reachWith(tools: CrewTools & { file: string }, ownerSaid: readonly string[]): HallReach {
  return {
    allowedTools: [...HALL_ALLOWED_TOOLS, ...tools.tools.map((tool) => `mcp__${tools.server}__${tool}`)],
    mcpConfig: JSON.stringify({
      mcpServers: { [tools.server]: { type: "stdio", command: process.execPath, args: [tools.file], env: { [OWNER_SAID_VARIABLE]: JSON.stringify(ownerSaid) } } },
    }),
  };
}

/** One owner message to one member: they start one reply in their own session, unless they're still answering. */
export function sendPrivately(desk: ChatDesk, to: string, message: string, { hubFolder = HUB_FOLDER, makeId = randomUUID, media }: PrivateSendOptions = {}): PrivateSendOutcome {
  const text = message.trim();
  if (text === "") return { sent: false, reason: "There was nothing to send." };
  // Only a real crew name ever becomes part of a path.
  const crew = crewOf(desk.claudeHome);
  const agent = crew.find((each) => each.name === to);
  if (agent === undefined) return { sent: false, reason: "They aren't on the crew." };
  const name = hallNameOf(agent.name);
  logOwnerSaid(hubDataFolderOf(desk.chatsFolder), `private chat with ${name}`, text);
  if (text.length > MESSAGE_LETTERS_AT_MOST) return { sent: false, reason: "That message is too long." };
  const resting = ownerPausedWords(desk.chatsFolder, desk.now);
  if (resting !== null) return { sent: false, reason: resting };
  const files = privateFiles(desk.chatsFolder, agent.name);
  const stillAnswering = `${name} is still answering. Give it a moment.`;
  mkdirSync(files.folder, { recursive: true });
  if (!tookStartingLock(files.starting)) return { sent: false, reason: stillAnswering };
  try {
    if (isAnswering(desk.chatsFolder, agent.name)) return { sent: false, reason: stillAnswering };
    const found = stateOf(desk.chatsFolder, agent.name);
    const state = found ?? { sessionId: makeId(), kept: [] };
    if (found === null) writeWhole(files.state, state satisfies PrivateState);
    const sessionFile = sessionFileOf(desk.claudeHome, hubFolder, state.sessionId);
    const isFirst = !existsSync(sessionFile);
    const lines = linesOf(readText(sessionFile));
    keepNotes(desk, agent, state, notedIn(lines));
    const runId = makeId();
    rememberWindowUse(desk.chatsFolder, readText(files.stream));
    // The carrier only empties the stream once it's up, so the last reply would show again as this one's start.
    writeFileSync(files.stream, "");
    const voice = privateVoiceOf(agent, hallSelvesOf(desk.claudeHome, crew).get(agent.name), movesTodayFor(desk.chatsFolder, desk.now)[agent.name], hallCurrentNoteFileOf(desk.chatsFolder));
    // No asker: the shared search log would keep the words of a private message.
    const notebook = notebookBlockOf(hubDataFolderOf(desk.chatsFolder), { words: text }).join("\n");
    const tools = toolsOf(desk, agent.name);
    const ownerSaid = [...turnsOfSession(lines).flatMap((turn) => (turn.who === "you" ? [withoutMedia(turn.text).text] : [])), text].slice(-OWNER_MESSAGES_PASSED);
    const wholeVoice = [voice, ...(tools === null ? [] : [tools.voice.join("\n")]), ...(notebook === "" ? [] : [notebook])].join("\n\n");
    const sent = withMedia(text, media);
    const pid = desk.launch({
      runId,
      folder: hubFolder,
      command: hallArgsFor(sent, state.sessionId, isFirst, wholeVoice, projectsFoldersFrom(desk.environment), false, tools === null ? undefined : reachWith(tools, ownerSaid)),
      environment: chatEnvironment(desk.environment),
      streamFile: files.stream,
      logFile: files.log,
      doneFile: files.done,
      timeoutMs: HALL_TIMEOUT_MS,
      notice: null,
      hubLog: hubLogPlaceOf(desk.chatsFolder, "hall", `private: ${agent.name}`),
    });
    const carrier = carrierTokenOf(pid);
    writeWhole(files.started, { runId, startedAt: desk.now.toISOString(), pid, message: sent, linesBefore: lines.length, ...(carrier !== null && { carrier }) } satisfies PrivateStarted);
    return { sent: true };
  } finally {
    rmSync(files.starting, { recursive: true, force: true });
  }
}
