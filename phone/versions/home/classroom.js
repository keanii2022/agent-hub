// The classroom: the crew's faces in a row, and the desk of whoever's picked.
// A desk is proof, not prose: goals as keys that light up per step done (tap a
// lit one to see what earned it), the quiz trend as an arrow, and then vs now
// as two cards with the winner lit. Everything comes from GET /api/classroom.

import { button, make } from "./api.js";
import { faceOf, nameOf, paint } from "./people.js";
import { dayOf, topicWordsOf } from "./training.js";

const SVG = "http://www.w3.org/2000/svg";
const DAY_MS = 86_400_000;
const WHY_LETTERS = 110;

const TREND = {
  better: { words: "getting better", way: "up" },
  same: { words: "same", way: "flat" },
  worse: { words: "slipped", way: "down" },
  "not enough yet": { words: "not enough yet", way: "none" },
};

function svg(tag, attributes = {}, ...children) {
  const made = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) made.setAttribute(key, String(value));
  made.append(...children);
  return made;
}

const membersOf = (classroom) => (Array.isArray(classroom?.crew) ? classroom.crew : []);

const proofOf = (member) => (member.goals ?? []).flatMap((goal) => goal.proof ?? []);

function newestProofAt(member) {
  return Math.max(0, ...proofOf(member).map((proof) => Date.parse(proof.at)).filter(Number.isFinite));
}

/** "creations/five-second-test" or "creations/calm-card.svg" -> "Five second test" / "Calm card". */
export function pieceWordsOf(ref) {
  const last = String(ref ?? "").split("/").filter(Boolean).at(-1) ?? "";
  return topicWordsOf(last.replace(/\.[a-z0-9]+$/i, ""));
}

/** What earned a step, in one plain line. Built from the kind, never the raw note (it carries file paths and run ids). */
export function proofWordsOf(proof) {
  if (proof.kind === "creation") return `Made “${pieceWordsOf(proof.ref)}”`;
  if (proof.kind === "exam") return "Aced the role check";
  return "Used a lesson on a real job";
}

/** The judge's reason, first sentence only, cut short on a word. */
export function shortWhyOf(why) {
  const flat = String(why ?? "").replace(/\s+/g, " ").trim();
  const first = /^.*?[.!?](?=\s|$)/.exec(flat)?.[0] ?? flat;
  const clipped = first.length <= WHY_LETTERS ? first : `${first.slice(0, first.lastIndexOf(" ", WHY_LETTERS)).replace(/[\s,;:]+$/, "")}…`;
  return clipped === "" ? "" : clipped[0].toUpperCase() + clipped.slice(1);
}

// ---- the way in, under Crew chat on the buddy list

/** The Classroom row. Lit when someone earned a step in the last day. */
export function classroomRowOf(classroom, { current, open, now = Date.now() }) {
  const members = membersOf(classroom);
  const freshest = members.map((member) => ({ member, at: newestProofAt(member) })).sort((one, other) => other.at - one.at);
  const recent = freshest.find((each) => each.at > 0 && now - each.at < DAY_MS);
  const line = recent ? `${nameOf(recent.member.name)} earned a step` : "";
  const row = button("buddy classroom-row", "", () => open({ kind: "classroom", agent: recent?.member.name ?? null }), line ? `Classroom: ${line}` : "Classroom");
  if (current) row.setAttribute("aria-current", "true");
  const faces = make("span", "stack");
  faces.setAttribute("aria-hidden", "true");
  for (const { member } of freshest.slice(0, 3)) faces.append(faceOf(member.name, { size: 28 }));
  const words = make("span", "buddy-words");
  words.append(make("b", "", "Classroom"), make("span", "buddy-line", line));
  row.append(faces, words);
  if (recent) row.dataset.live = "yes";
  return row;
}

// ---- the room: faces with a ring of how far their goals have come

function ringOf(member) {
  const goals = member.goals ?? [];
  const steps = goals.reduce((sum, goal) => sum + goal.steps, 0);
  const done = goals.reduce((sum, goal) => sum + Math.min(goal.done, goal.steps), 0);
  const share = steps > 0 ? Math.round((done / steps) * 100) : 0;
  const ring = svg("svg", { class: "seat-ring", viewBox: "0 0 72 72", "aria-hidden": "true", focusable: "false" }, svg("circle", { class: "seat-track", cx: 36, cy: 36, r: 33, pathLength: 100 }));
  if (share > 0) ring.append(svg("circle", { class: "seat-fill", cx: 36, cy: 36, r: 33, pathLength: 100, "stroke-dasharray": `${share} 100`, transform: "rotate(-90 36 36)" }));
  return { ring, done, steps };
}

