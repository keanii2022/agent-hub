// The Whiteboard sheet (step 117, redrawn in step 119 as an actual board the
// robots write on): the crew's own goals and how far along each one is, the
// newest thing they learned, and how often a lesson got used on real work this
// week. Read-only. The server answers /api/whiteboard
// ({ crew: [{ agent, name, goals: [{ goal, kind, steps, done, updated }], newestLesson, usedThisWeek, learnedThisWeek, madeThisWeek }],
//   schoolToday: [{ agent, name, at, line, headline }] }). Step 130 made it read in a glance: one sentence, three
// counts, a face per school run and a ring per member, each tapping open to the details.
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

/** One word for where a member's at: every goal done, something moved this week, or nothing lately. */
export function moodOf(member, now = Date.now()) {
  const goals = member.goals ?? [];
  if (goals.length === 0) return "new";
  if (goals.every(isDone)) return "done";
  return goals.some((goal) => movedLately(goal, now)) ? "cooking" : "quiet";
}

/** "big-bro" is "Big Bro" when the hub didn't send a name. */
export const nameOf = (who) => who?.name || String(who?.agent ?? "").split("-").filter(Boolean).map((part) => part[0].toUpperCase() + part.slice(1)).join(" ");

/** The whole board in one sentence: who studied today and whether goals are moving. */
export function headlineOf(board, now = Date.now()) {
  const crew = Array.isArray(board?.crew) ? board.crew : [];
  const studied = Array.isArray(board?.schoolToday) ? board.schoolToday.length : 0;
  const goals = crew.flatMap((member) => member.goals ?? []);
  const moved = goals.filter((goal) => movedLately(goal, now)).length;
  const bits = [studied > 0 ? `${studied} studied today` : "Nobody's been to school today"];
  if (goals.length === 0) bits.push("no goals picked yet");
  else if (moved > 0) bits.push(`${moved} goal${moved === 1 ? "" : "s"} moved this week`);
  else bits.push("goals haven't moved in a week");
  return bits.join(" · ");
}

/** The week's learning, real work first: lessons learned, things made, lessons put to use. */
export function learningOf(board) {
  const crew = Array.isArray(board?.crew) ? board.crew : [];
  const sum = (field) => crew.reduce((total, member) => total + (Number(member[field]) || 0), 0);
  return { learned: sum("learnedThisWeek"), made: sum("madeThisWeek"), used: sum("usedThisWeek") };
}

/** "2h ago", "5m ago", "just now". */
function agoOf(at, now) {
  const minutes = Math.round((now - Date.parse(at)) / 60_000);
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 2) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  return `${Math.round(minutes / 60)}h ago`;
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

/** A ring of how far a member's goals are along, the robot standing inside it. */
function ringOf(member, now) {
  const goals = member.goals ?? [];
  const steps = goals.reduce((sum, goal) => sum + (Number(goal.steps) || 0), 0);
  const done = goals.reduce((sum, goal) => sum + Math.min(Number(goal.done) || 0, Number(goal.steps) || 0), 0);
  const share = steps > 0 ? done / steps : 0;
  const ring = element("span", "wb-ring");
  ring.dataset.mood = moodOf(member, now);
  const parts = [["circle", { cx: 32, cy: 32, r: 29, fill: "none", stroke: "currentColor", "stroke-opacity": 0.16, "stroke-width": 4, "stroke-dasharray": goals.length === 0 ? "3 5" : "none" }]];
  if (share > 0) parts.push(["circle", { class: "wb-ring-fill", cx: 32, cy: 32, r: 29, fill: "none", stroke: "var(--ring)", "stroke-width": 4, "stroke-linecap": "round", pathLength: 100, "stroke-dasharray": `${Math.max(2, share * 100)} 100`, transform: "rotate(-90 32 32)" }]);
  ring.append(drawing(64, 64, "wb-ring-art", parts), robotOf(member.agent));
  if (goals.some(isDone)) ring.append(starOf("wb-avatar-star"));
  return { ring, words: goals.length === 0 ? "no goals yet" : `goals ${done} of ${steps} steps` };
}

/** Opens one detail panel per grid, right under the row of the tile that was tapped. */
function openUnder(grid, tile, fill) {
  const wasOpen = tile.getAttribute("aria-expanded") === "true";
  grid.querySelector(".wb-detail")?.remove();
  for (const other of grid.querySelectorAll("[aria-expanded]")) other.setAttribute("aria-expanded", "false");
  if (wasOpen) return;
  const items = [...grid.children];
  const columns = getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean).length || 1;
  const at = items.indexOf(tile.parentElement);
  const rowEnd = Math.min(items.length - 1, Math.floor(at / columns) * columns + columns - 1);
  const panel = element("li", "wb-detail");
  panel.id = `${grid.id}-detail`;
  fill(panel);
  items[rowEnd].after(panel);
  tile.setAttribute("aria-expanded", "true");
  tile.setAttribute("aria-controls", panel.id);
}

