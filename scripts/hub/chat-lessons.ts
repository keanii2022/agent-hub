// Every chat becomes training (step 171), part two: sort the notes hub:chat-notes kept, a batch at a time,
// through headless haiku. Each note becomes nothing, a lesson on one crew member's shelf, a rule for the
// orchestrators (Keani and main Claude, who are not crew), or a lesson plus a replay test the classroom runs.
// A reply that doesn't parse leaves its notes for the next run; every sorted note is kept in sorted.jsonl.

import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { hubDatabasePath } from "../../lib/hub/running";
import { hubDataFolderOf } from "../../lib/hub/hub-log";
import { chatTestsFolderOf, type ClassTest } from "./classroom";
import { addCrewNote } from "./crew-notebook";
import { notesFileOf, trainingFolderOf, type ChatNote } from "./chat-notes";
import { crewOf, type CrewAgent } from "./crew";
import { chatsFolderOf, claudeHomeFrom } from "./talk-to-house";

export type Verdict =
  | { id: string; kind: "skip" }
  | { id: string; kind: "lesson"; agent: string; rule: string }
  | { id: string; kind: "orchestrator"; rule: string }
  | { id: string; kind: "test"; agent: string; rule: string; ask: string; question: string; output: ClassTest["output"] };

const BATCH_SIZE = 40;
const RULE_LETTERS_AT_MOST = 300;
const ASK_LETTERS_AT_MOST = 600;
const SORT_TIMEOUT_MS = 5 * 60 * 1000;
export const CHAT_LESSONS_HEADING = "## From Keani's chats";

function sortedFileOf(dataFolder: string): string {
  return join(trainingFolderOf(dataFolder), "sorted.jsonl");
}

function linesOfJson<T>(file: string): T[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .flatMap((line) => {
      try {
        return line.trim() === "" ? [] : [JSON.parse(line) as T];
      } catch {
        return [];
      }
    });
}

export function sortPromptOf(crew: readonly CrewAgent[], notes: readonly ChatNote[]): string {
  const roster = crew.map((agent) => `- ${agent.name}: ${agent.description.slice(0, 200)}`).join("\n");
  const shown = notes.map((note) => JSON.stringify({ id: note.id, before: note.before, keani: note.said })).join("\n");
  return [
    "You sort notes from Keani's chats with Claude into training for an AI crew. Each note is what Keani typed (keani) and the last thing the assistant said before it (before).",
    "",
    "The crew, by name:",
    roster,
    "",
    "Sort every note into exactly one kind:",
    '- "skip": nothing to learn (small talk, a plain go-ahead, a one-off fact, a question with no lesson in it).',
    '- "lesson": Keani corrected, redirected or taught something one crew member should do differently next time. Give "agent" (one name from the list, the one whose job it was) and "rule": one short plain line saying what to do, e.g. "Sora checks the whole screen on the simulator before anything reaches Keani."',
    '- "orchestrator": the mixup was in how the work was planned, routed or handed out (Keani and main Claude run the crew; they are not crew). Give "rule": one short line for the orchestration rules.',
    '- "test": a lesson worth replaying blind. Give "agent", "rule", "ask" (Keani\'s words to replay, cleaned of private details), "question" (what Keani would ask of the answer, e.g. "Did it get what I meant, not what I literally said?") and "output": "image" for a picture or 3D object, else "text".',
    "",
    'Always "skip" anything about a day job, an employer, coworkers or work data, and anything private (keys, money, health, people\'s names). Never copy those into a rule or ask.',
    "",
    'Reply with JSON only, no other words: {"notes":[{"id":"…","kind":"skip"}, …]}, one entry per note, using each note\'s id as given.',
    "",
    "Notes, one per line:",
    shown,
  ].join("\n");
}

function textOf(value: unknown, most: number): string | null {
  return typeof value === "string" && value.trim() !== "" && value.trim().length <= most ? value.trim() : null;
}

