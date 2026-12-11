// The hotkey's ask to the widget (step 56): `npm run hub:show` leaves a small
// request file next to the hub's record, and the widget's next refresh takes
// it and answers with `closeLook: true`, so the widget opens the close look.
// Taking it deletes it, so one press zooms once.

import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const SHOW_REQUEST_FILE_NAME = "show-request.json";
/**
 * How long a request still counts. A press while Übersicht was closed must not
 * zoom the widget whenever it next starts; the slowest normal path is one 20 s poll.
 */
export const SHOW_REQUEST_FRESH_MS = 60_000;

/** The request file of the hub whose record is at `databasePath`. */
export function showRequestFileOf(databasePath: string): string {
  return join(dirname(databasePath), SHOW_REQUEST_FILE_NAME);
}

export function requestShow(file: string, now: Date): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ at: now.toISOString() })}\n`);
}

/** Whether a fresh request was waiting. The file goes either way, stale or unreadable ones too. */
export function takeShowRequest(file: string, now: Date): boolean {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
    unlinkSync(file);
  } catch {
    // No request, or another refresh took it a moment ago.
    return false;
  }
  try {
    const at = Date.parse(JSON.parse(text).at);
    const age = now.getTime() - at;
    return Number.isFinite(age) && age >= 0 && age <= SHOW_REQUEST_FRESH_MS;
  } catch {
    return false;
  }
}
