// How the crew chat moves (step 175), taken from the Jack chat on boxcutter's site and dressed in the
// hub's own glass and warm glow: their replies write themselves out, yours rise out of the reply box,
// older lines sink back smaller and softer, and a wire runs from the member's head to the live lines.
import { make } from "../home/api.js";

export const WORD_MS = 38;
/** A reply that hasn't come back within this long stops showing them thinking. */
const THINKS_AT_MOST_MS = 3 * 60_000;
/** Lines from the same sender this close together read as one group. */
const GROUP_MS = 3 * 60_000;
/** Within this of the bottom counts as reading the newest lines, so new ones scroll into view. */
const NEAR_BOTTOM_PX = 80;

const seen = new Set();
const drawnOnce = new Set();
/** Lines you sent that the hub hasn't shown back yet, per room, so a read in between never drops them. */
const waiting = new Map();

const stillMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Yours are keyed by their words alone, so the copy shown the moment you send and the hub's copy match. */
export const lineKeyOf = (who, text, at = "") => (who === "you" ? `you|${text.trim()}` : `${who}|${at}|${text.trim()}`);

/** Marks a chat line so arrivals and the wires can find it. */
export function tagLine(line, who, text, at = "") {
  line.dataset.key = lineKeyOf(who, text, at);
  line.dataset.at = at;
  return line;
}

/** Their side, three glowing dots in a bubble while the reply is on its way. */
export function thinkingLineOf(name) {
  const line = make("li", "line them thinking");
  line.setAttribute("role", "status");
  line.setAttribute("aria-label", `${name} is thinking`);
  const dots = make("span", "think-dots");
  dots.append(make("i"), make("i"), make("i"));
  line.append(make("span", "line-who", name), dots);
  return line;
}

/** Whether the last line is yours and recent enough that an answer is still coming. */
export function stillThinking(lastWho, lastAt, now = Date.now()) {
  if (lastWho !== "you") return false;
  const at = Date.parse(lastAt ?? "");
  return !Number.isFinite(at) || now - at < THINKS_AT_MOST_MS;
}

/**
 * New lines arrive; lines already on screen stay put. The first time a room is drawn nothing
 * animates, so opening a chat doesn't replay its whole history.
 */
export function settle(list, room, full) {
  const arrived = { theirs: 0, yours: 0 };
  if (list === null || !list.classList.contains("lines")) return arrived;
  const quiet = !drawnOnce.has(room) || stillMotion();
  drawnOnce.add(room);
  for (const line of list.querySelectorAll(".line[data-key]")) {
    const key = line.dataset.key;
    if (seen.has(key)) continue;
    seen.add(key);
    if (quiet) continue;
    if (line.classList.contains("you")) {
      arrived.yours += 1;
      line.classList.add("rise");
    } else {
      arrived.theirs += 1;
      writeOut(line);
    }
  }
  const thinking = list.querySelector(".thinking");
  if (thinking !== null && !quiet && !seen.has(`thinking|${room}`)) arrived.theirs += 1;
  if (thinking !== null) seen.add(`thinking|${room}`);
  else seen.delete(`thinking|${room}`);
  groupOf(list);
  depthOf(list, full);
  return arrived;
}

/** Same sender within a few minutes is one group: tight together, and only the last keeps the tail. */
export function groupOf(list) {
  let previous = null;
  for (const line of list.querySelectorAll(":scope > .line")) {
    const together = previous !== null && senderOf(previous) === senderOf(line) && closeInTime(previous.dataset.at, line.dataset.at);
    line.classList.toggle("group-start", !together);
    line.classList.add("group-end");
    if (together) previous.classList.remove("group-end");
    previous = line;
  }
}

const senderOf = (line) => `${line.classList.contains("you") ? "you" : "them"}|${line.querySelector(".line-who")?.textContent ?? ""}`;

function closeInTime(earlier, later) {
  const gap = Date.parse(later ?? "") - Date.parse(earlier ?? "");
  // A line still on its way (or a thinking bubble) has no time yet, so it sits with what's just above it.
  return !Number.isFinite(gap) || Math.abs(gap) <= GROUP_MS;
}

export const nearBottom = (list) => list === null || list.scrollHeight - list.scrollTop - list.clientHeight < NEAR_BOTTOM_PX;

/**
 * After new lines land: follow them down if Keani was already at the bottom or the line is theirs;
 * if they'd scrolled up to read, leave them there and pop a "new" pill instead.
 */
export function follow(list, arrived, wasNear, hadPill = false) {
  if (list === null || !list.classList.contains("lines")) return;
  if (wasNear || arrived.yours > 0) {
    list.scrollTo({ top: list.scrollHeight, behavior: stillMotion() ? "auto" : "smooth" });
    return;
  }
  if (arrived.theirs > 0 || hadPill) newBelowOf(list);
}

