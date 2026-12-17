// Safe file writes shared by the crew hook (plain node, so .mjs) and the TS
// scripts. Several processes rewrite the same crew files; without a lock one
// write wipes the other, and without temp-then-rename a crash leaves half a file.
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const LOCK_WAIT_MS = 5000;
// A lock older than this was left by a process that died holding it.
const LOCK_STALE_MS = 10000;

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Writes the whole text to a temp file in the same folder, fsyncs it, then
 * renames it over the target. Rename is atomic within one folder, so readers
 * see the old file or the new one, never half of either.
 * @param {string} path
 * @param {string} text
 */
export function writeFileAtomic(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  const draft = join(dirname(path), `.${basename(path)}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`);
  try {
    const fd = openSync(draft, "wx");
    try {
      writeSync(fd, text);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(draft, path);
  } catch (error) {
    try {
      unlinkSync(draft);
    } catch {}
    throw error;
  }
}

/**
 * Runs `work` while holding `<path>.lock`. Node has no flock, so creating the
 * lock with O_EXCL ("wx") is the atomic step. Not re-entrant: don't nest the same path.
 * @template T
 * @param {string} path
 * @param {() => T} work
 * @returns {T}
 */
export function withFileLock(path, work) {
  mkdirSync(dirname(path), { recursive: true });
  const lock = `${path}.lock`;
  const giveUpAt = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      closeSync(openSync(lock, "wx"));
      break;
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code !== "EEXIST") throw error;
      try {
        if (Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS) unlinkSync(lock);
      } catch {}
      if (Date.now() > giveUpAt) throw new Error(`${basename(path)} stayed locked`);
      sleep(5 + Math.random() * 20);
    }
  }
  try {
    return work();
  } finally {
    try {
      unlinkSync(lock);
    } catch {}
  }
}

/**
 * Locked read-modify-write. `change` gets the current text (null when the file
 * is missing) and returns the new text, or null to leave the file alone.
 * @param {string} path
 * @param {(current: string | null) => string | null} change
 */
export function updateFileLocked(path, change) {
  withFileLock(path, () => {
    const current = existsSync(path) ? readFileSync(path, "utf8") : null;
    const next = change(current);
    if (next !== null && next !== current) writeFileAtomic(path, next);
  });
}

/**
 * Locked append of whole lines. A crash can leave the file ending mid-line;
 * the new lines then start on a fresh line so they never glue onto the
 * broken one (readers skip just that line).
 * @param {string} path
 * @param {readonly string[]} lines
 */
export function appendLinesLocked(path, lines) {
  if (lines.length === 0) return;
  updateFileLocked(path, (current) => {
    const before = current === null || current === "" || current.endsWith("\n") ? current ?? "" : `${current}\n`;
    return `${before}${lines.map((line) => `${line}\n`).join("")}`;
  });
}

/**
 * Reads JSON. A file that won't parse (or fails `isGood`) is moved aside to
 * `<name>.bad-<timestamp>` and logged before the caller starts fresh, so it is
 * never overwritten silently. Returns undefined for missing or set-aside files.
 * @param {string} path
 * @param {(value: unknown) => boolean} [isGood]
 * @returns {unknown}
 */
export function readJsonKeepingBad(path, isGood = () => true) {
  if (!existsSync(path)) return undefined;
  try {
    const value = JSON.parse(readFileSync(path, "utf8"));
    if (isGood(value)) return value;
  } catch {}
  const aside = `${path}.bad-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  renameSync(path, aside);
  process.stderr.write(`${basename(path)} was unreadable; kept it as ${basename(aside)} and started fresh\n`);
  return undefined;
}
