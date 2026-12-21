// Every chat becomes training (step 171), part one: pull Keani's own typed messages out of Claude Code's
// saved chats, each with the last thing the assistant said before it. Crew runs, tool results, system text
// and subagent hand-backs are left out, and so are plain go-aheads. hub:chat-lessons sorts what's kept.
// Nothing is judged here and no model is called.

import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, appendFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { hubDatabasePath } from "../../lib/hub/running";
import { hubDataFolderOf } from "../../lib/hub/hub-log";
import { chatsFolderOf, claudeHomeFrom } from "./talk-to-house";

export type ChatNote = { id: string; at: string; project: string; session: string; said: string; before: string };

/** Saved chats run to gigabytes; a line this long is a pasted file or tool output, never something Keani typed. */
const LONGEST_LINE = 20000;
const BEFORE_LETTERS_AT_MOST = 400;
/** The desktop app and the terminal. "sdk-cli" is a headless crew run, not Keani. */
const KEANI_ENTRYPOINTS = new Set(["claude-desktop", "cli"]);
const SKIPPED_FOLDERS = [/data-op/i, /career/i, /crew-school/i];
const GO_AHEADS = new Set([
  "ok", "okay", "k", "kk", "yes", "yep", "yeah", "ya", "yea", "y", "sure", "go", "go ahead", "do it", "do it now", "commit push", "approved",
  "continue", "next", "keep going", "proceed", "lets go", "bet", "cool", "nice", "thanks", "thank you", "ty", "sounds good", "perfect", "great",
  "good", "done", "yes please", "ok go", "ok do it", "yes do it", "go for it", "all good", "looks good", "lgtm",
]);

export function trainingFolderOf(dataFolder: string): string {
  return join(dataFolder, "training");
}

export function notesFileOf(dataFolder: string): string {
  return join(trainingFolderOf(dataFolder), "notes.jsonl");
}

/** "ok!", "Commit push." and the like: a go-ahead teaches nothing. */
export function isGoAhead(said: string): boolean {
  return GO_AHEADS.has(said.toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim());
}

export function isSkippedFolder(folderName: string): boolean {
  return SKIPPED_FOLDERS.some((pattern) => pattern.test(folderName));
}

