import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { READER } from "./note-meaning-place.mjs";

// Step 177: what each notebook note means, kept beside the word index, so a
// search finds a note that says the same thing in other words. The model runs
// on this Mac; without it the notebook searches by words alone.

export const MODEL_NAME = "embeddinggemma-300m";
const MEANING_FILE = "meaning.sqlite";
/** Bump when the table or the text given to the model changes. */
const MEANING_SHAPE = 1;
const READING_MS_AT_MOST = 10_000;
/** How long a chat waits for its search to be read ahead before it goes on with words alone. */
const READING_AHEAD_MS_AT_MOST = 4000;
const READ_AHEAD_KEPT_AT_MOST = 50;
/** A run waits for this many new notes at most (about half a second); the rest are read on the next searches. */
export const NOTES_READ_AT_ONCE = 12;
/** Few, so a chat is ready soon; a bigger pile is read by the crew's own runs. */
const NOTES_READ_AHEAD = 3;
const ASKED_LETTERS_AT_MOST = 1500;
const ASKED_KEPT_AT_MOST = 500;
const WAIT_FOR_ANOTHER_WRITER_MS = 5000;

/** Turns texts into meanings, one each, all the same length; null when it can't. */
export type MeaningReader = {
  name: string;
  read: (texts: readonly string[]) => Float32Array[] | null;
  /** The same without holding up the program that asks. */
  readAhead: (texts: readonly string[]) => Promise<Float32Array[] | null>;
};

export type NoteToRead = { file: string; topic: string; text: string };

export const modelFolderOf = (dataFolder: string): string => join(dataFolder, "models", MODEL_NAME);

