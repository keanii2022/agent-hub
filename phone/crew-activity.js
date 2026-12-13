// The crew's activity feed (step 76b): what the open house's crew is doing right
// now, worked out from the reads the chat already polls, so nothing asks the hub
// any extra. The room's robot, the soundtrack and the game HUD all listen to it:
//
//   window "crew-activity" CustomEvent, detail { house, kind, busy, event? }
//   kind:  "idle" | "reading" | "typing" | "running" | "waiting" | "done"
//   event: "edit" | "read" | "run" | "test-pass" | "test-fail" | "commit" | "push" | "ask" | "reply" | "save"
//
// One goes out whenever the kind changes, and one per event. A new save is both
// "commit" and "save", in that order. The reads don't say how a command ended,
// so "test-pass" and "test-fail" are part of the contract but not sent yet.

import { turnFinished } from "./chat-look.js";

/** How long "done" shows after a turn ends, the same beat as the room's cheer. */
export const DONE_MS = 4000;

const READING_TOOLS = new Set(["Read", "Grep", "Glob", "LS", "WebFetch", "WebSearch", "NotebookRead"]);
const TYPING_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit", "TodoWrite"]);
const EVENT_OF_KIND = { reading: "read", typing: "edit", running: "run" };

/** The tool in the read's "working" words ("Using Read"), or null while it thinks, writes or rests. */
export function toolOf(working) {
  const using = /^Using (.+)$/.exec(working ?? "");
  return using === null ? null : using[1];
}

function kindOfTool(tool) {
  if (READING_TOOLS.has(tool)) return "reading";
  if (TYPING_TOOLS.has(tool)) return "typing";
  return "running";
}

/** What the crew is doing in this read. `doneShowing` is whether a turn ended under DONE_MS ago. */
export function kindOf(read, doneShowing = false) {
  if (!read.running) return doneShowing ? "done" : "idle";
  if (read.approvals.length > 0) return "waiting";
  const tool = toolOf(read.working);
  if (tool !== null) return kindOfTool(tool);
  // "Thinking" is between steps, mulling over what came back; no words at all means the reply is being written.
  return read.working === "Thinking" ? "reading" : "typing";
}

/** "1,234 saves total" in the status line, as a number; null when the line doesn't say. */
export function savesIn(status) {
  const saves = /([\d,]+) saves? total/.exec(status ?? "");
  return saves === null ? null : Number(saves[1].replaceAll(",", ""));
}

/** Commits waiting to be pushed, from the status line's git words; null when it can't tell (no git, no upstream, a Parallel run). */
export function aheadIn(status) {
  const words = status ?? "";
  const ahead = /(\d+) to push/.exec(words);
  if (ahead !== null) return Number(ahead[1]);
  if (words.includes("not pushed yet") || words.includes("no git")) return null;
  return /(^| · )(pushed|\d+ changed)( · |$)/.test(words) ? 0 : null;
}

/** The one-off events between two reads of the same house, oldest kind first. `before` is null on a house's first read. */
export function eventsBetween(before, after) {
  if (before === null) return [];
  const events = [];
  const asked = new Set(before.running ? before.approvals.map((request) => request.id) : []);
  if (after.running && after.approvals.some((request) => !asked.has(request.id))) events.push("ask");
  const tool = toolOf(after.working);
  if (tool !== null && after.working !== before.working) events.push(EVENT_OF_KIND[kindOfTool(tool)]);
  if (turnFinished(before, after)) events.push("reply");
  const saves = savesIn(after.status);
  const savesBefore = savesIn(before.status);
  if (saves !== null && savesBefore !== null && saves > savesBefore) events.push("commit", "save");
  const ahead = aheadIn(after.status);
  const aheadBefore = aheadIn(before.status);
  if (ahead === 0 && aheadBefore !== null && aheadBefore > 0) events.push("push");
  return events;
}

const heard = { house: null, read: null, kind: null, doneUntil: 0, doneTimer: 0 };

function tell(house, kind, busy, event) {
  const detail = event === undefined ? { house, kind, busy } : { house, kind, busy, event };
  window.dispatchEvent(new CustomEvent("crew-activity", { detail }));
}

/** Takes each read of the open house and tells the page what changed. */
export function hearHouse(house, read) {
  const before = heard.house === house ? heard.read : null;
  const now = Date.now();
  if (before === null) heard.doneUntil = 0;
  if (turnFinished(before, read)) heard.doneUntil = now + DONE_MS;
  if (read.running) heard.doneUntil = 0;
  const kind = kindOf(read, now < heard.doneUntil);
  const events = eventsBetween(before, read);
  const changed = kind !== heard.kind || before === null;
  heard.house = house;
  heard.read = read;
  heard.kind = kind;
  if (changed && events.length === 0) tell(house, kind, read.running);
  for (const event of events) tell(house, kind, read.running, event);
  clearTimeout(heard.doneTimer);
  if (kind === "done") {
    heard.doneTimer = setTimeout(() => {
      if (heard.house !== house || heard.kind !== "done") return;
      heard.kind = "idle";
      tell(house, "idle", false);
    }, heard.doneUntil - now);
  }
}