/** One word or phrase a line, from skip-words.txt; blank lines and # lines don't count. */
export function skipWordsOf(text: string): RegExp | null {
  const words = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
  if (words.length === 0) return null;
  const escaped = words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${escaped.join("|")})(?![\\p{L}\\p{N}])`, "iu");
}

type Line = { type?: unknown; uuid?: unknown; timestamp?: unknown; sessionId?: unknown; isMeta?: unknown; entrypoint?: unknown; message?: { content?: unknown } };

/** What Keani typed, or null when the line is anything else: a tool result, system text, a hand-back, a crew run. */
export function typedByKeani(line: Line): string | null {
  if (line.type !== "user" || line.isMeta === true || typeof line.entrypoint !== "string" || !KEANI_ENTRYPOINTS.has(line.entrypoint)) return null;
  const content = line.message?.content;
  if (typeof content !== "string") return null;
  const said = content.trim();
  if (said === "" || said.startsWith("<") || said.includes("[Subagent")) return null;
  return said;
}

/** The last words the assistant wrote on a line, or null when it wrote none there (only tool calls or thinking). */
export function assistantWordsOf(line: Line): string | null {
  if (line.type !== "assistant" || !Array.isArray(line.message?.content)) return null;
  const texts = (line.message.content as { type?: unknown; text?: unknown }[]).filter((block) => block?.type === "text" && typeof block.text === "string" && block.text.trim() !== "");
  return texts.length === 0 ? null : (texts[texts.length - 1].text as string).trim();
}

/** Reads one chat a line at a time, so a chat of any size streams through. `read` says false once a skip word drops the chat. */
export function chatNoteReader(project: string, skipWords: RegExp | null) {
  const notes: ChatNote[] = [];
  let before = "";
  let dropped = false;
  function read(raw: string): boolean {
    if (dropped) return false;
    // Pictures ride along as base64, whose random letters would hit short skip words like "cam" or "NT".
    if (skipWords !== null && skipWords.test(raw.replace(/[A-Za-z0-9+\/=]{120,}/g, ""))) {
      dropped = true;
      return false;
    }
    if (raw.length > LONGEST_LINE) return true;
    let line: Line;
    try {
      line = JSON.parse(raw) as Line;
    } catch {
      return true;
    }
    const words = assistantWordsOf(line);
    if (words !== null) {
      before = words;
      return true;
    }
    const said = typedByKeani(line);
    if (said === null || typeof line.uuid !== "string") return true;
    if (!isGoAhead(said)) {
      notes.push({ id: line.uuid, at: typeof line.timestamp === "string" ? line.timestamp : "", project, session: typeof line.sessionId === "string" ? line.sessionId : "", said, before: before.slice(0, BEFORE_LETTERS_AT_MOST) });
    }
    before = "";
    return true;
  }
  return { read, notes: (): ChatNote[] => (dropped ? [] : notes) };
}

/** Keani's notes in one chat, in order; none when any line holds a skip word. */
export function notesOfLines(lines: Iterable<string>, project: string, skipWords: RegExp | null): ChatNote[] {
  const reader = chatNoteReader(project, skipWords);
  for (const line of lines) if (!reader.read(line)) break;
  return reader.notes();
}

async function notesOfFile(file: string, project: string, skipWords: RegExp | null): Promise<ChatNote[]> {
  const reader = chatNoteReader(project, skipWords);
  const lines = createInterface({ input: createReadStream(file, { encoding: "utf8" }), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!reader.read(line)) {
      lines.close();
      break;
    }
  }
  return reader.notes();
}

export function keptIdsOf(notesFile: string): Set<string> {
  if (!existsSync(notesFile)) return new Set();
  const ids = new Set<string>();
  for (const line of readFileSync(notesFile, "utf8").split("\n")) {
    try {
      const id = (JSON.parse(line) as { id?: unknown }).id;
      if (typeof id === "string") ids.add(id);
    } catch {
      // A torn last line is written again on the next run.
    }
  }
  return ids;
}

/** Reads every saved chat and appends the notes not kept yet. Returns how many it added and how many there are now. */
export async function gatherChatNotes(claudeHome: string, dataFolder: string): Promise<{ added: number; total: number }> {
  const projects = join(claudeHome, "projects");
  const notesFile = notesFileOf(dataFolder);
  const kept = keptIdsOf(notesFile);
  const skipWordsFile = join(trainingFolderOf(dataFolder), "skip-words.txt");
  const skipWords = existsSync(skipWordsFile) ? skipWordsOf(readFileSync(skipWordsFile, "utf8")) : null;
  mkdirSync(dirname(notesFile), { recursive: true });
  let added = 0;
  const folders = existsSync(projects) ? readdirSync(projects, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !isSkippedFolder(entry.name)) : [];
  for (const folder of folders) {
    const files = readdirSync(join(projects, folder.name)).filter((name) => name.endsWith(".jsonl"));
    for (const file of files) {
      // A resumed chat carries the old one's lines again, under the same ids.
      const fresh: ChatNote[] = [];
      for (const note of await notesOfFile(join(projects, folder.name, file), folder.name, skipWords)) {
        if (kept.has(note.id)) continue;
        kept.add(note.id);
        fresh.push(note);
      }
      if (fresh.length === 0) continue;
      appendFileSync(notesFile, fresh.map((note) => `${JSON.stringify(note)}\n`).join(""));
      added += fresh.length;
    }
  }
  return { added, total: kept.size };
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dataFolder = hubDataFolderOf(chatsFolderOf(hubDatabasePath()));
  const { added, total } = await gatherChatNotes(claudeHomeFrom(), dataFolder);
  console.log(`Chat notes: ${added} new, ${total} kept in ${notesFileOf(dataFolder)}`);
}