function newBelowOf(list) {
  const holder = list.parentElement;
  if (holder === null || holder.querySelector(":scope > .new-below") !== null) return;
  const pill = make("button", "new-below", "new ↓");
  pill.type = "button";
  pill.setAttribute("aria-label", "New lines below");
  const drop = () => {
    pill.remove();
    list.removeEventListener("scroll", onScroll);
  };
  const onScroll = () => {
    if (nearBottom(list)) drop();
  };
  pill.addEventListener("click", () => {
    list.scrollTo({ top: list.scrollHeight, behavior: stillMotion() ? "auto" : "smooth" });
    drop();
  });
  list.addEventListener("scroll", onScroll);
  list.after(pill);
}

/**
 * Puts back lines you sent that the hub hasn't shown yet. A read that began after the send already
 * holds whatever the hub kept, so from then on only the hub's copy counts. True when any are still on their way.
 */
export function keepWaiting(list, room, readAt, now = Date.now()) {
  const mine = (waiting.get(room) ?? []).filter((sent) => sent.at >= readAt && now - sent.at < THINKS_AT_MOST_MS && countOf(list, sent.key) <= sent.before);
  if (mine.length === 0) waiting.delete(room);
  else waiting.set(room, mine);
  for (const sent of mine) list.append(yourLineOf(sent.text));
  return mine.length > 0;
}

export const hasWaiting = (room) => (waiting.get(room) ?? []).length > 0;

const countOf = (list, key) => [...list.querySelectorAll(".line[data-key]")].filter((line) => line.dataset.key === key).length;

function yourLineOf(text) {
  const line = tagLine(make("li", "line you"), "you", text);
  line.append(make("span", "line-who", "You"), make("span", "line-words", text));
  return line;
}

/** Older lines step back: smaller, fainter, softer, so the newest exchange leads. A tap brings one forward. */
export function depthOf(list, full) {
  const lines = [...list.querySelectorAll(":scope > .line")];
  let rank = 0;
  let newestThem = null;
  let newestYou = null;
  for (const line of lines.slice().reverse()) {
    const mine = line.classList.contains("you");
    if (mine && newestYou === null) newestYou = line;
    else if (!mine && newestThem === null) newestThem = line;
    else rank += 1;
    line.classList.toggle("newest", line === newestThem && !line.classList.contains("thinking"));
    if (full || line === newestYou || line === newestThem) delete line.dataset.depth;
    else line.dataset.depth = String(Math.min(3, rank));
  }
  for (const line of lines) {
    if (line.dataset.depthTap === "1") continue;
    line.dataset.depthTap = "1";
    line.addEventListener("click", () => {
      if (line.dataset.depth === undefined) return;
      for (const other of list.querySelectorAll(".line.near")) if (other !== line) other.classList.remove("near");
      line.classList.toggle("near");
    });
  }
}

/** Their words fade and sharpen in one after another; every word is laid out first so the bubble never jumps. */
function writeOut(line) {
  const words = line.querySelector(".line-words");
  if (words === null) return;
  const parts = words.textContent.split(/(\s+)/);
  words.replaceChildren();
  let shown = 0;
  for (const part of parts) {
    if (part === "") continue;
    if (/^\s+$/.test(part)) {
      words.append(part);
      continue;
    }
    const word = make("span", "word", part);
    word.style.transitionDelay = `${shown * WORD_MS}ms`;
    words.append(word);
    shown += 1;
  }
  line.classList.add("arrive");
  requestAnimationFrame(() => requestAnimationFrame(() => line.classList.add("writing")));
}

/**
 * Right as you send: your line appears at the reply box and glides up into the chat, and their
 * thinking bubble follows it. The hub's own copy of your line takes its place on the next read.
 */
export function sendInto(list, field, text, name, room, full = false) {
  if (list === null || !list.classList.contains("lines")) return;
  const line = yourLineOf(text);
  const key = line.dataset.key;
  waiting.set(room, [...(waiting.get(room) ?? []), { key, text, at: Date.now(), before: countOf(list, key) }]);
  seen.add(key);
  list.querySelector(".new-below")?.remove();
  list.parentElement?.querySelector(":scope > .new-below")?.remove();
  list.querySelector(".thinking")?.remove();
  list.append(line);
  if (name !== null) {
    list.append(thinkingLineOf(name));
    seen.add(`thinking|${room}`);
  }
  list.scrollTop = list.scrollHeight;
  groupOf(list);
  depthOf(list, full);
  if (stillMotion()) return;
  const from = field.getBoundingClientRect();
  const to = line.getBoundingClientRect();
  line.style.setProperty("--from-y", `${Math.max(0, from.top - to.top)}px`);
  line.classList.add("lift");
}
