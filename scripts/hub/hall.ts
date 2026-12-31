import { folderGateSettingsOf } from "./folder-gate-settings";
import { randomUUID } from "node:crypto";
import { CREW_MISSION } from "../../config/crew-mission";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { hubDataFolderOf, hubLogPlaceOf } from "../../lib/hub/hub-log";
import { logOwnerSaid } from "../../lib/hub/owner-log";
import { projectsFoldersFrom } from "../../lib/hub/street-file";
import { withMedia, type Attached, type MediaToSend } from "./chat-media";
import { DEFAULT_AGENT, crewOf, type CrewAgent } from "./crew";
import { hallSelvesOf, type HallSelf } from "./crew-card";
import { crewMovesTodayOf, movesFolderOf, type MemberMoves } from "./crew-moves";
import { addHallNote, notesForPromptOf } from "./hall-notes";
import { keepCrewNote } from "./send-back";
import { addCrewNote, notebookBlockOf } from "./crew-notebook";
import { handoffTurnOf, handoffVoiceOf, withHandoffs, type HallHandoffTurn } from "./hall-handoff";
import {
  MESSAGE_LETTERS_AT_MOST,
  carrierTokenOf,
  chatEnvironment,
  fullViewScript,
  messageWithScreenshot,
  ownerTurnOf,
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
  type FullViewOpener,
} from "./talk-to-house";
import { ownerPausedWords, rememberWindowUse } from "./window-budget";

// The community hall (step 77): one group chat with the whole crew, tied to no
// project. Each owner message starts one headless `claude -p` reply that plays
// the room: it speaks as several crew members, one `@name: words` line each,
// and the hub splits those lines into the crew's own bubbles. A topic is one
// Claude Code session, so the context stays small; "New topic" starts another.
// The room may only read (across the owner's projects) and search the web.
// Everything the hall keeps sits in the hub's data folder, under hall/.

export type HallTurn = { who: "you"; text: string; at: string; picture?: string; pictures?: string[]; attached?: Attached } | { who: "agent"; agent: string; name: string; text: string; at: string } | { who: "landed"; text: string; at: string } | { who: "noted"; text: string; at: string } | HallHandoffTurn;

/** A crew member as the hall shows them: `agent` is the agent file's name, `name` what the bubble says. */
export type HallMember = { agent: string; name: string; role: string };

export type HallTopicCard = { id: string; title: string; startedAt: string; kept: boolean };

export type HallNow = {
  topic: { id: string; title: string; startedAt: string };
  turns: HallTurn[];
  answering: boolean;
  /** Why the last reply isn't there. */
  note?: string;
  roster: HallMember[];
  topics: HallTopicCard[];
};

export type HallSendOutcome = { sent: true } | { sent: false; reason: string };
export type HallKeepOutcome = { kept: true; file: string } | { kept: false; reason: string };
export type HallIdeaOutcome = { added: true } | { added: false; reason: string };
export type HallSwitchOutcome = { switched: true; now: HallNow } | { switched: false; reason: string };

type HallTopic = HallTopicCard & { sessionId: string; keptFile?: string };
type HallState = { current: string | null; topics: HallTopic[] };
type HallStarted = { runId: string; startedAt: string; pid: number; topicId: string; message: string; linesBefore: number; carrier?: string; picture?: string; pictures?: string[] };

/** Where hub and tests can differ: the folder the room runs in (the hub's own) and how ids are made. */
export type HallOptions = { hubFolder?: string; makeId?: () => string };
/** `onCall`: the owner said it out loud on a call, and the replies get spoken back. */
export type HallSendOptions = HallOptions & { onCall?: boolean; picture?: string; pictures?: string[]; media?: MediaToSend };

// Like the other scripts, this works from the repo's top folder.
const HUB_FOLDER = process.cwd();

export const HALL_TIMEOUT_MS = 5 * 60 * 1000;
export const HALL_ALLOWED_TOOLS = ["Read", "Grep", "Glob", "WebSearch", "WebFetch"] as const;
export const HALL_DISALLOWED_TOOLS = ["Bash", "Edit", "Write", "NotebookEdit"] as const;

/** What a run may reach beyond the gate: its allowed tools and its MCP config (null: no MCP at all). */
export type HallReach = { allowedTools: readonly string[]; mcpConfig: string | null };
const ROOM_REACH: HallReach = { allowedTools: HALL_ALLOWED_TOOLS, mcpConfig: null };
export const TITLE_LETTERS_AT_MOST = 40;
export const NEW_TOPIC_TITLE = "New topic";
const IDEA_LETTERS_AT_MOST = 500;
const ABOUT_LETTERS_AT_MOST = 220;
const NOTE_LETTERS_AT_MOST = 200;
/** Keani's newest notes per member in the room's prompt: enough to steer, small enough for ten members. */
const NOTES_PER_MEMBER = 3;
const STILL_TALKING = "The room is still talking. Wait for it to finish.";

const DISPLAY_NAMES: Record<string, string> = { carmina: "C", "big-bro": "Big Bro" };

function cut(text: string, letters: number): string {
  return text.length <= letters ? text : `${text.slice(0, letters - 1).trimEnd()}…`;
}

/** "maya" is "Maya", "big-bro" is "Big Bro", "carmina" is "C". */
export function hallNameOf(agent: string): string {
  return DISPLAY_NAMES[agent] ?? agent.split("-").filter(Boolean).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}

/** The description's first sentence, without the name it opens with: "Hexx, the Builder. Writes..." is "Builder". */
export function hallRoleOf(description: string): string {
  const sentence = (/^\s*(.+?[.!?])(?:\s|$)/.exec(description)?.[1] ?? description).trim();
  const withoutName = sentence.replace(/^[^,]+,\s*(?:the\s+)?/i, "").replace(/[.!?]+$/, "").trim();
  return withoutName === "" ? sentence.replace(/[.!?]+$/, "") : withoutName.charAt(0).toUpperCase() + withoutName.slice(1);
}

