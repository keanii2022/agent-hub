import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

// The hub's own diary: one JSON line per thing that happened (an ask, an
// answer, a skip, a run starting or stopping, a clock tick). The pulse reads it
// to tell the owner what got skipped and why, and the crew's improvement rounds
// on agent-hub read it to find where the workflow stalls.

export type HubEventKind = "asked" | "answered" | "timed_out" | "skipped" | "run_started" | "run_stopped" | "clock" | "sent_back" | "rework_arrived";

export type HubEvent = { at: string; kind: HubEventKind; project?: string; words: string } & Record<string, unknown>;

/** The diary is trimmed to its newer half once it passes this, so it never grows past a few MB. */
export const HUB_EVENTS_MAX_BYTES = 4 * 1024 * 1024;
const TAIL_BYTES = 512 * 1024;

export function hubEventsFileOf(chatsFolder: string): string {
  return join(dirname(chatsFolder), "hub-events.jsonl");
}

function tailOf(file: string, bytes: number): string {
  if (!existsSync(file)) return "";
  const handle = openSync(file, "r");
  try {
    const size = fstatSync(handle).size;
    const length = Math.min(size, bytes);
    const buffer = Buffer.alloc(length);
    readSync(handle, buffer, 0, length, size - length);
    const text = buffer.toString("utf8");
    // A cut-off first line is dropped.
    return length < size ? text.slice(text.indexOf("\n") + 1) : text;
  } finally {
    closeSync(handle);
  }
}

function trimmed(file: string): void {
  if (!existsSync(file) || statSync(file).size <= HUB_EVENTS_MAX_BYTES) return;
  const fresh = `${file}.fresh`;
  writeFileSync(fresh, tailOf(file, HUB_EVENTS_MAX_BYTES / 2));
  renameSync(fresh, file);
}

/** Adds one line. Never throws: a diary that can't be written must not stop the work it describes. */
export function logHubEvent(chatsFolder: string, event: Omit<HubEvent, "at"> & { at?: string }): void {
  try {
    const file = hubEventsFileOf(chatsFolder);
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), ...event })}\n`);
    trimmed(file);
  } catch {
    // Nothing to do: see above.
  }
}

/** The recent events after `since`, oldest first, of the given kinds (all when none given). */
export function hubEventsSince(chatsFolder: string, since: Date, kinds: readonly HubEventKind[] = []): HubEvent[] {
  const wanted = new Set(kinds);
  return tailOf(hubEventsFileOf(chatsFolder), TAIL_BYTES)
    .split("\n")
    .flatMap((line) => {
      if (line.trim() === "") return [];
      try {
        const event = JSON.parse(line) as HubEvent;
        if (typeof event.at !== "string" || Date.parse(event.at) <= since.getTime()) return [];
        return wanted.size === 0 || wanted.has(event.kind) ? [event] : [];
      } catch {
        return [];
      }
    });
}

/** Logs a skip unless the same words for the same project were logged within `quietMs`, so a house skipped every tick is told once, not every 15 minutes. */
export function logSkipOnce(chatsFolder: string, project: string, words: string, now: Date, quietMs: number): boolean {
  const recent = hubEventsSince(chatsFolder, new Date(now.getTime() - quietMs), ["skipped"]);
  if (recent.some((event) => event.project === project && event.words === words)) return false;
  logHubEvent(chatsFolder, { at: now.toISOString(), kind: "skipped", project, words });
  return true;
}
