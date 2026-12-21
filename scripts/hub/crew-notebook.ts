import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

// Step 176: one notebook the whole crew shares. Each lesson is a short markdown
// file, the real copy; the SQLite index beside it only finds them, and catches
// up with the files on every read, so an edit or delete by hand always wins.

export const NOTEBOOK_FOLDER = "crew-shared";
const INDEX_FILE = "index.sqlite";
/** Bump when the tables change; "porter" lets "screens" find "screen". */
const INDEX_SHAPE = 2;
const WAIT_FOR_ANOTHER_WRITER_MS = 5000;
export const NOTES_FOUND_AT_MOST = 5;
const NOTE_LETTERS_AT_MOST = 1200;
/** Every search a run made and what it got back: shows when word search starts pulling junk, and is the test set for search by meaning (step 177). */
export const SEARCH_LOG_FILE = "searches.jsonl";
const SEARCH_LOG_BYTES_AT_MOST = 4 * 1024 * 1024;
const LOGGED_WORDS_AT_MOST = 400;

export type KeaniSaid = "up" | "off";

export type CrewNotebookEntry = {
  /** The crew member it came from, by their agent name (sora, big-bro). */
  by: string;
  at: string;
  topic: string;
  /** Where it was learned, in plain words: school, Keani's chat, a Hall reaction. */
  from: string;
  keani?: KeaniSaid;
  text: string;
};

export type FoundCrewNote = CrewNotebookEntry & { file: string };

export type NotebookSearch = {
  words?: string;
  /** Only this member's notes. */
  by?: string;
  /** Leave this member's own notes out (they already read their own shelf). */
  notBy?: string;
  limit?: number;
  /** Who searched, for the search log: "school: sora", "hall", "crew_notes". Unset, nothing is logged. */
  asker?: string;
};

export type LoggedSearch = { at: string; asker: string; words: string; by?: string; notBy?: string; found: string[] };

function logSearch(folder: string, search: NotebookSearch, found: readonly FoundCrewNote[], now: Date): void {
  if (search.asker === undefined) return;
  const file = join(folder, SEARCH_LOG_FILE);
  const entry: LoggedSearch = { at: now.toISOString(), asker: search.asker, words: oneLine(search.words ?? "").slice(0, LOGGED_WORDS_AT_MOST), ...(search.by === undefined ? {} : { by: search.by }), ...(search.notBy === undefined ? {} : { notBy: search.notBy }), found: found.map((note) => note.file) };
  try {
    // Past the cap the older half goes, so the log keeps months of searches without growing forever.
    if (existsSync(file) && statSync(file).size > SEARCH_LOG_BYTES_AT_MOST) {
      const lines = readFileSync(file, "utf8").trimEnd().split("\n");
      writeFileSync(file, `${lines.slice(Math.floor(lines.length / 2)).join("\n")}\n`);
    }
    appendFileSync(file, `${JSON.stringify(entry)}\n`);
  } catch {
    // The log only helps later; a run never stops because it couldn't be written.
  }
}

/** The searches runs made, oldest first. */
export function searchLogOf(dataFolder: string): LoggedSearch[] {
  const file = join(notebookFolderOf(dataFolder), SEARCH_LOG_FILE);
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").flatMap((line) => {
    try {
      return line.trim() === "" ? [] : [JSON.parse(line) as LoggedSearch];
    } catch {
      return [];
    }
  });
}

export const notebookFolderOf = (dataFolder: string): string => join(dataFolder, NOTEBOOK_FOLDER);

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

function slugOf(text: string): string {
  return oneLine(text).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "note";
}

function idOf(by: string, text: string): string {
  return createHash("sha1").update(`${by}\n${oneLine(text).toLowerCase()}`).digest("hex").slice(0, 8);
}

export function noteFileTextOf(entry: CrewNotebookEntry): string {
  const head = [`by: ${entry.by}`, `at: ${entry.at}`, `topic: ${oneLine(entry.topic)}`, `from: ${oneLine(entry.from)}`, ...(entry.keani === undefined ? [] : [`keani: ${entry.keani}`])];
  return ["---", ...head, "---", "", entry.text.trim(), ""].join("\n");
}