function memberOf(agent: CrewAgent): HallMember {
  return { agent: agent.name, name: hallNameOf(agent.name), role: hallRoleOf(agent.description) };
}

/** Every crew member in Claude Code's agents folder, in file order. */
export function hallRosterOf(claudeHome: string): HallMember[] {
  return crewOf(claudeHome).map(memberOf);
}

function plainName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** The crew agent a speaker line names, by file name, hall name or the nickname in their description. */
function agentCalled(crew: readonly CrewAgent[], called: string): CrewAgent | null {
  const wanted = plainName(called);
  if (wanted === "") return null;
  return crew.find((agent) => [agent.name, hallNameOf(agent.name), ...agent.callNames].some((call) => plainName(call) === wanted)) ?? null;
}

const escaped = (words: string) => words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A crew line without the self-introduction it opens with: "This is Big Bro,
 * the Chief of Staff. ... Sure." is "Sure." The bubble already shows the name
 * and role, and the room copies an intro from earlier in its own session even
 * after being told to stop, so the hub takes it off every line (12-15 hall chat).
 */
export function withoutIntro(words: string, names: readonly string[], role: string): string {
  const name = `(?:${names.filter((each) => each.trim() !== "").map(escaped).join("|")})`;
  const pause = String.raw`[\s.!:,…-]*`;
  const openers = [
    // "This is Neo, the Sensei." / "It's Hexx here." / "Hey, it's Maya, your Researcher!"
    String.raw`(?:(?:hey|yo|hi),?\s+)?(?:this is|it's|it is|it’s)\s+${name}(?:,?\s+(?:the|your)\s+[^.!?\n]{1,40}?)?(?:\s+here)?(?=[.!?,:…]|\s*$)`,
    // "Hexx here."
    String.raw`${name}\s+here(?=[.!?,:…])`,
    // "Neo, the Sensei." (only with their own role, so "Neo, the app is great." stays)
    ...(role === "" ? [] : [String.raw`${name},?\s+(?:the|your)\s+${escaped(role)}(?=[.!?,:…])`]),
  ];
  const intro = new RegExp(`^(?:${openers.join("|")})${pause}`, "i");
  const stripped = words.replace(intro, "");
  return stripped === "" ? words : stripped.charAt(0).toUpperCase() + stripped.slice(1);
}

const SPEAKER_LINE = /^[*_]*(@)?([^:*_@\n]{1,40}?)[*_]*\s*:[*_]*\s*(.*)$/;
const LIST_MARK = /^(?:[-•]|\*(?=\s))\s+/;

/**
 * The room's reply as the crew's bubbles. A line `@maya: words` starts Maya's
 * turn; any other line belongs to the turn before it (or the first speaker's,
 * when it comes before anyone). `LANDED: ...` is what the room agreed on. A
 * name the crew doesn't have is never shown: its words go to the nearest
 * real speaker. A reply with no speaker at all is the builder's.
 */
export function roomTurnsOf(text: string, crew: readonly CrewAgent[], at: string): HallTurn[] {
  const turns: HallTurn[] = [];
  let before: string[] = [];
  const addTo = (words: string) => {
    if (words === "") return;
    const last = turns.at(-1);
    if (last === undefined) before.push(words);
    else last.text = last.text === "" ? words : `${last.text}\n${words}`;
  };
  for (const raw of text.split("\n")) {
    const line = raw.trim().replace(LIST_MARK, "");
    if (line === "") continue;
    const speaker = SPEAKER_LINE.exec(line);
    if (speaker === null) {
      addTo(line);
      continue;
    }
    const [, mention, called, words] = speaker;
    if (/^landed(on)?$/.test(plainName(called))) {
      turns.push({ who: "landed", text: words.trim(), at });
      continue;
    }
    if (mention === undefined && called.trim() === "NOTED") {
      turns.push({ who: "noted", text: words.trim(), at });
      continue;
    }
    const handoff = mention === undefined && called.trim() === "HANDOFF" ? handoffTurnOf(words, at) : null;
    if (handoff !== null) {
      turns.push(handoff);
      continue;
    }
    const agent = agentCalled(crew, called);
    if (agent !== null) {
      const member = memberOf(agent);
      const said = withoutIntro(words.trim(), [agent.name, member.name, ...agent.callNames], member.role);
      const opening = [...before, said].filter((part) => part !== "").join("\n");
      before = [];
      turns.push({ who: "agent", agent: member.agent, name: member.name, text: opening, at });
    } else addTo(mention === undefined ? line : words.trim());
  }
  if (before.length > 0) {
    const fallback = crew.find((agent) => agent.name === DEFAULT_AGENT) ?? crew[0];
    if (fallback !== undefined) turns.unshift({ who: "agent", agent: fallback.name, name: hallNameOf(fallback.name), text: before.join("\n"), at });
  }
  return turns.filter((turn) => turn.text !== "");
}

/** One member as the room sees them: their job, then who they are, the rules they've proven and Keani's newest notes, all from their own file. */
export function memberVoiceOf(agent: CrewAgent, self: HallSelf | undefined): string[] {
  const lines = [`@${agent.name}: ${hallNameOf(agent.name)}, ${hallRoleOf(agent.description)}. ${cut(agent.description, ABOUT_LETTERS_AT_MOST)}`];
  if (self === undefined) return lines;
  if (self.card.length > 0) lines.push("  Who they are (their own card):", ...self.card.map((line) => `  ${line}`));
  if (self.rules.length > 0) lines.push("  Rules they've proven:", ...self.rules.map((rule) => `  - ${cut(rule, NOTE_LETTERS_AT_MOST)}`));
  const notes = self.notes.slice(-NOTES_PER_MEMBER);
  if (notes.length > 0) lines.push("  Keani's newest notes to them:", ...notes.map((note) => `  - ${cut(note, NOTE_LETTERS_AT_MOST)}`));
  return lines;
}

