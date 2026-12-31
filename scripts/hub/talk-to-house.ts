import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { CREW_MISSION } from "../../config/crew-mission";
import { withMedia, withoutMedia, type Attached, type MediaToSend } from "./chat-media";
import { folderGateSettingsOf } from "./folder-gate-settings";
import { logHubEvent } from "./hub-events";
import { notebookBlockOf } from "./crew-notebook";
import { hubDataFolderOf, hubLogPlaceOf, type HubLogPlace } from "../../lib/hub/hub-log";
import { logOwnerSaid } from "../../lib/hub/owner-log";
import type { HouseChatRule, LookedHouseEntry } from "../../config/houses";
import { crewChatRuleIn } from "../../lib/hub/crew-rules";
import { isForSale } from "../../lib/village/houses/list";
import { PARALLEL_MESSAGE } from "../../lib/village/chat";
import type { StreetHouse } from "../../lib/village/houses/street";
import { APPROVAL_TIMEOUT_MS, CHAT_APPROVALS_VARIABLE, answerApproval, approvalsOf, clearApprovals, type AnswerOutcome, type ChatApprovalsPlace } from "./chat-approvals";
import { DEFAULT_AGENT, agentsFolderOf, crewLabelOf, crewOf, routeMessage, type CrewAgent } from "./crew";
import { PERMISSION_TOOL_NAME } from "../../mcp/permission-tool";
import { HUB_MESSAGE_LETTERS_AT_MOST } from "../../widget/hub-limits.js";
import { answeredWords, noticeCommandOf, waitingWords } from "./notices";
import { shortOf } from "./reply-short";
import { planBriefOf } from "./plan-brief";
import { approvalRiskOf, type ApprovalRisk } from "./approval-risk";
import { houseNotePath } from "./house-notes";
import { answerOf, resultLineOf } from "./ask-claude";
import { isSignedOutResult, SIGNED_OUT_WORDS } from "../../lib/hub/signed-out";
import { plainAskOf } from "./plain-ask";
import { crewPausedWords, ownerPausedWords, rememberWindowUse } from "./window-budget";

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
// Step 60: a follow-up stays with whoever answered last, a screenshot can come
// with a message, and a reply's end or wait posts a macOS notice (notices.ts).
// Step 60d: the Parallel button runs the owner's /parallel on the house's plan,
// with a longer clock and a few more allowances for that one reply.
// Step 60e: that reply runs as the main thread, with no --agent, in a session
// of its own, so /parallel can spawn the builder's copies itself (a crew
// agent's own rules forbid spawning). Every reply also gets the plan's basics.

/**
 * The widget can't start a second reply in the same house while one runs, and
 * stops one that runs this long: ten minutes of work, plus a whole approval
 * wait, so a request the owner answers late isn't cut off by the clock.
 */
export const CHAT_TIMEOUT_MS = 10 * 60 * 1000 + APPROVAL_TIMEOUT_MS;
/** A Parallel run builds every step left, wave after wave: it gets hours, not minutes. Stop still ends it at once. */
export const PARALLEL_TIMEOUT_MS = 3 * 60 * 60 * 1000;

/**
 * The Parallel run's own session key in sessions.json: the main thread's, never
 * a crew agent's. The ":" keeps it apart from every agent's name (AGENT_NAME).
 */
export const PARALLEL_SESSION = ":parallel";
/** The key before step 63b, which an agent called "parallel" could share. */
const OLD_PARALLEL_SESSION = "parallel";
/** How a Parallel run's turns are signed in the thread. */
export const PARALLEL_LABEL = "Crew · parallel";

/**
 * What a Parallel reply may do on top of the house's rule: subagents ("Task" in
 * this claude, "Agent" in newer ones), skills, and the git /parallel needs to make
 * worktrees, commit and merge. `git push` is left out on purpose, so each
 * wave's push still asks the owner; the house's rule keeps refusing force pushes.
 */
export const PARALLEL_ALLOWED_TOOLS = [
  "Task",
  "Agent",
  "Skill",
  "Bash(git worktree:*)",
  "Bash(git checkout:*)",
  "Bash(git switch:*)",
  "Bash(git branch:*)",
  "Bash(git merge:*)",
  "Bash(git add:*)",
  "Bash(git commit:*)",
  "Bash(git rev-parse:*)",
  "Bash(git remote -v)",
  "Bash(git ls-remote:*)",
  // /parallel pushes its own working branch after each wave (the run is the owner's go-ahead); main stays theirs.
  "Bash(git push -u origin parallel/*)",
  "Bash(git push origin parallel/*)",
  // Read-only looks a run makes at setup; one unlisted piece of a chained command would stall the run on the owner's phone.
  "Bash(git show:*)",
  "Bash(git merge-base:*)",
  "Bash(echo:*)",
  "Bash(wc:*)",
  "Bash(ls:*)",
  "Bash(head:*)",
  "Bash(tail:*)",
  "Bash(lsof -iTCP:*)",
  "Bash(npx vitest:*)",
  "Bash(npx tsc:*)",
  "Bash(npm run build:*)",
  "Bash(npm run lint:*)",
  "Bash(npm run typecheck:*)",
] as const;

/** "git branch" is allowed for listing and making branches; deleting one stays the owner's call, so it never runs. */
export const PARALLEL_DISALLOWED_TOOLS = ["Bash(git branch -d:*)", "Bash(git branch -D:*)", "Bash(git branch --delete:*)"] as const;
/** A message is something typed into a small box; anything far longer is refused, not cut. */
export const MESSAGE_LETTERS_AT_MOST = HUB_MESSAGE_LETTERS_AT_MOST;

/** Where a run's subagents get their worktrees: Claude Code puts them under the main checkout, even when the house lives in a worktree of its own. */
export function subagentWorktreesOf(folder: string): string {
  const marker = `${sep}.claude${sep}worktrees${sep}`;
  const at = folder.indexOf(marker);
  return join(at === -1 ? folder : folder.slice(0, at), ".claude", "worktrees");
}

export const DENIED_WORDS = "Something the crew asked to do wasn't allowed.";
export const STOPPED_WORDS = "The reply stopped before it finished.";
export const TIMED_OUT_WORDS = "The reply took too long and was stopped.";

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const AGENT_NAME = /^[a-z0-9][a-z0-9-]*$/i;

type Environment = Record<string, string | undefined>;

/** One turn as a session saved it; `at` is when it was said, "" when the session didn't say. */
export type SessionTurn = { who: "you" | "agent" | "clock"; text: string; at: string };

/** One turn as the chat box shows it: the owner's, or a crew agent's signed "Hexx · builder". */
export type ChatTurn = { who: "you"; text: string; screenshot?: string; screenshots?: string[]; attached?: Attached } | { who: "agent"; agent: string; label: string; text: string } | { who: "clock"; text: string };

