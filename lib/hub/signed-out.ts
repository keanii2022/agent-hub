import type { HubLogEntry } from "./hub-log";

/** Whether the Mac's Claude login has run out, told from how the hub's own Claude runs ended. */

// Claude Code's own words for it, always at the start of what a run says. A payment problem or a usage limit isn't this.
const SIGNED_OUT = [
  /^\s*failed to authenticate\b.*\b(?:login|log in|sign in|oauth (?:token|session))\b/is,
  /^\s*(?:not logged in|login expired|login reached its time limit|oauth token (?:revoked|has expired))\b.*\blog ?in\b/is,
];

export function saysSignedOut(words: string): boolean {
  return SIGNED_OUT.some((pattern) => pattern.test(words));
}

/** Whether a run's result line (`resultLineOf` in scripts/hub/ask-claude.ts) says Claude is signed out. An answer that only quotes the words doesn't. */
export function isSignedOutResult(resultLine: string | null): boolean {
  if (resultLine === null) return false;
  try {
    const envelope = JSON.parse(resultLine) as { is_error?: unknown; result?: unknown } | null;
    return envelope?.is_error === true && typeof envelope.result === "string" && saysSignedOut(envelope.result);
  } catch {
    return false;
  }
}

/** `since` is the first run that found the login gone, `lastAt` the newest one. */
export type SignedOut = { since: string; lastAt: string };

const isSignedOutRun = (run: HubLogEntry) => run.outcome === "failed" && saysSignedOut(run.error ?? "");

/** Null unless the newest finished run failed for want of a login. A run the owner stopped says nothing either way. */
export function signedOutFrom(entries: readonly HubLogEntry[]): SignedOut | null {
  const runs = entries.filter((entry) => entry.outcome !== undefined && entry.outcome !== "stopped").sort((one, other) => one.at.localeCompare(other.at));
  const newest = runs.at(-1);
  if (newest === undefined || !isSignedOutRun(newest)) return null;
  // Back to the last good run, so another kind of failure in between doesn't make it a second sign-out.
  const lastGood = runs.findLastIndex((run) => run.outcome === "ok");
  const first = runs.slice(lastGood + 1).find(isSignedOutRun) ?? newest;
  return { since: first.at, lastAt: newest.at };
}

/** What the phone shows while signed out: what's wrong, then the one thing that fixes it. */
export const SIGNED_OUT_NOTICE = { words: "The hub is signed out of Claude.", fix: "In Termius or on your Mac, run", command: "claude auth login" };
export const SIGNED_OUT_WORDS = `${SIGNED_OUT_NOTICE.words} ${SIGNED_OUT_NOTICE.fix} ${SIGNED_OUT_NOTICE.command}.`;