/** One crew member: robot in their goal ring, name, this week's lessons and makes; taps open their goals. */
export function memberTileOf(member, index, grid, now = Date.now()) {
  const goals = member.goals ?? [];
  const item = element("li", "wb-tile-spot");
  item.style.setProperty("--i", String(index));
  const tile = element("button", "wb-tile");
  tile.type = "button";
  tile.setAttribute("aria-expanded", "false");
  const { ring, words } = ringOf(member, now);
  const learned = Number(member.learnedThisWeek) || 0;
  const made = Number(member.madeThisWeek) || 0;
  const counts = element("span", "wb-counts");
  counts.append(element("span", learned > 0 ? "wb-count-on" : "", `${learned} learned`), element("span", made > 0 ? "wb-count-on" : "", `${made} made`));
  tile.append(ring, pixelWords("wb-name", nameOf(member), 1), counts);
  tile.setAttribute("aria-label", `${nameOf(member)}: ${learned} lessons and ${made} things made this week, ${words}`);
  tile.addEventListener("click", () => openUnder(grid, tile, (panel) => {
    panel.append(element("p", "wb-detail-who", nameOf(member)));
    if (goals.length === 0) panel.append(element("p", "wb-detail-said", "Hasn't picked goals yet."));
    else {
      const list = element("ul", "wb-goals");
      list.append(...goals.map(goalRowOf));
      panel.append(list);
    }
    if (member.newestLesson) panel.append(element("p", "wb-detail-side", `Latest lesson: ${member.newestLesson}`));
    const used = Number(member.usedThisWeek) || 0;
    if (used > 0) panel.append(element("p", "wb-detail-side", `Put a lesson to use ${used}× this week`));
  }));
  item.append(tile);
  return item;
}

/** One face from today's school: robot, name and a few words; tap for the whole lesson. */
function faceOf(run, index, grid, now) {
  const item = element("li", "wb-tile-spot");
  item.style.setProperty("--i", String(index));
  const face = element("button", "wb-face");
  face.type = "button";
  face.setAttribute("aria-expanded", "false");
  if (index === 0) face.dataset.latest = "yes";
  const avatar = element("span", "wb-face-bot");
  avatar.append(robotOf(run.agent));
  const words = element("span", "wb-face-words");
  words.append(pixelWords("wb-face-name", nameOf(run), 1), element("span", "wb-face-headline", run.headline || run.line));
  face.append(avatar, words);
  const lesson = run.line.replace(/^learned\s+/i, "");
  face.addEventListener("click", () => openUnder(grid, face, (panel) => {
    const who = element("p", "wb-detail-who", nameOf(run));
    if (run.at) who.append(element("span", "wb-detail-when", agoOf(run.at, now)));
    panel.append(who, element("p", "wb-detail-said", lesson.charAt(0).toUpperCase() + lesson.slice(1)));
  }));
  item.append(face);
  return item;
}

function sectionOf(title, className) {
  const section = element("section", className);
  section.setAttribute("aria-label", title);
  section.append(element("h3", "wb-title", title));
  return section;
}

function learningStripOf(board) {
  const week = learningOf(board);
  const strip = sectionOf("This week", "wb-week");
  const stats = element("dl", "wb-stats");
  for (const [count, words, tone] of [[week.learned, "lessons learned", "learning"], [week.made, "things made", "my own growth"], [week.used, "put to use", "money"]]) {
    const stat = element("div", "wb-stat");
    stat.style.setProperty("--ink", kindOf(tone).colour);
    if (count === 0) stat.dataset.zero = "yes";
    const number = element("dd", "wb-stat-number");
    showPixelText(number, String(count), { scales: [3], roomOf: () => 200 });
    stat.append(element("dt", "wb-stat-words", words), number);
    stats.append(stat);
  }
  strip.append(stats);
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
  const headline = element("p", "wb-headline");
  headline.append(...headlineOf(board, now).split(" · ").flatMap((bit, index) => [...(index > 0 ? [element("span", "wb-headline-dot", " · ")] : []), element("span", "wb-headline-bit", bit)]));
  surface.append(headline, learningStripOf(board));
  const runs = (Array.isArray(board?.schoolToday) ? board.schoolToday : []).filter((run) => typeof run?.agent === "string" && typeof run?.line === "string");
  if (runs.length > 0) {
    const school = sectionOf("School today", "wb-school");
    const faces = element("ul", "wb-faces");
    faces.id = "wb-faces";
    faces.append(...runs.map((run, index) => faceOf(run, index, faces, now)));
    school.append(faces);
    surface.append(school);
  }
  const team = sectionOf("The crew", "wb-team");
  const tiles = element("ul", "wb-tiles");
  tiles.id = "wb-tiles";
  tiles.append(...crew.map((member, index) => memberTileOf(member, index + runs.length, tiles, now)));
  team.append(tiles);
  surface.append(team, brainLink());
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