/** The quiet line in place of a /parallel the crew clock sent: Keani didn't type it. */
export const CLOCK_BUILD_WORDS = "Crew clock started a build";

/** The crew member answering a reply: "hexx" by file, "Hexx" as the chat calls it. */
export type Answering = { agent: string; display: string };

export type ChatOutcome = { sent: true; answering?: Answering } | { sent: false; reason: string };

/**
 * A request waiting for the owner, in plain words: "Jig wants to read PLAN.md".
 * Words too long for the card are cut and marked `truncated`, with the whole
 * text in `fullWords`: Allow approves all of it, so the panel must show all of it.
 */
export type PendingApproval = ({ words: string } | { words: string; truncated: true; fullWords: string }) & {
  id: string;
  /** The exact command, path or address Allow approves, for the card's chip (step 65). */
  chip: string;
  /** The pop-up's one line, no commands or paths: "Jig wants to read your plan". */
  plain: string;
  risk: ApprovalRisk;
  /** When it started waiting, and how long it waits before it is denied: the card's clock. */
  askedAt: string;
  timeoutMs: number;
};

/** What the chat box shows: the conversation so far, and whether a reply is still coming. */
export type ChatNow = {
  turns: ChatTurn[];
  running: boolean;
  /** What the answering agent is doing between words, such as "Using Read"; null while it writes or rests. */
  working: string | null;
  /** The running reply's last shell command and whether it failed, for the phone's test beats; null while it rests. */
  ran: RanCommand | null;
  /** A line under the conversation when the last reply was refused or cut short; null otherwise. */
  note: string | null;
  /** Who is answering while a reply runs; null otherwise. */
  answering: Answering | null;
  /** What the running reply waits for the owner to allow or deny. */
  approvals: PendingApproval[];
  /** Whether the last reply was stopped, timed out, or ended on a limit or an error, so Resume makes sense (step 60b). */
  resumable: boolean;
  /** Who gave the last reply, running or not; null before the first. */
  lastAgent: Answering | null;
  /** How the last reply ended when it didn't end well, for the end-of-reply card; null while one runs or after a clean finish. */
  ended: ReplyEnd | null;
};

/** A reply that was stopped, ran out of time, or finished on an error (a limit, say), and its last step (step 65). */
export type ReplyEnd = { how: "stopped" | "timeout" | "finished"; lastDone: string | null; parallel: boolean };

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
  /** The command that posts "Jig answered in demo-day" when the reply ends; null for none. */
  notice: string[] | null;
  /** Where the carrier logs how the run ended (step 113); none for no log. */
  hubLog?: HubLogPlace;
  /** The answering crew member's shelf: the carrier files the USED and LESSON lines its reply closes with. */
  crewShelf?: { folder: string; agent: string; project: string };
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
  /** The program that posts macOS notices (notices.ts); none when missing or null. */
  notifier?: string | null;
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
  /** Set on a reply the Parallel button started. */
  parallel?: true;
  /** Set on a Parallel run the crew clock started, not Keani. */
  clock?: true;
  /** A hash of the carrier's command line as it was launched: a pid is only signalled while it still matches. */
  carrier?: string;
};
export type EndedChat = { runId: string; exitCode: number | null; stopped?: "timeout" | "owner"; finishedAt?: string };

/** What a Claude run left on disk: when it started, how it ended (null when it never said), and what it said. */
export type LeftByRun = { startedAt: string; ended: EndedChat | null; stream: string; log: string };

export function leftByRun(files: { started: string; done: string; stream: string; log: string }): LeftByRun | null {
  const started = readJson<{ runId?: unknown; startedAt?: unknown }>(files.started);
  if (typeof started?.runId !== "string" || typeof started.startedAt !== "string") return null;
  const ended = readJson<EndedChat>(files.done);
  return { startedAt: started.startedAt, ended: ended?.runId === started.runId ? ended : null, stream: readText(files.stream), log: readText(files.log) };
}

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
  // A headless run exits when its turn ends, taking any background agent with it: /parallel's builders died that way with nothing committed.
  kept.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS = "1";
  return kept;
}

/** What a reply runs with besides the message: the hub's MCP server for approvals, and the house's context (plan basics and shared thread). */
export type ReplyContext = { mcpConfig: string; houseThread: string; gateSettings?: string };

// Not plain "agent-hub": the owner may have the hub's server registered under
// that name already, without the setting that turns on the permission tool.
const CHAT_SERVER_NAME = "agent-hub-chat";

/** The permission tool as claude names it: the server in the reply's MCP config, then the tool. */
export const PERMISSION_PROMPT_TOOL = `mcp__${CHAT_SERVER_NAME}__${PERMISSION_TOOL_NAME}`;

/**
 * The words that start one reply: headless, streamed, as the crew agent (or as
 * the main thread when `agent` is null: a Parallel run), in its session for the
 * house, under the house's rule. Anything the rule doesn't allow goes to the
 * owner through the permission tool; nothing is allowed because of it.
 */
