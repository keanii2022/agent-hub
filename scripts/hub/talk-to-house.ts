import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { defaultChatRule, type HouseChatRule, type LookedHouseEntry } from "../../config/houses";
import { isForSale } from "../../lib/village/houses/list";
import type { StreetHouse } from "../../lib/village/houses/street";
import { CHAT_APPROVALS_VARIABLE, answerApproval, approvalsOf, clearApprovals, type AnswerOutcome, type ChatApprovalsPlace } from "./chat-approvals";
import { DEFAULT_AGENT, agentsFolderOf, crewLabelOf, crewOf, routeMessage, type CrewAgent } from "./crew";
import { PERMISSION_TOOL_NAME } from "../../mcp/permission-tool";

// Talking to a house's crew from the widget (steps 50, 54 and 55). Each message
// goes to one crew agent (crew.ts picks who), and each agent keeps one ongoing
// Claude Code session per house, run headless in the project's own folder
// with no shell. The conversation itself is saved where every
// Claude Code chat is (~/.claude/projects/<folder>/<session>.jsonl), and only
// read here. The hub keeps its own small notes next to its record: which
// session belongs to which house and agent, and the reply being streamed right now.
// Like run-house.ts, nothing here runs by itself: a reply starts only when the
// owner sends a message, and the hub's own code (lib/) never starts one.
// Step 55: the crew shares one thread per house (each reply starts with the
// house's recent conversation), and anything that needs a yes is asked of the
// owner in the panel through the hub's permission tool (chat-approvals.ts).

/** The widget can't start a second reply in the same house while one runs, and stops one that runs this long. */
export const CHAT_TIMEOUT_MS = 10 * 60 * 1000;
/** A message is something typed into a small box; anything far longer is refused, not cut. */
export const MESSAGE_LETTERS_AT_MOST = 4000;

export const DENIED_WORDS = "Something the crew asked to do wasn't allowed.";
export const STOPPED_WORDS = "The reply stopped before it finished.";
export const TIMED_OUT_WORDS = "The reply took too long and was stopped.";

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const AGENT_NAME = /^[a-z0-9][a-z0-9-]*$/i;

type Environment = Record<string, string | undefined>;

/** One turn as a session saved it; `at` is when it was said, "" when the session didn't say. */
export type SessionTurn = { who: "you" | "agent"; text: string; at: string };

/** One turn as the chat box shows it: the owner's, or a crew agent's signed "Hexx · builder". */
export type ChatTurn = { who: "you"; text: string } | { who: "agent"; agent: string; label: string; text: string };

/** The crew member answering a reply: "hexx" by file, "Hexx" as the chat calls it. */
export type Answering = { agent: string; display: string };

export type ChatOutcome = { sent: true; answering?: Answering } | { sent: false; reason: string };

/** A request waiting for the owner, in plain words: "Jig wants to read PLAN.md". */
export type PendingApproval = { id: string; words: string };

/** What the chat box shows: the conversation so far, and whether a reply is still coming. */
export type ChatNow = {
  turns: ChatTurn[];
  running: boolean;
  /** What the answering agent is doing between words, such as "Using Read"; null while it writes or rests. */
  working: string | null;
  /** A line under the conversation when the last reply was refused or cut short; null otherwise. */
  note: string | null;
  /** Who is answering while a reply runs; null otherwise. */
  answering: Answering | null;
  /** What the running reply waits for the owner to allow or deny. */
  approvals: PendingApproval[];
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
  /** Claude Code's own folder (~/.claude), where the sessions are saved and the crew's agent files live. */
  claudeHome: string;
  environment: Environment;
  launch: ChatLauncher;
  now: Date;
};