/** A note file read back; null when it isn't one (no head, no author or no words). */
export function noteOfFileText(text: string): CrewNotebookEntry | null {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (match === null) return null;
  const head = new Map<string, string>();
  for (const line of match[1].split(/\r?\n/)) {
    const at = line.indexOf(":");
    if (at > 0) head.set(line.slice(0, at).trim().toLowerCase(), line.slice(at + 1).trim());
  }
  const by = head.get("by") ?? "";
  const body = match[2].trim();
  if (by === "" || body === "") return null;
  const keani = head.get("keani");
  return { by, at: head.get("at") ?? "", topic: head.get("topic") ?? "", from: head.get("from") ?? "", ...(keani === "up" || keani === "off" ? { keani } : {}), text: body };
}

/**
 * Adds one lesson to the notebook as its own file. The same words from the same
 * member are kept once, so a lesson that reaches the notebook twice stays one note.
 * Returns the file's name, or null when there was nothing to keep.
 */
export function addCrewNote(dataFolder: string, entry: CrewNotebookEntry): string | null {
  const text = entry.text.trim().slice(0, NOTE_LETTERS_AT_MOST);
  if (text === "" || entry.by.trim() === "") return null;
  const folder = notebookFolderOf(dataFolder);
  mkdirSync(folder, { recursive: true });
  const id = idOf(entry.by, text);
  const twin = readdirSync(folder).find((name) => name.endsWith(`-${id}.md`));
  if (twin !== undefined) return twin;
  const name = `${entry.at.slice(0, 10) || "undated"}-${slugOf(entry.by)}-${slugOf(entry.topic || text)}-${id}.md`;
  writeFileSync(join(folder, name), noteFileTextOf({ ...entry, text }));
  return name;
}

function openIndex(folder: string): DatabaseSync {
  const database = new DatabaseSync(join(folder, INDEX_FILE));
  database.exec(`PRAGMA busy_timeout = ${WAIT_FOR_ANOTHER_WRITER_MS}`);
  database.exec("PRAGMA journal_mode = WAL");
  // The index is only a finder: when its shape changes it is dropped and read again from the files.
  if ((database.prepare("PRAGMA user_version").get() as { user_version: number }).user_version !== INDEX_SHAPE) {
    database.exec(`DROP TABLE IF EXISTS notes; DROP TABLE IF EXISTS notes_words; PRAGMA user_version = ${INDEX_SHAPE}`);
  }
  database.exec(`
    CREATE TABLE IF NOT EXISTS notes (
      file TEXT PRIMARY KEY, mtime REAL NOT NULL, size INTEGER NOT NULL,
      by TEXT NOT NULL, at TEXT NOT NULL, topic TEXT NOT NULL, from_where TEXT NOT NULL, keani TEXT, text TEXT NOT NULL
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS notes_words USING fts5(file UNINDEXED, by, topic, text, tokenize = 'porter unicode61');
  `);
  return database;
}

