import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

// macOS notifications for the house chat (step 60): one when a reply ends,
// one when an approval starts waiting, so neither goes unseen while the panel
// is closed. Posted by the process that already watches the run (the carrier,
// carry-chat.mjs, and the permission tool), with osascript and no shell.

/** Points the hub at another notifier, such as a fake in the tests; set to "" to post none. */
export const NOTIFIER_VARIABLE = "HUB_NOTIFIER";
const OSASCRIPT = "/usr/bin/osascript";

/** The program that posts a notice, or null when there is none to use. */
export function notifierFrom(environment: Record<string, string | undefined> = process.env, exists: (path: string) => boolean = existsSync): string | null {
  const chosen = environment[NOTIFIER_VARIABLE];
  if (chosen !== undefined) return chosen.trim() === "" ? null : chosen;
  return exists(OSASCRIPT) ? OSASCRIPT : null;
}

function appleScriptString(text: string): string {
  return `"${text.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

/** The whole command that posts `words`, run with no shell. */
export function noticeCommandOf(notifier: string, words: string): string[] {
  return [notifier, "-e", `display notification ${appleScriptString(words)} with title "agent-hub"`];
}

export function answeredWords(display: string, project: string): string {
  return `${display} answered in ${project}`;
}

export function waitingWords(display: string, project: string): string {
  return `${display} needs your OK in ${project}`;
}

/** Posts a notice and never waits for it or fails because of it: it only tells, it decides nothing. */
export function postNotice(command: readonly string[]): void {
  try {
    const notifier = spawn(command[0], command.slice(1), { detached: true, stdio: "ignore" });
    notifier.on("error", () => {});
    notifier.unref();
  } catch {
    // A notice that can't be posted is only a missed notice.
  }
}
