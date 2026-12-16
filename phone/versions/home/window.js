// The window beside the list (or over it on a phone): an IM with one member,
// their profile, or the crew chat. Bubbles hold only real words from the hub;
// facts about a member sit on their profile, not in their mouth.

import { agoOf, button, make } from "./api.js";
import { statsOf } from "./levels.js";
import { play } from "./chime.js";
import { faceOf, nameOf, paint, roleOf, standeeOf } from "./people.js";
import { dollarsOf, hallTurnsOf, lastWordsOf } from "./presence.js";

const SVG = "http://www.w3.org/2000/svg";
const PRESENCE_WORDS = { needs: "Waiting on you", online: "Online", away: "Away", idle: "Idle" };
const HALL_SHOWN = 30;
// Opening a chat walks the last few lines in one after another; older ones are already there.
const WALK_IN = 5;
const WALK_STEP_MS = 260;
// A gap this long between two lines gets its own time stamp, like a new sitting.
const NEW_SITTING_MS = 25 * 60_000;

function headOf(ctx, { face, title, line, tabs = null }) {
  const head = make("header", "window-top");
  const who = make("div", "who");
  who.append(make("h2", "", title), make("p", "", line));
  head.append(button("back", "", ctx.close, "Back to the buddy list"), face, who);
  if (tabs !== null) head.append(tabs);
  return head;
}

function tabsOf(ctx, agent, showing) {
  const tabs = make("div", "tabs");
  tabs.setAttribute("role", "tablist");
  for (const [view, words] of [
    ["im", "Chat"],
    ["profile", "Profile"],
  ]) {
    const tab = button("tab", words, () => ctx.open({ kind: view, agent }));
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", String(view === showing));
    tabs.append(tab);
  }
  return tabs;
}

function composerOf({ placeholder, keep, prefill = "", send }) {
  const form = make("form", "composer");
  const input = make("input");
  input.placeholder = placeholder;
  input.maxLength = 4000;
  input.dataset.keep = keep;
  input.setAttribute("aria-label", placeholder);
  if (prefill !== "") input.value = prefill;
  const go = make("button", "pill send", "Send");
  go.type = "submit";
  const said = make("p", "said");
  said.setAttribute("aria-live", "polite");
  form.append(input, go, said);
  // The line under what you type firms up as you write; empty, it fades back.
  const trackTyping = () => {
    form.style.setProperty("--typed", String(Math.min(1, input.value.trim().length / 48)));
    form.dataset.typing = input.value.trim() === "" ? "no" : "yes";
  };
  input.addEventListener("input", trackTyping);
  trackTyping();
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (text === "") return input.focus();
    go.disabled = true;
    const outcome = await send(text);
    go.disabled = false;
    if (outcome.ok) input.value = "";
    trackTyping();
    said.textContent = outcome.ok ? "" : outcome.words;
  });
  return form;
}

function theirBubbleOf(agent, text, meta, { showName = false, followOn = false } = {}) {
  const row = make("div", "row them");
  row.dataset.agent = agent;
  // A second line in a row from the same member hangs under the first: one bust, one name.
  if (followOn) row.dataset.follow = "yes";
  row.append(faceOf(agent, { size: showName ? 40 : 34 }));
  const bubble = make("div", "bubble them");
  if (showName && !followOn) bubble.append(make("span", "from", nameOf(agent)));
  bubble.append(make("p", "", text));
  if (meta !== "") bubble.append(make("span", "meta", meta));
  row.append(bubble);
  return row;
}

function myBubbleOf(text) {
  const row = make("div", "row me");
  const bubble = make("div", "bubble me");
  bubble.append(make("p", "", text));
  row.append(bubble);
  return row;
}

function typingOf(agent) {
  const row = make("div", "row them typing");
  if (agent !== null) row.append(faceOf(agent, { size: 34 }));
  const dots = make("div", "bubble them dots");
  dots.setAttribute("role", "status");
  dots.setAttribute("aria-label", agent === null ? "The crew is typing" : `${nameOf(agent)} is typing`);
  dots.append(make("i"), make("i"), make("i"));
  if (agent === null) dots.append(make("span", "dots-words", "the crew's on it"));
  row.append(dots);
  return row;
}

/**
 * Marks which lines are new since this room was last drawn. A fresh open walks
 * the last few in one at a time; a redraw only brings in what just arrived, and
 * a crew line arriving with the room open gets the soft chime.
 */