/** One entry of the reply, or null when any field is off; an agent must be on the crew. */
function verdictOf(entry: unknown, ids: ReadonlySet<string>, agents: ReadonlySet<string>): Verdict | null {
  const each = entry as Record<string, unknown> | null;
  if (typeof each?.id !== "string" || !ids.has(each.id)) return null;
  const id = each.id;
  if (each.kind === "skip") return { id, kind: "skip" };
  const rule = textOf(each.rule, RULE_LETTERS_AT_MOST);
  if (rule === null) return null;
  if (each.kind === "orchestrator") return { id, kind: "orchestrator", rule };
  if (typeof each.agent !== "string" || !agents.has(each.agent)) return null;
  const agent = each.agent;
  if (each.kind === "lesson") return { id, kind: "lesson", agent, rule };
  if (each.kind !== "test") return null;
  const ask = textOf(each.ask, ASK_LETTERS_AT_MOST);
  const question = textOf(each.question, RULE_LETTERS_AT_MOST);
  if (ask === null || question === null || (each.output !== "text" && each.output !== "image")) return null;
  return { id, kind: "test", agent, rule, ask, question, output: each.output };
}

/**
 * The verdicts in `claude -p --output-format json`'s reply, or null when the reply isn't one. Entries that don't
 * check out are left out, so their notes stay unsorted; a note sorted twice keeps its first verdict.
 */
export function verdictsOf(stdout: string, ids: ReadonlySet<string>, agents: ReadonlySet<string>): Verdict[] | null {
  let words: unknown;
  try {
    const envelope = JSON.parse(stdout) as { is_error?: unknown; result?: unknown };
    if (envelope.is_error === true) return null;
    words = envelope.result;
  } catch {
    return null;
  }
  if (typeof words !== "string") return null;
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.exec(words.trim());
  let reply: unknown;
  try {
    reply = JSON.parse(fenced === null ? words.trim() : fenced[1]);
  } catch {
    return null;
  }
  const entries = (reply as { notes?: unknown } | null)?.notes;
  if (!Array.isArray(entries)) return null;
  const verdicts: Verdict[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const verdict = verdictOf(entry, ids, agents);
    if (verdict === null || seen.has(verdict.id)) continue;
    seen.add(verdict.id);
    verdicts.push(verdict);
  }
  return verdicts;
}