/** Brings the index up to the files: new and changed files are read again, gone ones dropped. */
function syncIndex(database: DatabaseSync, folder: string): void {
  const onDisk = new Map<string, { mtime: number; size: number }>();
  for (const name of readdirSync(folder)) {
    if (!name.endsWith(".md")) continue;
    const stat = statSync(join(folder, name));
    onDisk.set(name, { mtime: stat.mtimeMs, size: stat.size });
  }
  const indexed = new Map((database.prepare("SELECT file, mtime, size FROM notes").all() as { file: string; mtime: number; size: number }[]).map((row) => [row.file, row]));
  const stale = [...onDisk].filter(([name, stat]) => indexed.get(name)?.mtime !== stat.mtime || indexed.get(name)?.size !== stat.size);
  const gone = [...indexed.keys()].filter((name) => !onDisk.has(name));
  if (stale.length === 0 && gone.length === 0) return;
  const dropRow = database.prepare("DELETE FROM notes WHERE file = ?");
  const dropWords = database.prepare("DELETE FROM notes_words WHERE file = ?");
  const addRow = database.prepare("INSERT INTO notes (file, mtime, size, by, at, topic, from_where, keani, text) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const addWords = database.prepare("INSERT INTO notes_words (file, by, topic, text) VALUES (?, ?, ?, ?)");
  database.exec("BEGIN IMMEDIATE");
  try {
    for (const name of [...gone, ...stale.map(([name]) => name)]) {
      dropRow.run(name);
      dropWords.run(name);
    }
    for (const [name, stat] of stale) {
      const note = noteOfFileText(readFileSync(join(folder, name), "utf8"));
      // A file that isn't a note still gets a row, so it isn't read again on every search.
      addRow.run(name, stat.mtime, stat.size, note?.by ?? "", note?.at ?? "", note?.topic ?? "", note?.from ?? "", note?.keani ?? null, note?.text ?? "");
      if (note !== null) addWords.run(name, note.by, note.topic, note.text);
    }
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

/** Words to look for, each quoted so punctuation in a question can't break the search. */
export function searchWordsOf(words: string): string | null {
  const found = [...new Set(words.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])].slice(0, 24);
  return found.length === 0 ? null : found.map((word) => `"${word}"`).join(" OR ");
}

type NoteRow = { file: string; by: string; at: string; topic: string; from_where: string; keani: string | null; text: string };

const foundOf = (row: NoteRow): FoundCrewNote => ({ file: row.file, by: row.by, at: row.at, topic: row.topic, from: row.from_where, ...(row.keani === "up" || row.keani === "off" ? { keani: row.keani } : {}), text: row.text });

/** The notes that fit best, best first; with no words, the newest. */
export function searchCrewNotes(dataFolder: string, search: NotebookSearch = {}, now: Date = new Date()): FoundCrewNote[] {
  const folder = notebookFolderOf(dataFolder);
  if (!existsSync(folder)) return [];
  const limit = Math.max(1, Math.min(20, search.limit ?? NOTES_FOUND_AT_MOST));
  const database = openIndex(folder);
  try {
    syncIndex(database, folder);
    const filters: string[] = ["n.by != ''"];
    const values: string[] = [];
    if (search.by !== undefined) {
      filters.push("n.by = ?");
      values.push(search.by);
    }
    if (search.notBy !== undefined) {
      filters.push("n.by != ?");
      values.push(search.notBy);
    }
    const match = searchWordsOf(search.words ?? "");
    // A note Keani liked edges ahead of an equal match; one Keani called off still shows, since the why is the lesson.
    const rows = (match === null
      ? database.prepare(`SELECT n.* FROM notes n WHERE ${filters.join(" AND ")} ORDER BY n.at DESC LIMIT ${limit}`).all(...values)
      : database
          .prepare(`SELECT n.* FROM notes_words w JOIN notes n ON n.file = w.file WHERE notes_words MATCH ? AND ${filters.join(" AND ")} ORDER BY bm25(notes_words) - (CASE n.keani WHEN 'up' THEN 0.5 ELSE 0 END), n.at DESC LIMIT ${limit}`)
          .all(match, ...values)) as NoteRow[];
    const found = rows.map(foundOf);
    logSearch(folder, search, found, now);
    return found;
  } finally {
    database.close();
  }
}

export function noteLineOf(note: FoundCrewNote): string {
  const keani = note.keani === "up" ? " Keani liked this." : note.keani === "off" ? " Keani said this was off." : "";
  return `- [${note.by}, ${note.at.slice(0, 10)}, ${note.topic || note.from}] ${oneLine(note.text)}${keani}`;
}

/** The block a run's prompt gets: the few shared notes that fit, or nothing. */
export function notebookBlockOf(dataFolder: string, search: NotebookSearch): string[] {
  let notes: FoundCrewNote[];
  try {
    notes = searchCrewNotes(dataFolder, search);
  } catch {
    // The notebook only helps; a run never stops because it couldn't be read.
    return [];
  }
  if (notes.length === 0) return [];
  return ["From the crew notebook (lessons the whole crew shares, picked for this run; use what fits, skip what doesn't):", ...notes.map(noteLineOf), ""];
}
