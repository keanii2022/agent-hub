import { randomUUID } from "node:crypto";
import { appendFileSync, closeSync, fchmodSync, fstatSync, mkdirSync, openSync, readFileSync, readSync } from "node:fs";
import { join } from "node:path";
import type { HouseCommands } from "../../config/houses";
import { readPrintedAnswer } from "../../lib/decisions/command-door";
import { NOTE_MAX_LENGTH, NOT_UNDERSTOOD_WORDS, noDoorWords, notRecordedWords, type ProjectSaid } from "../../lib/decisions/words";
import type { PostState, ProjectPost } from "../../lib/feed/posts";
import { PROJECT_COMMAND_TIMEOUT_MS, runProjectCommand, type ProjectCommandRunner } from "../../lib/feed/translators/project-commands";

// Keani's answers to a project's social posts (step 186): OK it, send it back
// with a note, or pull it. Each answer is written to the hub's own record
// before the project hears it (H4, H5), and the project has the last word (H2).

export const POST_CHOICES = ["ok", "change", "pull"] as const;
export type PostChoice = (typeof POST_CHOICES)[number];

/** What the project said, or why it never heard: the hub stopped it ("not_sent"), or the project can't be reached. */
export type PostAnswerOutcome = ProjectSaid | "not_sent" | "unreachable";
export type PostAnswerReply = { outcome: PostAnswerOutcome; words: string };

export type PostAnswer = {
  choice: PostChoice;
  note: string | null;
  at: string;
  /** null: on record, but nothing from the project is, because it's still being sent or the hub stopped halfway. */
  said: ProjectSaid | null;
  words: string | null;
};

export type PostsNow = (fresh: boolean) => Promise<{ posts: (ProjectPost & { project: string })[]; unreachable: string[] }>;

export type PostAnswersSetup = {
  folder: string;
  postsNow: PostsNow;
  commandsOf: (project: string) => HouseCommands | null;
  run?: ProjectCommandRunner;
  now?: () => Date;
};

export type PostAnswers = {
  answer(body: unknown): Promise<[status: number, reply: PostAnswerReply]>;
  /** Oldest first. Throws when the record is there but can't be read. */
  answersFor(project: string, id: string, version: string): PostAnswer[];
};

type Pick = { project: string; id: string; version: string; choice: PostChoice; note: string | null };
type AnsweredLine = Pick & { kind: "answered"; answer: string; at: string };
type SaidLine = { kind: "said"; answer: string; at: string; said: ProjectSaid; words: string };
type RecordLine = AnsweredLine | SaidLine;
type StatusAndReply = [status: number, reply: PostAnswerReply];

export function postAnswersFileOf(folder: string): string {
  return join(folder, "post-answers.jsonl");
}

const BODY_PARTS = ["project", "id", "version", "choice", "note"];

const STATES_THAT_ALLOW: Record<PostChoice, readonly PostState[]> = {
  ok: ["waiting"],
  change: ["waiting"],
  pull: ["waiting", "scheduled"],
};

const NOT_ALLOWED_WORDS: Record<PostState, string> = {
  waiting: "This post is waiting for your OK, so nothing was sent.",
  changing: "This post is already being changed, so nothing was sent.",
  scheduled: "This post already has your OK, so nothing was sent. You can still pull it.",
  out: "This post already went out, so nothing was sent.",
  pulled: "This post was already pulled, so nothing was sent.",
  failed: "This post didn't go out, so there's nothing to answer. Nothing was sent.",
};

// A command that ran out of time may still have done it, so these never say it didn't land.
const NO_ANSWER_WORDS: Record<PostChoice, string> = {
  ok: "No answer came back, so I can't tell if it's scheduled. Try again.",
  change: "No answer came back. Your note is saved here. Try again.",
  pull: "No answer came back, so I can't tell if it was pulled. Check Buffer's app.",
};

const UNREACHABLE_WORDS: Record<PostChoice, string> = {
  ok: "Couldn't get through, so your OK wasn't sent. Try again.",
  change: "Couldn't get through, so your note wasn't sent. Try again.",
  pull: "Couldn't get through, so nothing was pulled. If it's scheduled, pull it in Buffer's app.",
};

const VERSION_CHANGED_WORDS = "This post changed since you opened it. Have a look again.";
const POST_GONE_WORDS = "This post isn't there any more, so nothing was sent.";
const NOTE_NEEDED_WORDS = "Say what to change first. Nothing was sent.";
const NOTE_TOO_LONG_WORDS = `That note is too long. Keep it under ${NOTE_MAX_LENGTH} characters. Nothing was sent.`;
const ANOTHER_NOTE_WORDS = "You already sent a note on this version, so this one wasn't sent.";

const refuse = (status: number, words: string): StatusAndReply => [status, { outcome: "not_sent", words }];
const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

function readPick(body: unknown): Pick | string {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return NOT_UNDERSTOOD_WORDS;
  if (Object.keys(body).some((part) => !BODY_PARTS.includes(part))) return NOT_UNDERSTOOD_WORDS;
  const { project, id, version, note, ...rest } = body as Record<string, unknown>;
  const choice = POST_CHOICES.find((known) => known === rest.choice);
  if (!isText(project) || !isText(id) || !isText(version) || choice === undefined) return NOT_UNDERSTOOD_WORDS;
  if (note !== undefined && note !== null && typeof note !== "string") return NOT_UNDERSTOOD_WORDS;
  const written = note?.trim() ?? "";
  if (written.length > NOTE_MAX_LENGTH) return NOTE_TOO_LONG_WORDS;
  if (choice === "change" && written === "") return NOTE_NEEDED_WORDS;
  return { project, id, version, choice, note: written === "" ? null : written };
}