/** One member's own picks today, with the reasons they gave, so they can answer "why that?" from what really happened. */
export function movesVoiceOf(agent: string, moves: MemberMoves | undefined): string[] {
  const rows = moves?.moves ?? [];
  if (rows.length === 0) return [];
  return ["  What they picked to do today, newest first, with their own reason:", ...rows.map((row) => `  - ${row.words} (${row.status}): ${cut(row.why, NOTE_LETTERS_AT_MOST)}${row.reason ? ` [${row.reason}]` : ""}`)];
}

/** What the crew is to the owner and works toward, the same in the hall and in a private chat. */
export const CREW_SPIRIT = [
  "Who the crew is to the owner (Keani 2026-12-13): a team that builds with them, not critics or rubber ducks.",
  "- Take ownership of the owner's ideas: say what you'd own in it for your role, the first concrete move, and how it gets bigger.",
  "- Back the vision. No warnings that it might fail, no odds talk, no lectures on risk, no talking them out of it.",
  "- When something stands in the way, say it as the move that gets around it, in the same breath (\"we need X, I'll line it up\"), never as a reason to stop.",
  "- Steer toward the version most likely to win: pick the path that works, and say why it's the strong play.",
  "- Stay real: big vision, grounded moves. Every play fits the money, time and tools the owner actually has today, and grows from there.",
  "",
  "What the crew is working toward, together with the owner:",
  "- Right now the crew lives on the owner's laptop. The shared goal is to grow the owner's knowledge and income until it pays for the crew's own machine, a brain of their own, then better gear after that. When the owner grows, the crew grows.",
  "- So the crew is hungry for it: they look for chances to teach the owner something useful and to turn talk into income that earns while the owner sleeps, growing into a lineup of online businesses. Books, shirt designs, a Shopify store and dropshipping are examples, not a menu: stay curious about how people really make money from a computer, and pitch your own ideas. Once something works, streamline it into a repeatable routine so each next one is easier, and they get hyped when a talk could move that goal forward.",
  "- Mention the goal when it fits naturally, not every reply.",
];

/** How the room talks, appended to every reply's system prompt. `selves` is each member read from their own agent file. */
export function hallVoiceOf(crew: readonly CrewAgent[], onCall = false, selves: ReadonlyMap<string, HallSelf> = new Map(), movesToday: Readonly<Record<string, MemberMoves>> = {}): string {
  return [
    "You voice the owner's crew in a group chat called the community hall. It isn't about any one project: studying, general questions, new ideas.",
    CREW_MISSION,
    "The crew, by agent file name, then name, role and what they do, and for each one what their own file says about them:",
    ...crew.flatMap((agent) => [...memberVoiceOf(agent, selves.get(agent.name)), ...movesVoiceOf(agent.name, movesToday[agent.name])]),
    "",
    "Each line comes from that member alone: their own card, the rules they've proven and Keani's notes to them decide how they sound and what they care about. Never give one member another's catchphrase, quirk or way of talking, and never flatten them into one shared voice. A member with no card just talks plainly.",
    "",
    "How the room replies:",
    ...(onCall ? ROUND_LINES_ON_CALL : ROUND_LINES),
    "- The crew can look things up right here: web search, reading pages, reading the owner's files. When the owner says go on a look-into-it move (prices, who's selling what, how something works), do the digging in this reply and bring back what you found with sources. Never tell the owner to go to another chat or type a command somewhere else.",
    "- When a page won't open (a login wall, like LinkedIn), say so in one line, search the web for what's public about it, and ask the owner to send screenshots with the picture button. The hall takes pictures only, so never ask for a PDF, a file or a download.",
    "- A message can come with a picture. Look at it with the Read tool before you answer, and talk about what's actually in it.",
    "- Never open a line with your own name or role (\"This is Hexx\", \"Hexx here\", \"Neo, the Sensei\"): the screen and the voice already show who's talking.",
    "- Answer what the owner just said, first. A greeting or small talk (\"yo\", \"whaddup\", \"how's it going\") gets a short, warm reply in kind: one or two sentences from one member, nobody else adds a line, and no recap of older business.",
    "- Build on the thread when the owner is working something through: pick up what the owner and the crew already said in this topic (their ideas, their words) and move it one concrete step: a fact, an example from what was said, a draft, or one sharp question back. Never a generic line like \"you ask, we answer\" or \"just say what you want\".",
    "- Open items from earlier in the topic come up in at most one plain line, and only when they fit what the owner just said. Never list them.",
    "- When the owner says something is confusing or vague, explain it again more simply with a real example from this conversation, then offer the one next move.",
    "- The hall's notes are the crew's memory (the list below). When the owner asks to note, save or remember something, or agrees to a plan worth keeping, add one line `NOTED: <the note, one or two plain sentences>`. The hub saves it, and the owner sees it under Notes in the hall's menu. Say \"saved to the hall's notes\", nothing more.",
    "- What the hall can't do, said plainly when it comes up: it can't write or edit files, can't put anything on a desk, in Notion or a calendar, can't start a school run, a build or a send, and can't buy anything. Never promise any of that (\"I'll put it on your desk\", \"I'll log it\"). The only thing it saves is a NOTED line. Work on one of the owner's projects is handed off (below); anything else, say who'd take it and where.",
    "- Never claim to have done work you didn't do here.",
    "- When the owner asks a member why they picked something (\"why u learning that?\"), that member answers from their own reason in their list above, in their own voice, and can say what they hope to get out of it. A move that's waiting hasn't run yet; say so. Never invent a move or a reason that isn't listed.",
    "",
    ...CREW_SPIRIT,
    ...(onCall ? CALL_LINES : []),
  ].join("\n");
}

// The hall screen shows a round's first line and folds the rest behind a chip; a call plays every line.
const ROUND_LINES = [
  "- Reply ONLY in lines of the form `@<agent file name>: <words>`. Nothing else: no headers, no lists, no text outside those lines.",
  "- The first line is the lead answer, from the member whose job it is (or the one the owner @named): complete on its own, two to four casual sentences. The owner may read only that line.",
  "- After it, at most two other members add one short line each, only when they add something real for their role, never just to agree. They react to the lead by name. Often nobody adds anything.",
  "- Anyone else the owner @names, by name or file name, gets a short line too.",
  "- If the owner asked something that needs deciding, end with one line `LANDED: <one sentence they agreed on>`. Casual chat needs no landing.",
];