function seatOf(member, picked, pick, order) {
  const { ring, done, steps } = ringOf(member);
  const label = `${nameOf(member.name)}, ${member.level > 0 ? `level ${member.level}` : "new"}${steps > 0 ? `, ${done} of ${steps} goal steps` : ""}`;
  const seat = button("seat", "", () => pick(member.name), label);
  seat.setAttribute("aria-pressed", String(picked));
  seat.style.setProperty("--i", String(order));
  const disc = paint(make("span", "seat-disc"), member.name);
  disc.append(ring, faceOf(member.name, { size: 56 }));
  const tag = make("span", "seat-tag", member.level > 0 ? `Lv ${member.level}` : "new");
  if (member.level === 0) tag.dataset.fresh = "yes";
  seat.append(disc, make("span", "seat-name", nameOf(member.name)), tag);
  return seat;
}

// ---- the desk

function levelLineOf(member) {
  const box = make("div", "desk-level");
  if (member.level === 0) {
    box.dataset.fresh = "yes";
    box.append(make("span", "desk-new", "New"), make("p", "desk-hint", "First level: use one lesson on a real job."));
    return box;
  }
  const span = Math.max(1, member.nextLevelAt - member.levelStartsAt);
  const fill = make("span", "bar-fill");
  fill.style.setProperty("--fill", `${Math.round(((member.provenUses - member.levelStartsAt) / span) * 100)}%`);
  const bar = make("span", "bar");
  bar.append(fill);
  const toGo = member.nextLevelAt - member.provenUses;
  const stamp = make("span", "level-stamp");
  stamp.append(make("span", "level-word", "Level"), " ", make("b", "level-num", String(member.level)));
  box.append(stamp, bar, make("p", "desk-hint", `${toGo} more real ${toGo === 1 ? "win" : "wins"} to level ${member.level + 1}`));
  return box;
}

function goalOf(goal, index) {
  const row = make("li", "desk-goal");
  row.style.setProperty("--g", String(index));
  const head = make("div", "desk-goal-head");
  head.append(make("span", "desk-goal-name", goal.goal), make("span", "desk-goal-count", `${Math.min(goal.done, goal.steps)}/${goal.steps}`));
  const keys = make("div", "steps");
  keys.setAttribute("aria-label", `${goal.done} of ${goal.steps} steps done`);
  const said = make("p", "step-proof");
  said.setAttribute("aria-live", "polite");
  said.hidden = true;
  const proofs = [...(goal.proof ?? [])].sort((one, other) => Date.parse(one.at) - Date.parse(other.at));
  for (let step = 0; step < goal.steps; step++) {
    const proof = proofs[step];
    const done = step < goal.done && proof !== undefined;
    const key = done
      ? button("step", "", () => {
          const showing = key.getAttribute("aria-expanded") === "true";
          for (const other of keys.querySelectorAll(".step")) other.setAttribute("aria-expanded", "false");
          key.setAttribute("aria-expanded", String(!showing));
          said.hidden = showing;
          if (!showing) {
            said.replaceChildren(make("span", "", proofWordsOf(proof)), make("time", "step-day", dayOf(proof.at.slice(0, 10))));
            said.dataset.kind = proof.kind;
            // Re-run the slide-in each time a different step is opened.
            said.classList.remove("shown");
            void said.offsetWidth;
            said.classList.add("shown");
          }
        }, `Step ${step + 1}: ${proofWordsOf(proof)}`)
      : make("span", "step");
    if (done) key.setAttribute("aria-expanded", "false");
    key.dataset.done = done ? "yes" : "no";
    key.style.setProperty("--s", String(step));
    keys.append(key);
  }
  row.append(head, keys, said);
  return row;
}

function trendOf(exams) {
  const trend = TREND[exams?.verdict] ?? TREND["not enough yet"];
  const box = make("div", "trend");
  box.dataset.way = trend.way;
  const arrow =
    trend.way === "none"
      ? svg("svg", { class: "trend-arrow", viewBox: "0 0 24 24", "aria-hidden": "true", focusable: "false" }, svg("circle", { cx: 12, cy: 12, r: 3 }))
      : svg("svg", { class: "trend-arrow", viewBox: "0 0 24 24", "aria-hidden": "true", focusable: "false" }, svg("path", { d: "M5 12h13M13 6l6 6-6 6" }));
  box.append(arrow, make("span", "trend-words", trend.words));
  return box;
}

