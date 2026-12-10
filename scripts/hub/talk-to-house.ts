import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { defaultChatRule, type HouseChatRule, type LookedHouseEntry } from "../../config/houses";
import { isForSale } from "../../lib/village/houses/list";
import type { StreetHouse } from "../../lib/village/houses/street";

// Talking to a house's Claude from the widget (step 50). Each house on the
// street keeps one ongoing Claude Code session, run headless in the project's
// own folder with no shell. The conversation itself is saved where every
// Claude Code chat is (~/.claude/projects/<folder>/<session>.jsonl), and only
// read here. The hub keeps its own small notes next to its record: which
// session belongs to which house, and the reply being streamed right now.
// Like run-house.ts, nothing here runs by itself: a reply starts only when the
// owner sends a message, and the hub's own code (lib/) never starts one.

/** The widget can't start a second reply in the same house while one runs, and stops one that runs this long. */
export const CHAT_TIMEOUT_MS = 10 * 60 * 1000;
/** A message is something typed into a small box; anything far longer is refused, not cut. */
export const MESSAGE_LETTERS_AT_MOST = 4000;

export const DENIED_WORDS = "Claude wasn't allowed to do that from here. Open the full view for that.";
export const STOPPED_WORDS = "The reply stopped before it finished.";
export const TIMED_OUT_WORDS = "The reply took too long and was stopped.";

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type Environment = Record<string, string | undefined>;

export type ChatTurn = { who: "you" | "claude"; text: string };

export type ChatOutcome = { sent: true } | { sent: false; reason: string };

/** What the chat box shows: the conversation so far, and whether a reply is still coming. */
export type ChatNow = {
  turns: ChatTurn[];
  running: boolean;
  /** What Claude is doing between words, such as "Using Read"; null while it writes or rests. */
  working: string | null;
  /** A line under the conversation when the last reply was refused or cut short; null otherwise. */
  note: string | null;
};

/** One reply to start: everything the carrier needs, and nothing it would have to work out. */
export type ChatToLaunch = {
  runId: string;
  folder: string;
  command: readonly string[];
  environment: NodeJS.ProcessEnv;
  streamFile: string;
  logFile: string;
  doneFile: string;
  timeoutMs: number;
};

/** Starts a reply without waiting for it and returns the process id that carries it to its end. */
export type ChatLauncher = (chat: ChatToLaunch) => number;

/** Opens a terminal running `file` (a .command script). */
export type FullViewOpener = (file: string) => void;

export type ChatDesk = {
  street: readonly StreetHouse[];
  houses: readonly LookedHouseEntry[];
  /** The hub's own chat notes, next to its record. */
  chatsFolder: string;
  /** Claude Code's own folder (~/.claude), where the sessions are saved. */
  claudeHome: string;
  environment: Environment;
  launch: ChatLauncher;
  now: Date;
};

type StartedChat = {
  runId: string;
  startedAt: string;
  pid: number;
  message: string;
  /** How many lines the session's file had when the message was sent: the history before it. */
  linesBefore: number;
};
type EndedChat = { runId: string; exitCode: number | null; stopped?: "timeout" | "owner" };

/** The hub's chat notes for the hub whose record is at `databasePath`. */
export function chatsFolderOf(databasePath: string): string {
  return join(dirname(databasePath), "chats");
}

/** Claude Code's own folder: CLAUDE_CONFIG_DIR when set, as the CLI reads it, else ~/.claude. */
export function claudeHomeFrom(environment: Environment = process.env, home: string = homedir()): string {
  const chosen = environment.CLAUDE_CONFIG_DIR?.trim();
  return chosen ? chosen : join(home, ".claude");
}

/** Where Claude Code saves a session started in `folder`: every letter that isn't a plain one becomes "-". */
export function sessionFileOf(claudeHome: string, folder: string, sessionId: string): string {
  return join(claudeHome, "projects", folder.replace(/[^a-zA-Z0-9]/g, "-"), `${sessionId}.jsonl`);
}

const PASSED_ON_VARIABLES = ["HOME", "USER", "LANG", "TMPDIR", "CLAUDE_CONFIG_DIR"];

/**
 * The only settings a house's Claude sees. Never an API key: without one the
 * CLI uses the owner's own plan. The widget starts commands without the
 * owner's shell setup, so the usual install folder of `claude` is added to PATH.
 */
export function chatEnvironment(environment: Environment = process.env): NodeJS.ProcessEnv {
  const kept = {} as NodeJS.ProcessEnv;
  for (const name of PASSED_ON_VARIABLES) {
    const value = environment[name];
    if (value !== undefined) kept[name] = value;
  }
  const home = environment.HOME ?? homedir();
  kept.PATH = [environment.PATH ?? "", join(home, ".local", "bin"), dirname(process.execPath)].filter(Boolean).join(delimiter);
  return kept;
}

