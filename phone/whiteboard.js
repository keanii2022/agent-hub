// The Whiteboard sheet (step 117): the crew's own goals and how far along each
// one is, the newest thing they learned, and how often a lesson got used on
// real work this week. Read-only. The server answers /api/whiteboard
// ({ crew: [{ agent, goals: [{ goal, kind, steps, done, updated }], newestLesson, usedThisWeek }] }).
// The village's big board opens it (phone/street.js) and draws its scribbles
// from the same answer, so it starts reading on import.

import { lineIcon } from "./line-icons.js";
import { NOTION_PROGRESS } from "./learning.js";

const CANT_REACH_WORDS = "The phone couldn't reach the hub. Try again.";
const READ_EVERY_MS = 5 * 60_000;
/** Each goal's kind as a short tag and its neon, the same neon the board scribbles in. */
export const KINDS = {
  learning: { tag: "Learning", colour: "#2de2e6" },
  money: { tag: "Money", colour: "#39ff88" },
  "for Keani": { tag: "For you", colour: "#ffb020" },
  "my own growth": { tag: "Growth", colour: "#ff2bd6" },
};
const OTHER_KIND = { tag: "Goal", colour: "#9aa3ad" };
export const kindOf = (kind) => KINDS[kind] ?? OTHER_KIND;

function element(tag, className = "", text = "") {
  const made = document.createElement(tag);
  if (className !== "") made.className = className;
  if (text !== "") made.textContent = text;
  return made;
}

/** How far along a goal is, 0 to 1; a goal with no steps counts as not started. */
export function shareOf(goal) {
  const steps = Number(goal?.steps) || 0;
  if (steps <= 0) return 0;
  return Math.max(0, Math.min(1, (Number(goal?.done) || 0) / steps));
}

/** The crew with goals first (most done first), then the rest by name. */
export function crewInOrder(board) {
  const crew = Array.isArray(board?.crew) ? board.crew : [];
  const doneOf = (member) => (member.goals ?? []).reduce((sum, goal) => sum + shareOf(goal), 0);
  return [...crew].sort((one, other) => Math.sign((other.goals?.length ?? 0) > 0) - Math.sign((one.goals?.length ?? 0) > 0) || doneOf(other) - doneOf(one) || one.agent.localeCompare(other.agent));
}

/** The one small line under a member: newest lesson and lessons used this week; empty when there's neither. */
export function sideLineOf(member) {
  const bits = [];
  if (member.newestLesson) bits.push(`Learned: ${member.newestLesson}`);
  const used = Number(member.usedThisWeek) || 0;
  if (used > 0) bits.push(`used ${used === 1 ? "once" : `${used}x`} this week`);
  return bits.join(" · ");
}

function barOf(goal, className = "wb-bar") {
  const bar = element("span", className);
  bar.style.setProperty("--kind", kindOf(goal.kind).colour);
  const fill = element("span", "wb-bar-fill");
  fill.style.width = `${Math.round(shareOf(goal) * 100)}%`;
  bar.append(fill);
  return bar;
}

function goalRowOf(goal) {
  const row = element("li", "wb-goal");
  const kind = kindOf(goal.kind);
  const tag = element("span", "wb-tag", kind.tag);
  tag.style.setProperty("--kind", kind.colour);
  const top = element("p", "wb-goal-top");
  const steps = Number(goal.steps) || 0;
  top.append(tag, element("span", "wb-goal-name", goal.goal ?? "Goal"), element("span", "wb-goal-count", steps > 0 ? `${Math.min(Number(goal.done) || 0, steps)}/${steps}` : "-"));
  row.append(top, barOf(goal));
  return row;
}