export function claudeArgsFor(message: string, agent: string | null, sessionId: string, isFirst: boolean, rule: HouseChatRule, context: ReplyContext): string[] {
  return [
    "claude",
    "-p",
    ...(agent === null ? [] : ["--agent", agent]),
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
    ...(context.gateSettings === undefined ? [] : ["--settings", context.gateSettings]),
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

function screenshotsNoteOf(count: number): string {
  return count === 0 ? "" : count === 1 ? " (with a screenshot)" : ` (with ${count} screenshots)`;
}

function threadLineOf(turn: ChatTurn): string {
  if (turn.who === "agent") return `${turn.label}: ${cut(turn.text, THREAD_TURN_LETTERS_AT_MOST)}`;
  if (turn.who === "clock") return turn.text;
  return `Owner: ${cut(turn.text, THREAD_TURN_LETTERS_AT_MOST)}${screenshotsNoteOf(turn.screenshots?.length ?? (turn.screenshot ? 1 : 0))}${turn.attached === undefined ? "" : ` (with a ${turn.attached.kind})`}`.trimEnd();
}

/**
 * The house's recent shared conversation, who said what, for the agent about
 * to answer; "" before anyone has spoken. Step 60: framed as background that
 * has already been answered, with the new message (never in it) named as
 * this agent's to answer. Step 55's framing, "each message goes to whichever
 * crew member it is for", let an agent read a follow-up to someone else's
 * reply as not meant for it, and answer only "No response requested."
 */
export function houseThreadOf(turns: readonly ChatTurn[], answering: string): string {
  const recent = turns.slice(-THREAD_TURNS_AT_MOST);
  if (recent.length === 0) return "";
  return [
    "Earlier in this house's chat, which the whole crew shares (oldest first; all of it already answered):",
    "",
    ...recent.map(threadLineOf),
    "",
    `That is background only. The owner's new message, sent after all of it, is for you, ${answering}: answer it, even when it follows up on what someone else said.`,
  ].join("\n");
}

/**
 * How the crew talks in the house chat. The chat is the owner's easy view of the work, so
 * replies stay short and about the goal; the technical side waits for Teach me or Elaborate.
 */
export const HOUSE_CHAT_VOICE = [
  "How to talk in this chat: it's the owner's easy view of the work, like texting a teammate.",
  "- Keep it to one to three short sentences in plain words.",
  "- Talk about the goal and what changed for the person using the thing, not how. Leave out test counts, file names, hashes, line numbers and tool output.",
  "- When a choice about direction, looks or what comes next belongs to the owner, end with one short question and your pick in it.",
  "- When the owner taps Teach me or asks you to go deeper, drop these limits: explain the technical side so they learn, defining each term once.",
  // Each piece of a chained command is checked on its own; one unlisted piece sends the whole run to wait on the owner's phone.
  "Commands: one plain command per Bash call, with no &&, ;, pipes or ( ) around it. Look at files with Grep, Glob and Read, not shell tools. Anything not on your allowed list waits for the owner's tap on their phone, so stick to what's allowed and keep working.",
].join("\n");

/** Everything appended to a reply's system prompt: how to talk here, the plan's basics, then the shared thread. */
export function houseContextOf(planBrief: string, houseThread: string, crewNotes = ""): string {
  return [HOUSE_CHAT_VOICE, CREW_MISSION, planBrief, crewNotes, houseThread].filter((part) => part !== "").join("\n\n");
}

/** A screenshot sent with a message is at most this big, and only a PNG or a JPEG. */
export const SCREENSHOT_BYTES_AT_MOST = 5 * 1024 * 1024;
const SCREENSHOT_FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg)$/;
const SCREENSHOT_KINDS = [
  { extension: "png", type: "image/png", opening: [0x89, 0x50, 0x4e, 0x47] },
  { extension: "jpg", type: "image/jpeg", opening: [0xff, 0xd8, 0xff] },
];
const SCREENSHOT_NOTE = /(?:^|\n\n)\[The owner sent a screenshot: (\/.*\/([0-9a-f-]{36}\.(?:png|jpg)))\. Look at it with the Read tool before you answer\.\]$/;

/** All the pictures in one message together, so a long run of phone photos can't choke the hub or Tailscale. */
export const PICTURES_BYTES_AT_MOST_IN_ONE_MESSAGE = 24 * 1024 * 1024;
export const PICTURES_TOO_BIG_TOGETHER_WORDS = `Those pictures are too big together: ${PICTURES_BYTES_AT_MOST_IN_ONE_MESSAGE / 1024 / 1024} MB at most in one message. Send some now and the rest next.`;

export type ScreenshotOutcome = { added: true } | { added: false; reason: string };

/** Where a house's screenshots are kept, in the hub's chat notes. */
export function screenshotsFolderOf(chatsFolder: string, project: string): string {
  return houseNotePath(chatsFolder, project, ".images");
}

function screenshotPartOf(chatsFolder: string, project: string, id: string): string {
  return join(screenshotsFolderOf(chatsFolder, project), `${id}.part`);
}

const TOO_BIG_WORDS = `That screenshot is too big: ${SCREENSHOT_BYTES_AT_MOST / 1024 / 1024} MB at most.`;

/**
 * One piece of a screenshot the widget is sending, as base64. A shell command
 * can only carry so much, so a big picture comes in several, in order; the
 * first one starts the file over.
 */
export function addScreenshotPart(chatsFolder: string, project: string, id: string, at: string, part: string): ScreenshotOutcome {
  if (!SESSION_ID.test(id) || !/^\d{1,3}$/.test(at)) return { added: false, reason: "That isn't a screenshot the hub can take." };
  if (part.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(part)) return { added: false, reason: "The screenshot arrived broken. Paste it again." };
  mkdirSync(screenshotsFolderOf(chatsFolder, project), { recursive: true });
  const file = screenshotPartOf(chatsFolder, project, id);
  const bytes = Buffer.from(part, "base64");
  if (at === "0") writeFileSync(file, bytes);
  else if (existsSync(file)) appendFileSync(file, bytes);
  else return { added: false, reason: "The screenshot arrived broken. Paste it again." };
  if (statSync(file).size > SCREENSHOT_BYTES_AT_MOST) {
    rmSync(file, { force: true });
    return { added: false, reason: TOO_BIG_WORDS };
  }
  return { added: true };
}

/** The screenshot whose pieces have all arrived, kept as <id>.png or .jpg: its whole real path, or why it can't be used. */
function finishedScreenshot(chatsFolder: string, project: string, id: string): { path: string } | { reason: string } {
  const part = SESSION_ID.test(id) ? screenshotPartOf(chatsFolder, project, id) : "";
  let bytes: Buffer;
  try {
    bytes = readFileSync(part);
  } catch {
    return { reason: "The screenshot didn't arrive. Paste it again." };
  }
  const kind = SCREENSHOT_KINDS.find(({ opening }) => opening.every((byte, at) => bytes[at] === byte));
  if (kind === undefined || bytes.length > SCREENSHOT_BYTES_AT_MOST) {
    rmSync(part, { force: true });
    return { reason: kind === undefined ? "Only a PNG or JPG screenshot can be sent." : TOO_BIG_WORDS };
  }
  const kept = join(realpathSync(screenshotsFolderOf(chatsFolder, project)), `${id}.${kind.extension}`);
  renameSync(part, kept);
  return { path: kept };
}

/** A kept screenshot as a data URL, for the thumbnail on the owner's turn; null when there is none. */
export function screenshotOf(chatsFolder: string, project: string, file: string): { screenshot: string | null } {
  const kind = SCREENSHOT_KINDS.find(({ extension }) => SCREENSHOT_FILE.exec(file)?.[1] === extension);
  if (kind === undefined) return { screenshot: null };
  try {
    return { screenshot: `data:${kind.type};base64,${readFileSync(join(screenshotsFolderOf(chatsFolder, project), file)).toString("base64")}` };
  } catch {
    return { screenshot: null };
  }
}

/** The message as the agent gets it: the owner's words, then where the screenshot is and to look at it. */
export function messageWithScreenshot(words: string, path: string): string {
  return `${words}${words === "" ? "" : "\n\n"}[The owner sent a screenshot: ${path}. Look at it with the Read tool before you answer.]`;
}

/** The owner's turn as the chat shows it: the words, and every screenshot's file name apart from them, in the order they were sent. `screenshot` (the first) stays for a page loaded before several could be sent. */
export function ownerTurnOf(text: string): ChatTurn {
  const screenshots: string[] = [];
  let words = text;
  for (let note = SCREENSHOT_NOTE.exec(words); note !== null; note = SCREENSHOT_NOTE.exec(words)) {
    screenshots.unshift(note[2]);
    words = words.slice(0, note.index);
  }
  if (screenshots.length === 0) return { who: "you", ...withoutMedia(text) };
  return { who: "you", text: words.trim(), screenshot: screenshots[0], screenshots };
}

/** The house's rule for one reply, plus reading its screenshots (all kept in one folder): written "//" + the path, as Claude Code writes a rule from the disk's root. */
function ruleWithScreenshots(rule: HouseChatRule, screenshotPath: string): HouseChatRule {
  return { ...rule, allowedTools: [...rule.allowedTools, `Read(/${dirname(screenshotPath)}/**)`] };
}

/** The same for one video or picture the owner added in a crew chat. */
function ruleWithMedia(rule: HouseChatRule, media: MediaToSend): HouseChatRule {
  return { ...rule, allowedTools: [...rule.allowedTools, `Read(/${media.folder}/**)`] };
}

/** The house's rule for one Parallel reply. */
export function parallelRuleOf(rule: HouseChatRule): HouseChatRule {
  return { allowedTools: [...rule.allowedTools, ...PARALLEL_ALLOWED_TOOLS], disallowedTools: [...rule.disallowedTools, ...PARALLEL_DISALLOWED_TOOLS] };
}

function chatFiles(chatsFolder: string, project: string) {
  return {
    started: houseNotePath(chatsFolder, project, ".started.json"),
    done: houseNotePath(chatsFolder, project, ".done.json"),
    stream: houseNotePath(chatsFolder, project, ".stream.jsonl"),
    log: houseNotePath(chatsFolder, project, ".log"),
    starting: houseNotePath(chatsFolder, project, ".starting"),
    fullView: houseNotePath(chatsFolder, project, ".command"),
    clockRuns: houseNotePath(chatsFolder, project, ".clock-runs.json"),
  };
}

function sessionsFileOf(chatsFolder: string): string {
  return join(chatsFolder, "sessions.json");
}

export function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return null;
  }
}