/** The words that start one reply: headless, streamed, in the house's session, under the house's rule. */
export function claudeArgsFor(message: string, sessionId: string, isFirst: boolean, rule: HouseChatRule): string[] {
  return [
    "claude",
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    // Spelled out, so a looser default in the owner's own settings never applies here.
    "--permission-mode",
    "default",
    isFirst ? "--session-id" : "--resume",
    sessionId,
    "--allowedTools",
    ...rule.allowedTools,
    "--disallowedTools",
    ...rule.disallowedTools,
    // After "--" the message is only a message, even one that starts with "-".
    "--",
    message,
  ];
}

function chatFiles(chatsFolder: string, project: string) {
  const name = encodeURIComponent(project);
  return {
    started: join(chatsFolder, `${name}.started.json`),
    done: join(chatsFolder, `${name}.done.json`),
    stream: join(chatsFolder, `${name}.stream.jsonl`),
    log: join(chatsFolder, `${name}.log`),
    starting: join(chatsFolder, `${name}.starting`),
    fullView: join(chatsFolder, `${name}.command`),
  };
}

function sessionsFileOf(chatsFolder: string): string {
  return join(chatsFolder, "sessions.json");
}

function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return null;
  }
}

function readText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

function writeWhole(path: string, body: unknown): void {
  const draft = `${path}.${process.pid}.draft`;
  writeFileSync(draft, JSON.stringify(body));
  renameSync(draft, path);
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (problem) {
    return (problem as NodeJS.ErrnoException).code === "EPERM";
  }
}

