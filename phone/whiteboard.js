// The Whiteboard sheet (step 117, redrawn in step 119 as an actual board the
// robots write on): the crew's own goals and how far along each one is, the
// newest thing they learned, and how often a lesson got used on real work this
// week. Read-only. The server answers /api/whiteboard
// ({ crew: [{ agent, goals: [{ goal, kind, steps, done, updated }], newestLesson, usedThisWeek }], schoolToday: [{ agent, line }] }).
// The village's big board opens it (phone/street.js) and draws its scribbles
// from the same answer, so it starts reading on import.

import { agent as village, engine, plaza } from "/village/index.js";
import { lineIcon } from "./line-icons.js";
import { NOTION_PROGRESS } from "./learning.js";
import { showPixelText } from "./pixel-type.js";

const CANT_REACH_WORDS = "The phone couldn't reach the hub. Try again.";
const READ_EVERY_MS = 5 * 60_000;
const WEEK_MS = 7 * 24 * 60 * 60_000;
/** Above this many steps a goal draws as one marker stroke instead of tally marks. */
const TALLY_MOST = 20;
/**
 * Each goal's kind as a short tag, its neon (what the street's board scribbles in)
 * and its ink (the same hue dark enough to read on the sheet's off-white board).
 */
export const KINDS = {
  learning: { tag: "Learning", colour: "#2de2e6", ink: "#1c5fd0" },
  money: { tag: "Money", colour: "#39ff88", ink: "#11804a" },
  "for Keani": { tag: "For you", colour: "#ffb020", ink: "#cf5208" },
  "my own growth": { tag: "Just for me", colour: "#ff2bd6", ink: "#b01883" },
};
const OTHER_KIND = { tag: "Goal", colour: "#9aa3ad", ink: "#3a3f47" };
export const kindOf = (kind) => KINDS[kind] ?? OTHER_KIND;

function element(tag, className = "", text = "") {
  const made = document.createElement(tag);
  if (className !== "") made.className = className;
  if (text !== "") made.textContent = text;
  return made;
}

const SVG = "http://www.w3.org/2000/svg";
function drawing(width, height, className, parts) {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", className);
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  for (const [tag, attributes] of parts) {
    const part = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) part.setAttribute(name, String(value));
    svg.append(part);
  }
  return svg;
}

/** How far along a goal is, 0 to 1; a goal with no steps counts as not started. */
export function shareOf(goal) {
  const steps = Number(goal?.steps) || 0;
  if (steps <= 0) return 0;
  return Math.max(0, Math.min(1, (Number(goal?.done) || 0) / steps));
}

const isDone = (goal) => shareOf(goal) >= 1;
const movedLately = (goal, now) => (Number(goal?.done) || 0) > 0 && now - Date.parse(goal?.updated ?? "") <= WEEK_MS;

/** The crew with goals first (most done first), then the rest by name. */
export function crewInOrder(board) {
  const crew = Array.isArray(board?.crew) ? board.crew : [];
  const doneOf = (member) => (member.goals ?? []).reduce((sum, goal) => sum + shareOf(goal), 0);
  return [...crew].sort((one, other) => Math.sign((other.goals?.length ?? 0) > 0) - Math.sign((one.goals?.length ?? 0) > 0) || doneOf(other) - doneOf(one) || one.agent.localeCompare(other.agent));
}

/** The week at a glance: lessons used on real work, goals that moved, goals finished. */
export function weekOf(board, now = Date.now()) {
  const crew = Array.isArray(board?.crew) ? board.crew : [];
  const goals = crew.flatMap((member) => member.goals ?? []);
  return {
    used: crew.reduce((sum, member) => sum + (Number(member.usedThisWeek) || 0), 0),
    moved: goals.filter((goal) => movedLately(goal, now)).length,
    done: goals.filter(isDone).length,
  };
}

/** One word for where a member's at: every goal done, something moved this week, or nothing lately. */
export function moodOf(member, now = Date.now()) {
  const goals = member.goals ?? [];
  if (goals.length === 0) return "new";
  if (goals.every(isDone)) return "done";
  return goals.some((goal) => movedLately(goal, now)) ? "cooking" : "quiet";
}

/** The one small line under a member: newest lesson and lessons used this week; empty when there's neither. */
export function sideLineOf(member) {
  const bits = [];
  if (member.newestLesson) bits.push(`Latest lesson: ${member.newestLesson}`);
  const used = Number(member.usedThisWeek) || 0;
  if (used > 0) bits.push(`Put a lesson to use ${used}× this week`);
  return bits.join("\n");
}

// ---- the robots: each member's own village figure, standing, in their cottage colour

