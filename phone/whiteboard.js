// The Whiteboard sheet (step 117, redrawn in step 119 as an actual board the
// robots write on): the crew's own goals and how far along each one is, the
// newest thing they learned, and how often a lesson got used on real work this
// week. Read-only. The server answers /api/whiteboard (scripts/hub/whiteboard.ts has the shape: crew with goals,
// lessonTitle, payoffs and askAbout; schoolToday; gallery; payoffsThisWeek; seenAt). POST /api/whiteboard/seen on close.
// Step 130b made it a glance for a phone in one hand: one line of counts, one row per member with at most three chips
// (what they learned, what they made to open, a rule promoted today), goals behind a tap on the face.
// Step 134: opens on only what's new since you last closed it (a Whole day switch shows the rest), lessons that paid
// off on real work said plainly, a swipe strip of what got made, and a tap on a lesson to ask about it in the hall.
// The village's big board opens it (phone/street.js) and draws its scribbles
// from the same answer, so it starts reading on import.

import { agent as village, engine, plaza } from "/village/index.js";
import { lineIcon } from "./line-icons.js";
import { NOTION_PROGRESS } from "./learning.js";
import { showPixelText } from "./pixel-type.js";
import { replyLinesOf } from "/widget/chat.js";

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

const wordsOrNull = (text) => (typeof text === "string" && text.trim() !== "" ? text.trim() : null);

/** "2 paid off this week · 10 studied today · 18 made this week": payoffs lead when there are any. */
export function headlineOf(board, now = Date.now()) {
  const crew = Array.isArray(board?.crew) ? board.crew : [];
  const studied = Array.isArray(board?.schoolToday) ? board.schoolToday.length : 0;
  const made = crew.reduce((total, member) => total + (Number(member.madeThisWeek) || 0), 0);
  const paid = Number(board?.payoffsThisWeek) || 0;
  return [...(paid > 0 ? [`${paid} paid off this week`] : []), `${studied} studied today`, `${made} made this week`];
}

function localDayOf(ms) {
  const day = new Date(ms);
  return `${day.getFullYear()}-${day.getMonth()}-${day.getDate()}`;
}
const isToday = (at, now) => Number.isFinite(Date.parse(at ?? "")) && localDayOf(Date.parse(at)) === localDayOf(now);

/** What a member's row says: today's lesson as its short title, a rule promoted today, lessons that paid off (newest first). */
export function todayOf(member, now = Date.now()) {
  const learnedToday = wordsOrNull(member?.learnedToday);
  const payoffs = [...(Array.isArray(member?.payoffs) ? member.payoffs : [])].sort((one, other) => (Date.parse(other.at) || 0) - (Date.parse(one.at) || 0));
  return {
    learned: learnedToday === null ? null : (wordsOrNull(member?.lessonTitle) ?? learnedToday),
    made: typeof member?.latestMade?.path === "string" && isToday(member.latestMade.at, now) ? member.latestMade.path : null,
    rule: wordsOrNull(member?.newRule),
    payoffs,
  };
}
const didSomething = (today) => today.learned !== null || today.rule !== null || today.payoffs.length > 0;

/** Whether anything of a member's landed after the board was last closed: a school run, a payoff, a creation. */
export function hasNews(member, board) {
  const agent = member?.agent;
  return (
    (board?.schoolToday ?? []).some((run) => run.agent === agent && run.newSinceSeen === true) ||
    (member?.payoffs ?? []).some((payoff) => payoff.newSinceSeen === true) ||
    (board?.gallery ?? []).some((item) => item.agent === agent && item.newSinceSeen === true)
  );
}

/** How many of the crew have something new since you looked. */
export const newCountOf = (board) => (Array.isArray(board?.crew) ? board.crew : []).filter((member) => hasNews(member, board)).length;

/**
 * Who gets a row. "new": only members with news since you looked. "day": everyone who did something, the rest named in one quiet line.
 * Payoffs first (they're the point), then newest doing first.
 */
export function rowsOf(board, now = Date.now(), mode = "day") {
  const crew = Array.isArray(board?.crew) ? board.crew : [];
  const whenOf = (member) => Date.parse(member.lastActive ?? "") || 0;
  const paidOf = (member) => (todayOf(member, now).payoffs.length > 0 ? 1 : 0);
  const shows = (member) => (mode === "new" ? hasNews(member, board) : didSomething(todayOf(member, now)));
  const busy = crew.filter(shows).sort((one, other) => paidOf(other) - paidOf(one) || whenOf(other) - whenOf(one) || one.agent.localeCompare(other.agent));
  const quiet = mode === "new" ? [] : crew.filter((member) => !shows(member)).sort((one, other) => one.agent.localeCompare(other.agent));
  return { busy, quiet };
}