function walkIn(talk, room) {
  const before = document.querySelector(`#window .talk[data-room="${CSS.escape(room)}"]`);
  const rows = [...talk.querySelectorAll(":scope > .row:not(.typing), :scope > .ask, :scope > .away-message")];
  talk.dataset.room = room;
  talk.dataset.count = String(rows.length);
  const seen = before === null ? null : Number(before.dataset.count);
  const fresh = seen === null || !Number.isFinite(seen);
  const from = fresh ? Math.max(0, rows.length - WALK_IN) : seen;
  let step = 0;
  let theyTalked = false;
  for (const row of rows.slice(from)) {
    row.dataset.arrive = fresh ? "open" : "new";
    row.style.setProperty("--walk", `${step++ * WALK_STEP_MS}ms`);
    if (!fresh && row.classList.contains("them")) theyTalked = true;
  }
  const typing = talk.querySelector(":scope > .typing");
  if (typing !== null && fresh) typing.style.setProperty("--walk", `${step * WALK_STEP_MS}ms`);
  if (theyTalked) {
    talk.dataset.replied = "yes";
    play("reply");
  }
  // Land on the newest line once the room is on screen; on a redraw, follow new lines only if you were already at the bottom.
  const atBottom = before === null || before.scrollHeight - before.scrollTop - before.clientHeight < 80;
  if (fresh || (atBottom && rows.length > seen)) requestAnimationFrame(() => talk.scrollTo({ top: talk.scrollHeight, behavior: fresh ? "instant" : "smooth" }));
}

/** Keani's last message into a project and everything the crew said after it. */
function houseTalkOf(read) {
  const turns = read?.turns ?? [];
  const lastYou = turns.findLastIndex((turn) => turn.who === "you");
  if (lastYou === -1) return null;
  const replies = turns.slice(lastYou + 1).filter((turn) => turn.who === "agent" && typeof turn.text === "string" && turn.text.trim() !== "");
  return { you: turns[lastYou].text, replies };
}

/** "9:41pm" today, "Tue 9:41pm" this week, "Dec 3" before that. */
function sittingOf(at) {
  const days = (Date.now() - at) / 86_400_000;
  if (new Date(at).toDateString() === new Date().toDateString()) return clockOf(at);
  if (days < 6) return `${new Date(at).toLocaleDateString("en", { weekday: "short" })} ${clockOf(at)}`;
  return new Date(at).toLocaleDateString("en", { month: "short", day: "numeric" });
}

const clockOf = (at) => new Date(at).toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" }).replace(" ", "").toLowerCase();

/** When the hub last saw them, in plain words. Only real times. */
function seenWordsOf(person) {
  if (person.jobs.length > 0) return `on ${person.jobs[0].project} now`;
  const asked = person.waiting.find((caller) => caller.waitedMs !== null);
  if (asked !== undefined) return `asked ${clockOf(Date.now() - asked.waitedMs)}`;
  if (person.activeAt === null) return PRESENCE_WORDS[person.presence].toLowerCase();
  const today = new Date(person.activeAt).toDateString() === new Date().toDateString();
  return `last seen ${today ? clockOf(person.activeAt) : agoOf(person.activeAt)}`;
}

function svg(tag, attributes = {}, ...children) {
  const made = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) made.setAttribute(key, String(value));
  made.append(...children);
  return made;
}

