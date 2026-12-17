// The classroom: the crew's faces in a row, and the desk of whoever's picked.
// A desk is proof, not prose: goals as keys that light up per step done (tap a
// lit one to see what earned it), the quiz trend as an arrow, and then vs now
// as two cards with the winner lit. Up top, the school side in plain words:
// grade, help, next checkpoint, the report card's marks on each goal, the
// whole record one tap away, and the saved parent conference as plain text.
// Everything comes from GET /api/classroom.

import { button, get, make } from "./api.js";
import { faceOf, nameOf, paint } from "./people.js";
import { dayOf, topicWordsOf } from "./training.js";

const SVG = "http://www.w3.org/2000/svg";
const DAY_MS = 86_400_000;
const WHY_LETTERS = 110;

const MARKS = ["beginning", "developing", "meeting", "exceeding"];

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
  return topicWordsOf(last.replace(/\.[a-z0-9]+$/i, "")).replace(/\b(ux|ui|3d|ai)\b/gi, (word) => word.toUpperCase());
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

const capital = (words) => (words === "" ? "" : words[0].toUpperCase() + words.slice(1));

/** An ISO time as the owner's own day: "Jan 13". */
export function localDayOf(iso) {
  // A bare date is already the owner's day; new Date() would read it as UTC midnight and slip a day back.
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(iso ?? ""))) return dayOf(iso);
  const at = new Date(iso);
  if (!Number.isFinite(at.getTime())) return "";
  const pad = (number) => String(number).padStart(2, "0");
  return dayOf(`${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`);
}

export const helpWordsOf = (tier) => (tier === 2 ? "Extra help" : "Regular");

/** Grade, help and the next checkpoint, each as a value over a quiet label. Only what the office has on record. */
export function standingOf(member) {
  const cells = [];
  if (member.stage?.name) cells.push({ key: "grade", label: member.stage.band === "Career" ? "Career" : "Grade", value: member.stage.name });
  if (member.tier === 1 || member.tier === 2) cells.push({ key: "help", label: "Help", value: helpWordsOf(member.tier), lit: member.tier === 2 });
  const checkpoint = member.checkpoint;
  if (checkpoint?.start) cells.push(checkpoint.open ? { key: "checkpoint", label: "Checkpoint open", value: `Till ${dayOf(checkpoint.end)}`, lit: true } : { key: "checkpoint", label: "Next checkpoint", value: dayOf(checkpoint.start) });
  return cells.filter((cell) => cell.value !== "");
}