const ROBOT_BOX = { width: 20, height: 24 };
const robotCanvases = new Map();

function robotOf(agent) {
  const colour = plaza.plazaLayout.cottages.find((cottage) => cottage.name === agent)?.colour ?? "cloud";
  if (!robotCanvases.has(colour)) {
    const surface = engine.createSurface(ROBOT_BOX.width, ROBOT_BOX.height);
    const sprite = village.agentPicturesFor({ stripe: colour, bulb: colour, isWornOut: false }).emptyHanded.standing.down;
    engine.drawSprite(surface, sprite, Math.floor((ROBOT_BOX.width - sprite.width) / 2), ROBOT_BOX.height - sprite.height);
    robotCanvases.set(colour, new ImageData(new Uint8ClampedArray(surface.pixels), ROBOT_BOX.width, ROBOT_BOX.height));
  }
  const canvas = element("canvas", "wb-robot");
  canvas.width = ROBOT_BOX.width;
  canvas.height = ROBOT_BOX.height;
  canvas.setAttribute("aria-hidden", "true");
  canvas.getContext("2d")?.putImageData(robotCanvases.get(colour), 0, 0);
  return canvas;
}

// ---- the marker work: checkboxes, tally marks, stars

const STAR = "M8 1.5l1.9 4.3 4.6.4-3.5 3 1.1 4.6L8 11.4l-4.1 2.4 1.1-4.6-3.5-3 4.6-.4z";

const MOOD_WORDS = { cooking: "Made progress this week", quiet: "No progress in 7+ days", done: "All goals done", new: "" };

/** One readable line per goal on the closed row: a small filled box, the name, and "2 of 5". */
function goalLineOf(goal) {
  const line = element("span", "wb-line");
  line.style.setProperty("--ink", kindOf(goal.kind).colour);
  const steps = Number(goal.steps) || 0;
  const count = isDone(goal) ? "done" : steps > 0 ? `${Math.min(Number(goal.done) || 0, steps)} of ${steps}` : "no steps";
  line.append(gaugeOf(goal), element("span", "wb-line-name", goal.goal ?? "Goal"), element("span", "wb-line-count", count));
  return line;
}

/** A tiny box per goal, filled from the bottom as it gets done. */
function gaugeOf(goal) {
  const ink = kindOf(goal.kind).colour;
  const share = shareOf(goal);
  const inner = Math.round(share * 10);
  const parts = [["rect", { x: 1, y: 1, width: 12, height: 12, rx: 2, fill: "none", stroke: "currentColor", "stroke-width": 1.6 }]];
  if (inner > 0) parts.push(["rect", { x: 2.5, y: 12.5 - inner, width: 9, height: inner, rx: 1, fill: ink }]);
  if (share >= 1) parts.push(["path", { d: "M4 7.5l2.2 2.2L10.5 4.6", fill: "none", stroke: "#14201b", "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round" }]);
  return drawing(14, 14, "wb-gauge", parts);
}

/** The goal's own checkbox: a slightly wonky marker square, ticked once it's done. */
function checkboxOf(goal) {
  const ink = kindOf(goal.kind).colour;
  const parts = [["path", { d: "M3 3.4c4.6-.6 9.4-.5 14.2 0 .4 4.4.5 8.9 0 13.3-4.7.5-9.4.4-14 0-.5-4.4-.6-8.9-.2-13.3z", fill: "none", stroke: "currentColor", "stroke-width": 1.8, "stroke-linejoin": "round" }]];
  if (isDone(goal)) parts.push(["path", { class: "wb-tick", d: "M5 10.5l3.6 3.8L20 2.5", fill: "none", stroke: ink, "stroke-width": 2.6, "stroke-linecap": "round", "stroke-linejoin": "round", pathLength: 1 }]);
  return drawing(22, 20, "wb-check", parts);
}

