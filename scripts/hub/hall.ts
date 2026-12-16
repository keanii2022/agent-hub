import { folderGateSettingsOf } from "./folder-gate-settings";
import { randomUUID } from "node:crypto";
import { CREW_MISSION } from "../../config/crew-mission";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { hubDataFolderOf, hubLogPlaceOf } from "../../lib/hub/hub-log";
import { logOwnerSaid } from "../../lib/hub/owner-log";
import { projectsFoldersFrom } from "../../lib/hub/street-file";
import { DEFAULT_AGENT, crewOf, type CrewAgent } from "./crew";
import { handoffTurnOf, handoffVoiceOf, withHandoffs, type HallHandoffTurn } from "./hall-handoff";
import {
  MESSAGE_LETTERS_AT_MOST,
  carrierTokenOf,
  chatEnvironment,
  fullViewScript,
  messageWithScreenshot,
  ownerTurnOf,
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

export type HallTurn = { who: "you"; text: string; at: string; picture?: string; pictures?: string[] } | { who: "agent"; agent: string; name: string; text: string; at: string } | { who: "landed"; text: string; at: string } | { who: "noted"; text: string; at: string } | HallHandoffTurn;

/** A crew member as the hall shows them: `agent` is the agent file's name, `name` what the bubble says. */
export type HallMember = { agent: string; name: string; role: string };

export type HallTopicCard = { id: string; title: string; startedAt: string; kept: boolean };

export type HallNow = {
  topic: { id: string; title: string; startedAt: string };
  turns: HallTurn[];
  answering: boolean;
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
export type HallSendOptions = HallOptions & { onCall?: boolean; picture?: string; pictures?: string[] };

// Like the other scripts, this works from the repo's top folder.
const HUB_FOLDER = process.cwd();

export const HALL_TIMEOUT_MS = 5 * 60 * 1000;
export const HALL_ALLOWED_TOOLS = ["Read", "Grep", "Glob", "WebSearch", "WebFetch"] as const;
export const HALL_DISALLOWED_TOOLS = ["Bash", "Edit", "Write", "NotebookEdit"] as const;
export const TITLE_LETTERS_AT_MOST = 40;
export const NEW_TOPIC_TITLE = "New topic";
const IDEA_LETTERS_AT_MOST = 500;
const ABOUT_LETTERS_AT_MOST = 220;
const STILL_TALKING = "The room is still talking. Wait for it, or press Stop.";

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

/** The member a speaker line names, by file name, hall name or the nickname in their description. */
function memberCalled(crew: readonly CrewAgent[], called: string): HallMember | null {
  const wanted = plainName(called);
  if (wanted === "") return null;
  const found = crew.find((agent) => [agent.name, hallNameOf(agent.name), ...agent.callNames].some((call) => plainName(call) === wanted));
  return found === undefined ? null : memberOf(found);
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
    const member = memberCalled(crew, called);
    if (member !== null) {
      const opening = [...before, words.trim()].filter((part) => part !== "").join("\n");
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

/** How the room talks, appended to every reply's system prompt. */
export function hallVoiceOf(crew: readonly CrewAgent[], onCall = false): string {
  return [
    "You voice the owner's crew in a group chat called the community hall. It isn't about any one project: studying, general questions, new ideas.",
    CREW_MISSION,
    "The crew, by agent file name, then name, role and what they do:",
    ...crew.map((agent) => `@${agent.name}: ${hallNameOf(agent.name)}, ${hallRoleOf(agent.description)}. ${cut(agent.description, ABOUT_LETTERS_AT_MOST)}`),
    "",
    "How the room replies:",
    ...(onCall ? ROUND_LINES_ON_CALL : ROUND_LINES),
    "- The crew can look things up right here: web search, reading pages, reading the owner's files. When the owner says go on a look-into-it move (prices, who's selling what, how something works), do the digging in this reply and bring back what you found with sources. Never tell the owner to go to another chat or type a command somewhere else.",
    "- When a page won't open (a login wall, like LinkedIn), say so in one line, search the web for what's public about it, and ask the owner to send screenshots with the picture button. The hall takes pictures only, so never ask for a PDF, a file or a download.",
    "- A message can come with a picture. Look at it with the Read tool before you answer, and talk about what's actually in it.",
    "- Never open a line with your own name or role (\"This is Hexx\", \"Hexx here\", \"Neo, the Sensei\"): the screen and the voice already show who's talking.",
    "- When the owner asks to note, save or remember something, add one line `NOTED: <the note, one or two plain sentences>`. The hub saves it to the hall's notes, so never say writing is off or send them to another chat for it.",
    "- Never claim to have done work you didn't do here: nothing gets built, sent, bought or changed from the hall. Work on one of the owner's projects is handed off (below); anything else that needs building or sending, say who'd take it.",
    "- Plain words, like texting friends.",
    "",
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

/** The words that start one room reply: headless and streamed, as the main thread (never --agent), read-only, with no MCP at all. */
export function hallArgsFor(message: string, sessionId: string, isFirst: boolean, voice: string, projectsFolders: readonly string[], onCall = false): string[] {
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
    ...HALL_ALLOWED_TOOLS,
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
    notes: join(folder, "notes.md"),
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
  const pictures: string[] = [];
  let words = text;
  for (let turn = ownerTurnOf(words); turn.who === "you" && turn.screenshot !== undefined; turn = ownerTurnOf(words)) {
    pictures.unshift(turn.screenshot);
    words = turn.text;
  }
  return { who: "you", text: words.trim(), at, ...picturesOf(pictures) };
}

/** A turn's pictures; `picture` (the first) stays for a page loaded before several could be sent. */
function picturesOf(pictures: string[]): { picture?: string; pictures?: string[] } {
  return pictures.length === 0 ? {} : { picture: pictures[0], pictures };
}

/** How many pictures one hall message can carry. */
export const HALL_PICTURES_AT_MOST = 4;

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

function turnsOfLines(lines: readonly string[], crew: readonly CrewAgent[]): HallTurn[] {
  return turnsOfSession(lines).filter((turn) => turn.who === "you" || turn.text.trim() !== STOPPED_REPLY).flatMap((turn): HallTurn[] => (turn.who === "you" ? [youTurnOf(turn.text, turn.at)] : roomTurnsOf(turn.text, crew, turn.at)));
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
    turns: [...turnsOfLines(lines.slice(0, started.linesBefore), crew), { who: "you", text: started.message, at: started.startedAt, ...picturesOf(started.pictures ?? (started.picture === undefined ? [] : [started.picture])) }, ...roomTurnsOf(said, crew, started.startedAt)],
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

/** Adds the room's NOTED lines to hall/notes.md, each once. */
function saveNotes(notesFile: string, turns: readonly HallTurn[]): void {
  const saved = readText(notesFile);
  const fresh = turns.filter((turn) => turn.who === "noted" && turn.text !== "").map((turn) => `- ${turn.at.slice(0, 10)} ${turn.text.replace(/\s+/g, " ")}`).filter((line) => !saved.includes(line));
  if (fresh.length === 0) return;
  writeIfChanged(notesFile, `${saved === "" ? "# Hall notes\n\n" : saved.endsWith("\n") ? saved : `${saved}\n`}${fresh.join("\n")}\n`);
}

/** Rewrites hall/current.md, the topic the desktop's /hall picks up. */
export function writeCurrentNote(desk: ChatDesk, { hubFolder = HUB_FOLDER, makeId = randomUUID }: HallOptions = {}): void {
  const crew = crewOf(desk.claudeHome);
  const { topic } = currentTopic(desk, makeId);
  const { turns } = topicTurnsOf(desk, hubFolder, topic, crew);
  const files = hallFiles(desk.chatsFolder);
  saveNotes(files.notes, turns);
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
  if (!answering) {
    const files = hallFiles(desk.chatsFolder);
    saveNotes(files.notes, turns);
    writeIfChanged(files.current, topicMarkdownOf(shownTitle(topic), topic.startedAt, turns, roster));
  }
  return {
    topic: { id: topic.id, title: shownTitle(topic), startedAt: topic.startedAt },
    turns,
    answering,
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
export function sendToHall(desk: ChatDesk, message: string, { hubFolder = HUB_FOLDER, makeId = randomUUID, onCall = false, picture, pictures = picture === undefined ? [] : [picture] }: HallSendOptions = {}): HallSendOutcome {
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
    const pid = desk.launch({
      runId,
      folder: hubFolder,
      command: hallArgsFor(pictures.reduce(messageWithScreenshot, text), topic.sessionId, isFirst, hallVoiceOf(crew, onCall) + handoffVoiceOf(desk, onCall), projectsFoldersFrom(desk.environment), onCall),
      environment: chatEnvironment(desk.environment),
      streamFile: files.stream,
      logFile: files.log,
      doneFile: files.done,
      timeoutMs: HALL_TIMEOUT_MS,
      notice: currentNoteCommandOf(desk, hubFolder),
      hubLog: hubLogPlaceOf(desk.chatsFolder, "hall", "hall"),
    });
    const carrier = carrierTokenOf(pid);
    writeWhole(files.started, { runId, startedAt: desk.now.toISOString(), pid, topicId: topic.id, message: text, linesBefore, ...(carrier !== null && { carrier }), ...(pictures.length > 0 && { pictures: pictures.map((each) => basename(each)) }) } satisfies HallStarted);
    return { sent: true };
  } finally {
    rmSync(files.starting, { recursive: true, force: true });
  }
}

/** Stop: the reply still coming ends; the carrier stops everything it started. */
export function stopHall(desk: Pick<ChatDesk, "chatsFolder">): { stopped: boolean } {
  const files = hallFiles(desk.chatsFolder);
  const started = startedOf(desk.chatsFolder);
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
