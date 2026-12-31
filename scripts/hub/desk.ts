import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { hubDataFolderOf, hubLogPlaceOf } from "../../lib/hub/hub-log";
import { logOwnerSaid } from "../../lib/hub/owner-log";
import { projectsFoldersFrom } from "../../lib/hub/street-file";
import { withMedia, withoutMedia, type Attached, type MediaToSend } from "./chat-media";
import { isGoAhead, notesFileOf, skipWordsOf, trainingFolderOf, type ChatNote } from "./chat-notes";
import { crewOf, type CrewAgent } from "./crew";
import { HALL_ALLOWED_TOOLS, hallArgsFor, hallFolderOf, hallNameOf, hallRoleOf, stopReplyIn, withoutResends, type HallReach } from "./hall";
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

// The front desk (step 172): the Hall's second side, where the owner talks to the
// orchestrator instead of the crew. Same headless run as the Hall (same gate,
// projects folders, carrier and stop), its own session under hall/desk/. The
// desk may also hand jobs to crew agents and read the hub through its MCP tools.
// Every message the owner sends here is kept as a training note, like 171's.

export type DeskTurn = { who: "you" | "desk"; text: string; at: string; attached?: Attached };
/** `note`: why the last reply isn't there. */
export type DeskNow = { turns: DeskTurn[]; answering: boolean; note?: string };
export type DeskSendOutcome = { sent: true } | { sent: false; reason: string };
export type DeskOptions = { hubFolder?: string; makeId?: () => string };
/** A desk message kept for training: 171's note shape, marked as coming from the desk. */
export type DeskNote = ChatNote & { entrypoint: "desk" };

type DeskState = { sessionId: string };
type DeskStarted = { runId: string; startedAt: string; pid: number; message: string; linesBefore: number; carrier?: string };

const HUB_FOLDER = process.cwd();
// Handing a job to a crew member runs that member inside this reply, so it gets longer than a Hall round.
export const DESK_TIMEOUT_MS = 15 * 60 * 1000;
const MCP_SERVER_NAME = "agent-hub";
/** The hub's MCP tools that only read; "report" and "tick" write, so the desk never gets them. */
const HUB_READ_TOOLS = ["village_houses", "waiting_for_owner", "crew", "board", "steps"] as const;
export const DESK_ALLOWED_TOOLS = [...HALL_ALLOWED_TOOLS, "Agent", ...HUB_READ_TOOLS.map((tool) => `mcp__${MCP_SERVER_NAME}__${tool}`)];
const BEFORE_LETTERS_AT_MOST = 400;
const STILL_WORKING = "The desk is still working. Wait for it to finish.";

/** The hub's own MCP server with its full read tools (no chat approvals place, so not the permission-only server). */
export function deskMcpConfigOf(hubFolder: string): string {
  return JSON.stringify({
    mcpServers: {
      [MCP_SERVER_NAME]: {
        type: "stdio",
        command: process.execPath,
        args: [
          "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
          "--disable-warning=ExperimentalWarning",
          "--import",
          join(hubFolder, "scripts", "hub", "find-typescript.ts"),
          join(hubFolder, "mcp", "server.ts"),
        ],
      },
    },
  });
}

export function deskReachOf(hubFolder: string): HallReach {
  return { allowedTools: DESK_ALLOWED_TOOLS, mcpConfig: deskMcpConfigOf(hubFolder) };
}

/** How the desk talks, appended to every reply's system prompt. */
export function deskVoiceOf(crew: readonly CrewAgent[]): string {
  return [
    "You are the orchestrator, working with the owner, Keani, at the front desk of the agent hub. You are not crew and have no figure on the stage.",
    "You hold the plan and hand each job to the crew member whose job it is, with the Agent tool and that crew agent's name. You don't do crew work yourself.",
    "The crew, by agent name, then name and role:",
    ...crew.map((agent) => `- ${agent.name}: ${hallNameOf(agent.name)}, ${hallRoleOf(agent.description)}`),
    "",
    "- Read the hub's state through the agent-hub MCP tools (houses, what's waiting for the owner, crew, plan board and steps), never from screenshots.",
    "- Never push, delete anything, or touch a frozen project. Those wait for Keani's own yes in a real chat.",
    "- Plain and short: answer or pick first, one or two lines by default.",
    "- Never claim work was done that wasn't.",
    "- End each reply with one line saying what you handed to whom, if anything: `Handed: <job> to <name>`.",
  ].join("\n");
}