function meaningOfBase64(text: string): Float32Array {
  const bytes = Buffer.from(text, "base64");
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

function meaningsOf(printed: string, count: number): Float32Array[] | null {
  try {
    const meanings = (JSON.parse(printed) as string[]).map(meaningOfBase64);
    return meanings.length === count ? meanings : null;
  } catch {
    return null;
  }
}

/** The local model, or null when it isn't on this Mac. */
export function localReaderOf(dataFolder: string): MeaningReader | null {
  const folder = modelFolderOf(dataFolder);
  if (!existsSync(join(folder, "onnx", "model_q4.onnx_data"))) return null;
  return {
    name: MODEL_NAME,
    read(texts) {
      const done = spawnSync(process.execPath, [READER, folder], { input: JSON.stringify(texts), encoding: "utf8", timeout: READING_MS_AT_MOST, maxBuffer: 64 * 1024 * 1024, env: {} });
      return done.status === 0 ? meaningsOf(done.stdout, texts.length) : null;
    },
    readAhead: (texts) => new Promise((resolve) => {
      const reading = spawn(process.execPath, [READER, folder], { stdio: ["pipe", "pipe", "ignore"], timeout: READING_AHEAD_MS_AT_MOST, env: {} });
      const parts: Buffer[] = [];
      reading.stdout.on("data", (part: Buffer) => parts.push(part));
      reading.on("error", () => resolve(null));
      reading.on("close", (code) => resolve(code === 0 ? meaningsOf(Buffer.concat(parts).toString("utf8"), texts.length) : null));
      // A reader that stopped early closes its end; "close" above already says so.
      reading.stdin.on("error", () => {});
      reading.stdin.end(JSON.stringify(texts));
    }),
  };
}

const printOf = (text: string): string => createHash("sha1").update(text).digest("hex");

// EmbeddingGemma was trained with these openings; without them matches get worse.
const noteTextOf = (note: NoteToRead): string => `title: ${note.topic || "none"} | text: ${note.text}`;
const askedTextOf = (words: string): string => `task: search result | query: ${words.replace(/\s+/g, " ").trim().slice(0, ASKED_LETTERS_AT_MOST)}`;

function openMeanings(folder: string, reader: string): DatabaseSync {
  const database = new DatabaseSync(join(folder, MEANING_FILE));
  database.exec(`PRAGMA busy_timeout = ${WAIT_FOR_ANOTHER_WRITER_MS}`);
  database.exec("PRAGMA journal_mode = WAL");
  database.exec("CREATE TABLE IF NOT EXISTS made_by (shape INTEGER NOT NULL, reader TEXT NOT NULL)");
  const madeBy = database.prepare("SELECT shape, reader FROM made_by").get() as { shape: number; reader: string } | undefined;
  // Meanings from two models can't be compared, so a new one starts over from the files.
  if (madeBy?.shape !== MEANING_SHAPE || madeBy.reader !== reader) {
    database.exec("BEGIN IMMEDIATE; DROP TABLE IF EXISTS notes; DROP TABLE IF EXISTS asked; DELETE FROM made_by");
    database.prepare("INSERT INTO made_by (shape, reader) VALUES (?, ?)").run(MEANING_SHAPE, reader);
    database.exec("COMMIT");
  }
  database.exec(`
    CREATE TABLE IF NOT EXISTS notes (file TEXT PRIMARY KEY, print TEXT NOT NULL, meaning BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS asked (print TEXT PRIMARY KEY, meaning BLOB NOT NULL);
  `);
  return database;
}

const blobOf = (meaning: Float32Array): Uint8Array => new Uint8Array(meaning.buffer, meaning.byteOffset, meaning.byteLength);
const meaningOfBlob = (blob: Uint8Array): Float32Array => new Float32Array(blob.slice().buffer);

/** How alike two meanings are: 1 is the same, near 0 is unrelated. */
function closenessOf(one: Float32Array, other: Float32Array): number {
  let both = 0;
  let ones = 0;
  let others = 0;
  for (let at = 0; at < one.length; at += 1) {
    both += one[at] * other[at];
    ones += one[at] * one[at];
    others += other[at] * other[at];
  }
  return ones === 0 || others === 0 ? 0 : both / Math.sqrt(ones * others);
}

/** How many note files in the notebook have no meaning kept yet. */
export function notesLeftToRead(notebookFolder: string): number {
  const file = join(notebookFolder, MEANING_FILE);
  const names = existsSync(notebookFolder) ? readdirSync(notebookFolder).filter((name) => name.endsWith(".md")) : [];
  if (!existsSync(file)) return names.length;
  const database = new DatabaseSync(file, { readOnly: true });
  try {
    const read = new Set((database.prepare("SELECT file FROM notes").all() as { file: string }[]).map((row) => row.file));
    return names.filter((name) => !read.has(name)).length;
  } finally {
    database.close();
  }
}

export type MeaningSearch = {
  folder: string;
  /** Every note in the notebook, newest first. */
  notes: readonly NoteToRead[];
  words: string;
  /** Keep what this search means, so a job that asks the same thing daily is instant. Off for private words. */
  remember: boolean;
  reader: MeaningReader;
};

type NoteText = { file: string; text: string; print: string };
type KeptNote = { file: string; print: string; meaning: Uint8Array };
type Unread = { texts: NoteText[]; kept: Map<string, KeptNote>; gone: string[]; unread: NoteText[]; asked: Float32Array | null; askedText: string; askedPrint: string };

/** What searches mean, read ahead by the phone hub. Only in memory, so a private message leaves nothing on disk. */
const readAhead = new Map<string, Float32Array>();
let neverWaits = false;

/**
 * For the phone hub, which answers everyone from one program: from now on a
 * search here uses only what was read ahead, and words alone otherwise.
 */
export function neverWaitForMeaning(on = true): void {
  neverWaits = on;
}

function unreadOf(database: DatabaseSync, notes: readonly NoteToRead[], words: string, atMost: number): Unread {
  const kept = new Map((database.prepare("SELECT file, print, meaning FROM notes").all() as KeptNote[]).map((row) => [row.file, row]));
  const texts = notes.map((note) => ({ file: note.file, text: noteTextOf(note) })).map((note) => ({ ...note, print: printOf(note.text) }));
  const onDisk = new Set(texts.map((note) => note.file));
  const askedText = askedTextOf(words);
  const askedPrint = printOf(askedText);
  const askedBefore = database.prepare("SELECT meaning FROM asked WHERE print = ?").get(askedPrint) as { meaning: Uint8Array } | undefined;
  return {
    texts,
    kept,
    gone: [...kept.keys()].filter((file) => !onDisk.has(file)),
    unread: texts.filter((note) => kept.get(note.file)?.print !== note.print).slice(0, atMost),
    asked: readAhead.get(askedPrint) ?? (askedBefore === undefined ? null : meaningOfBlob(askedBefore.meaning)),
    askedText,
    askedPrint,
  };
}

const textsToRead = ({ unread, asked, askedText }: Unread): string[] => [...unread.map((note) => note.text), ...(asked === null ? [askedText] : [])];

function keepNotes(database: DatabaseSync, { gone, unread }: Unread, read: readonly Float32Array[]): void {
  if (gone.length === 0 && unread.length === 0) return;
  database.exec("BEGIN IMMEDIATE");
  try {
    const drop = database.prepare("DELETE FROM notes WHERE file = ?");
    for (const file of gone) drop.run(file);
    const keep = database.prepare("INSERT OR REPLACE INTO notes (file, print, meaning) VALUES (?, ?, ?)");
    unread.forEach((note, at) => keep.run(note.file, note.print, blobOf(read[at])));
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

/** Reads what the next search for these words needs, without holding anything up. A search that can't be read ahead goes by words. */
export async function readMeaningAhead({ folder, notes, words, reader }: Omit<MeaningSearch, "remember">): Promise<void> {
  const database = openMeanings(folder, reader.name);
  try {
    const needed = unreadOf(database, notes, words, NOTES_READ_AHEAD);
    const texts = textsToRead(needed);
    const read = texts.length === 0 ? [] : await reader.readAhead(texts);
    if (read === null) return;
    keepNotes(database, needed, read);
    if (needed.asked === null) readAhead.set(needed.askedPrint, read[needed.unread.length]);
    for (const print of [...readAhead.keys()].slice(0, -READ_AHEAD_KEPT_AT_MOST)) readAhead.delete(print);
  } finally {
    database.close();
  }
}

/**
 * How close each note is to the words, by file. New and changed notes are read
 * first and gone ones dropped; a note not read yet is left out. Null when the
 * model couldn't read the words.
 */
export function closenessByMeaning({ folder, notes, words, remember, reader }: MeaningSearch): Map<string, number> | null {
  const database = openMeanings(folder, reader.name);
  try {
    const needed = unreadOf(database, notes, words, neverWaits ? 0 : NOTES_READ_AT_ONCE);
    if (neverWaits && needed.asked === null) return null;
    const texts = textsToRead(needed);
    const read = texts.length === 0 ? [] : reader.read(texts);
    if (read === null) return null;
    keepNotes(database, needed, read);
    const asked = needed.asked ?? read[needed.unread.length];
    if (remember) {
      database.prepare("INSERT OR IGNORE INTO asked (print, meaning) VALUES (?, ?)").run(needed.askedPrint, blobOf(asked));
      database.prepare("DELETE FROM asked WHERE rowid NOT IN (SELECT rowid FROM asked ORDER BY rowid DESC LIMIT ?)").run(ASKED_KEPT_AT_MOST);
    }
    const readNow = new Map(needed.unread.map((note, at) => [note.file, read[at]]));
    return new Map(needed.texts.flatMap((note) => {
      const before = needed.kept.get(note.file);
      const meaning = readNow.get(note.file) ?? (before?.print === note.print ? meaningOfBlob(before.meaning) : undefined);
      return meaning === undefined ? [] : [[note.file, closenessOf(meaning, asked)] as const];
    }));
  } finally {
    database.close();
  }
}