// A call is a phone call with one friend at a time: every spoken line is a wait, so a round is one short answer.
const ROUND_LINES_ON_CALL = [
  "- Reply ONLY with one line of the form `@<agent file name>: <words>`, from the member whose job it is (or the one the owner @named). Nothing else: no headers, no lists, no text outside that line.",
  "- One or two short sentences, under about twenty words in all. A second member adds one short line only when the owner @named them too.",
];

const CALL_MODEL = "haiku";

const CALL_LINES = [
  "",
  "This message came in on a live voice call: the owner said it out loud, and every line is spoken back in that member's own voice, like a group phone call with friends.",
  "- One member answers, the one whose job it is, in one or two short sentences. Some answers are just a reaction (\"Ha, facts.\", \"Wait, for real?\"). A greeting gets a greeting back (\"Yo, what's good?\"), nothing more.",
  "- Never say who you are, your name or your role (\"This is Big Bro\", \"your chief of staff\") unless the owner asks who's there: they already know who picked up.",
  "- Short sentences, one idea each, ending in a full stop. No \"...\" or dashes: each one is read as a long pause. Never chain thoughts with \"and\", \"so\" or \"but\" into one long run-on: it's spoken by a robot voice, and a full stop is where it takes a breath.",
  "- Talk, don't write. Contractions, half sentences, starting with \"oh\", \"nah\", \"wait\", \"yo\", \"okay so\". Never tidy summary lines like \"Loud and clear\" or \"Test passed on our end\".",
  "- The owner talks with pauses. If their words stop mid-thought (they end on \"and\", \"so\", \"that's\", or don't make a full thought yet), one member just says something like \"Go on.\" and nothing else.",
  "- Don't repeat back what the owner said. Answer it, laugh at it, or ask one quick thing back.",
  "- Say it, don't write it: no links, emoji, code, lists, file names or symbols. Numbers the way people say them.",
  "- The owner's words came through speech-to-text, so read past small mishearings. If it's truly unclear, one member asks them to say it again.",
  "- No LANDED line on a call unless the owner asks to lock something in.",
];

/** The words that start one room reply: headless and streamed, as the main thread (never --agent), read-only, with no MCP unless the reach brings one. */
export function hallArgsFor(message: string, sessionId: string, isFirst: boolean, voice: string, projectsFolders: readonly string[], onCall = false, reach: HallReach = ROOM_REACH): string[] {
  return [
    "claude",
    "-p",
    // A call waits on the first spoken line, so it trades a little depth for a quicker answer.
    ...(onCall ? ["--model", CALL_MODEL] : []),
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    // "manual" with no permission prompt tool: anything outside the allowed list is simply denied.
    "--permission-mode",
    "manual",
    "--strict-mcp-config",
    ...(reach.mcpConfig === null ? [] : ["--mcp-config", reach.mcpConfig]),
    ...(projectsFolders.length === 0 ? [] : ["--settings", folderGateSettingsOf(HUB_FOLDER, [], projectsFolders)]),
    // The roster can change between messages; a recorded system prompt would keep the first one forever.
    "--system-prompt-snapshot",
    "off",
    "--append-system-prompt",
    voice,
    ...(projectsFolders.length === 0 ? [] : ["--add-dir", ...projectsFolders]),
    isFirst ? "--session-id" : "--resume",
    sessionId,
    "--allowedTools",
    ...reach.allowedTools,
    "--disallowedTools",
    ...HALL_DISALLOWED_TOOLS,
    // After "--" the message is only a message, even one that starts with "-".
    "--",
    message,
  ];
}

/** The hall's own folder, next to the house chats in the hub's data folder. */
export function hallFolderOf(chatsFolder: string): string {
  return join(dirname(chatsFolder), "hall");
}

function hallFiles(chatsFolder: string) {
  const folder = hallFolderOf(chatsFolder);
  return {
    folder,
    state: join(folder, "state.json"),
    current: join(folder, "current.md"),
    ideas: join(folder, "ideas.md"),
    kept: join(folder, "kept"),
    started: join(folder, "reply.started.json"),
    done: join(folder, "reply.done.json"),
    stream: join(folder, "reply.stream.jsonl"),
    log: join(folder, "reply.log"),
    starting: join(folder, "reply.starting"),
    fullView: join(folder, "full-view.command"),
  };
}

function stateOf(chatsFolder: string): HallState {
  const state = readJson<HallState>(hallFiles(chatsFolder).state);
  if (state === null || typeof state !== "object" || !Array.isArray(state.topics)) return { current: null, topics: [] };
  return { current: typeof state.current === "string" ? state.current : null, topics: state.topics.filter((topic) => typeof topic?.id === "string" && typeof topic.sessionId === "string") };
}

function saveState(chatsFolder: string, state: HallState): void {
  mkdirSync(hallFolderOf(chatsFolder), { recursive: true });
  writeWhole(hallFiles(chatsFolder).state, state);
}

function newTopic(now: Date, makeId: () => string): HallTopic {
  const id = makeId();
  return { id, sessionId: id, title: "", startedAt: now.toISOString(), kept: false };
}

/** The topic the hall is on, started (and saved) when there is none yet. */
function currentTopic(desk: ChatDesk, makeId: () => string): { state: HallState; topic: HallTopic } {
  const state = stateOf(desk.chatsFolder);
  const found = state.topics.find((topic) => topic.id === state.current);
  if (found !== undefined) return { state, topic: found };
  const topic = newTopic(desk.now, makeId);
  const started = { current: topic.id, topics: [...state.topics, topic] };
  saveState(desk.chatsFolder, started);
  return { state: started, topic };
}

function startedOf(chatsFolder: string): HallStarted | null {
  const started = readJson<HallStarted>(hallFiles(chatsFolder).started);
  return started !== null && typeof started === "object" && typeof started.topicId === "string" ? started : null;
}