/** folder.md as a few plain parts: headings, lines and list items, no markdown marks. */
export function recordPartsOf(text) {
  return String(text ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("<!--") && !/^#\s/.test(line))
    .map((line) => {
      // The folder names pieces by path and days by ISO date; the phone says them as words.
      const plain = (words) =>
        words
          .replace(/[*`]+/g, "")
          .replace(/\b[\w-]+(?:\/[\w.-]+)+/g, (path) => pieceWordsOf(path))
          .replace(/\b\d{4}-\d{2}-\d{2}\b/g, (day) => dayOf(day) || day)
          .replace(/ \((?:Early|Elementary|Middle|High|College|Career)\)/g, "")
          .trim();
      if (/^#{2,}\s/.test(line)) return { kind: "head", words: plain(line.replace(/^#+\s*/, "")) };
      if (/^[-*]\s/.test(line)) return { kind: "item", words: plain(line.slice(2)) };
      return { kind: "line", words: plain(line) };
    });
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
  if (!(member.level > 0)) tag.dataset.fresh = "yes";
  seat.append(disc, make("span", "seat-name", nameOf(member.name)), tag);
  return seat;
}

// ---- the desk

const countOf = (value) => (Number.isFinite(value) ? value : 0);

function levelLineOf(member) {
  const box = make("div", "desk-level");
  const level = countOf(member.level);
  if (level <= 0) {
    box.dataset.fresh = "yes";
    box.append(make("span", "desk-new", "New"), make("p", "desk-hint", "First level: use one lesson on a real job."), ...uncheckedNoteOf(member));
    return box;
  }
  const proven = countOf(member.provenUses);
  const startsAt = countOf(member.levelStartsAt);
  const nextAt = countOf(member.nextLevelAt);
  const span = Math.max(1, nextAt - startsAt);
  const fill = make("span", "bar-fill");
  fill.style.setProperty("--fill", `${Math.min(100, Math.max(0, Math.round(((proven - startsAt) / span) * 100)))}%`);
  const bar = make("span", "bar");
  bar.append(fill);
  const toGo = Math.max(1, nextAt - proven);
  const stamp = make("span", "level-stamp");
  stamp.append(make("span", "level-word", "Level"), " ", make("b", "level-num", String(level)));
  box.append(stamp, bar, make("p", "desk-hint", `${toGo} more real ${toGo === 1 ? "win" : "wins"} to level ${level + 1}`), ...uncheckedNoteOf(member));
  return box;
}

/** A quiet line when a logged win had no real job behind it, so a level that didn't move doesn't look broken. */
function uncheckedNoteOf(member) {
  const count = countOf(member.unchecked);
  return count > 0 ? [make("p", "desk-unchecked", `${count} logged ${count === 1 ? "win" : "wins"} didn't check out`)] : [];
}

function markOf(graded) {
  const rank = MARKS.indexOf(graded.mark);
  const box = make("span", "mark");
  box.dataset.mark = graded.mark;
  const notches = make("span", "notches");
  notches.setAttribute("aria-hidden", "true");
  MARKS.forEach((_, at) => {
    const notch = make("span", "notch");
    notch.dataset.on = at <= rank ? "yes" : "no";
    notches.append(notch);
  });
  box.append(notches, make("span", "mark-word", capital(graded.label ?? graded.mark)));
  return box;
}

function goalOf(goal, index, graded) {
  const row = make("li", "desk-goal");
  row.style.setProperty("--g", String(index));
  const head = make("div", "desk-goal-head");
  const named = make("div", "desk-goal-named");
  named.append(make("span", "desk-goal-name", goal.goal));
  if (graded !== undefined && MARKS.includes(graded.mark)) named.append(markOf(graded));
  const count = make("span", "desk-goal-count", `${Math.min(goal.done, goal.steps)}/${goal.steps}`);
  // The keys' group label already says the count; "2/4" would be read as "two slash four".
  count.setAttribute("aria-hidden", "true");
  head.append(named, count);
  const keys = make("div", "steps");
  keys.setAttribute("role", "group");
  keys.setAttribute("aria-label", `${goal.goal}, ${Math.min(goal.done, goal.steps)} of ${goal.steps} steps done`);
  const said = make("p", "step-proof");
  said.setAttribute("aria-live", "polite");
  said.hidden = true;
  const proofs = [...(goal.proof ?? [])].sort((one, other) => (Date.parse(one.at) || 0) - (Date.parse(other.at) || 0));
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
            said.replaceChildren(make("span", "", proofWordsOf(proof)), make("time", "step-day", localDayOf(proof.at)));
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

function thenVsNowOf(record, judgeTrusted) {
  // The hub notes when its judge hasn't passed its own check yet; until then its pick isn't shown as a win.
  const unchecked = judgeTrusted === false || Boolean(record.judgeNote);
  const winner = unchecked ? "unsure" : record.winner;
  const box = make("div", "tvn");
  box.dataset.winner = winner;
  const pair = make("div", "tvn-pair");
  const lit = (side) => (winner === side ? "won" : winner === "tie" ? "even" : winner === "unsure" ? "unsure" : "lost");
  pair.append(pieceCardOf(record.older, "", "older", lit("older")), make("span", "tvn-vs", "vs"), pieceCardOf(record.newer, localDayOf(record.at), "newer", lit("newer")));
  box.append(pair);
  if (unchecked) box.append(make("p", "tvn-why", "Judge is still being checked"));
  else if (record.winner === "unsure") box.append(make("p", "tvn-why", "Judge couldn’t decide"));
  else if (record.winner === "tie") box.append(make("p", "tvn-why", "About the same"));
  else {
    const why = shortWhyOf(record.why);
    if (why !== "") box.append(make("p", "tvn-why", why));
  }
  if (record.tooSoon === true) box.append(make("p", "tvn-soon", "Check back next week"));
  return box;
}

function blockOf(title, what, ...children) {
  const block = make("section", "desk-block");
  block.append(make("h3", "", title), make("p", "desk-what", what), ...children);
  return block;
}

function standingStripOf(member) {
  const cells = standingOf(member);
  if (cells.length === 0) return null;
  const strip = make("dl", "standing");
  for (const cell of cells) {
    const box = make("div", "stand");
    box.dataset.key = cell.key;
    if (cell.lit) box.dataset.lit = "yes";
    box.append(make("dd", "stand-value", cell.value), make("dt", "stand-label", cell.label));
    strip.append(box);
  }
  return strip;
}

function recordOf(member) {
  const parts = recordPartsOf(member.folder);
  if (parts.length === 0) return null;
  const box = make("div", "record");
  const sheet = make("div", "record-sheet");
  sheet.id = `record-${member.name}`;
  sheet.hidden = true;
  let list = null;
  for (const part of parts) {
    if (part.kind === "item") {
      if (list === null) sheet.append((list = make("ul", "record-list")));
      list.append(make("li", "", part.words));
      continue;
    }
    list = null;
    sheet.append(part.kind === "head" ? make("h4", "record-head", part.words) : make("p", "record-line", part.words));
  }
  const toggle = button("record-toggle", "", () => {
    const open = toggle.getAttribute("aria-expanded") !== "true";
    toggle.setAttribute("aria-expanded", String(open));
    sheet.hidden = !open;
  });
  toggle.setAttribute("aria-expanded", "false");
  toggle.setAttribute("aria-controls", sheet.id);
  toggle.append(make("span", "record-toggle-words", "Whole record"), make("span", "record-toggle-hint", "every grade, kept for life"));
  box.append(toggle, sheet);
  return box;
}

// ---- the parent conference: the newest report-day rundown, as plain text to read or read aloud

let talkOpen = false;

export function conferenceOf(conference, picked) {
  const text = String(conference?.text ?? "").trim();
  if (text === "") return null;
  const paragraphs = text.split(/\n\s*\n/).map((each) => each.trim()).filter(Boolean);
  const card = make("section", "talk");
  const body = make("div", "talk-body");
  body.id = "talk-body";
  const toggle = button("talk-top", "", () => {
    talkOpen = !talkOpen;
    toggle.setAttribute("aria-expanded", String(talkOpen));
    card.dataset.open = talkOpen ? "yes" : "no";
    more.textContent = talkOpen ? "Less" : "Read it all";
  });
  toggle.setAttribute("aria-expanded", String(talkOpen));
  toggle.setAttribute("aria-controls", body.id);
  const title = make("span", "talk-title");
  title.append(make("b", "", "Parent conference"), make("span", "talk-day", localDayOf(conference.at)));
  const more = make("span", "talk-more", talkOpen ? "Less" : "Read it all");
  toggle.append(title, more);
  // Closed, it shows the picked member's paragraph (else the first) as a two-line teaser.
  const name = nameOf(picked ?? "");
  const here = Math.max(0, paragraphs.findIndex((paragraph) => name !== "" && paragraph.startsWith(`${name} `)));
  paragraphs.forEach((paragraph, at) => {
    const said = make("p", "talk-said", paragraph);
    if (at === here) said.dataset.here = "yes";
    body.append(said);
  });
  card.dataset.open = talkOpen ? "yes" : "no";
  card.append(toggle, body);
  return card;
}

function deskOf(member) {
  const desk = paint(make("div", "desk"), member.name);
  const top = make("div", "desk-top");
  top.append(make("h2", "desk-name", nameOf(member.name)));
  const standing = standingStripOf(member);
  if (standing !== null) top.append(standing);
  top.append(levelLineOf(member), make("p", "desk-what", "Level is practice: real jobs where it used a lesson and you didn't have to fix anything."));
  desk.append(top);

  const goals = member.goals ?? [];
  const card = member.reportCard;
  const marks = new Map((card?.goals ?? []).map((graded) => [graded.id, graded]));
  if (goals.length > 0) {
    const list = make("ol", "desk-goals");
    list.append(...goals.map((goal, index) => goalOf(goal, index, marks.get(goal.id))));
    const block = blockOf("Goals", "What it's working toward, step by step.", list);
    if (card?.window?.start && card.window.end) {
      const span = make("span", "card-span", `Report card ${localDayOf(card.window.start)} to ${localDayOf(card.window.end)}`);
      block.querySelector("h3").append(span);
    }
    desk.append(block);
  }

  const hasExams = (member.exams?.series ?? []).length > 0;
  const latest = (member.thenVsNow ?? [])[0];
  if (hasExams) desk.append(blockOf("Quiz", "Skill: the same test, retaken over time, with no internet. Going up means it's getting better.", trendOf(member.exams)));
  if (latest !== undefined) desk.append(blockOf("Then vs now", "Growth: a judge with no internet picks between its old and new work without knowing which is which.", thenVsNowOf(latest, member.judgeTrusted)));

  if (goals.length === 0 && !hasExams && latest === undefined) desk.append(make("p", "desk-empty", "No goals yet."));
  else if (latest === undefined) desk.append(make("p", "desk-quiet", "Then vs now shows up after two things made."));
  const record = recordOf(member);
  if (record !== null) desk.append(record);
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
  frame.append(body);
  // The home poll leaves the classroom null when /api/classroom failed; an empty crew is a real answer.
  if (ctx.state.classroom === null || ctx.state.classroom === undefined) {
    body.append(unreachableOf(agent, ctx));
    return frame;
  }
  if (members.length === 0) {
    body.append(make("p", "desk-empty", "No one’s been to class yet."));
    return frame;
  }
  try {
    roomOf(body, members, picked, arriving, ctx);
  } catch (error) {
    // One odd record must not take the whole window (and its back button) down with it.
    console.error("classroom render failed", error);
    body.replaceChildren(make("p", "desk-empty", "Part of the classroom couldn’t be shown."));
  }
  return frame;
}

function unreachableOf(agent, ctx) {
  const box = make("div", "class-unreachable");
  const said = make("p", "desk-empty", "Can’t reach the classroom right now.");
  said.setAttribute("aria-live", "polite");
  const retry = button("class-retry", "Try again", async () => {
    retry.disabled = true;
    try {
      ctx.state.classroom = await get("classroom");
      ctx.open({ kind: "classroom", agent });
    } catch {
      said.textContent = "Still can’t reach it. It fills in when the hub answers.";
      retry.disabled = false;
    }
  });
  box.append(said, retry);
  return box;
}

function roomOf(body, members, picked, arriving, ctx) {
  const seats = make("div", "seats");
  seats.dataset.arrive = arriving ? "yes" : "no";
  seats.setAttribute("role", "group");
  seats.setAttribute("aria-label", "The crew");
  members.forEach((member, order) => seats.append(seatOf(member, member.name === picked, (name) => ctx.open({ kind: "classroom", agent: name }), order)));
  seats.addEventListener("scroll", () => (stripScroll = seats.scrollLeft), { passive: true });
  if (!arriving) requestAnimationFrame(() => (seats.scrollLeft = stripScroll));
  else stripScroll = 0;

  const member = members.find((each) => each.name === picked);
  const talk = conferenceOf(ctx.state.classroom?.conference, picked);
  if (talk !== null) body.append(talk);
  body.append(seats);
  if (member !== undefined) body.append(deskOf(member));
}