/** The shelf with `line` added under its chats heading, which is made at the end when missing. */
export function withChatLesson(shelf: string, line: string): string {
  const lines = shelf === "" ? [] : shelf.replace(/\n+$/, "").split("\n");
  const heading = lines.indexOf(CHAT_LESSONS_HEADING);
  if (heading === -1) return [...lines, ...(lines.length === 0 ? [] : [""]), CHAT_LESSONS_HEADING, line, ""].join("\n");
  let end = lines.findIndex((each, at) => at > heading && /^#{1,2} /.test(each));
  if (end === -1) end = lines.length;
  while (end > heading + 1 && lines[end - 1].trim() === "") end -= 1;
  return [...lines.slice(0, end), line, ...lines.slice(end)].join("\n").concat("\n");
}

export function chatTestIdOf(noteId: string): string {
  return `chat-${noteId.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 58)}`;
}

/** Files one verdict where it belongs. */
export function fileVerdict(dataFolder: string, chatsFolder: string, verdict: Verdict, note: ChatNote): void {
  const day = note.at.slice(0, 10);
  const tag = day === "" ? "(from Keani's chat)" : `(from Keani's chat, ${day})`;
  if (verdict.kind === "skip") return;
  if (verdict.kind === "orchestrator") {
    const file = join(trainingFolderOf(dataFolder), "orchestration.md");
    mkdirSync(trainingFolderOf(dataFolder), { recursive: true });
    if (!existsSync(file)) writeFileSync(file, "# Orchestration rules from Keani's chats\n\nFor Keani and main Claude, who run the crew. Not a crew slot.\n\n");
    appendFileSync(file, `- ${verdict.rule} ${tag}\n`);
    return;
  }
  const shelf = join(dataFolder, "crew-school", verdict.agent);
  mkdirSync(shelf, { recursive: true });
  const candidates = join(shelf, "candidates.md");
  writeFileSync(candidates, withChatLesson(existsSync(candidates) ? readFileSync(candidates, "utf8") : "", `- ${verdict.rule} ${tag}`));
  addCrewNote(dataFolder, { by: verdict.agent, at: note.at, topic: "from Keani's chat", from: "Keani's chat", text: verdict.rule });
  if (verdict.kind === "lesson") return;
  const folder = join(chatTestsFolderOf(chatsFolder), verdict.agent);
  mkdirSync(folder, { recursive: true });
  const test: ClassTest = { id: chatTestIdOf(note.id), agent: verdict.agent, ask: verdict.ask, question: verdict.question, output: verdict.output, from: `Keani's chat ${day}, note ${note.id}`, at: note.at };
  writeFileSync(join(folder, `${test.id}.json`), `${JSON.stringify(test, null, 2)}\n`);
}

function askHaiku(prompt: string): string | null {
  // No tools and no saved session: the sort only reads the notes it's given, and leaves no chat behind to be read back in.
  const run = spawnSync("claude", ["-p", "--model", "haiku", "--output-format", "json", "--tools", "", "--no-session-persistence"], { input: prompt, encoding: "utf8", timeout: SORT_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 });
  return run.status === 0 ? run.stdout : null;
}

/** Sorts up to `limit` unsorted notes. `ask` is the model call, swapped out in tests. */
export function sortChatNotes(dataFolder: string, chatsFolder: string, crew: readonly CrewAgent[], limit: number, ask: (prompt: string) => string | null = askHaiku): { sorted: number; left: number } {
  const sortedFile = sortedFileOf(dataFolder);
  const done = new Set(linesOfJson<{ id?: unknown }>(sortedFile).flatMap((each) => (typeof each.id === "string" ? [each.id] : [])));
  const waiting = linesOfJson<ChatNote>(notesFileOf(dataFolder)).filter((note) => typeof note.id === "string" && !done.has(note.id));
  const agents = new Set(crew.map((agent) => agent.name));
  const picked = waiting.slice(0, limit);
  let sorted = 0;
  for (let start = 0; start < picked.length; start += BATCH_SIZE) {
    const batch = picked.slice(start, start + BATCH_SIZE);
    const byId = new Map(batch.map((note) => [note.id, note]));
    const reply = ask(sortPromptOf(crew, batch));
    const verdicts = reply === null ? null : verdictsOf(reply, new Set(byId.keys()), agents);
    if (verdicts === null) {
      console.error(`Chat lessons: a batch of ${batch.length} didn't sort; it waits for the next run.`);
      continue;
    }
    for (const verdict of verdicts) {
      const note = byId.get(verdict.id) as ChatNote;
      fileVerdict(dataFolder, chatsFolder, verdict, note);
      appendFileSync(sortedFile, `${JSON.stringify({ id: verdict.id, kind: verdict.kind, ...("agent" in verdict && { agent: verdict.agent }) })}\n`);
      sorted += 1;
    }
  }
  return { sorted, left: waiting.length - sorted };
}

export function limitOf(args: readonly string[]): number {
  const at = args.indexOf("--limit");
  const limit = at === -1 ? BATCH_SIZE : Number(args[at + 1]);
  return Number.isInteger(limit) && limit > 0 ? limit : BATCH_SIZE;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const chatsFolder = chatsFolderOf(hubDatabasePath());
  const dataFolder = hubDataFolderOf(chatsFolder);
  const crew = crewOf(claudeHomeFrom());
  if (crew.length === 0) {
    console.error("Chat lessons: no crew found in the agents folder.");
    process.exit(1);
  }
  const { sorted, left } = sortChatNotes(dataFolder, chatsFolder, crew, limitOf(process.argv.slice(2)));
  console.log(`Chat lessons: ${sorted} sorted, ${left} waiting.`);
}