function deskFiles(chatsFolder: string) {
  const folder = join(hallFolderOf(chatsFolder), "desk");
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

/** The desk's one session, started (and saved) when there is none yet. */
function sessionIdOf(chatsFolder: string, makeId: () => string): string {
  const files = deskFiles(chatsFolder);
  const state = readJson<DeskState>(files.state);
  if (state !== null && typeof state === "object" && typeof state.sessionId === "string") return state.sessionId;
  const sessionId = makeId();
  mkdirSync(files.folder, { recursive: true });
  writeWhole(files.state, { sessionId } satisfies DeskState);
  return sessionId;
}

function startedOf(chatsFolder: string): DeskStarted | null {
  const started = readJson<DeskStarted>(deskFiles(chatsFolder).started);
  return started !== null && typeof started === "object" && typeof started.runId === "string" ? started : null;
}

export function isDeskWorking(chatsFolder: string): boolean {
  return isRunning(startedOf(chatsFolder), readJson<EndedChat>(deskFiles(chatsFolder).done));
}

function turnsOfLines(lines: readonly string[]): DeskTurn[] {
  return withoutResends(turnsOfSession(lines)).flatMap((turn): DeskTurn[] => (turn.who === "clock" ? [] : [{ who: turn.who === "you" ? "you" : "desk", ...(turn.who === "you" ? withoutMedia(turn.text) : { text: turn.text }), at: turn.at }]));
}

/** The desk's conversation; while a reply comes, the session as it was, the message, then what's streamed so far. */
export function deskNowOf(desk: ChatDesk, { hubFolder = HUB_FOLDER, makeId = randomUUID }: DeskOptions = {}): DeskNow {
  const lines = linesOf(readText(sessionFileOf(desk.claudeHome, hubFolder, sessionIdOf(desk.chatsFolder, makeId))));
  const started = startedOf(desk.chatsFolder);
  if (started === null) return { turns: turnsOfLines(lines), answering: false };
  const answering = isDeskWorking(desk.chatsFolder);
  const note = answering ? null : endedNoteOf(started.runId, deskFiles(desk.chatsFolder));
  const why = note === null ? {} : { note };
  if (!answering && lines.length > started.linesBefore) return { turns: turnsOfLines(lines), answering, ...why };
  const said = liveReplyOf(linesOf(readText(deskFiles(desk.chatsFolder).stream))).text;
  const live: DeskTurn[] = said.trim() === "" ? [] : [{ who: "desk", text: said, at: started.startedAt }];
  return { turns: [...turnsOfLines(lines.slice(0, started.linesBefore)), { who: "you", ...withoutMedia(started.message), at: started.startedAt }, ...live], answering, ...why };
}

/** Keeps one desk message for hub:chat-lessons, unless it's a plain go-ahead or holds a skip word (171's rules). */
function keepDeskNote(desk: ChatDesk, note: Omit<DeskNote, "entrypoint">): void {
  const dataFolder = hubDataFolderOf(desk.chatsFolder);
  if (isGoAhead(note.said)) return;
  const skipWordsFile = join(trainingFolderOf(dataFolder), "skip-words.txt");
  const skipWords = existsSync(skipWordsFile) ? skipWordsOf(readFileSync(skipWordsFile, "utf8")) : null;
  if (skipWords !== null && (skipWords.test(note.said) || skipWords.test(note.before))) return;
  const file = notesFileOf(dataFolder);
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify({ ...note, entrypoint: "desk" } satisfies DeskNote)}\n`);
}

/** One owner message: the desk starts one reply in its session, unless it is still working. */
export function sendToDesk(desk: ChatDesk, message: string, { hubFolder = HUB_FOLDER, makeId = randomUUID, media }: DeskOptions & { media?: MediaToSend } = {}): DeskSendOutcome {
  const text = message.trim();
  if (text === "") return { sent: false, reason: "There was nothing to send." };
  logOwnerSaid(hubDataFolderOf(desk.chatsFolder), "desk", text);
  if (text.length > MESSAGE_LETTERS_AT_MOST) return { sent: false, reason: "That message is too long for the desk." };
  const resting = ownerPausedWords(desk.chatsFolder, desk.now);
  if (resting !== null) return { sent: false, reason: resting };
  const files = deskFiles(desk.chatsFolder);
  mkdirSync(files.folder, { recursive: true });
  if (!tookStartingLock(files.starting)) return { sent: false, reason: STILL_WORKING };
  try {
    if (isDeskWorking(desk.chatsFolder)) return { sent: false, reason: STILL_WORKING };
    const sessionId = sessionIdOf(desk.chatsFolder, makeId);
    const sessionFile = sessionFileOf(desk.claudeHome, hubFolder, sessionId);
    const isFirst = !existsSync(sessionFile);
    const lines = linesOf(readText(sessionFile));
    const lastReply = turnsOfLines(lines).findLast((turn) => turn.who === "desk")?.text ?? "";
    const runId = makeId();
    rememberWindowUse(desk.chatsFolder, readText(files.stream));
    // The carrier only empties the stream once it's up, so the last reply would show again as this one's start.
    writeFileSync(files.stream, "");
    const sent = withMedia(text, media);
    const pid = desk.launch({
      runId,
      folder: hubFolder,
      command: hallArgsFor(sent, sessionId, isFirst, deskVoiceOf(crewOf(desk.claudeHome)), projectsFoldersFrom(desk.environment), false, deskReachOf(hubFolder)),
      environment: chatEnvironment(desk.environment),
      streamFile: files.stream,
      logFile: files.log,
      doneFile: files.done,
      timeoutMs: DESK_TIMEOUT_MS,
      notice: null,
      hubLog: hubLogPlaceOf(desk.chatsFolder, "hall", "desk"),
    });
    const carrier = carrierTokenOf(pid);
    const startedAt = desk.now.toISOString();
    writeWhole(files.started, { runId, startedAt, pid, message: sent, linesBefore: lines.length, ...(carrier !== null && { carrier }) } satisfies DeskStarted);
    keepDeskNote(desk, { id: makeId(), at: startedAt, project: "desk", session: sessionId, said: text, before: lastReply.slice(0, BEFORE_LETTERS_AT_MOST) });
    return { sent: true };
  } finally {
    rmSync(files.starting, { recursive: true, force: true });
  }
}

/** Stop: the desk's reply still coming ends, with everything it handed out. */
export function stopDesk(desk: Pick<ChatDesk, "chatsFolder">): { stopped: boolean } {
  return stopReplyIn(deskFiles(desk.chatsFolder));
}