/** "Mello's healthy code reviews caught 2 bugs in BoxCutter". */
export function payoffWordsOf(member, payoff) {
  const lowered = (text) => text.replace(/^[A-Z](?=[a-z])/, (first) => first.toLowerCase());
  const what = lowered(wordsOrNull(payoff?.title) ?? wordsOrNull(payoff?.lesson) ?? "lesson");
  const result = lowered((wordsOrNull(payoff?.result) ?? "paid off").replace(/[.!]+$/, ""));
  const project = wordsOrNull(payoff?.project);
  const where = project !== null && !result.toLowerCase().includes(project.toLowerCase()) ? ` in ${project}` : "";
  return `${nameOf(member)}'s ${what} ${result}${where}`;
}

/** A ring of how far a member's goals are along, the robot standing inside it. */
function ringOf(member, now) {
  const goals = member.goals ?? [];
  const steps = goals.reduce((sum, goal) => sum + (Number(goal.steps) || 0), 0);
  const done = goals.reduce((sum, goal) => sum + Math.min(Number(goal.done) || 0, Number(goal.steps) || 0), 0);
  const share = steps > 0 ? done / steps : 0;
  const ring = element("span", "wb-ring");
  ring.dataset.mood = moodOf(member, now);
  const parts = [["circle", { cx: 32, cy: 32, r: 29, fill: "none", stroke: "currentColor", "stroke-opacity": 0.16, "stroke-width": 5, "stroke-dasharray": goals.length === 0 ? "3 5" : "none" }]];
  if (share > 0) parts.push(["circle", { class: "wb-ring-fill", cx: 32, cy: 32, r: 29, fill: "none", stroke: "var(--ring)", "stroke-width": 5, "stroke-linecap": "round", pathLength: 100, "stroke-dasharray": `${Math.max(2, share * 100)} 100`, transform: "rotate(-90 32 32)" }]);
  ring.append(drawing(64, 64, "wb-ring-art", parts), robotOf(member.agent));
  if (goals.some(isDone)) ring.append(starOf("wb-avatar-star"));
  return { ring, words: goals.length === 0 ? "no goals yet" : `goals ${done} of ${steps} steps` };
}

// ---- a creation, opened: drawings inline, notes as plain rendered text

export const madeAddressOf = (agent, path) => `/api/whiteboard/made/${encodeURIComponent(agent)}/${String(path).split("/").map(encodeURIComponent).join("/")}`;
const PICTURE = /\.(svg|png|jpe?g|gif|webp)$/i;
const TEXT = /\.(md|txt)$/i;

/** One line's words with **bold** and `code`, built as nodes so nothing is read as markup. */
function inlineOf(text) {
  return replyLinesOf(text)[0].parts.map((part) => {
    if (part.kind === "text") return document.createTextNode(part.text);
    return element(part.kind === "bold" ? "strong" : "code", "", part.text);
  });
}

