import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

// The hall's notes (step 141): the one thing the hall can write. When the
// owner asks the crew to save or remember something, the reply carries a
// `NOTED:` line and the hub adds it here; the phone shows the list from the
// hall's menu, and every reply reads it back, so "I'll remember that" is true.

export type HallNote = { day: string; text: string };

export const NOTES_TITLE = "# Hall notes";
const NOTE_LETTERS_AT_MOST = 400;
/** How many of the newest notes go into each reply's prompt. */
const NOTES_IN_PROMPT = 30;
const NOTE_LINE = /^- (\d{4}-\d{2}-\d{2}) (.+)$/;

export function hallNotesFileOf(chatsFolder: string): string {
  return join(dirname(chatsFolder), "hall", "notes.md");
}

function textOf(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

/** Every saved note, oldest first. */
export function hallNotesOf(chatsFolder: string): HallNote[] {
  return textOf(hallNotesFileOf(chatsFolder))
    .split("\n")
    .flatMap((line) => {
      const found = NOTE_LINE.exec(line.trim());
      return found === null ? [] : [{ day: found[1], text: found[2] }];
    });
}

const plainOf = (text: string) => text.replace(/\s+/g, " ").trim();

/** Adds one dated note unless the same words are already saved. True when it was added. */
export function addHallNote(chatsFolder: string, text: string, now: Date): boolean {
  const words = plainOf(text).slice(0, NOTE_LETTERS_AT_MOST);
  if (words === "") return false;
  if (hallNotesOf(chatsFolder).some((note) => note.text.toLowerCase() === words.toLowerCase())) return false;
  const file = hallNotesFileOf(chatsFolder);
  mkdirSync(dirname(file), { recursive: true });
  const saved = textOf(file);
  const start = !existsSync(file) || saved.trim() === "" ? `${NOTES_TITLE}\n\n` : saved.endsWith("\n") ? "" : "\n";
  appendFileSync(file, `${start}- ${now.toISOString().slice(0, 10)} ${words}\n`);
  return true;
}

/** The notes as the crew reads them at the top of every reply. */
export function notesForPromptOf(chatsFolder: string): string {
  const notes = hallNotesOf(chatsFolder).slice(-NOTES_IN_PROMPT);
  if (notes.length === 0) return "The hall's notes are empty so far.";
  return ["What the owner asked the crew to keep (the hall's notes, oldest first):", ...notes.map((note) => `- ${note.day}: ${note.text}`)].join("\n");
}
