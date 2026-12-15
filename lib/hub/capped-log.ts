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