/** A note's markdown as a few plain blocks: headings, lists, paragraphs. */
export function noteBlocksOf(text) {
  const blocks = [];
  let list = null;
  for (const raw of String(text).split("\n")) {
    const line = raw.trimEnd();
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    const item = /^\s*(?:[-*]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) {
      const ordered = /^\s*\d/.test(line);
      if (list === null || (list.tagName === "OL") !== ordered) blocks.push((list = element(ordered ? "ol" : "ul", "wb-note-list")));
      const row = element("li");
      row.append(...inlineOf(item[1]));
      list.append(row);
      continue;
    }
    list = null;
    if (line.trim() === "" || /^(?:-{3,}|\*{3,}|```.*)$/.test(line.trim())) continue;
    const block = element(heading ? "h4" : "p", heading ? "wb-note-head" : "wb-note-text");
    block.append(...inlineOf(heading ? heading[1] : line));
    blocks.push(block);
  }
  return blocks;
}

let openMade = null;

function makeViewer(card) {
  const viewer = element("div", "wb-viewer");
  viewer.hidden = true;
  viewer.setAttribute("role", "dialog");
  viewer.setAttribute("aria-modal", "true");
  viewer.setAttribute("aria-labelledby", "wb-viewer-title");
  const bar = element("header", "wb-viewer-bar");
  const back = element("button", "wb-viewer-back", "Back");
  back.type = "button";
  const title = element("h3", "wb-viewer-title");
  title.id = "wb-viewer-title";
  const body = element("div", "wb-viewer-body");
  bar.append(back, title);
  viewer.append(bar, body);
  card.append(viewer);
  let returnFocus = null;
  const hide = () => {
    if (viewer.hidden) return false;
    viewer.hidden = true;
    body.replaceChildren();
    returnFocus?.focus();
    return true;
  };
  back.addEventListener("click", hide);
  openMade = async (member, path, { url = null, name = null } = {}) => {
    returnFocus = document.activeElement;
    const address = url ?? madeAddressOf(member.agent, path);
    const file = path.split("/").at(-1);
    title.replaceChildren(element("span", "wb-viewer-who", `${nameOf(member)} made`), element("span", "wb-viewer-file", name ?? file));
    viewer.hidden = false;
    back.focus();
    if (PICTURE.test(path)) {
      const picture = element("img", "wb-viewer-picture");
      picture.src = address;
      picture.alt = `${nameOf(member)}'s ${file}`;
      picture.addEventListener("error", () => body.replaceChildren(element("p", "wb-note-text", "Couldn't open this one. Try again in a bit.")));
      body.replaceChildren(picture);
      return;
    }
    if (!TEXT.test(path)) {
      const link = element("a", "wb-viewer-open", `Open ${file}`);
      link.href = address;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      body.replaceChildren(link);
      return;
    }
    body.replaceChildren(element("p", "wb-note-text wb-soft", "Opening…"));
    const text = await fetch(address, { credentials: "same-origin" }).then((response) => (response.ok ? response.text() : null)).catch(() => null);
    if (viewer.hidden) return;
    const note = element("article", "wb-note");
    note.append(...(text === null ? [element("p", "wb-note-text", "Couldn't open this one. Try again in a bit.")] : noteBlocksOf(text)));
    body.replaceChildren(note);
  };
  return hide;
}

// ---- the glance: what's new up top, one row per member, then the gallery

let hideSheet = null;

/** Closes the board and opens the hall with a question about the lesson in the box, ready to edit, not sent. */
function askAbout(member) {
  const draft = wordsOrNull(member?.askAbout?.text);
  if (draft === null) return;
  hideSheet?.({ returnFocus: false });
  document.dispatchEvent(new CustomEvent("whiteboard:ask", { detail: { draft } }));
}

function chipOf(tag, className, words, label) {
  const chip = element(tag, `wb-chip ${className}`);
  if (tag === "button") chip.type = "button";
  const key = element("span", "wb-chip-key", label);
  chip.append(key, element("span", "wb-chip-words", words));
  return chip;
}

/** A few chalk-dust pixels that burst once from a rule promoted today. */
function confetti() {
  const burst = element("span", "wb-confetti");
  burst.setAttribute("aria-hidden", "true");
  return burst;
}

/**
 * A member's row: face in their goal ring and name, today's lesson (tap to ask about it), and any lesson that paid
 * off on real work, said plainly. The whole row is one button for their goals; the taps sit above it.
 */
export function rowOf(member, index, now = Date.now(), { mode = "day", isNew = false } = {}) {
  const today = todayOf(member, now);
  const payoffs = (mode === "new" ? today.payoffs.filter((payoff) => payoff.newSinceSeen === true) : today.payoffs).slice(0, 2);
  const goals = member.goals ?? [];
  const row = element("li", "wb-row");
  row.style.setProperty("--i", String(index));
  if (isNew) row.dataset.new = "yes";
  if (payoffs.length > 0) row.dataset.paid = "yes";
  const { ring, words } = ringOf(member, now);
  ring.setAttribute("aria-hidden", "true");
  if (isNew && mode === "day") ring.append(element("span", "wb-new-dot"));
  const name = pixelWords("wb-name", nameOf(member), 1);
  name.setAttribute("aria-hidden", "true");
  const who = element("button", "wb-who");
  who.type = "button";
  who.setAttribute("aria-expanded", "false");
  who.setAttribute("aria-label", `${nameOf(member)}. ${words}. Show goals`);
  const panel = element("div", "wb-detail");
  panel.id = `wb-detail-${member.agent}`;
  panel.hidden = true;
  who.setAttribute("aria-controls", panel.id);
  const toggle = () => {
    const opening = panel.hidden;
    if (opening && panel.childElementCount === 0) {
      if (today.rule) {
        const rule = element("p", "wb-detail-rule");
        rule.append(element("span", "wb-detail-rule-key", "New rule"), element("span", "", today.rule));
        panel.append(rule);
      }
      if (goals.length === 0) panel.append(element("p", "wb-detail-side", "No goals picked yet."));
      else {
        const list = element("ul", "wb-goals");
        list.append(...goals.map(goalRowOf));
        panel.append(list);
      }
    }
    panel.hidden = !opening;
    who.setAttribute("aria-expanded", String(opening));
    row.dataset.open = opening ? "yes" : "no";
  };
  who.addEventListener("click", toggle);
  const taps = element("div", "wb-taps");
  if (today.rule) {
    const rule = chipOf("button", "wb-chip-rule", "", "New rule");
    rule.setAttribute("aria-label", `See ${nameOf(member)}'s new rule`);
    rule.setAttribute("aria-controls", panel.id);
    rule.addEventListener("click", () => {
      if (panel.hidden) toggle();
      panel.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
    rule.append(confetti());
    taps.append(rule);
  }
  const main = element("div", "wb-row-main");
  main.append(who, ring, name, taps);
  if (today.learned) {
    const canAsk = wordsOrNull(member.askAbout?.text) !== null;
    const learned = chipOf(canAsk ? "button" : "span", "wb-chip-learned", today.learned, "Learned");
    if (canAsk) {
      learned.append(element("span", "wb-ask", "Ask"));
      learned.setAttribute("aria-label", `Ask ${nameOf(member)} about ${today.learned}`);
      learned.addEventListener("click", () => askAbout(member));
    }
    main.append(learned);
  }
  if (payoffs.length > 0) {
    const paid = element("ul", "wb-payoffs");
    paid.setAttribute("aria-label", "Paid off");
    paid.append(...payoffs.map((payoff) => element("li", "wb-payoff", payoffWordsOf(member, payoff))));
    main.append(paid);
  }
  row.append(main, panel);
  return row;
}

/** One thing a member made, as a thumbnail: drawings drawn, notes as a little card with their title. */
function thumbOf(item, index) {
  const cell = element("li", "wb-thumb-cell");
  cell.style.setProperty("--i", String(index));
  const thumb = element("button", "wb-thumb");
  thumb.type = "button";
  thumb.dataset.kind = item.kind;
  thumb.setAttribute("aria-label", `${nameOf(item)} made ${item.title}. Open`);
  const face = element("span", "wb-thumb-face");
  if (item.kind === "svg" || item.kind === "png") {
    const picture = element("img", "wb-thumb-picture");
    picture.alt = "";
    picture.loading = "lazy";
    picture.decoding = "async";
    picture.src = item.url;
    picture.addEventListener("error", () => face.replaceChildren(element("span", "wb-thumb-title", item.title)));
    face.append(picture);
  } else face.append(element("span", "wb-thumb-tag", "Note"), element("span", "wb-thumb-title", item.title));
  if (item.newSinceSeen === true) thumb.dataset.new = "yes";
  thumb.append(face, element("span", "wb-thumb-who", nameOf(item)));
  thumb.addEventListener("click", () => openMade?.(item, item.path, { url: item.url, name: item.title }));
  cell.append(thumb);
  return cell;
}

function galleryOf(items) {
  const section = element("section", "wb-gallery");
  section.setAttribute("aria-label", "What the crew made");
  const label = element("p", "wb-section");
  label.append(element("span", "wb-section-key", "Made"), element("span", "wb-section-count", String(items.length)));
  const strip = element("ul", "wb-strip");
  strip.append(...items.map(thumbOf));
  section.append(label, strip);
  return section;
}

const HOW_IT_WORKS = "They study when there's no work. A lesson becomes a rule after it helps on two real jobs.";

/** The top: what you're looking at, the week's numbers, and the switch between just-new and the whole day. */
function topOf(board, now, mode, newCount, onMode) {
  const top = element("header", "wb-top");
  const heading = element("h3", "wb-heading");
  if (mode === "day") heading.textContent = "The whole day";
  else if (newCount === 0) heading.textContent = "All caught up";
  else if (board?.seenAt == null) heading.textContent = "Here's the day so far";
  else heading.textContent = `${newCount} new since you looked`;
  const switcher = element("button", "wb-mode");
  switcher.type = "button";
  switcher.setAttribute("aria-pressed", String(mode === "day"));
  switcher.textContent = mode === "day" ? (newCount > 0 ? `Just new · ${newCount}` : "Just new") : "Whole day";
  switcher.addEventListener("click", () => onMode?.(mode === "day" ? "new" : "day"));
  const line = element("p", "wb-headline");
  const paid = Number(board?.payoffsThisWeek) || 0;
  line.append(
    ...headlineOf(board, now).flatMap((bit, index) => [
      ...(index > 0 ? [element("span", "wb-headline-dot", " · ")] : []),
      element("span", `wb-headline-bit${index === 0 && paid > 0 ? " wb-headline-paid" : ""}`, bit),
    ]),
  );
  top.append(heading, switcher, line);
  return top;
}

/** The sheet's insides for one answer from the hub: "new" shows only what landed since you last closed it. */
export function boardViewOf(board, now = Date.now(), mode = "new", onMode = null) {
  const surface = element("div", "wb-board");
  surface.dataset.mode = mode;
  const crew = Array.isArray(board?.crew) ? board.crew : [];
  if (crew.length === 0) {
    surface.append(element("p", "wb-blank", "Board's clean. Nobody's here yet."), element("p", "wb-how", HOW_IT_WORKS));
    return [surface];
  }
  const newCount = newCountOf(board);
  surface.append(topOf(board, now, mode, newCount, onMode));
  const { busy, quiet } = rowsOf(board, now, mode);
  if (busy.length > 0) {
    const rows = element("ul", "wb-rows");
    rows.setAttribute("aria-label", mode === "new" ? "New since you looked" : "What the crew did today");
    rows.append(...busy.map((member, index) => rowOf(member, index, now, { mode, isNew: hasNews(member, board) })));
    surface.append(rows);
  } else if (mode === "new") {
    surface.append(element("p", "wb-caught-up", "Nothing new since you looked. The crew's still at it."));
  }
  const gallery = (Array.isArray(board?.gallery) ? board.gallery : []).filter((item) => mode === "day" || item.newSinceSeen === true);
  if (gallery.length > 0) surface.append(galleryOf(gallery));
  if (quiet.length > 0) surface.append(element("p", "wb-quiet", `${quiet.map(nameOf).join(", ")}: nothing new today`));
  surface.append(element("p", "wb-how", HOW_IT_WORKS), brainLink());
  return [surface];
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
  const hideViewer = makeViewer(card);
  sheet.append(card);
  document.body.append(sheet);

  let returnFocus = null;
  let mode = "new";
  let shown = null;
  const render = (answer) => {
    shown = answer;
    body.replaceChildren(...boardViewOf(answer, Date.now(), mode, (next) => {
      mode = next;
      render(shown);
      body.scrollTo({ top: 0 });
    }));
  };
  const hide = ({ returnFocus: giveBack = true } = {}) => {
    if (sheet.hidden) return;
    hideViewer();
    sheet.hidden = true;
    // Closing is "looked": the next open only shows what lands after now.
    fetch("/api/whiteboard/seen", { method: "POST", credentials: "same-origin", keepalive: true }).catch(() => {});
    if (giveBack) returnFocus?.focus();
  };
  hideSheet = hide;
  close.addEventListener("click", () => hide());
  sheet.addEventListener("click", (event) => {
    if (event.target === sheet) hide();
  });
  document.addEventListener("keydown", (event) => {
    if (!sheet.hidden && event.key === "Escape" && !hideViewer()) hide();
  });

  return async () => {
    returnFocus = document.activeElement;
    mode = "new";
    if (board === null) body.replaceChildren(element("p", "sheet-said", "Reading the board..."));
    else render(board);
    sheet.hidden = false;
    close.focus();
    const fresh = await read();
    if (sheet.hidden) return;
    if (fresh === null) {
      if (board === null) body.replaceChildren(element("p", "sheet-said", CANT_REACH_WORDS));
      return;
    }
    const same = JSON.stringify(fresh) === JSON.stringify(board);
    board = fresh;
    for (const listener of listeners) listener(board);
    // Drawing the same answer again would replay every slide-in for nothing.
    if (same && shown !== null) shown = board;
    else render(board);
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