function isRunning(started: StartedChat | null, ended: EndedChat | null): boolean {
  if (started === null || ended?.runId === started.runId) return false;
  return isAlive(started.pid);
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

type ChatHouse = { project: string; folder: string; rule: HouseChatRule };

/** The house on the street and its folder, or why it can't chat. */
function chatHouseOf(desk: ChatDesk, project: string): ChatHouse | string {
  const picked = desk.street.find((house) => house.project === project);
  if (picked === undefined) return `${project} has no house on the street.`;
  const folder = picked.folder;
  // The folder comes from the hub's own state file; it still has to be a real folder, written plainly.
  if (folder === undefined || !isAbsolute(folder) || /[\n\r\0]/.test(folder) || !isFolder(folder)) {
    return `The hub doesn't know ${project}'s folder, so it can't talk to its Claude.`;
  }
  const entry = desk.houses.find((house) => !isForSale(house) && house.project === project);
  // Claude Code names a session's folder after the real path it runs in, links followed.
  return { project, folder: realpathSync(folder), rule: entry?.chat ?? defaultChatRule };
}

/** The house's one session id, made the first time it is asked for and kept, even while the house is moved out. */
export function sessionIdOf(chatsFolder: string, project: string, makeId: () => string = randomUUID): string {
  const file = sessionsFileOf(chatsFolder);
  const sessions = readJson<{ sessions?: Record<string, unknown> }>(file)?.sessions ?? {};
  const kept = sessions[project];
  if (typeof kept === "string" && SESSION_ID.test(kept)) return kept;
  const made = makeId();
  mkdirSync(chatsFolder, { recursive: true });
  writeWhole(file, { sessions: { ...sessions, [project]: made } });
  return made;
}

function linesOf(text: string): string[] {
  return text.split("\n").filter((line) => line.trim() !== "");
}

function parsed(line: string): Record<string, unknown> | null {
  try {
    const body: unknown = JSON.parse(line);
    return typeof body === "object" && body !== null ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

type Block = { type?: unknown; text?: unknown; name?: unknown };

function blocksOf(message: unknown): Block[] | string | null {
  const content = (message as { content?: unknown } | null)?.content;
  if (typeof content === "string") return content;
  return Array.isArray(content) ? (content as Block[]) : null;
}

function textOf(blocks: Block[]): string {
  return blocks
    .filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => block.text as string)
    .join("\n\n")
    .trim();
}

function withTurn(turns: ChatTurn[], turn: ChatTurn): ChatTurn[] {
  const last = turns.at(-1);
  // One reply is saved as several entries (text, a tool, more text): the box shows it as one.
  if (turn.who === "claude" && last?.who === "claude") return [...turns.slice(0, -1), { who: "claude", text: `${last.text}\n\n${turn.text}` }];
  return [...turns, turn];
}

/**
 * The conversation in a session's file, as the owner and Claude said it. Tool
 * calls and their results, side tasks and the CLI's own notes are left out.
 * Lines it doesn't understand are skipped: the file is Claude Code's, not ours.
 */
export function turnsOfSession(lines: readonly string[]): ChatTurn[] {
  let turns: ChatTurn[] = [];
  for (const line of lines) {
    const entry = parsed(line);
    if (entry === null || entry.isSidechain === true || entry.isMeta === true) continue;
    const blocks = blocksOf(entry.message);
    if (blocks === null) continue;
    if (entry.type === "user") {
      if (typeof blocks !== "string" && blocks.some((block) => block.type === "tool_result")) continue;
      const text = typeof blocks === "string" ? blocks.trim() : textOf(blocks);
      // The CLI's own markers ("<command-name>", "<local-command-stdout>") are not the owner talking.
      if (text !== "" && !text.startsWith("<")) turns = withTurn(turns, { who: "you", text });
    } else if (entry.type === "assistant" && typeof blocks !== "string") {
      const text = textOf(blocks);
      if (text !== "") turns = withTurn(turns, { who: "claude", text });
    }
  }
  return turns;
}

export type LiveReply = { text: string; working: string | null; finished: boolean; denied: boolean; failed: boolean };

/** The reply so far, from the stream-json lines `claude -p` has printed. */
export function liveReplyOf(lines: readonly string[]): LiveReply {
  const said: string[] = [];
  let partial = "";
  let working: string | null = null;
  let finished = false;
  let denied = false;
  let failed = false;
  for (const line of lines) {
    const entry = parsed(line);
    if (entry === null) continue;
    if (entry.type === "stream_event") {
      const event = entry.event as { type?: unknown; delta?: { type?: unknown; text?: unknown } } | undefined;
      if (event?.type === "message_start" || event?.type === "content_block_start") partial = "";
      if (event?.type === "content_block_delta" && event.delta?.type === "text_delta" && typeof event.delta.text === "string") {
        partial += event.delta.text;
        working = null;
      }
    } else if (entry.type === "assistant") {
      const blocks = blocksOf(entry.message);
      if (blocks === null || typeof blocks === "string") continue;
      const text = textOf(blocks);
      if (text !== "") said.push(text);
      partial = "";
      const tool = blocks.find((block) => block.type === "tool_use" && typeof block.name === "string");
      if (tool !== undefined) working = `Using ${tool.name as string}`;
    } else if (entry.type === "user") {
      working = "Thinking";
    } else if (entry.type === "result") {
      finished = true;
      working = null;
      denied = Array.isArray(entry.permission_denials) && entry.permission_denials.length > 0;
      failed = entry.is_error === true;
    }
  }
  return { text: [...said, partial.trim()].filter((part) => part !== "").join("\n\n"), working, finished, denied, failed };
}

function noteOf(live: LiveReply, ended: EndedChat | null): string | null {
  if (live.denied) return DENIED_WORDS;
  if (ended?.stopped === "timeout") return TIMED_OUT_WORDS;
  if (ended !== null && (!live.finished || live.failed)) return STOPPED_WORDS;
  return null;
}

/** One message from the owner: starts one reply in the house's session, unless one is still coming. */
export function sendToHouse(desk: ChatDesk, project: string, message: string, makeId: () => string = randomUUID): ChatOutcome {
  const text = message.trim();
  if (text === "") return { sent: false, reason: "There was nothing to send." };
  if (text.length > MESSAGE_LETTERS_AT_MOST) return { sent: false, reason: "That message is too long for the chat box. Open the full view for it." };
  const house = chatHouseOf(desk, project);
  if (typeof house === "string") return { sent: false, reason: house };

  mkdirSync(desk.chatsFolder, { recursive: true });
  const files = chatFiles(desk.chatsFolder, project);
  const stillComing: ChatOutcome = { sent: false, reason: `${project}'s Claude is still answering. Wait for it, or close the box to stop it.` };
  try {
    // Making a folder either works or fails as one step, so two sends at once can't both get past here.
    mkdirSync(files.starting);
  } catch {
    return stillComing;
  }
  try {
    if (isRunning(readJson<StartedChat>(files.started), readJson<EndedChat>(files.done))) return stillComing;
    const sessionId = sessionIdOf(desk.chatsFolder, project, makeId);
    const sessionFile = sessionFileOf(desk.claudeHome, house.folder, sessionId);
    const isFirst = !existsSync(sessionFile);
    const linesBefore = linesOf(readText(sessionFile)).length;
    const runId = makeId();
    const pid = desk.launch({
      runId,
      folder: house.folder,
      command: claudeArgsFor(text, sessionId, isFirst, house.rule),
      environment: chatEnvironment(desk.environment),
      streamFile: files.stream,
      logFile: files.log,
      doneFile: files.done,
      timeoutMs: CHAT_TIMEOUT_MS,
    });
    writeWhole(files.started, { runId, startedAt: desk.now.toISOString(), pid, message: text, linesBefore } satisfies StartedChat);
    return { sent: true };
  } finally {
    rmdirSync(files.starting);
  }
}

/**
 * The house's conversation right now. While a reply is coming, the history is
 * the session as it was before the message, then the message, then the reply
 * so far; once it has ended, the session's own file says it all. A reply the
 * session never saved (stopped early, say) still shows, with a note.
 */
export function chatOfHouse(desk: ChatDesk, project: string): ChatNow {
  const house = chatHouseOf(desk, project);
  if (typeof house === "string") return { turns: [], running: false, working: null, note: house };
  const files = chatFiles(desk.chatsFolder, project);
  const sessionId = sessionIdOf(desk.chatsFolder, project);
  const sessionLines = linesOf(readText(sessionFileOf(desk.claudeHome, house.folder, sessionId)));
  const started = readJson<StartedChat>(files.started);
  if (started === null) return { turns: turnsOfSession(sessionLines), running: false, working: null, note: null };

  const ended = readJson<EndedChat>(files.done);
  const running = isRunning(started, ended);
  const endedNow = ended?.runId === started.runId ? ended : null;
  const live = liveReplyOf(linesOf(readText(files.stream)));
  const note = running ? null : noteOf(live, endedNow ?? { runId: started.runId, exitCode: null });
  const sessionSavedIt = !running && sessionLines.length > started.linesBefore;
  if (sessionSavedIt) return { turns: turnsOfSession(sessionLines), running, working: null, note };
  const turns = turnsOfSession(sessionLines.slice(0, started.linesBefore));
  const pending = withTurn(turns, { who: "you", text: started.message });
  return {
    turns: live.text === "" ? pending : withTurn(pending, { who: "claude", text: live.text }),
    running,
    working: running ? (live.working ?? (live.text === "" ? "Thinking" : null)) : null,
    note,
  };
}

/** Closing the chat box stops a reply that is still coming; the carrier stops everything it started. */
export function stopHouseChat(desk: Pick<ChatDesk, "chatsFolder">, project: string): { stopped: boolean } {
  const files = chatFiles(desk.chatsFolder, project);
  const started = readJson<StartedChat>(files.started);
  if (!isRunning(started, readJson<EndedChat>(files.done)) || started === null) return { stopped: false };
  try {
    process.kill(started.pid, "SIGTERM");
    return { stopped: true };
  } catch {
    return { stopped: false };
  }
}

function shellQuoted(text: string): string {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}

/** The script a terminal runs for the full view: the house's own session, in its folder. */
export function fullViewScript(folder: string, sessionId: string, isFirst: boolean): string {
  if (!SESSION_ID.test(sessionId)) throw new Error("A session id is always a uuid.");
  return `#!/bin/sh\ncd ${shellQuoted(folder)} || exit 1\nexec claude ${isFirst ? "--session-id" : "--resume"} ${sessionId}\n`;
}

/** "Open the full view": a terminal with the house's own session, where Claude can ask for anything. */
export function openFullView(desk: ChatDesk, project: string, openTerminal: FullViewOpener): ChatOutcome {
  const house = chatHouseOf(desk, project);
  if (typeof house === "string") return { sent: false, reason: house };
  const files = chatFiles(desk.chatsFolder, project);
  if (isRunning(readJson<StartedChat>(files.started), readJson<EndedChat>(files.done))) {
    return { sent: false, reason: `${project}'s Claude is still answering here. Wait for it first.` };
  }
  const sessionId = sessionIdOf(desk.chatsFolder, project);
  const isFirst = !existsSync(sessionFileOf(desk.claudeHome, house.folder, sessionId));
  writeFileSync(files.fullView, fullViewScript(house.folder, sessionId, isFirst));
  chmodSync(files.fullView, 0o700);
  openTerminal(files.fullView);
  return { sent: true };
}

/** Opens a .command file in Terminal, without a shell. */
export const terminalOpener: FullViewOpener = (file) => {
  const opener = spawn("open", ["-a", "Terminal", file], { detached: true, stdio: "ignore" });
  opener.unref();
};

// Like the other scripts, this works from the repo's top folder.
const CARRIER = join(process.cwd(), "scripts", "hub", "carry-chat.mjs");

/** The launcher the command uses: a detached carrier (carry-chat.mjs) runs claude and writes its end. */
export const carryingChatLauncher: ChatLauncher = (chat) => {
  const carrier = spawn(process.execPath, [CARRIER, JSON.stringify(chat)], { detached: true, stdio: "ignore", env: chat.environment });
  carrier.unref();
  if (carrier.pid === undefined) throw new Error("The reply couldn't be started.");
  return carrier.pid;
};