type StartedChat = {
  runId: string;
  startedAt: string;
  pid: number;
  /** The crew agent answering, by its file's name. */
  agent: string;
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
 * The only settings the crew sees in a house. Never an API key: without one the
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

/** What a reply runs with besides the message: the hub's MCP server for approvals, and the house's shared thread. */
export type ReplyContext = { mcpConfig: string; houseThread: string };

// Not plain "agent-hub": the owner may have the hub's server registered under
// that name already, without the setting that turns on the permission tool.
const CHAT_SERVER_NAME = "agent-hub-chat";

/** The permission tool as claude names it: the server in the reply's MCP config, then the tool. */
export const PERMISSION_PROMPT_TOOL = `mcp__${CHAT_SERVER_NAME}__${PERMISSION_TOOL_NAME}`;

/**
 * The words that start one reply: headless, streamed, as the crew agent, in its
 * session for the house, under the house's rule. Anything the rule doesn't
 * allow goes to the owner through the permission tool; nothing is allowed
 * because of it.
 */
export function claudeArgsFor(message: string, agent: string, sessionId: string, isFirst: boolean, rule: HouseChatRule, context: ReplyContext): string[] {
  return [
    "claude",
    "-p",
    "--agent",
    agent,
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    // Spelled out, so a looser default in the owner's own settings never applies here. "manual" is the plain asking mode.
    "--permission-mode",
    "manual",
    "--mcp-config",
    context.mcpConfig,
    "--permission-prompt-tool",
    PERMISSION_PROMPT_TOOL,
    // The shared thread changes every message; a recorded system prompt would keep the first one forever.
    "--system-prompt-snapshot",
    "off",
    ...(context.houseThread === "" ? [] : ["--append-system-prompt", context.houseThread]),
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

// Like the other scripts, this works from the repo's top folder.
const HUB_FOLDER = process.cwd();

/** The reply's MCP config: only the hub's own server, told which house, reply and agent its requests belong to. */
export function mcpConfigFor(place: ChatApprovalsPlace, hubFolder: string = HUB_FOLDER): string {
  return JSON.stringify({
    mcpServers: {
      [CHAT_SERVER_NAME]: {
        type: "stdio",
        command: process.execPath,
        args: [
          "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
          "--disable-warning=ExperimentalWarning",
          "--import",
          join(hubFolder, "scripts", "hub", "find-typescript.ts"),
          join(hubFolder, "mcp", "server.ts"),
        ],
        // The server starts inside the house's folder, so a relative chats folder would land there.
        env: { [CHAT_APPROVALS_VARIABLE]: JSON.stringify({ ...place, chatsFolder: resolve(place.chatsFolder) }) },
      },
    },
  });
}

/** How many of the house's latest turns every agent is given, and how much of each. */
export const THREAD_TURNS_AT_MOST = 12;
const THREAD_TURN_LETTERS_AT_MOST = 800;

function cut(text: string, letters: number): string {
  return text.length <= letters ? text : `${text.slice(0, letters - 1)}…`;
}

/** The house's recent shared conversation, who said what, for the agent about to answer; "" before anyone has spoken. */
export function houseThreadOf(turns: readonly ChatTurn[]): string {
  const recent = turns.slice(-THREAD_TURNS_AT_MOST);
  if (recent.length === 0) return "";
  const lines = recent.map((turn) => `${turn.who === "you" ? "Owner" : turn.label}: ${cut(turn.text, THREAD_TURN_LETTERS_AT_MOST)}`);
  return [
    "This house's chat is one thread shared by the whole crew: each message goes to whichever crew member it is for. The latest of it, oldest first:",
    "",
    ...lines,
  ].join("\n");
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
    return `The hub doesn't know ${project}'s folder, so its crew can't work there.`;
  }
  const entry = desk.houses.find((house) => !isForSale(house) && house.project === project);
  // Claude Code names a session's folder after the real path it runs in, links followed.
  return { project, folder: realpathSync(folder), rule: entry?.chat ?? defaultChatRule };
}

type SessionsByHouse = Record<string, unknown>;

function sessionsOf(chatsFolder: string): SessionsByHouse {
  return readJson<{ sessions?: SessionsByHouse }>(sessionsFileOf(chatsFolder))?.sessions ?? {};
}

/** The house's sessions by agent. A house from before step 54 kept one plain session, which no agent continues. */
export function agentSessionsOf(chatsFolder: string, project: string): Record<string, string> {
  const kept = sessionsOf(chatsFolder)[project];
  if (typeof kept !== "object" || kept === null) return {};
  return Object.fromEntries(Object.entries(kept).filter((entry): entry is [string, string] => AGENT_NAME.test(entry[0]) && typeof entry[1] === "string" && SESSION_ID.test(entry[1])));
}

/** The agent's one session id in the house, made the first time it is asked for and kept, even while the house is moved out. */
export function sessionIdOf(chatsFolder: string, project: string, agent: string, makeId: () => string = randomUUID): string {
  const sessions = agentSessionsOf(chatsFolder, project);
  const kept = sessions[agent];
  if (kept !== undefined) return kept;
  const made = makeId();
  mkdirSync(chatsFolder, { recursive: true });
  writeWhole(sessionsFileOf(chatsFolder), { sessions: { ...sessionsOf(chatsFolder), [project]: { ...sessions, [agent]: made } } });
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

function withTurn(turns: SessionTurn[], turn: SessionTurn): SessionTurn[] {
  const last = turns.at(-1);
  // One reply is saved as several entries (text, a tool, more text): the box shows it as one.
  if (turn.who === "agent" && last?.who === "agent") return [...turns.slice(0, -1), { ...last, text: `${last.text}\n\n${turn.text}` }];
  return [...turns, turn];
}

/**
 * The conversation in a session's file, as the owner and the agent said it. Tool
 * calls and their results, side tasks and the CLI's own notes are left out.
 * Lines it doesn't understand are skipped: the file is Claude Code's, not ours.
 */
export function turnsOfSession(lines: readonly string[]): SessionTurn[] {
  let turns: SessionTurn[] = [];
  for (const line of lines) {
    const entry = parsed(line);
    if (entry === null || entry.isSidechain === true || entry.isMeta === true) continue;
    const blocks = blocksOf(entry.message);
    if (blocks === null) continue;
    const at = typeof entry.timestamp === "string" ? entry.timestamp : "";
    if (entry.type === "user") {
      if (typeof blocks !== "string" && blocks.some((block) => block.type === "tool_result")) continue;
      const text = typeof blocks === "string" ? blocks.trim() : textOf(blocks);
      // The CLI's own markers ("<command-name>", "<local-command-stdout>") are not the owner talking.
      if (text !== "" && !text.startsWith("<")) turns = withTurn(turns, { who: "you", text, at });
    } else if (entry.type === "assistant" && typeof blocks !== "string") {
      const text = textOf(blocks);
      if (text !== "") turns = withTurn(turns, { who: "agent", text, at });
    }
  }
  return turns;
}

type AgentHistory = { agent: string; lines: readonly string[] };

function shownTurn(crew: readonly CrewAgent[], agent: string, turn: { who: "you" | "agent"; text: string }): ChatTurn {
  return turn.who === "you" ? { who: "you", text: turn.text } : { who: "agent", agent, label: crewLabelOf(crew, agent), text: turn.text };
}

/** Every agent's conversation in the house, woven into one by when each turn was said. */
export function houseTurnsOf(crew: readonly CrewAgent[], histories: readonly AgentHistory[]): ChatTurn[] {
  return histories
    .flatMap(({ agent, lines }) => turnsOfSession(lines).map((turn) => ({ agent, turn })))
    .sort((a, b) => a.turn.at.localeCompare(b.turn.at))
    .map(({ agent, turn }) => shownTurn(crew, agent, turn));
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

/** The reply started last, if the hub can still tell which agent gave it. */
function startedOf(files: ReturnType<typeof chatFiles>): StartedChat | null {
  const started = readJson<StartedChat>(files.started);
  return started !== null && typeof started.agent === "string" && AGENT_NAME.test(started.agent) ? started : null;
}

function noCrewWords(claudeHome: string): string {
  return `There's no crew to answer: no agent files in ${agentsFolderOf(claudeHome)}.`;
}

/** Every agent's saved conversation in the house. */
function historiesOf(desk: ChatDesk, house: ChatHouse): AgentHistory[] {
  return Object.entries(agentSessionsOf(desk.chatsFolder, house.project)).map(([agent, sessionId]) => ({
    agent,
    lines: linesOf(readText(sessionFileOf(desk.claudeHome, house.folder, sessionId))),
  }));
}

function answeringOf(crew: readonly CrewAgent[], agent: string): Answering {
  return { agent, display: crew.find((member) => member.name === agent)?.display ?? crewLabelOf(crew, agent) };
}

const WORDS_AT_MOST = 200;

function stringIn(input: Record<string, unknown>, key: string): string | null {
  const value = input[key];
  return typeof value === "string" && value.trim() !== "" ? cut(value.trim(), WORDS_AT_MOST) : null;
}

/** A path inside the house's folder is shown from there ("PLAN.md"); any other whole. */
function shownPath(path: string, folder: string): string {
  const inside = relative(folder, path);
  return isAbsolute(path) && inside !== "" && !inside.startsWith("..") && !isAbsolute(inside) ? inside : path;
}

/** "Jig wants to read PLAN.md": what a request asks, plainly enough for the owner to decide. */
export function approvalWordsOf(display: string, tool: string, input: Record<string, unknown>, folder: string): string {
  const path = stringIn(input, "file_path") ?? stringIn(input, "notebook_path");
  const where = path === null ? null : shownPath(path, folder);
  const pattern = stringIn(input, "pattern");
  const searched = stringIn(input, "path");
  const wants = (() => {
    if (tool === "Read" && where) return `read ${where}`;
    if (tool === "Write" && where) return `write ${where}`;
    if (/^(Edit|MultiEdit|NotebookEdit)$/.test(tool) && where) return `edit ${where}`;
    if (tool === "Bash" && stringIn(input, "command")) return `run ${stringIn(input, "command")}`;
    if ((tool === "Glob" || tool === "Grep") && pattern) return `search ${searched ? shownPath(searched, folder) : "the folder"} for ${pattern}`;
    if (tool === "WebFetch" && stringIn(input, "url")) return `open ${stringIn(input, "url")}`;
    if (tool === "WebSearch" && stringIn(input, "query")) return `search the web for ${stringIn(input, "query")}`;
    return `use ${tool} with ${cut(JSON.stringify(input), WORDS_AT_MOST)}`;
  })();
  return `${display} wants to ${wants}`;
}

/** One message from the owner: the crew agent it is for starts one reply in its session for the house, unless one is still coming. */
export function sendToHouse(desk: ChatDesk, project: string, message: string, makeId: () => string = randomUUID): ChatOutcome {
  const text = message.trim();
  if (text === "") return { sent: false, reason: "There was nothing to send." };
  if (text.length > MESSAGE_LETTERS_AT_MOST) return { sent: false, reason: "That message is too long for the chat box. Open the full view for it." };
  const house = chatHouseOf(desk, project);
  if (typeof house === "string") return { sent: false, reason: house };
  const crew = crewOf(desk.claudeHome);

  mkdirSync(desk.chatsFolder, { recursive: true });
  const files = chatFiles(desk.chatsFolder, project);
  const stillComing: ChatOutcome = { sent: false, reason: `${project}'s crew is still answering. Wait for it, or press Stop.` };
  try {
    // Making a folder either works or fails as one step, so two sends at once can't both get past here.
    mkdirSync(files.starting);
  } catch {
    return stillComing;
  }
  try {
    if (isRunning(startedOf(files), readJson<EndedChat>(files.done))) return stillComing;
    const route = routeMessage(crew, text);
    if (route === null) return { sent: false, reason: noCrewWords(desk.claudeHome) };
    const agent = route.agent.name;
    const houseThread = houseThreadOf(houseTurnsOf(crew, historiesOf(desk, house)));
    const sessionId = sessionIdOf(desk.chatsFolder, project, agent, makeId);
    const sessionFile = sessionFileOf(desk.claudeHome, house.folder, sessionId);
    const isFirst = !existsSync(sessionFile);
    const linesBefore = linesOf(readText(sessionFile)).length;
    const runId = makeId();
    clearApprovals(desk.chatsFolder, project);
    const mcpConfig = mcpConfigFor({ chatsFolder: desk.chatsFolder, project, runId, agent });
    const pid = desk.launch({
      runId,
      folder: house.folder,
      command: claudeArgsFor(text, agent, sessionId, isFirst, house.rule, { mcpConfig, houseThread }),
      environment: chatEnvironment(desk.environment),
      streamFile: files.stream,
      logFile: files.log,
      doneFile: files.done,
      timeoutMs: CHAT_TIMEOUT_MS,
    });
    writeWhole(files.started, { runId, startedAt: desk.now.toISOString(), pid, agent, message: text, linesBefore } satisfies StartedChat);
    return { sent: true, answering: answeringOf(crew, agent) };
  } finally {
    rmdirSync(files.starting);
  }
}

/**
 * The house's conversation right now: every agent's session, woven together.
 * While a reply is coming, the answering agent's session is shown as it was
 * before the message, then the message, then the reply so far; once it has
 * ended, the session's own file says it all. A reply the session never saved
 * (stopped early, say) still shows, with a note.
 */
export function chatOfHouse(desk: ChatDesk, project: string): ChatNow {
  const house = chatHouseOf(desk, project);
  if (typeof house === "string") return { turns: [], running: false, working: null, note: house, answering: null, approvals: [] };
  const crew = crewOf(desk.claudeHome);
  const files = chatFiles(desk.chatsFolder, project);
  const histories = historiesOf(desk, house);
  const started = startedOf(files);
  const resting = { running: false, working: null, answering: null, approvals: [] };
  if (started === null) return { turns: houseTurnsOf(crew, histories), note: null, ...resting };

  const ended = readJson<EndedChat>(files.done);
  const running = isRunning(started, ended);
  const endedNow = ended?.runId === started.runId ? ended : null;
  const live = liveReplyOf(linesOf(readText(files.stream)));
  const note = running ? null : noteOf(live, endedNow ?? { runId: started.runId, exitCode: null });
  const answering = histories.find((history) => history.agent === started.agent)?.lines ?? [];
  const sessionSavedIt = !running && answering.length > started.linesBefore;
  if (sessionSavedIt) return { turns: houseTurnsOf(crew, histories), note, ...resting };
  const who = answeringOf(crew, started.agent);
  const before = histories.map((history) => (history.agent === started.agent ? { ...history, lines: history.lines.slice(0, started.linesBefore) } : history));
  const pending: ChatTurn[] = [...houseTurnsOf(crew, before), { who: "you", text: started.message }];
  return {
    turns: live.text === "" ? pending : [...pending, shownTurn(crew, started.agent, { who: "agent", text: live.text })],
    running,
    working: running ? (live.working ?? (live.text === "" ? "Thinking" : null)) : null,
    note,
    answering: running ? who : null,
    approvals: running ? pendingApprovalsOf(desk, house, started.runId, who.display) : [],
  };
}

function pendingApprovalsOf(desk: ChatDesk, house: ChatHouse, runId: string, display: string): PendingApproval[] {
  return approvalsOf(desk.chatsFolder, house.project)
    .filter((request) => request.runId === runId && request.answer === undefined)
    .map((request) => ({ id: request.id, words: approvalWordsOf(display, request.tool, request.input, house.folder) }));
}

/** The owner's Allow or Deny on a request the running reply waits for. Only this, the panel's buttons, ever answers one. */
export function answerHouseApproval(desk: Pick<ChatDesk, "chatsFolder">, project: string, id: string, choice: string): AnswerOutcome {
  const files = chatFiles(desk.chatsFolder, project);
  const started = startedOf(files);
  const runningRunId = started !== null && isRunning(started, readJson<EndedChat>(files.done)) ? started.runId : null;
  return answerApproval(desk.chatsFolder, project, id, choice, runningRunId);
}

/** The Stop button stops a reply that is still coming; the carrier stops everything it started. */
export function stopHouseChat(desk: Pick<ChatDesk, "chatsFolder">, project: string): { stopped: boolean } {
  const files = chatFiles(desk.chatsFolder, project);
  const started = startedOf(files);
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

/** The script a terminal runs for the full view: the agent's own session for the house, in its folder. */
export function fullViewScript(folder: string, agent: string, sessionId: string, isFirst: boolean): string {
  if (!SESSION_ID.test(sessionId)) throw new Error("A session id is always a uuid.");
  if (!AGENT_NAME.test(agent)) throw new Error("An agent's name is only letters, digits and dashes.");
  return `#!/bin/sh\ncd ${shellQuoted(folder)} || exit 1\nexec claude --agent ${agent} ${isFirst ? "--session-id" : "--resume"} ${sessionId}\n`;
}

/** "Open the full view": a terminal with the session of the agent who answered last (the builder before anyone has), where it can ask for anything. */
export function openFullView(desk: ChatDesk, project: string, openTerminal: FullViewOpener): ChatOutcome {
  const house = chatHouseOf(desk, project);
  if (typeof house === "string") return { sent: false, reason: house };
  const files = chatFiles(desk.chatsFolder, project);
  const started = startedOf(files);
  if (isRunning(started, readJson<EndedChat>(files.done))) {
    return { sent: false, reason: `${project}'s crew is still answering here. Wait for it first.` };
  }
  const crew = crewOf(desk.claudeHome);
  const agent = started?.agent ?? (crew.find((member) => member.name === DEFAULT_AGENT) ?? crew[0])?.name;
  if (agent === undefined) return { sent: false, reason: noCrewWords(desk.claudeHome) };
  const sessionId = sessionIdOf(desk.chatsFolder, project, agent);
  const isFirst = !existsSync(sessionFileOf(desk.claudeHome, house.folder, sessionId));
  writeFileSync(files.fullView, fullViewScript(house.folder, agent, sessionId, isFirst));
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