/** Steps as tally marks: done ones in the kind's marker, four and a slash a bundle; the rest as ghosts. */
function tallyOf(goal) {
  const ink = kindOf(goal.kind).colour;
  const steps = Number(goal.steps) || 0;
  const done = Math.min(Number(goal.done) || 0, steps);
  const words = steps > 0 ? `${done} of ${steps} steps` : "No steps set";
  if (steps <= 0 || steps > TALLY_MOST) {
    // Too many for tallies: one marker stroke over a ghost of the whole way.
    const width = 96;
    const parts = [["path", { d: `M2 6c${width / 3} -1.5 ${(width * 2) / 3} 1.5 ${width - 4} 0`, fill: "none", stroke: "currentColor", "stroke-opacity": 0.16, "stroke-width": 5, "stroke-linecap": "round" }]];
    const reach = Math.round((width - 4) * shareOf(goal));
    if (reach > 0) parts.push(["path", { d: `M2 6c${reach / 3} -1.5 ${(reach * 2) / 3} 1.5 ${reach} 0`, fill: "none", stroke: ink, "stroke-width": 5, "stroke-linecap": "round" }]);
    const svg = drawing(width, 12, "wb-tally", parts);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", words);
    svg.removeAttribute("aria-hidden");
    return svg;
  }
  const parts = [];
  const xOf = (step) => 3 + step * 6 + Math.floor(step / 5) * 8;
  for (let step = 0; step < steps; step += 1) {
    const x = xOf(step);
    const lean = ((step * 7) % 3) - 1;
    const struck = step < done;
    const inBundle = step % 5 === 4;
    if (inBundle && struck) parts.push(["path", { d: `M${xOf(step - 4) - 3} 14.5L${x - 2} 3.5`, fill: "none", stroke: ink, "stroke-width": 2.2, "stroke-linecap": "round" }]);
    else parts.push(["path", { d: `M${x} ${2.5 + (lean > 0 ? 0.6 : 0)}L${x + lean * 0.6} ${15.5 - (lean < 0 ? 0.6 : 0)}`, fill: "none", stroke: struck ? ink : "currentColor", "stroke-opacity": struck ? 1 : 0.18, "stroke-width": 2.2, "stroke-linecap": "round" }]);
  }
  const width = xOf(steps - 1) + 4;
  const svg = drawing(width, 18, "wb-tally", parts);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", words);
  svg.removeAttribute("aria-hidden");
  return svg;
}

function starOf(className) {
  return drawing(16, 16, className, [["path", { d: STAR, fill: "#f5b301", stroke: "#8a5a00", "stroke-width": 1, "stroke-linejoin": "round" }]]);
}

function goalRowOf(goal) {
  const kind = kindOf(goal.kind);
  const row = element("li", "wb-goal");
  row.style.setProperty("--ink", kind.colour);
  if (isDone(goal)) row.dataset.done = "yes";
  const words = element("div", "wb-goal-words");
  const name = element("p", "wb-goal-name", goal.goal ?? "Goal");
  const meta = element("p", "wb-goal-meta");
  const steps = Number(goal.steps) || 0;
  meta.append(element("span", "wb-kind", kind.tag), element("span", "wb-count", isDone(goal) ? "done" : steps > 0 ? `${Math.min(Number(goal.done) || 0, steps)} of ${steps}` : "no steps yet"));
  const progress = element("div", "wb-goal-progress");
  progress.append(tallyOf(goal), meta);
  words.append(name, progress);
  row.append(checkboxOf(goal), words);
  if (isDone(goal)) {
    const burst = element("span", "wb-burst");
    burst.setAttribute("aria-hidden", "true");
    burst.append(starOf("wb-star"));
    row.append(burst);
  }
  return row;
}

function pixelWords(className, text, scale) {
  const holder = element("span", className);
  showPixelText(holder, text, { scales: [scale], upper: true, roomOf: () => 400 });
  return holder;
}

