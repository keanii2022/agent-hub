import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

// Append-only JSONL logs with a size cap (step 113): the hub's training log
// and the owner's log.

/** Past this a log keeps only its newer half, so it never fills the disk. carry-chat.mjs uses the same number. */
export const LOG_MAX_BYTES = 4 * 1024 * 1024;
const TAIL_BYTES = 1024 * 1024;

/** The end of a file as text, a cut-off first line dropped. */
export function tailOf(file: string, bytes: number = TAIL_BYTES): string {
  if (!existsSync(file)) return "";
  const handle = openSync(file, "r");
  try {
    const size = fstatSync(handle).size;
    const length = Math.min(size, bytes);
    const buffer = Buffer.alloc(length);
    readSync(handle, buffer, 0, length, size - length);
    const text = buffer.toString("utf8");
    return length < size ? text.slice(text.indexOf("\n") + 1) : text;
  } finally {
    closeSync(handle);
  }
}

/** Adds one JSON line, then trims the file to its newer half past `maxBytes`. Never throws: a log must not stop the work it describes. */
export function appendCapped(file: string, entry: object, maxBytes: number = LOG_MAX_BYTES): void {
  try {
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, `${JSON.stringify(entry)}\n`);
    if (statSync(file).size <= maxBytes) return;
    const fresh = `${file}.fresh`;
    writeFileSync(fresh, tailOf(file, maxBytes / 2));
    renameSync(fresh, file);
  } catch {
    // Nothing to do: see above.
  }
}

/** Cap for the plain-text logs launchd writes (crew-clock.log, phone-hub.log). */
export const LAUNCHD_LOG_MAX_BYTES = 2 * 1024 * 1024;

/**
 * Trims a log to its newer half past `maxBytes`, rewriting the same file instead of renaming it:
 * launchd and the clock's children hold these open in append mode, and a rename would leave them
 * writing to a file nobody reads. A line written between the read and the rewrite can be lost; fine for a log.
 * Returns whether it trimmed. Never throws.
 */
export function trimInPlace(file: string, maxBytes: number = LAUNCHD_LOG_MAX_BYTES): boolean {
  try {
    if (!existsSync(file) || statSync(file).size <= maxBytes) return false;
    writeFileSync(file, tailOf(file, maxBytes / 2));
    return true;
  } catch {
    return false;
  }
}

/** Every line of a JSONL file's tail that parses to an object with a string `at` after `since`. */
export function jsonLinesOf<T extends { at: string }>(file: string, since: Date): T[] {
  return tailOf(file)
    .split("\n")
    .flatMap((line) => {
      if (line.trim() === "") return [];
      try {
        const entry = JSON.parse(line) as T;
        return typeof entry?.at === "string" && Date.parse(entry.at) > since.getTime() ? [entry] : [];
      } catch {
        return [];
      }
    });
}