/** One crew member: a tap row with their goals as tiny bars, opening to the full goals. */
export function memberRowOf(member) {
  const goals = member.goals ?? [];
  const item = element("li", "wb-member");
  const head = element("button", "wb-head");
  head.type = "button";
  head.setAttribute("aria-expanded", "false");
  const bars = element("span", "wb-mini");
  if (goals.length === 0) bars.append(element("span", "wb-none", "No goals yet"));
  else bars.append(...goals.map((goal) => barOf(goal, "wb-bar wb-bar-mini")));
  head.append(element("span", "wb-name", member.agent), bars);
  const side = sideLineOf(member);
  if (side !== "") head.append(element("span", "wb-side", side));
  item.append(head);
  if (goals.length === 0) {
    // Nothing to open: the row already says all there is.
    head.disabled = true;
    item.dataset.empty = "yes";
    return item;
  }
  const more = element("ul", "wb-goals");
  more.hidden = true;
  more.append(...goals.map(goalRowOf));
  item.append(more);
  head.addEventListener("click", () => {
    more.hidden = !more.hidden;
    head.setAttribute("aria-expanded", String(!more.hidden));
  });
  return item;
}

function brainLink() {
  const link = element("a", "wb-brain", "See it in the Brain");
  link.href = NOTION_PROGRESS;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

/** The sheet's insides for one answer from the hub. */
export function boardViewOf(board) {
  const crew = crewInOrder(board);
  if (crew.length === 0) return [brainLink(), element("p", "sheet-said", "No goals yet.")];
  const list = element("ul", "wb-crew");
  list.append(...crew.map(memberRowOf));
  return [brainLink(), list];
}

// ---- the answer, read on load and every few minutes, shared with the street's board

let board = null;
const listeners = new Set();

const read = () =>
  fetch("/api/whiteboard", { credentials: "same-origin" })
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => null);

async function refresh() {
  const fresh = await read();
  if (fresh === null) return board;
  board = fresh;
  for (const listener of listeners) listener(board);
  return board;
}

/** Calls `listener` with each new answer (and now, when there's one already). */
export function onBoard(listener) {
  listeners.add(listener);
  if (board !== null) listener(board);
}

let show = null;

/** Opens the Whiteboard sheet. */
export function openWhiteboard() {
  show?.();
}

function makeSheet() {
  const sheet = element("div", "sheet");
  sheet.hidden = true;
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");
  sheet.setAttribute("aria-labelledby", "whiteboard-title");
  const card = element("div", "sheet-card");
  const bar = element("header", "sheet-bar");
  const title = element("h2", "", "Whiteboard");
  title.id = "whiteboard-title";
  const close = element("button", "icon");
  close.type = "button";
  close.setAttribute("aria-label", "Close");
  close.title = "Close";
  close.append(lineIcon("close"));
  const body = element("div", "sheet-body wb-body");
  bar.append(title, close);
  card.append(bar, body);
  sheet.append(card);
  document.body.append(sheet);

  let returnFocus = null;
  const hide = () => {
    if (sheet.hidden) return;
    sheet.hidden = true;
    returnFocus?.focus();
  };
  close.addEventListener("click", hide);
  sheet.addEventListener("click", (event) => {
    if (event.target === sheet) hide();
  });
  document.addEventListener("keydown", (event) => {
    if (!sheet.hidden && event.key === "Escape") hide();
  });

  return async () => {
    returnFocus = document.activeElement;
    if (board === null) body.replaceChildren(element("p", "sheet-said", "Reading the board..."));
    else body.replaceChildren(...boardViewOf(board));
    sheet.hidden = false;
    close.focus();
    const fresh = await read();
    if (sheet.hidden) return;
    if (fresh === null) {
      if (board === null) body.replaceChildren(element("p", "sheet-said", CANT_REACH_WORDS));
      return;
    }
    board = fresh;
    for (const listener of listeners) listener(board);
    body.replaceChildren(...boardViewOf(board));
  };
}

function startWhiteboard() {
  const look = element("link");
  look.rel = "stylesheet";
  look.href = "/phone/whiteboard.css";
  document.head.append(look);
  show = makeSheet();
  refresh();
  setInterval(() => {
    if (!document.hidden) refresh();
  }, READ_EVERY_MS);
}

if (typeof document !== "undefined") startWhiteboard();