/** An empty spot: a door left ajar, drawn in white outline with a hatched shadow, and one line. */
export function quietOf(words) {
  const box = make("div", "quiet");
  const hatch = svg("pattern", { id: `hatch-${(quietOf.made = (quietOf.made ?? 0) + 1)}`, width: 5, height: 5, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, svg("line", { x1: 0, y1: 0, x2: 0, y2: 5, stroke: "#fff", "stroke-width": 1.2, "stroke-opacity": 0.45 }));
  const id = hatch.getAttribute("id");
  const art = svg(
    "svg",
    { viewBox: "0 0 120 100", class: "quiet-art", "aria-hidden": "true", focusable: "false" },
    svg("defs", {}, hatch),
    svg("path", { d: "M44 18h44v74H44Z", fill: `url(#${id})`, transform: "translate(6 5)" }),
    svg("path", { d: "M44 18h44v74H44Z", fill: "#14181a" }),
    svg("path", { d: "M44 18h44v74H44Z", fill: "none", stroke: "#fff", "stroke-width": 2, "stroke-linejoin": "round" }),
    svg("path", { d: "M44 18l26 8v74l-26-8Z", fill: "#14181a", stroke: "#fff", "stroke-width": 2, "stroke-linejoin": "round" }),
    svg("circle", { cx: 64, cy: 62, r: 2.2, fill: "#fff" }),
    svg("path", { d: "M50 92 L22 98 M88 92 L112 98", stroke: "#fff", "stroke-width": 2, "stroke-linecap": "round" }),
    svg("path", { d: "M72 30h12v58H72Z", fill: "#E4243B", "fill-opacity": 0.85 }),
  );
  box.append(art, make("p", "quiet-line", words));
  return box;
}

// ---- an IM with one member

export function imOf(agent, ctx) {
  const person = ctx.people.get(agent);
  const frame = make("div", "frame");
  frame.append(headOf(ctx, { face: faceOf(agent, { size: 44, presence: person.presence }), title: nameOf(agent), line: person.presence === "online" ? person.line : PRESENCE_WORDS[person.presence], tabs: tabsOf(ctx, agent, "im") }));

  const talk = make("div", "talk");
  talk.append(make("p", "stamp-time", `${nameOf(agent)} · ${seenWordsOf(person)}`));
  if (person.presence === "away") talk.append(make("p", "away-message", person.line));
  for (const house of person.jobs) {
    const read = ctx.state.reads.get(house.project);
    const said = houseTalkOf(read);
    if (said !== null) {
      talk.append(myBubbleOf(said.you));
      for (const reply of said.replies.slice(-3)) talk.append(theirBubbleOf(reply.agent, reply.short ?? reply.text, house.project));
      if (read.running === true) talk.append(typingOf(agent));
      continue;
    }
    const words = lastWordsOf(read);
    if (words !== null && words.agent === agent) talk.append(theirBubbleOf(agent, words.short ?? words.text, house.project));
  }
  const asking = ctx.callers.filter((each) => each.from === agent);
  talk.append(...ctx.pastThreads(agent, new Set(asking.map((caller) => caller.key))));
  for (const caller of asking) talk.append(ctx.askThread(caller));
  if (talk.querySelector(".row, .ask") === null) talk.append(quietOf(`Nothing new from ${nameOf(agent)}.`));
  walkIn(talk, `im:${agent}`);
  frame.append(talk);

  const job = person.jobs[0] ?? null;
  // While an ask waits, answering it is the one thing to do here.
  if (person.waiting.length > 0) return frame;
  if (job !== null) {
    frame.append(composerOf({ placeholder: `Message ${nameOf(agent)} on ${job.project}`, keep: `house:${job.project}`, send: (text) => ctx.talkToHouse(job.project, text) }));
  } else {
    const nudge = make("div", "composer nudge");
    nudge.append(button("pill", `Ask ${nameOf(agent)} in crew chat`, () => ctx.open({ kind: "group", prefill: `@${nameOf(agent)} ` })));
    frame.append(nudge);
  }
  return frame;
}

// ---- their profile: a character-select stage, then what they learned, made and proved

export function levelStampOf(level, className = "") {
  const stamp = make("span", `level-stamp ${className}`.trim());
  stamp.append(make("span", "level-word", className.includes("small") ? "Lv" : "Level"), " ", make("b", "level-num", String(level)));
  return stamp;
}

function barsOf(member, all) {
  const shown = statsOf(member, all);
  if (shown.length === 0) return make("p", "fresh", "Fresh. No lessons yet");
  const list = make("dl", "stats");
  for (const stat of shown) {
    const fill = make("span", "bar-fill");
    fill.style.setProperty("--fill", `${Math.min(100, Math.round((stat.value / Math.max(1, stat.max)) * 100))}%`);
    const bar = make("span", "bar");
    bar.append(fill);
    const value = make("dd");
    value.append(bar, make("span", "stat-num", stat.words));
    const row = make("div", "stat");
    row.append(make("dt", "", stat.label), value);
    list.append(row);
  }
  return list;
}

function goalOf(goal) {
  const row = make("div", "goal");
  const words = make("div", "goal-words");
  words.append(make("span", "", goal.goal), make("span", "goal-count", `${goal.done}/${goal.steps}`));
  const fill = make("span", "bar-fill");
  fill.style.setProperty("--fill", `${Math.round((Math.min(goal.done, goal.steps) / Math.max(1, goal.steps)) * 100)}%`);
  const bar = make("span", "bar");
  bar.setAttribute("role", "img");
  bar.setAttribute("aria-label", `${goal.done} of ${goal.steps} steps`);
  bar.append(fill);
  row.append(words, bar);
  return row;
}

function sectionOf(title, ...children) {
  const section = make("section", "panel");
  section.append(make("h3", "", title), ...children);
  return section;
}

function stageOf(agent, person, character, ctx) {
  const stage = paint(make("div", "stage"), agent);
  stage.dataset.presence = person.presence;
  const slab = make("span", "slab");
  slab.setAttribute("aria-hidden", "true");
  const pedestal = make("span", "pedestal");
  pedestal.setAttribute("aria-hidden", "true");
  const card = make("div", "stage-words");
  const roster = ctx.state.hall?.roster?.find((member) => member.agent === agent);
  card.append(levelStampOf(character.level), make("h3", "stage-name", nameOf(agent)), make("p", "stage-role", roleOf(agent, roster?.role ?? "")));
  const status = make("p", "stage-line");
  status.dataset.presence = person.presence;
  status.textContent = person.line;
  card.append(status, barsOf(character, [...ctx.levels.values()]));
  if (character.points > 0) card.append(make("p", "to-next", `${character.toNext} XP to level ${character.level + 1}`));
  stage.append(slab, pedestal, standeeOf(agent), card);
  return stage;
}

export function profileOf(agent, ctx) {
  const person = ctx.people.get(agent);
  const character = ctx.levels.get(agent);
  const frame = make("div", "frame");
  frame.append(headOf(ctx, { face: faceOf(agent, { size: 36, presence: person.presence }), title: nameOf(agent), line: PRESENCE_WORDS[person.presence], tabs: tabsOf(ctx, agent, "profile") }));

  const body = make("div", "profile");
  body.append(stageOf(agent, person, character, ctx));

  const member = person.member;
  if (member !== undefined) {
    // The newest lesson and where lessons paid off are one story: what they learned and what it did.
    const lesson = [];
    if (member.newestLesson) lesson.push(make("p", "big", member.newestLesson));
    for (const payoff of (member.payoffs ?? []).slice(0, 3)) {
      const row = make("div", "payoff");
      const same = payoff.title === member.newestLesson || payoff.lesson === member.newestLesson;
      if (!same) row.append(make("b", "", payoff.title ?? payoff.lesson));
      row.append(make("span", "", `Used on ${payoff.project}: ${payoff.result}`), make("span", "meta", agoOf(payoff.at)));
      lesson.push(row);
    }
    if (lesson.length > 0) body.append(sectionOf(member.newestLesson ? "Newest lesson" : "Where it paid off", ...lesson));
    if (member.newRule) body.append(sectionOf("New rule", make("p", "", typeof member.newRule === "string" ? member.newRule : (member.newRule.rule ?? ""))));
    if ((member.goals ?? []).length > 0) body.append(sectionOf("Goals", ...member.goals.map(goalOf)));
  }

  const made = (ctx.state.whiteboard?.gallery ?? []).filter((piece) => piece.agent === agent && piece.kind !== "md").slice(0, 4);
  if (made.length > 0) {
    const shelf = make("div", "made");
    for (const piece of made) {
      const figure = paint(make("figure"), agent);
      const image = make("img");
      image.alt = piece.title;
      // A piece that won't load becomes its title on their colour, never a blank tile.
      image.addEventListener("error", () => image.replaceWith(make("span", "made-title", piece.title)));
      image.src = piece.url;
      figure.append(image, make("figcaption", "", piece.title));
      shelf.append(figure);
    }
    body.append(sectionOf("Made", shelf));
  }

  const learning = (ctx.state.learning?.crew ?? []).find((each) => each.agent === agent);
  const latest = learning?.proof?.latest;
  if (latest) {
    const check = make("p", "big", `${latest.passed} of ${latest.total} with lessons`);
    const without = typeof latest.without === "number" ? [make("p", "meta", `${latest.without} of ${latest.total} without them`)] : [];
    body.append(sectionOf("Role check", check, ...without));
  }
  for (const note of (learning?.proof?.notes ?? []).slice(-2)) body.append(sectionOf("Your note", make("p", "", note.note), ...(note.rule ? [make("p", "meta", `Now a rule: ${note.rule.rule}`)] : [])));

  if (agent === "benjamin" && ctx.state.money?.set === true) {
    body.append(
      sectionOf(
        "Money lanes",
        ...(ctx.state.money.lanes ?? []).map((lane) => {
          const row = make("div", "payoff");
          row.append(make("b", "", lane.name), make("span", "mono", `${dollarsOf(lane.sales ?? 0)} in · ${dollarsOf(lane.costs ?? 0)} out · ${dollarsOf(lane.profit ?? 0)} profit`), make("span", "meta", lane.next ? `Next: ${nameOf(lane.next.who)} ${lane.next.what}` : lane.status));
          return row;
        }),
      ),
    );
  }
  if (agent === "carmina") {
    const broken = (ctx.state.workshop?.items ?? []).filter((item) => item.paused !== true);
    if (broken.length > 0) body.append(sectionOf("What broke", ...broken.slice(0, 5).map((item) => brokenRowOf(item, ctx))));
  }

  frame.append(body);
  const nudge = make("div", "composer nudge");
  const ask = member?.askAbout?.text ?? `@${nameOf(agent)} `;
  nudge.append(button("pill", member?.askAbout ? "Ask about their lesson" : `Ask ${nameOf(agent)} in crew chat`, () => ctx.open({ kind: "group", prefill: ask })));
  frame.append(nudge);
  return frame;
}

function brokenRowOf(item, ctx) {
  const row = make("div", "payoff broken");
  row.append(make("b", "", item.title), make("span", "meta", `${item.count > 1 ? `${item.count} times · ` : ""}${agoOf(item.lastAt)}`));
  const said = make("span", "said");
  said.setAttribute("aria-live", "polite");
  const fix = button("pill small", "Fix this", async () => {
    fix.disabled = true;
    const outcome = await ctx.fixThis(item.id);
    said.textContent = outcome.words;
    if (!outcome.ok) fix.disabled = false;
  });
  row.append(fix, said);
  return row;
}

// ---- the crew chat (the hall)

/** Who spoke last in the crew chat, newest first, then everyone else. */
export function facesOfRoom(hall, crew) {
  const speakers = hallTurnsOf(hall).filter((turn) => turn.who === "agent").map((turn) => turn.agent).reverse();
  return [...new Set([...speakers, ...crew])];
}

/** Everyone in the room along the top, each with their dot; a tap opens their IM. */
function roomStripOf(ctx) {
  const strip = make("div", "room-strip");
  strip.setAttribute("aria-label", "In the room");
  for (const person of ctx.people.values()) {
    const seat = button("seat", "", () => ctx.open({ kind: "im", agent: person.agent }), `${nameOf(person.agent)}: ${person.line}`);
    seat.dataset.presence = person.presence;
    seat.append(faceOf(person.agent, { size: 38, presence: person.presence }), make("span", "", nameOf(person.agent)));
    strip.append(seat);
  }
  return strip;
}

export function groupOf(ctx, prefill) {
  const hall = ctx.state.hall;
  const frame = make("div", "frame");
  const faces = make("span", "stack");
  faces.setAttribute("aria-hidden", "true");
  for (const agent of facesOfRoom(hall, [...ctx.people.keys()]).slice(0, 3)) faces.append(faceOf(agent, { size: 26 }));
  const online = [...ctx.people.values()].filter((person) => person.presence === "online" || person.presence === "needs").length;
  const turns = hallTurnsOf(hall).slice(-HALL_SHOWN);
  const around = online > 0 ? `${online} around` : "Everyone hears it";
  // A topic that only repeats a line already on screen says nothing new.
  const topic = hall?.topic?.title ?? "";
  const line = topic !== "" && !turns.some((turn) => turn.text === topic) ? `${topic} · ${around.toLowerCase()}` : around;
  frame.append(headOf(ctx, { face: faces, title: "Crew chat", line }), roomStripOf(ctx));

  const talk = make("div", "talk");
  let lastAt = null;
  let lastVoice = null;
  // Only the newest crew line says how long ago; the stamps carry the rest.
  const newestCrew = turns.findLast((turn) => turn.who !== "you");
  for (const turn of turns) {
    const at = Date.parse(turn.at);
    if (Number.isFinite(at) && (lastAt === null || at - lastAt > NEW_SITTING_MS)) {
      talk.append(make("p", "stamp-time", sittingOf(at)));
      lastVoice = null;
    }
    if (Number.isFinite(at)) lastAt = at;
    const voice = turn.who === "you" ? "you" : turn.agent;
    talk.append(turn.who === "you" ? myBubbleOf(turn.text) : theirBubbleOf(turn.agent, turn.text, turn === newestCrew ? agoOf(turn.at) : "", { showName: true, followOn: voice === lastVoice }));
    lastVoice = voice;
  }
  if (hall?.answering === true) talk.append(typingOf(null));
  if (turns.length === 0 && hall?.answering !== true) talk.append(quietOf("Say hi. The whole crew hears it."));
  walkIn(talk, "hall");
  frame.append(talk);
  frame.append(composerOf({ placeholder: "Message the crew", keep: "hall", prefill, send: (text) => ctx.talkToHall(text) }));
  return frame;
}