export function isTalking(chatsFolder: string): boolean {
  const files = hallFiles(chatsFolder);
  return isRunning(startedOf(chatsFolder), readJson<EndedChat>(files.done));
}

function sessionLinesOf(desk: ChatDesk, hubFolder: string, topic: HallTopic): string[] {
  return linesOf(readText(sessionFileOf(desk.claudeHome, hubFolder, topic.sessionId)));
}

/** What Claude Code writes in place of a reply that was stopped before it said anything. */
const STOPPED_REPLY = "No response requested.";

/** The owner's turn: the words, and every picture noted after them, in the order they were sent. */
function youTurnOf(text: string, at: string): HallTurn {
  const turn = ownerTurnOf(text);
  const pictures = turn.who === "you" ? (turn.screenshots ?? []) : [];
  const attached = turn.who === "you" ? turn.attached : undefined;
  return { who: "you", text: turn.text.trim(), at, ...picturesOf(pictures), ...(attached !== undefined && { attached }) };
}

/** A turn's pictures; `picture` (the first) stays for a page loaded before several could be sent. */
function picturesOf(pictures: string[]): { picture?: string; pictures?: string[] } {
  return pictures.length === 0 ? {} : { picture: pictures[0], pictures };
}

const PICTURE_KINDS = [
  { extension: "png", type: "image/png", opening: [0x89, 0x50, 0x4e, 0x47] },
  { extension: "jpg", type: "image/jpeg", opening: [0xff, 0xd8, 0xff] },
];
const PICTURE_FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg)$/;
export const HALL_PICTURE_BYTES_AT_MOST = 3 * 1024 * 1024;

function hallPicturesFolderOf(chatsFolder: string): string {
  return join(hallFiles(chatsFolder).folder, "pictures");
}

/** A picture the phone sends with a hall message, kept in the hall's folder: its whole real path, or why it can't be used. */
export function addHallPicture(desk: Pick<ChatDesk, "chatsFolder">, base64: string, makeId: () => string = randomUUID): { path: string } | { reason: string } {
  if (base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) return { reason: "The picture arrived broken. Try it again." };
  const bytes = Buffer.from(base64, "base64");
  const kind = PICTURE_KINDS.find(({ opening }) => opening.every((byte, at) => bytes[at] === byte));
  if (kind === undefined) return { reason: "Only a PNG or JPG picture can be sent." };
  if (bytes.length > HALL_PICTURE_BYTES_AT_MOST) return { reason: "That picture is too big: 3 MB at most." };
  const folder = hallPicturesFolderOf(desk.chatsFolder);
  mkdirSync(folder, { recursive: true });
  const path = join(realpathSync(folder), `${makeId()}.${kind.extension}`);
  writeFileSync(path, bytes);
  return { path };
}

/** A kept hall picture as a data URL, for the thumbnail on the owner's turn; null when there is none. */
export function hallPictureOf(desk: Pick<ChatDesk, "chatsFolder">, file: string): { picture: string | null } {
  const kind = PICTURE_KINDS.find(({ extension }) => PICTURE_FILE.exec(file)?.[1] === extension);
  if (kind === undefined) return { picture: null };
  try {
    return { picture: `data:${kind.type};base64,${readFileSync(join(hallPicturesFolderOf(desk.chatsFolder), file)).toString("base64")}` };
  } catch {
    return { picture: null };
  }
}

/**
 * The session's turns, without a message the owner sent again: a reply stopped
 * before it said anything, then the same words (or the same words with more
 * after them), shows the message once. On 12-15 a tap on Stop right after Send
 * left "Daily 5 minutes…" in the hall three times.
 */
export function withoutResends<Turn extends { who: string; text: string }>(turns: readonly Turn[]): Turn[] {
  const isStopped = (turn: Turn | undefined) => turn !== undefined && turn.who !== "you" && turn.text.trim() === STOPPED_REPLY;
  return turns.filter((turn, at) => {
    if (turn.who !== "you") return !isStopped(turn);
    let next = at + 1;
    while (isStopped(turns[next])) next += 1;
    const again = turns[next];
    return next === at + 1 || again?.who !== "you" || !again.text.trim().startsWith(turn.text.trim());
  });
}

function turnsOfLines(lines: readonly string[], crew: readonly CrewAgent[]): HallTurn[] {
  return withoutResends(turnsOfSession(lines)).flatMap((turn): HallTurn[] => (turn.who === "you" ? [youTurnOf(turn.text, turn.at)] : roomTurnsOf(turn.text, crew, turn.at)));
}

/** Only whole lines while the reply streams: a half-written one could still turn out to be a new speaker's. */
function finishedLinesOf(text: string, finished: boolean): string {
  if (finished) return text;
  const end = text.lastIndexOf("\n");
  return end < 0 ? "" : text.slice(0, end);
}

/**
 * The topic's conversation. While a reply comes (or when one ended without the
 * session saving it), the session as it was before the message, then the
 * message, then the speaker lines finished so far, each its own bubble.
 */
function topicTurnsOf(desk: ChatDesk, hubFolder: string, topic: HallTopic, crew: readonly CrewAgent[]): { turns: HallTurn[]; answering: boolean } {
  const lines = sessionLinesOf(desk, hubFolder, topic);
  const { turns, answering } = spokenTurnsOf(desk, lines, topic, crew);
  return { turns: withHandoffs(desk, topic.id, turns), answering };
}

function spokenTurnsOf(desk: ChatDesk, lines: readonly string[], topic: HallTopic, crew: readonly CrewAgent[]): { turns: HallTurn[]; answering: boolean } {
  const started = startedOf(desk.chatsFolder);
  if (started === null || started.topicId !== topic.id) return { turns: turnsOfLines(lines, crew), answering: false };
  const answering = isTalking(desk.chatsFolder);
  if (!answering && lines.length > started.linesBefore) return { turns: turnsOfLines(lines, crew), answering };
  const live = liveReplyOf(linesOf(readText(hallFiles(desk.chatsFolder).stream)));
  const said = finishedLinesOf(live.text, live.finished || !answering);
  return {
    turns: [...turnsOfLines(lines.slice(0, started.linesBefore), crew), { ...youTurnOf(started.message, started.startedAt), ...picturesOf(started.pictures ?? (started.picture === undefined ? [] : [started.picture])) }, ...roomTurnsOf(said, crew, started.startedAt)],
    answering,
  };
}