function pieceCardOf(ref, when, side, lit) {
  const card = make("div", "piece");
  card.dataset.side = side;
  card.dataset.lit = lit;
  card.append(make("span", "piece-when", side === "older" ? "Then" : "Now"), make("b", "piece-name", pieceWordsOf(ref)));
  if (when) card.append(make("span", "piece-day", when));
  return card;
}

function thenVsNowOf(record) {
  const box = make("div", "tvn");
  box.dataset.winner = record.winner;
  const pair = make("div", "tvn-pair");
  const lit = (side) => (record.winner === side ? "won" : record.winner === "tie" ? "even" : record.winner === "unsure" ? "unsure" : "lost");
  pair.append(pieceCardOf(record.older, "", "older", lit("older")), make("span", "tvn-vs", "vs"), pieceCardOf(record.newer, dayOf(record.at.slice(0, 10)), "newer", lit("newer")));
  box.append(pair);
  if (record.winner === "unsure") box.append(make("p", "tvn-why", "Judge couldn’t decide"));
  else if (record.winner === "tie") box.append(make("p", "tvn-why", "About the same"));
  else {
    const why = shortWhyOf(record.why);
    if (why !== "") box.append(make("p", "tvn-why", why));
  }
  if (record.tooSoon === true) box.append(make("p", "tvn-soon", "Check back next week"));
  return box;
}

function blockOf(title, ...children) {
  const block = make("section", "desk-block");
  block.append(make("h3", "", title), ...children);
  return block;
}

function deskOf(member) {
  const desk = paint(make("div", "desk"), member.name);
  const top = make("div", "desk-top");
  top.append(make("h2", "desk-name", nameOf(member.name)), levelLineOf(member));
  desk.append(top);

  const goals = member.goals ?? [];
  if (goals.length > 0) {
    const list = make("ol", "desk-goals");
    list.append(...goals.map(goalOf));
    desk.append(blockOf("Goals", list));
  }

  const hasExams = (member.exams?.series ?? []).length > 0;
  const latest = (member.thenVsNow ?? [])[0];
  if (hasExams) desk.append(blockOf("Quiz", trendOf(member.exams)));
  if (latest !== undefined) desk.append(blockOf("Then vs now", thenVsNowOf(latest)));

  if (goals.length === 0 && !hasExams && latest === undefined) desk.append(make("p", "desk-empty", "No goals yet."));
  else if (latest === undefined) desk.append(make("p", "desk-quiet", "Then vs now shows up after two things made."));
  return desk;
}

// ---- the window

let stripScroll = 0;

/** Who to show first: the one picked, else whoever earned a step most lately, else the first seat. */
function pickedOf(members, agent) {
  if (members.some((member) => member.name === agent)) return agent;
  const freshest = [...members].sort((one, other) => newestProofAt(other) - newestProofAt(one))[0];
  return freshest?.name ?? null;
}

export function classroomOf(agent, ctx) {
  const members = membersOf(ctx.state.classroom);
  const arriving = document.querySelector("#window .seats") === null;
  const picked = pickedOf(members, agent);

  const frame = make("div", "frame classroom");
  const head = make("header", "window-top");
  const who = make("div", "who");
  who.append(make("h2", "", "Classroom"));
  head.append(button("back", "", ctx.close, "Back to the buddy list"), who);
  frame.append(head);

  const body = make("div", "profile class-body");
  if (members.length === 0) {
    body.append(make("p", "desk-empty", "No one’s been to class yet."));
    frame.append(body);
    return frame;
  }
  const seats = make("div", "seats");
  seats.dataset.arrive = arriving ? "yes" : "no";
  seats.setAttribute("role", "group");
  seats.setAttribute("aria-label", "The crew");
  members.forEach((member, order) => seats.append(seatOf(member, member.name === picked, (name) => ctx.open({ kind: "classroom", agent: name }), order)));
  seats.addEventListener("scroll", () => (stripScroll = seats.scrollLeft), { passive: true });
  if (!arriving) requestAnimationFrame(() => (seats.scrollLeft = stripScroll));
  else stripScroll = 0;

  const member = members.find((each) => each.name === picked);
  body.append(seats);
  if (member !== undefined) body.append(deskOf(member));
  frame.append(body);
  return frame;
}