function readRecord(file: string): RecordLine[] {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (problem) {
    if ((problem as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw problem;
  }
  return text.split("\n").flatMap((line) => {
    try {
      const entry = JSON.parse(line) as RecordLine | null;
      return entry?.kind === "answered" || entry?.kind === "said" ? [entry] : [];
    } catch {
      return [];
    }
  });
}

function appendToRecord(folder: string, line: RecordLine): void {
  mkdirSync(folder, { recursive: true });
  const handle = openSync(postAnswersFileOf(folder), "a+", 0o600);
  try {
    fchmodSync(handle, 0o600);
    const { size } = fstatSync(handle);
    const lastByte = Buffer.alloc(1);
    if (size > 0) readSync(handle, lastByte, 0, 1, size - 1);
    // A line cut off by a crash has no line break: without one the new line would be glued to it and lost too.
    const lineBreak = size > 0 && lastByte.toString() !== "\n" ? "\n" : "";
    appendFileSync(handle, `${lineBreak}${JSON.stringify(line)}\n`);
  } finally {
    closeSync(handle);
  }
}

export function postAnswers({ folder, postsNow, commandsOf, run = runProjectCommand, now = () => new Date() }: PostAnswersSetup): PostAnswers {
  /** What a project said that couldn't be written down: still counts while the hub is up, so an accepted answer isn't sent twice. */
  const unwritten: SaidLine[] = [];
  const underway = new Map<string, { pick: string; reply: Promise<StatusAndReply> }>();

  function answersFor(project: string, id: string, version: string): PostAnswer[] {
    const lines = [...readRecord(postAnswersFileOf(folder)), ...unwritten];
    const saidTo = new Map(lines.flatMap((line) => (line.kind === "said" ? [[line.answer, line] as const] : [])));
    return lines.flatMap((line) => {
      if (line.kind !== "answered" || line.project !== project || line.id !== id || line.version !== version) return [];
      const said = saidTo.get(line.answer);
      return [{ choice: line.choice, note: line.note, at: line.at, said: said?.said ?? null, words: said?.words ?? null }];
    });
  }

  async function lookUp(pick: Pick): Promise<ProjectPost | "unreachable" | "gone"> {
    try {
      const { posts, unreachable } = await postsNow(true);
      if (unreachable.includes(pick.project)) return "unreachable";
      return posts.find((post) => post.project === pick.project && post.id === pick.id) ?? "gone";
    } catch {
      return "unreachable";
    }
  }

  async function askProject(pick: Pick, commandFolder: string, args: readonly string[]): Promise<{ outcome: ProjectSaid; words: string }> {
    const { id, version, choice, note } = pick;
    // No answer doesn't mean it didn't land. A retry carries the same version,
    // so BoxCutter must treat a repeat of the same version as already done.
    const input = `${JSON.stringify({ id, version, choice, note })}\n`;
    const ran = await run({ folder: commandFolder, args, timeoutMs: PROJECT_COMMAND_TIMEOUT_MS, input }).catch(() => "failed" as const);
    const printed = ran === "failed" ? null : readPrintedAnswer(ran.stdout);
    if (printed === null) return { outcome: "no_answer", words: NO_ANSWER_WORDS[choice] };
    return { outcome: printed.accepted ? "accepted" : "refused", words: printed.reason };
  }

  async function carry(pick: Pick): Promise<StatusAndReply> {
    const commands = commandsOf(pick.project);
    if (commands?.posts === undefined) return refuse(409, noDoorWords(pick.project));

    const post = await lookUp(pick);
    if (post === "unreachable") return [503, { outcome: "unreachable", words: UNREACHABLE_WORDS[pick.choice] }];
    if (post === "gone") return refuse(409, POST_GONE_WORDS);
    if (post.version !== pick.version) return refuse(409, VERSION_CHANGED_WORDS);

    let accepted: PostAnswer | undefined;
    try {
      accepted = answersFor(pick.project, pick.id, pick.version).find((earlier) => earlier.choice === pick.choice && earlier.said === "accepted");
    } catch {
      return refuse(500, notRecordedWords(pick.project));
    }
    if (accepted !== undefined) {
      if (pick.choice === "change" && accepted.note !== pick.note) return refuse(409, ANOTHER_NOTE_WORDS);
      return [200, { outcome: "accepted", words: accepted.words ?? "" }];
    }
    if (!STATES_THAT_ALLOW[pick.choice].includes(post.state)) return refuse(409, NOT_ALLOWED_WORDS[post.state]);

    const answer = randomUUID();
    try {
      appendToRecord(folder, { kind: "answered", answer, at: now().toISOString(), ...pick });
    } catch {
      return refuse(500, notRecordedWords(pick.project));
    }

    const reply = await askProject(pick, commands.folder, commands.posts.answer);
    const said: SaidLine = { kind: "said", answer, at: now().toISOString(), said: reply.outcome, words: reply.words };
    try {
      appendToRecord(folder, said);
    } catch {
      unwritten.push(said);
    }
    return [200, reply];
  }

  async function answer(body: unknown): Promise<StatusAndReply> {
    const pick = readPick(body);
    if (typeof pick === "string") return refuse(400, pick);

    const post = JSON.stringify([pick.project, pick.id]);
    const samePick = JSON.stringify([pick.version, pick.choice, pick.note]);
    const before = underway.get(post);
    if (before?.pick === samePick) return before.reply;
    // A different answer waits its turn: handing a pull the OK's reply would say it was pulled when it wasn't.
    const reply = before === undefined ? carry(pick) : before.reply.then(() => carry(pick), () => carry(pick));
    const mine = { pick: samePick, reply };
    underway.set(post, mine);
    try {
      return await reply;
    } finally {
      if (underway.get(post) === mine) underway.delete(post);
    }
  }

  return { answer, answersFor };
}