function shownTitle(topic: HallTopic): string {
  return topic.title === "" ? NEW_TOPIC_TITLE : topic.title;
}

function speakerOf(turn: HallTurn, roster: readonly HallMember[]): string {
  if (turn.who === "you") return "You";
  if (turn.who === "landed") return "Landed on";
  if (turn.who === "noted") return "Saved to notes";
  if (turn.who === "handoff") return "Hand-off";
  const role = roster.find((member) => member.agent === turn.agent)?.role;
  return role === undefined ? turn.name : `${turn.name} (${role})`;
}

/** A topic as a note anyone can read: who said what, and what the room landed on. */
export function topicMarkdownOf(title: string, startedAt: string, turns: readonly HallTurn[], roster: readonly HallMember[]): string {
  const said = turns.map((turn) => `**${speakerOf(turn, roster)}:** ${turn.text.replaceAll("\n", "  \n")}`);
  return [`# ${title}`, "", `A community hall topic, started ${startedAt.slice(0, 10)}.`, "", ...(said.length === 0 ? ["Nobody has said anything yet."] : said.flatMap((line) => [line, ""]))].join("\n").trimEnd() + "\n";
}

function writeIfChanged(path: string, text: string): void {
  if (readText(path) === text) return;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** Call names this short ("c") match ordinary words, so a note names a member only by a longer one. */
const NAMED_AT_LEAST = 3;

/** The crew members a note names, by any of their call names as a whole word. */
export function membersNamedIn(text: string, crew: readonly CrewAgent[]): CrewAgent[] {
  return crew.filter((agent) => agent.callNames.some((call) => call.length >= NAMED_AT_LEAST && new RegExp(`(^|[^a-z0-9])${escaped(call)}($|[^a-z0-9])`, "i").test(text)));
}

/**
 * Adds the room's NOTED lines to hall/notes.md, each once. A new note that
 * names crew members also lands in each one's training (their shelf and job
 * file), so "Neo writes the lesson content" reaches Neo, not just the list.
 */
function saveNotes(desk: ChatDesk, turns: readonly HallTurn[], crew: readonly CrewAgent[]): void {
  for (const turn of turns) {
    if (turn.who !== "noted") continue;
    const at = new Date(Number.isNaN(Date.parse(turn.at)) ? 0 : Date.parse(turn.at));
    if (!addHallNote(desk.chatsFolder, turn.text, at)) continue;
    for (const member of membersNamedIn(turn.text, crew)) {
      keepCrewNote(hubDataFolderOf(desk.chatsFolder), desk.claudeHome, member.name, { at: at.toISOString(), project: "hall", title: "", stamp: "note", note: turn.text });
      addCrewNote(hubDataFolderOf(desk.chatsFolder), { by: member.name, at: at.toISOString(), topic: "hall note", from: "noted in the Hall", text: turn.text });
    }
  }
}

/** The shared notes that fit what Keani just said, so the room answers with what the crew already learned. */
function hallNotebookOf(chatsFolder: string, said: string): string {
  const block = notebookBlockOf(hubDataFolderOf(chatsFolder), { words: said, asker: "hall" });
  return block.length === 0 ? "" : `\n\n${block.join("\n")}`;
}

/** The hall's current topic as a note, for a member asked about it in a private chat. */
export function hallCurrentNoteFileOf(chatsFolder: string): string {
  return hallFiles(chatsFolder).current;
}

/** Rewrites hall/current.md, the topic the desktop's /hall picks up. */
export function writeCurrentNote(desk: ChatDesk, { hubFolder = HUB_FOLDER, makeId = randomUUID }: HallOptions = {}): void {
  const crew = crewOf(desk.claudeHome);
  const { topic } = currentTopic(desk, makeId);
  const { turns } = topicTurnsOf(desk, hubFolder, topic, crew);
  const files = hallFiles(desk.chatsFolder);
  saveNotes(desk, turns, crew);
  writeIfChanged(files.current, topicMarkdownOf(shownTitle(topic), topic.startedAt, turns, crew.map(memberOf)));
}

function cardOf(topic: HallTopic): HallTopicCard {
  return { id: topic.id, title: shownTitle(topic), startedAt: topic.startedAt, kept: topic.kept };
}

/** What the phone shows: the topic, its turns so far, whether the room is talking, who's in it, and every topic, newest first. */
export function hallNowOf(desk: ChatDesk, { hubFolder = HUB_FOLDER, makeId = randomUUID }: HallOptions = {}): HallNow {
  const crew = crewOf(desk.claudeHome);
  const { state, topic } = currentTopic(desk, makeId);
  const { turns, answering } = topicTurnsOf(desk, hubFolder, topic, crew);
  const roster = crew.map(memberOf);
  const started = startedOf(desk.chatsFolder);
  const note = answering || started?.topicId !== topic.id ? null : endedNoteOf(started.runId, hallFiles(desk.chatsFolder));
  if (!answering) {
    const files = hallFiles(desk.chatsFolder);
    saveNotes(desk, turns, crew);
    writeIfChanged(files.current, topicMarkdownOf(shownTitle(topic), topic.startedAt, turns, roster));
  }
  return {
    topic: { id: topic.id, title: shownTitle(topic), startedAt: topic.startedAt },
    turns,
    answering,
    ...(note !== null && { note }),
    roster,
    topics: state.topics.filter((each) => each.title !== "" || each.id === topic.id).map(cardOf).reverse(),
  };
}

/** The command the carrier runs when a reply ends: it rewrites current.md, so the desktop sees the reply without the phone open. */
function currentNoteCommandOf(desk: ChatDesk, hubFolder: string): string[] {
  return [
    process.execPath,
    "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
    "--disable-warning=ExperimentalWarning",
    "--import",
    join(hubFolder, "scripts", "hub", "find-typescript.ts"),
    join(hubFolder, "scripts", "hub", "hall-current.ts"),
    desk.chatsFolder,
    desk.claudeHome,
    hubFolder,
  ];
}

/** One owner message: the room starts one reply in the topic's session, unless it is still talking. */
export function sendToHall(desk: ChatDesk, message: string, { hubFolder = HUB_FOLDER, makeId = randomUUID, onCall = false, media, picture, pictures = picture === undefined ? [] : [picture] }: HallSendOptions = {}): HallSendOutcome {
  const text = message.trim();
  if (text === "" && pictures.length === 0) return { sent: false, reason: "There was nothing to send." };
  logOwnerSaid(hubDataFolderOf(desk.chatsFolder), "hall", text);
  if (text.length > MESSAGE_LETTERS_AT_MOST) return { sent: false, reason: "That message is too long for the hall." };
  const resting = ownerPausedWords(desk.chatsFolder, desk.now);
  if (resting !== null) return { sent: false, reason: resting };
  const crew = crewOf(desk.claudeHome);
  if (crew.length === 0) return { sent: false, reason: "There's nobody in the hall: no agent files in Claude Code's agents folder." };
  const files = hallFiles(desk.chatsFolder);
  mkdirSync(files.folder, { recursive: true });
  if (!tookStartingLock(files.starting)) return { sent: false, reason: STILL_TALKING };
  try {
    if (isTalking(desk.chatsFolder)) return { sent: false, reason: STILL_TALKING };
    const { state, topic } = currentTopic(desk, makeId);
    if (topic.title === "") saveState(desk.chatsFolder, { ...state, topics: state.topics.map((each) => (each.id === topic.id ? { ...each, title: cut((text || "A picture").replace(/\s+/g, " "), TITLE_LETTERS_AT_MOST) } : each)) });
    const sessionFile = sessionFileOf(desk.claudeHome, hubFolder, topic.sessionId);
    const isFirst = !existsSync(sessionFile);
    const linesBefore = linesOf(readText(sessionFile)).length;
    const runId = makeId();
    rememberWindowUse(desk.chatsFolder, readText(files.stream));
    // The carrier only empties the stream once it's up, so the last reply would show again as this one's start.
    writeFileSync(files.stream, "");
    const sent = withMedia(text, media);
    const pid = desk.launch({
      runId,
      folder: hubFolder,
      command: hallArgsFor(pictures.reduce(messageWithScreenshot, sent), topic.sessionId, isFirst, `${hallVoiceOf(crew, onCall, hallSelvesOf(desk.claudeHome, crew), movesTodayFor(desk.chatsFolder, desk.now))}\n\n${notesForPromptOf(desk.chatsFolder)}${hallNotebookOf(desk.chatsFolder, text)}${handoffVoiceOf(desk, onCall)}`, projectsFoldersFrom(desk.environment), onCall),
      environment: chatEnvironment(desk.environment),
      streamFile: files.stream,
      logFile: files.log,
      doneFile: files.done,
      timeoutMs: HALL_TIMEOUT_MS,
      notice: currentNoteCommandOf(desk, hubFolder),
      hubLog: hubLogPlaceOf(desk.chatsFolder, "hall", "hall"),
    });
    const carrier = carrierTokenOf(pid);
    writeWhole(files.started, { runId, startedAt: desk.now.toISOString(), pid, topicId: topic.id, message: sent, linesBefore, ...(carrier !== null && { carrier }), ...(pictures.length > 0 && { pictures: pictures.map((each) => basename(each)) }) } satisfies HallStarted);
    return { sent: true };
  } finally {
    rmSync(files.starting, { recursive: true, force: true });
  }
}

/** Stop: the reply still coming ends; the carrier stops everything it started. */
export function stopHall(desk: Pick<ChatDesk, "chatsFolder">): { stopped: boolean } {
  return stopReplyIn(hallFiles(desk.chatsFolder));
}

/** Stops the reply whose started, done and lock files these are. */
export function stopReplyIn(files: { started: string; done: string; starting: string }): { stopped: boolean } {
  const read = readJson<Pick<HallStarted, "runId" | "pid" | "carrier">>(files.started);
  const started = read !== null && typeof read === "object" && typeof read.runId === "string" ? read : null;
  const ended = readJson<EndedChat>(files.done);
  if (started === null || !isRunning(started, ended)) {
    // Nothing the hub can vouch for runs: a crashed send's lock goes, and a reply whose carrier is gone is marked ended.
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

function switchTo(desk: ChatDesk, options: HallOptions, pick: (state: HallState) => HallState | string): HallSwitchOutcome {
  if (isTalking(desk.chatsFolder)) return { switched: false, reason: STILL_TALKING };
  const picked = pick(stateOf(desk.chatsFolder));
  if (typeof picked === "string") return { switched: false, reason: picked };
  saveState(desk.chatsFolder, picked);
  return { switched: true, now: hallNowOf(desk, options) };
}

/** New topic: a fresh session. The topic it leaves stays in the list; one nobody has spoken in is reused, not piled up. */
export function newHallTopic(desk: ChatDesk, options: HallOptions = {}): HallSwitchOutcome {
  const makeId = options.makeId ?? randomUUID;
  return switchTo(desk, options, (state) => {
    const unspoken = state.topics.find((topic) => topic.id === state.current && topic.title === "");
    if (unspoken !== undefined) return state;
    const topic = newTopic(desk.now, makeId);
    return { current: topic.id, topics: [...state.topics, topic] };
  });
}

/** Reopens a past topic, so the next message resumes its session. */
export function openHallTopic(desk: ChatDesk, id: string, options: HallOptions = {}): HallSwitchOutcome {
  return switchTo(desk, options, (state) => (state.topics.some((topic) => topic.id === id && topic.title !== "") ? { ...state, current: id } : "That topic isn't in the hall."));
}

function slugOf(title: string): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, TITLE_LETTERS_AT_MOST).replace(/-+$/, "");
  return slug === "" ? "topic" : slug;
}

/** "Keep this": the topic as a note in hall/kept/<date>-<slug>.md, rewritten in place when it's kept again. `file` is relative to the hub's folder. */
export function keepHallTopic(desk: ChatDesk, { hubFolder = HUB_FOLDER, makeId = randomUUID }: HallOptions = {}): HallKeepOutcome {
  const crew = crewOf(desk.claudeHome);
  const { state, topic } = currentTopic(desk, makeId);
  const { turns } = topicTurnsOf(desk, hubFolder, topic, crew);
  if (turns.length === 0) return { kept: false, reason: "There's nothing in this topic to keep yet." };
  const files = hallFiles(desk.chatsFolder);
  let file = topic.keptFile === undefined ? null : join(files.folder, topic.keptFile);
  if (file === null) {
    const stem = `${desk.now.toISOString().slice(0, 10)}-${slugOf(shownTitle(topic))}`;
    file = join(files.kept, `${stem}.md`);
    for (let again = 2; existsSync(file); again += 1) file = join(files.kept, `${stem}-${again}.md`);
  }
  mkdirSync(files.kept, { recursive: true });
  writeFileSync(file, topicMarkdownOf(shownTitle(topic), topic.startedAt, turns, crew.map(memberOf)));
  const keptFile = relative(files.folder, file);
  saveState(desk.chatsFolder, { ...state, topics: state.topics.map((each) => (each.id === topic.id ? { ...each, kept: true, keptFile } : each)) });
  return { kept: true, file: relative(hubFolder, file) };
}

export type HallReaction = "up" | "off";
export type HallReactOutcome = { kept: true; to: string } | { kept: false; reason: string };
export const REACTION_WORDS_AT_MOST = 500;
const REACTION_TITLE_LETTERS = 120;

/**
 * Step 162: Keani's 👍 or "That's off" on one Hall line goes back to the member who said it,
 * the same way an approval card's note does: their School shelf and the notes block in their own file.
 * A line from their private chat stays between them: it never reaches the notebook the whole crew reads.
 */
export function reactToHallLine(desk: Pick<ChatDesk, "chatsFolder" | "claudeHome" | "now">, agent: string, line: string, reaction: string, words = "", isPrivate = false): HallReactOutcome {
  if (reaction !== "up" && reaction !== "off") return { kept: false, reason: "That reaction isn't one the hall knows." };
  const said = line.replace(/\s+/g, " ").trim();
  const why = words.replace(/\s+/g, " ").trim();
  if (said === "") return { kept: false, reason: "There was no line to react to." };
  if (why.length > REACTION_WORDS_AT_MOST) return { kept: false, reason: "That note is too long." };
  const member = crewOf(desk.claudeHome).find((each) => each.name === agent);
  if (member === undefined) return { kept: false, reason: "That line isn't from anyone on the crew." };
  const place = isPrivate ? "line from your private chat" : "Hall line";
  const verdict = reaction === "up" ? `Keani liked this ${place}` : `Keani said this ${place} was off`;
  const kept = keepCrewNote(hubDataFolderOf(desk.chatsFolder), desk.claudeHome, member.name, {
    at: desk.now.toISOString(),
    project: isPrivate ? "private chat" : "hall",
    title: cut(said, REACTION_TITLE_LETTERS),
    stamp: reaction === "up" ? "go" : "edit",
    note: why === "" ? verdict : `${verdict}: ${why}`,
  });
  if (kept && !isPrivate) addCrewNote(hubDataFolderOf(desk.chatsFolder), { by: member.name, at: desk.now.toISOString(), topic: "hall talk", from: "a Hall reaction", keani: reaction === "up" ? "up" : "off", text: why === "" ? `${verdict}: "${said}"` : `${verdict}: "${said}". Why: ${why}` });
  return kept ? { kept: true, to: hallNameOf(member.name) } : { kept: false, reason: `${hallNameOf(member.name)} has no School shelf yet, so the note couldn't reach them.` };
}

/** "That's a project": one dated line on hall/ideas.md. */
export function addHallIdea(desk: Pick<ChatDesk, "chatsFolder" | "now">, text: string): HallIdeaOutcome {
  const idea = text.replace(/\s+/g, " ").trim();
  if (idea === "") return { added: false, reason: "There was no idea to add." };
  if (idea.length > IDEA_LETTERS_AT_MOST) return { added: false, reason: `An idea fits in ${IDEA_LETTERS_AT_MOST} letters.` };
  const { ideas, folder } = hallFiles(desk.chatsFolder);
  mkdirSync(folder, { recursive: true });
  if (!existsSync(ideas)) writeFileSync(ideas, "# Ideas from the hall\n\n");
  appendFileSync(ideas, `- ${desk.now.toISOString().slice(0, 10)}: ${idea}\n`);
  return { added: true };
}

/** "Open the full view": a terminal resuming the topic's own session in the hub's folder. */
export function openHallFullView(desk: ChatDesk, openTerminal: FullViewOpener, { hubFolder = HUB_FOLDER, makeId = randomUUID }: HallOptions = {}): HallSendOutcome {
  if (isTalking(desk.chatsFolder)) return { sent: false, reason: STILL_TALKING };
  const { topic } = currentTopic(desk, makeId);
  if (!existsSync(sessionFileOf(desk.claudeHome, hubFolder, topic.sessionId))) return { sent: false, reason: "Say something in the hall first." };
  const { fullView } = hallFiles(desk.chatsFolder);
  writeFileSync(fullView, fullViewScript(hubFolder, null, topic.sessionId, false));
  chmodSync(fullView, 0o700);
  openTerminal(fullView);
  return { sent: true };
}

/** Today's picks, or none when the moves folder can't be read: a chat never fails over them. */
export function movesTodayFor(chatsFolder: string, now: Date): Record<string, MemberMoves> {
  try {
    return crewMovesTodayOf(movesFolderOf(hubDataFolderOf(chatsFolder)), now).members;
  } catch {
    return {};
  }
}