export function readText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

export function writeWhole(path: string, body: unknown): void {
  const draft = `${path}.${process.pid}.draft`;
  writeFileSync(draft, JSON.stringify(body));
  renameSync(draft, path);
}

/** Only a whole number above 1 can be a carrier: 0 signals the hub's own process group, -1 every process the owner has. */
function isCarrierPid(pid: unknown): pid is number {
  return Number.isInteger(pid) && (pid as number) > 1;
}

function isAlive(pid: number): boolean {
  if (!isCarrierPid(pid)) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (problem) {
    return (problem as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** A hash of the process's whole command line, kept as `carrier` in the started note; null when there's no such process. */
export function carrierTokenOf(pid: number): string | null {
  if (!isCarrierPid(pid)) return null;
  try {
    const line = execFileSync("ps", ["-ww", "-o", "command=", "-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 8 * 1024 * 1024 }).trim();
    return line === "" ? null : createHash("sha256").update(line).digest("hex");
  } catch {
    return null;
  }
}

/** Whether the started reply's carrier still runs: its pid alive and still the process the hub launched, not one that reused the pid. */
export function isRunning(started: Pick<StartedChat, "runId" | "pid" | "carrier"> | null, ended: EndedChat | null): boolean {
  if (started === null || ended?.runId === started.runId) return false;
  if (typeof started.carrier !== "string" || !isAlive(started.pid)) return false;
  return carrierTokenOf(started.pid) === started.carrier;
}

/** Starting a reply takes moments; a ".starting" lock older than this was left by a send that crashed. */
const STARTING_STALE_MS = 2 * 60 * 1000;

/** Takes the house's ".starting" lock, clearing a stale one first; false while another send holds it. */
export function tookStartingLock(path: string): boolean {
  try {
    // Making a folder either works or fails as one step, so two sends at once can't both get past here.
    mkdirSync(path);
    return true;
  } catch {
    // Held, or stale: looked at below.
  }
  try {
    if (Date.now() - statSync(path).mtimeMs <= STARTING_STALE_MS) return false;
    rmSync(path, { recursive: true, force: true });
    mkdirSync(path);
    return true;
  } catch {
    return false;
  }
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
  return { project, folder: realpathSync(folder), rule: entry?.chat ?? crewChatRuleIn(hubDataFolderOf(desk.chatsFolder)) };
}

type SessionsByHouse = Record<string, unknown>;

function sessionsOf(chatsFolder: string): SessionsByHouse {
  return readJson<{ sessions?: SessionsByHouse }>(sessionsFileOf(chatsFolder))?.sessions ?? {};
}

/**
 * The house's sessions by agent, and the Parallel run's. A house from before
 * step 54 kept one plain session, which no agent continues. Before step 63b the
 * Parallel run's key was "parallel": it is read as PARALLEL_SESSION, and saved so
 * the next time a session is kept.
 */
export function agentSessionsOf(chatsFolder: string, project: string): Record<string, string> {
  const kept = sessionsOf(chatsFolder)[project];
  if (typeof kept !== "object" || kept === null) return {};
  const sessions = Object.fromEntries(
    Object.entries(kept).filter((entry): entry is [string, string] => (entry[0] === PARALLEL_SESSION || AGENT_NAME.test(entry[0])) && typeof entry[1] === "string" && SESSION_ID.test(entry[1])),
  );
  const { [OLD_PARALLEL_SESSION]: oldParallel, ...rest } = sessions;
  if (oldParallel === undefined || rest[PARALLEL_SESSION] !== undefined) return sessions;
  return { ...rest, [PARALLEL_SESSION]: oldParallel };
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

export function linesOf(text: string): string[] {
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

type Block = { type?: unknown; text?: unknown; name?: unknown; input?: unknown; id?: unknown; tool_use_id?: unknown; is_error?: unknown };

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

const PARALLEL_COMMAND_MARKER = `<command-name>${PARALLEL_MESSAGE}</command-name>`;

/**
 * The conversation in a session's file, as the owner and the agent said it. Tool
 * calls and their results, side tasks and the CLI's own notes are left out.
 * Lines it doesn't understand are skipped: the file is Claude Code's, not ours.
 */
const CLI_MARKER = /^<(command-(name|message|args)|local-command-(stdout|stderr|caveat)|bash-(input|stdout|stderr)|system-reminder|user-prompt-submit-hook)>/;

// The harness's own notes folded into a message's text; they are never the owner talking.
const HARNESS_NOTES = /<(system-reminder|task-notification)>[\s\S]*?<\/\1>/g;

/** Only the owner's words count as "you": a finished subagent's notice or hand-back comes in as a user message too. Older sessions carry no origin. */
function isOwnerSaid(entry: Record<string, unknown>): boolean {
  const origin = entry.origin as { kind?: unknown } | null | undefined;
  return origin === undefined || origin === null || origin.kind === "human";
}

export function turnsOfSession(lines: readonly string[], clockFrom: readonly number[] = []): SessionTurn[] {
  let turns: SessionTurn[] = [];
  const clockStarts = new Set(clockFrom);
  // A clock run's /parallel is the first one saved at or after the line count the clock wrote down when it started.
  let clockArmed = false;
  for (const [lineAt, line] of lines.entries()) {
    if (clockStarts.has(lineAt)) clockArmed = true;
    const entry = parsed(line);
    // A compacted session's summary is saved as a user message; it's the CLI's own notes, not the owner talking.
    if (entry === null || entry.isSidechain === true || entry.isMeta === true || entry.isCompactSummary === true) continue;
    const blocks = blocksOf(entry.message);
    if (blocks === null) continue;
    const at = typeof entry.timestamp === "string" ? entry.timestamp : "";
    if (entry.type === "user") {
      if (!isOwnerSaid(entry)) continue;
      if (typeof blocks !== "string" && blocks.some((block) => block.type === "tool_result")) continue;
      const text = (typeof blocks === "string" ? blocks : textOf(blocks)).replace(HARNESS_NOTES, "").trim();
      // The CLI saves a slash command as its own marker; the Parallel button's is the owner talking.
      if (text.includes(PARALLEL_COMMAND_MARKER)) {
        turns = withTurn(turns, clockArmed ? { who: "clock", text: CLOCK_BUILD_WORDS, at } : { who: "you", text: PARALLEL_MESSAGE, at });
        clockArmed = false;
      }
      // The CLI's other markers ("<command-name>", "<local-command-stdout>") are not the owner talking.
      else if (text !== "" && !CLI_MARKER.test(text)) turns = withTurn(turns, { who: "you", text, at });
    } else if (entry.type === "assistant" && typeof blocks !== "string") {
      const text = textOf(blocks);
      if (text !== "") turns = withTurn(turns, { who: "agent", text, at });
    }
  }
  return turns;
}

/** `clockFrom`: the session's line counts when the crew clock started a run in it. */
type AgentHistory = { agent: string; lines: readonly string[]; clockFrom?: readonly number[] };

function labelOf(crew: readonly CrewAgent[], agent: string): string {
  return agent === PARALLEL_SESSION ? PARALLEL_LABEL : crewLabelOf(crew, agent);
}

function shownTurn(crew: readonly CrewAgent[], agent: string, turn: { who: SessionTurn["who"]; text: string }): ChatTurn {
  if (turn.who === "clock") return { who: "clock", text: turn.text };
  return turn.who === "you" ? ownerTurnOf(turn.text) : { who: "agent", agent, label: labelOf(crew, agent), text: turn.text };
}

/** Every agent's conversation in the house, woven into one by when each turn was said. */
export function houseTurnsOf(crew: readonly CrewAgent[], histories: readonly AgentHistory[]): ChatTurn[] {
  return histories
    .flatMap(({ agent, lines, clockFrom }) => turnsOfSession(lines, clockFrom).map((turn) => ({ agent, turn })))
    .sort((a, b) => a.turn.at.localeCompare(b.turn.at))
    .map(({ agent, turn }) => shownTurn(crew, agent, turn));
}

/** The reply's last shell command and how it ended: `failed` is null until its result comes back. `id` tells two runs of one command apart. */
export type RanCommand = { id: string; command: string; failed: boolean | null };

/**
 * `lastDone` is the reply's last step: its last tool with what it worked on ("Edit src/app.ts"), or its last line, whichever came later.
 * `ran` is its last Bash command, so the phone can tell a test run passing from one failing (step 76b).
 */
export type LiveReply = { text: string; working: string | null; finished: boolean; denied: boolean; failed: boolean; lastDone: string | null; ran: RanCommand | null };

const LAST_DONE_LETTERS_AT_MOST = 120;

function lastLineOf(text: string): string | null {
  const line = text.split("\n").map((each) => each.trim()).filter((each) => each !== "").pop();
  return line === undefined ? null : cut(line, LAST_DONE_LETTERS_AT_MOST);
}

function toolDoneOf(block: Block): string {
  const input = typeof block.input === "object" && block.input !== null ? (block.input as Record<string, unknown>) : {};
  const on = stringIn(input, "file_path") ?? stringIn(input, "command") ?? stringIn(input, "pattern") ?? stringIn(input, "url");
  return cut(on === null ? String(block.name) : `${String(block.name)} ${on}`, LAST_DONE_LETTERS_AT_MOST);
}

/** The command with its result filled in, when these blocks carry it. */
function ranWithResult(ran: RanCommand | null, blocks: Block[] | string | null): RanCommand | null {
  if (ran === null || blocks === null || typeof blocks === "string") return ran;
  const result = blocks.find((block) => block.type === "tool_result" && block.tool_use_id === ran.id);
  return result === undefined ? ran : { ...ran, failed: result.is_error === true };
}

/** The reply so far, from the stream-json lines `claude -p` has printed. */
export function liveReplyOf(lines: readonly string[]): LiveReply {
  const said: string[] = [];
  let partial = "";
  let working: string | null = null;
  let finished = false;
  let denied = false;
  let failed = false;
  let lastDone: string | null = null;
  let ran: RanCommand | null = null;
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
      for (const block of blocks) {
        if (block.type === "text" && typeof block.text === "string") lastDone = lastLineOf(block.text) ?? lastDone;
        if (block.type === "tool_use" && typeof block.name === "string") lastDone = toolDoneOf(block);
        const command = block.type === "tool_use" && block.name === "Bash" && typeof block.input === "object" && block.input !== null ? stringIn(block.input as Record<string, unknown>, "command") : null;
        if (command !== null && typeof block.id === "string") ran = { id: block.id, command: cut(command, LAST_DONE_LETTERS_AT_MOST), failed: null };
      }
      const tool = blocks.find((block) => block.type === "tool_use" && typeof block.name === "string");
      if (tool !== undefined) working = `Using ${tool.name as string}`;
    } else if (entry.type === "user") {
      working = "Thinking";
      ran = ranWithResult(ran, blocksOf(entry.message));
    } else if (entry.type === "result") {
      finished = true;
      working = null;
      denied = Array.isArray(entry.permission_denials) && entry.permission_denials.length > 0;
      failed = entry.is_error === true;
    }
  }
  return { text: [...said, partial.trim()].filter((part) => part !== "").join("\n\n"), working, finished, denied, failed, lastDone: lastLineOf(partial) ?? lastDone, ran };
}

export function replyEndOf(live: LiveReply, ended: EndedChat | null, parallel: boolean): ReplyEnd | null {
  if (ended === null) return null;
  const how = ended.stopped === "timeout" ? "timeout" : !live.finished ? "stopped" : live.failed ? "finished" : null;
  return how === null ? null : { how, lastDone: live.lastDone, parallel };
}

function noteOf(live: LiveReply, ended: EndedChat | null): string | null {
  if (live.denied) return DENIED_WORDS;
  if (ended?.stopped === "timeout") return TIMED_OUT_WORDS;
  if (ended !== null && (!live.finished || live.failed)) return STOPPED_WORDS;
  return null;
}

/** Why a chat's last reply isn't there, once it's over, or null when it finished. */
export function endedNoteOf(runId: string, files: { stream: string; done: string }): string | null {
  const done = readJson<EndedChat>(files.done);
  if (done?.runId === runId && done.stopped === "timeout") return TIMED_OUT_WORDS;
  const line = resultLineOf(readText(files.stream));
  if (isSignedOutResult(line)) return SIGNED_OUT_WORDS;
  if (line !== null) return answerOf(line) === null ? STOPPED_WORDS : null;
  return done?.runId === runId && done.exitCode === 0 && done.stopped === undefined ? null : STOPPED_WORDS;
}

/** A house's newest run from its two small notes only (never the session files), so the phone can check every house every few seconds. */
export type HouseRun = { runId: string; startedAt: string; agent: string; parallel: boolean; ended: EndedChat | null };

export function houseRunOf(chatsFolder: string, project: string): HouseRun | null {
  const files = chatFiles(chatsFolder, project);
  const started = startedOf(files);
  if (started === null) return null;
  const ended = readJson<EndedChat>(files.done);
  return { runId: started.runId, startedAt: started.startedAt, agent: started.agent, parallel: started.parallel === true, ended: ended?.runId === started.runId ? ended : null };
}

/** The last reply's short version, for the "done" buzz (step 125); null when it said nothing. */
export function lastReplyShortOf(chatsFolder: string, project: string): string | null {
  const short = shortOf(liveReplyOf(linesOf(readText(chatFiles(chatsFolder, project).stream))).text);
  return short === "" ? null : short;
}

function startedOf(files: ReturnType<typeof chatFiles>): StartedChat | null {
  const started = readJson<StartedChat>(files.started);
  if (started === null || typeof started !== "object" || typeof started.agent !== "string") return null;
  // A Parallel run from before step 63b was saved under the old key.
  if (started.parallel === true && started.agent === OLD_PARALLEL_SESSION) return { ...started, agent: PARALLEL_SESSION };
  return started.agent === PARALLEL_SESSION || AGENT_NAME.test(started.agent) ? started : null;
}

function noCrewWords(claudeHome: string): string {
  return `There's no crew to answer: no agent files in ${agentsFolderOf(claudeHome)}.`;
}

/** Every agent's saved conversation in the house. */
function historiesOf(desk: ChatDesk, house: ChatHouse): AgentHistory[] {
  const clockRuns = readJson<ClockRun[]>(chatFiles(desk.chatsFolder, house.project).clockRuns) ?? [];
  return Object.entries(agentSessionsOf(desk.chatsFolder, house.project)).map(([agent, sessionId]) => ({
    agent,
    lines: linesOf(readText(sessionFileOf(desk.claudeHome, house.folder, sessionId))),
    clockFrom: clockRuns.filter((run) => run.sessionId === sessionId).map((run) => run.linesBefore),
  }));
}

/** Where in its session a clock-started Parallel run began. */
type ClockRun = { sessionId: string; linesBefore: number };
/** Only the newest few matter: older ones scrolled out of any chat long ago. */
const CLOCK_RUNS_KEPT = 50;

function rememberClockRun(file: string, run: ClockRun): void {
  const kept = readJson<ClockRun[]>(file) ?? [];
  writeWhole(file, [...kept, run].slice(-CLOCK_RUNS_KEPT));
}

/** A Parallel run is "Crew" in the panel, and the builder walks over: his copies do the work. */
function answeringOf(crew: readonly CrewAgent[], agent: string): Answering {
  if (agent === PARALLEL_SESSION) return { agent: DEFAULT_AGENT, display: "Crew" };
  return { agent, display: crew.find((member) => member.name === agent)?.display ?? crewLabelOf(crew, agent) };
}

/** How much of a request the approval card shows before its "more" opens the rest. */
const WORDS_AT_MOST = 200;

function stringIn(input: Record<string, unknown>, key: string): string | null {
  const value = input[key];
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/** Bidi controls (U+202A–202E, U+2066–2069, U+200E/F) can show a command reordered; each is shown as a mark, "⟦U+202E⟧". */
function withBidiShown(text: string): string {
  return text.replace(/[\u202A-\u202E\u2066-\u2069\u200E\u200F]/g, (control) => `⟦U+${control.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}⟧`);
}

/** A path inside the house's folder is shown from there ("PLAN.md"); any other whole. */
function shownPath(path: string, folder: string): string {
  const inside = relative(folder, path);
  return isAbsolute(path) && inside !== "" && !inside.startsWith("..") && !isAbsolute(inside) ? inside : path;
}

/** What a request asks: its verb, and the exact command, path or address Allow would approve, as the card's chip shows it. */
export function approvalAskOf(tool: string, input: Record<string, unknown>, folder: string): { verb: string; chip: string } {
  const path = stringIn(input, "file_path") ?? stringIn(input, "notebook_path");
  const where = path === null ? null : shownPath(path, folder);
  const pattern = stringIn(input, "pattern");
  const searched = stringIn(input, "path");
  const command = stringIn(input, "command");
  const url = stringIn(input, "url");
  const query = stringIn(input, "query");
  const ask = (() => {
    if (tool === "Read" && where) return { verb: "read", chip: where };
    if (tool === "Write" && where) return { verb: "write", chip: where };
    if (/^(Edit|MultiEdit|NotebookEdit)$/.test(tool) && where) return { verb: "edit", chip: where };
    if (tool === "Bash" && command) return { verb: "run", chip: command };
    if ((tool === "Glob" || tool === "Grep") && pattern) return { verb: `search ${searched ? shownPath(searched, folder) : "the folder"} for`, chip: pattern };
    if (tool === "WebFetch" && url) return { verb: "open", chip: url };
    if (tool === "WebSearch" && query) return { verb: "search the web for", chip: query };
    return { verb: `use ${tool} with`, chip: JSON.stringify(input) };
  })();
  return { verb: withBidiShown(ask.verb), chip: withBidiShown(ask.chip) };
}

/** "Jig wants to read PLAN.md": all of what a request asks, plainly enough for the owner to decide. Never cut: Allow approves all of it. */
export function approvalWordsOf(display: string, tool: string, input: Record<string, unknown>, folder: string): string {
  const { verb, chip } = approvalAskOf(tool, input, folder);
  return `${withBidiShown(display)} wants to ${verb} ${chip}`;
}

/** `unattended`: started by the crew clock, so nobody is watching and asks are skipped instead of waited on. */
export type SendOptions = { screenshots?: readonly string[]; makeId?: () => string; parallel?: boolean; unattended?: boolean; media?: MediaToSend };

/** A plain message this soon after a Parallel run (one that names no agent and asks no job) goes on in that run's session ("why did you stop?"), not a crew agent's. */
export const PARALLEL_FOLLOW_UP_MS = 6 * 60 * 60 * 1000;

/** /parallel needs the builder in the crew: it runs his copies as its workers. */
function parallelRouteOf(crew: readonly CrewAgent[]): { agent: CrewAgent } | null {
  const builder = crew.find((member) => member.name === DEFAULT_AGENT);
  return builder === undefined ? null : { agent: builder };
}

/** The Parallel button: /parallel as the main thread, under the run's own rule and clock. */
export function runParallel(desk: ChatDesk, project: string, { makeId, unattended }: Pick<SendOptions, "makeId" | "unattended"> = {}): ChatOutcome {
  return sendToHouse(desk, project, PARALLEL_MESSAGE, { makeId, parallel: true, unattended });
}

/** What the house's newest chat run left behind, when it was a Parallel run. */
export function parallelRunOf(chatsFolder: string, project: string): LeftByRun | null {
  const files = chatFiles(chatsFolder, project);
  return startedOf(files)?.parallel === true ? leftByRun(files) : null;
}

/** Whether the reply running in the house now is a Parallel run. */
export function isParallelRunning(chatsFolder: string, project: string): boolean {
  const files = chatFiles(chatsFolder, project);
  const started = startedOf(files);
  return started?.parallel === true && isRunning(started, readJson<EndedChat>(files.done));
}

/**
 * One message from the owner, maybe with screenshots the widget or phone has
 * already sent (by their ids): the crew agent it is for starts one reply in its session
 * for the house, unless one is still coming.
 */
export function sendToHouse(desk: ChatDesk, project: string, message: string, { screenshots = [], makeId = randomUUID, parallel: asked = false, unattended = false, media }: SendOptions = {}): ChatOutcome {
  let parallel = asked;
  const hasScreenshot = screenshots.length > 0;
  const text = message.trim();
  if (!asked && !unattended) logOwnerSaid(hubDataFolderOf(desk.chatsFolder), project, text);
  // A typed /parallel is the Parallel button's run: same rule, clock and session, never a crew agent's.
  if (!parallel && /^\/parallel(?![\w-])/i.test(text)) return sendToHouse(desk, project, message, { screenshots, makeId, parallel: true });
  if (parallel && (text !== PARALLEL_MESSAGE || hasScreenshot)) return { sent: false, reason: "A Parallel run takes no other words or screenshot." };
  if (text === "" && !hasScreenshot) return { sent: false, reason: "There was nothing to send." };
  if (text.length > MESSAGE_LETTERS_AT_MOST) return { sent: false, reason: "That message is too long for the chat box. Open the full view for it." };
  // Keani typing in a house chat is the use the crew share saves room for; Parallel runs and the clock stay on the share.
  const resting = parallel || unattended ? crewPausedWords(desk.chatsFolder, desk.now) : ownerPausedWords(desk.chatsFolder, desk.now);
  if (resting !== null) return { sent: false, reason: resting };
  const house = chatHouseOf(desk, project);
  if (typeof house === "string") return { sent: false, reason: house };
  const crew = crewOf(desk.claudeHome);

  mkdirSync(desk.chatsFolder, { recursive: true });
  const files = chatFiles(desk.chatsFolder, project);
  const stillComing: ChatOutcome = { sent: false, reason: `${project}'s crew is still answering. Wait for it, or press Stop.` };
  if (!tookStartingLock(files.starting)) return stillComing;
  try {
    const last = startedOf(files);
    if (isRunning(last, readJson<EndedChat>(files.done))) return stillComing;
    const plainFollowUp = () => ["default", "followed"].includes(routeMessage(crew, text, { lastAgent: last?.agent })?.how ?? "");
    if (!parallel && last?.parallel === true && !hasScreenshot && desk.now.getTime() - Date.parse(last.startedAt) < PARALLEL_FOLLOW_UP_MS && plainFollowUp()) parallel = true;
    const route = parallel ? parallelRouteOf(crew) : routeMessage(crew, text, { lastAgent: last?.agent, hasScreenshot });
    if (route === null) return { sent: false, reason: parallel ? `There's no ${DEFAULT_AGENT} in the crew to run Parallel.` : noCrewWords(desk.claudeHome) };
    const kept: string[] = [];
    for (const id of screenshots) {
      const finished = finishedScreenshot(desk.chatsFolder, project, id);
      if ("reason" in finished) return { sent: false, reason: finished.reason };
      kept.push(finished.path);
    }
    // Its own session, never the builder's: resuming a crew agent's session without --agent would mix the two.
    const agent = parallel ? PARALLEL_SESSION : route.agent.name;
    const answering = answeringOf(crew, agent);
    const houseThread = houseContextOf(planBriefOf(project, house.folder), houseThreadOf(houseTurnsOf(crew, historiesOf(desk, house)), answering.display), notebookBlockOf(hubDataFolderOf(desk.chatsFolder), { words: text, asker: `house chat: ${project}, ${agent}` }).join("\n").trim());
    const sessionId = sessionIdOf(desk.chatsFolder, project, agent, makeId);
    const sessionFile = sessionFileOf(desk.claudeHome, house.folder, sessionId);
    const isFirst = !existsSync(sessionFile);
    const linesBefore = linesOf(readText(sessionFile)).length;
    const runId = makeId();
    clearApprovals(desk.chatsFolder, project);
    rememberWindowUse(desk.chatsFolder, readText(files.stream));
    // The carrier only empties the stream once it's up, so the last reply would show again as this one's start.
    writeFileSync(files.stream, "");
    const notifier = desk.notifier ?? null;
    const waitingNotice = notifier === null ? {} : { notice: noticeCommandOf(notifier, waitingWords(answering.display, project)) };
    const folders = { write: [house.folder, subagentWorktreesOf(house.folder)], read: [...(kept.length === 0 ? [] : [dirname(kept[0])]), ...(media === undefined ? [] : [media.folder])] };
    const mcpConfig = mcpConfigFor({ chatsFolder: desk.chatsFolder, project, runId, agent, folders, ...waitingNotice, ...(unattended && { unattended: true }) });
    const sent = withMedia(kept.reduce(messageWithScreenshot, text), media);
    const houseRule = media === undefined ? house.rule : ruleWithMedia(house.rule, media);
    const rule = parallel ? parallelRuleOf(houseRule) : kept.length === 0 ? houseRule : ruleWithScreenshots(houseRule, kept[0]);
    const pid = desk.launch({
      runId,
      folder: house.folder,
      command: claudeArgsFor(sent, parallel ? null : agent, sessionId, isFirst, rule, { mcpConfig, houseThread, gateSettings: folderGateSettingsOf(HUB_FOLDER, folders.write, folders.read) }),
      environment: chatEnvironment(desk.environment),
      streamFile: files.stream,
      logFile: files.log,
      doneFile: files.done,
      timeoutMs: parallel ? PARALLEL_TIMEOUT_MS : CHAT_TIMEOUT_MS,
      notice: notifier === null ? null : noticeCommandOf(notifier, answeredWords(answering.display, project)),
      hubLog: hubLogPlaceOf(desk.chatsFolder, project, parallel ? (unattended ? "clock parallel" : "parallel") : "house chat"),
      ...(!parallel && { crewShelf: { folder: join(hubDataFolderOf(desk.chatsFolder), "crew-school"), agent, project } }),
    });
    const carrier = carrierTokenOf(pid);
    logHubEvent(desk.chatsFolder, { kind: "run_started", project, words: parallel ? `Parallel run${unattended ? " (clock, unattended)" : ""}` : `${answering.display} answering`, runId });
    writeWhole(files.started, {
      runId,
      startedAt: desk.now.toISOString(),
      pid,
      agent,
      message: sent,
      linesBefore,
      ...(parallel && { parallel: true as const }),
      ...(parallel && unattended && { clock: true as const }),
      ...(carrier !== null && { carrier }),
    } satisfies StartedChat);
    if (parallel && unattended) rememberClockRun(files.clockRuns, { sessionId, linesBefore });
    return { sent: true, answering };
  } finally {
    // Stop may have cleared the lock meanwhile.
    rmSync(files.starting, { recursive: true, force: true });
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
  if (typeof house === "string") return { turns: [], running: false, working: null, ran: null, note: house, answering: null, approvals: [], resumable: false, lastAgent: null, ended: null };
  const crew = crewOf(desk.claudeHome);
  const files = chatFiles(desk.chatsFolder, project);
  const histories = historiesOf(desk, house);
  const started = startedOf(files);
  const resting = { running: false, working: null, ran: null, answering: null, approvals: [] };
  if (started === null) return { turns: houseTurnsOf(crew, histories), note: null, ...resting, resumable: false, lastAgent: null, ended: null };

  const ended = readJson<EndedChat>(files.done);
  const running = isRunning(started, ended);
  const endedNow = ended?.runId === started.runId ? ended : null;
  const live = liveReplyOf(linesOf(readText(files.stream)));
  const endedOrGone = endedNow ?? { runId: started.runId, exitCode: null };
  const note = running ? null : noteOf(live, endedOrGone);
  const who = answeringOf(crew, started.agent);
  // A stopped Parallel run is picked up by pressing Parallel again, not by Resume to one agent.
  const last = { resumable: started.parallel !== true && (note === STOPPED_WORDS || note === TIMED_OUT_WORDS), lastAgent: who, ended: running ? null : replyEndOf(live, endedOrGone, started.parallel === true) };
  const answering = histories.find((history) => history.agent === started.agent)?.lines ?? [];
  const sessionSavedIt = !running && answering.length > started.linesBefore;
  if (sessionSavedIt) return { turns: houseTurnsOf(crew, histories), note, ...resting, ...last };
  const before = histories.map((history) => (history.agent === started.agent ? { ...history, lines: history.lines.slice(0, started.linesBefore) } : history));
  const sentTurn: ChatTurn = started.clock === true ? { who: "clock", text: CLOCK_BUILD_WORDS } : ownerTurnOf(started.message);
  const pending: ChatTurn[] = [...houseTurnsOf(crew, before), sentTurn];
  return {
    turns: live.text === "" ? pending : [...pending, shownTurn(crew, started.agent, { who: "agent", text: live.text })],
    running,
    working: running ? (live.working ?? (live.text === "" ? "Thinking" : null)) : null,
    ran: running ? live.ran : null,
    note,
    answering: running ? who : null,
    approvals: running ? pendingApprovalsOf(desk, house, started.runId, who.display) : [],
    ...last,
  };
}

function pendingApprovalsOf(desk: ChatDesk, house: ChatHouse, runId: string, display: string): PendingApproval[] {
  return approvalsOf(desk.chatsFolder, house.project)
    .filter((request) => request.runId === runId && request.answer === undefined)
    .map((request): PendingApproval => {
      const fullWords = approvalWordsOf(display, request.tool, request.input, house.folder);
      const shown = {
        id: request.id,
        chip: approvalAskOf(request.tool, request.input, house.folder).chip,
        plain: plainAskOf(display, request.tool, request.input, house.folder),
        risk: approvalRiskOf(request.tool, request.input, house.folder),
        askedAt: request.askedAt,
        timeoutMs: APPROVAL_TIMEOUT_MS,
      };
      return fullWords.length <= WORDS_AT_MOST ? { ...shown, words: fullWords } : { ...shown, words: cut(fullWords, WORDS_AT_MOST), truncated: true, fullWords };
    });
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
  const ended = readJson<EndedChat>(files.done);
  if (started === null || !isRunning(started, ended)) {
    // Nothing the hub can vouch for runs: a lock left by a crashed send goes, a reply whose
    // carrier is gone (or whose pid now belongs to another process) is marked ended, and nothing is signalled.
    rmSync(files.starting, { recursive: true, force: true });
    if (started !== null && ended?.runId !== started.runId) writeWhole(files.done, { runId: started.runId, exitCode: null } satisfies EndedChat);
    return { stopped: false };
  }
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

/** The script a terminal runs for the full view: the agent's own session for the house (the main thread's when null), in its folder. */
export function fullViewScript(folder: string, agent: string | null, sessionId: string, isFirst: boolean): string {
  if (!SESSION_ID.test(sessionId)) throw new Error("A session id is always a uuid.");
  if (agent !== null && !AGENT_NAME.test(agent)) throw new Error("An agent's name is only letters, digits and dashes.");
  return `#!/bin/sh\ncd ${shellQuoted(folder)} || exit 1\nexec claude${agent === null ? "" : ` --agent ${agent}`} ${isFirst ? "--session-id" : "--resume"} ${sessionId}\n`;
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
  writeFileSync(files.fullView, fullViewScript(house.folder, agent === PARALLEL_SESSION ? null : agent, sessionId, isFirst));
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