/** One crew member with goals: their robot, name, a word on how it's going and a box per goal; taps open to the goals. */
export function memberRowOf(member, now = Date.now()) {
  const goals = member.goals ?? [];
  const mood = moodOf(member, now);
  const item = element("li", "wb-member");
  item.dataset.mood = mood;
  const head = element("button", "wb-head");
  head.type = "button";
  head.setAttribute("aria-expanded", "false");
  const avatar = element("span", "wb-avatar");
  avatar.append(robotOf(member.agent));
  if (goals.some(isDone)) avatar.append(starOf("wb-avatar-star"));
  const who = element("span", "wb-who");
  const nameLine = element("span", "wb-name-line");
  nameLine.append(pixelWords("wb-name", member.agent, 2));
  const moodWords = element("span", "wb-mood", MOOD_WORDS[mood]);
  const gauges = element("span", "wb-gauges");
  gauges.append(...goals.map(goalLineOf));
  who.append(nameLine, moodWords, gauges);
  const side = sideLineOf(member);
  if (side !== "") who.append(element("span", "wb-side", side));
  const open = drawing(14, 14, "wb-open", [["path", { d: "M3.5 5.5l3.5 3.5 3.5-3.5", fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round" }]]);
  head.append(avatar, who, open);
  const more = element("ul", "wb-goals");
  more.id = `wb-goals-${member.agent.replace(/[^a-z0-9]/gi, "-")}`;
  more.hidden = true;
  more.append(...goals.map(goalRowOf));
  head.setAttribute("aria-controls", more.id);
  head.addEventListener("click", () => {
    more.hidden = !more.hidden;
    head.setAttribute("aria-expanded", String(!more.hidden));
  });
  item.append(head, more);
  return item;
}

/** The ones who haven't picked goals: standing about in a corner, not greyed out. */
function stillPickingOf(members) {
  const corner = element("section", "wb-picking");
  const note = element("p", "wb-picking-note");
  note.append(drawing(26, 22, "wb-doodle", [
    ["path", { d: "M4 13c-1.5-5 2-9.5 8-9.5s10 3 10 7.5-4.5 7-9.5 6.5L8 20l1-3.8C6.5 15.5 4.6 14.6 4 13z", fill: "none", stroke: "currentColor", "stroke-width": 1.6, "stroke-linejoin": "round" }],
    ["circle", { cx: 9, cy: 10.5, r: 1.2, fill: "currentColor" }],
    ["circle", { cx: 13, cy: 10.5, r: 1.2, fill: "currentColor" }],
    ["circle", { cx: 17, cy: 10.5, r: 1.2, fill: "currentColor" }],
  ]), element("span", "", "Hasn't picked goals yet"));
  const row = element("ul", "wb-picking-crew");
  row.append(...members.map((member) => {
    const spot = element("li", "wb-picker");
    spot.append(robotOf(member.agent), pixelWords("wb-picker-name", member.agent, 1));
    const side = sideLineOf(member);
    if (side !== "") spot.title = side;
    return spot;
  }));
  corner.append(note, row);
  return corner;
}

function weekStripOf(board, now) {
  const week = weekOf(board, now);
  const strip = element("section", "wb-week");
  strip.setAttribute("aria-label", "This week");
  strip.append(element("h3", "wb-week-title", "This week"));
  const stats = element("dl", "wb-stats");
  for (const [count, words, tone] of [[week.used, "lessons put to use", "learning"], [week.moved, "goals that moved", "for Keani"], [week.done, "goals finished", "money"]]) {
    const stat = element("div", "wb-stat");
    stat.style.setProperty("--ink", kindOf(tone).colour);
    const number = element("dd", "wb-stat-number");
    showPixelText(number, String(count), { scales: [4], roomOf: () => 200 });
    stat.append(element("dt", "wb-stat-words", words), number);
    if (tone === "money" && count > 0) stat.append(starOf("wb-stat-star"));
    stats.append(stat);
  }
  strip.append(stats);
  return strip;
}

function brainLink() {
  const link = element("a", "wb-brain");
  link.append(element("span", "wb-brain-words", "More in the Brain"));
  link.href = NOTION_PROGRESS;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

function trayOf() {
  const tray = element("div", "wb-tray");
  const markers = element("ul", "wb-markers");
  markers.setAttribute("aria-label", "Marker colours");
  markers.append(...Object.values(KINDS).map((kind) => {
    const marker = element("li", "wb-marker", kind.tag);
    marker.style.setProperty("--ink", kind.colour);
    return marker;
  }));
  tray.append(markers);
  return tray;
}

/** Today's crew school, one line each ("hexx learned …"); empty when nobody went. */
export function schoolLinesOf(board) {
  const runs = Array.isArray(board?.schoolToday) ? board.schoolToday : [];
  return runs.filter((run) => typeof run?.agent === "string" && typeof run?.line === "string").map((run) => `${run.agent} ${run.line}`);
}

function schoolStripOf(lines) {
  const strip = element("section", "wb-school");
  strip.setAttribute("aria-label", "School today");
  strip.append(element("h3", "wb-week-title", "School today"));
  const list = element("ul", "wb-school-list");
  list.append(...lines.map((line) => element("li", "wb-school-line", line)));
  strip.append(list);
  return strip;
}

/** The sheet's insides for one answer from the hub: the board itself, with its tray. */
export function boardViewOf(board, now = Date.now()) {
  const crew = crewInOrder(board);
  const surface = element("div", "wb-board");
  if (crew.length === 0) {
    surface.append(element("p", "wb-blank", "Board's clean. Nobody's picked goals yet."), brainLink());
    return [surface, trayOf()];
  }
  const busy = crew.filter((member) => (member.goals ?? []).length > 0);
  const picking = crew.filter((member) => (member.goals ?? []).length === 0);
  surface.append(weekStripOf(board, now));
  const school = schoolLinesOf(board);
  if (school.length > 0) surface.append(schoolStripOf(school));
  if (busy.length > 0) {
    const list = element("ul", "wb-crew");
    list.append(...busy.map((member) => memberRowOf(member, now)));
    surface.append(list);
  }
  if (picking.length > 0) surface.append(stillPickingOf(picking));
  surface.append(brainLink());
  return [surface, trayOf()];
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
  const card = element("div", "sheet-card wb-card");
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
