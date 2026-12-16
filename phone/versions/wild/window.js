// The window on the right (or over the list on a phone): an IM with one
// member, their profile, or the crew chat. Bubbles hold only real words from
// the hub; facts about a member sit on their profile, not in their mouth.

import { agoOf, button, make } from "./api.js";
import { avatarOf, coloursOfMember, nameOf, roleOf } from "./people.js";
import { dollarsOf, hallTurnsOf, lastWordsOf } from "./presence.js";

const PRESENCE_WORDS = { needs: "Waiting on you", online: "Online", away: "Away", idle: "Idle" };
const HALL_SHOWN = 30;

function headOf(ctx, { avatar, title, line, tabs = null }) {
  const head = make("header", "window-top");
  const back = button("pill quiet back", "Back", ctx.close, "Back to the buddy list");
  const who = make("div", "who");
  who.append(make("h2", "", title), make("p", "", line));
  head.append(back, avatar, who);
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
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (text === "") return input.focus();
    go.disabled = true;
    const outcome = await send(text);
    go.disabled = false;
    if (outcome.ok) input.value = "";
    said.textContent = outcome.ok ? "" : outcome.words;
  });
  return form;
}

function theirBubbleOf(agent, text, meta, { showName = false } = {}) {
  const row = make("div", "row them");
  row.append(avatarOf(agent, { size: 30 }));
  const bubble = make("div", "bubble them");
  if (showName) bubble.append(make("span", "from", nameOf(agent)));
  bubble.append(make("p", "", text));
  if (meta !== "") bubble.append(make("span", "meta", meta));
  row.append(bubble);
  return row;
}

const myBubbleOf = (text) => {
  const row = make("div", "row me");
  const bubble = make("div", "bubble me");
  bubble.append(make("p", "", text));
  row.append(bubble);
  return row;
};

function typingOf(agent) {
  const row = make("div", "row them typing");
  if (agent !== null) row.append(avatarOf(agent, { size: 30 }));
  const dots = make("div", "bubble them dots");
  dots.setAttribute("aria-label", "Typing");
  dots.append(make("i"), make("i"), make("i"));
  row.append(dots);
  return row;
}

/** Keani's last message into a project and everything the crew said after it. */
function houseTalkOf(read) {
  const turns = read?.turns ?? [];
  const lastYou = turns.findLastIndex((turn) => turn.who === "you");
  if (lastYou === -1) return null;
  const replies = turns.slice(lastYou + 1).filter((turn) => turn.who === "agent" && typeof turn.text === "string" && turn.text.trim() !== "");
  return { you: turns[lastYou].text, replies };
}

// ---- an IM with one member

const clockOf = (at) => new Date(at).toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" }).replace(" ", "").toLowerCase();

/** When the hub last saw them, in plain words. Only real times; none means no time shown. */
function seenWordsOf(person) {
  if (person.jobs.length > 0) return `on ${person.jobs[0].project} now`;
  const asked = person.waiting.find((caller) => caller.waitedMs !== null);
  if (asked !== undefined) return `asked ${clockOf(Date.now() - asked.waitedMs)}`;
  if (person.activeAt === null) return person.presence === "idle" ? "idle" : "away";
  const today = new Date(person.activeAt).toDateString() === new Date().toDateString();
  return `last seen ${today ? clockOf(person.activeAt) : agoOf(person.activeAt)}`;
}

/** The empty top of a chat: one warm glow in their colour, like a vending machine in an empty mall, and one line. */
function liminalOf(agents, words) {
  const space = make("div", "liminal");
  space.setAttribute("aria-hidden", "true");
  const [light, deep] = coloursOfMember(agents[0]);
  space.style.setProperty("--light", light);
  space.style.setProperty("--deep", deep);
  space.append(make("span", "liminal-glow"), make("p", "liminal-line", words));
  return space;
}

export function imOf(agent, ctx) {
  const person = ctx.people.get(agent);
  const frame = make("div", "frame");
  frame.append(headOf(ctx, { avatar: avatarOf(agent, { size: 44, presence: person.presence }), title: nameOf(agent), line: person.presence === "online" ? person.line : PRESENCE_WORDS[person.presence], tabs: tabsOf(ctx, agent, "im") }));

  const talk = make("div", "talk");
  talk.append(liminalOf([agent], `${nameOf(agent)} · ${seenWordsOf(person)}`));
  if (person.presence === "away") talk.append(make("p", "system away-message", person.line));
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
  if (talk.querySelector(".row, .ask") === null) talk.append(make("p", "empty", `Nothing new from ${nameOf(agent)}.`));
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

// ---- their profile: what they've learned, made and proved

function statOf(label, value) {
  const stat = make("div", "stat");
  stat.append(make("b", "", String(value)), make("span", "", label));
  return stat;
}

function barOf(goal) {
  const row = make("div", "goal");
  const words = make("div", "goal-words");
  words.append(make("span", "", goal.goal), make("span", "goal-kind", goal.kind));
  const meter = make("meter");
  meter.min = 0;
  meter.max = Math.max(1, goal.steps);
  meter.value = Math.min(goal.done, goal.steps);
  meter.setAttribute("aria-label", `${goal.done} of ${goal.steps} steps`);
  row.append(words, meter, make("span", "goal-count", `${goal.done}/${goal.steps}`));
  return row;
}

function sectionOf(title, ...children) {
  const section = make("section", "panel");
  section.append(make("h3", "", title), ...children);
  return section;
}

export function profileOf(agent, ctx) {
  const person = ctx.people.get(agent);
  const roster = ctx.state.hall?.roster?.find((member) => member.agent === agent);
  const frame = make("div", "frame");
  frame.append(headOf(ctx, { avatar: avatarOf(agent, { size: 44, presence: person.presence }), title: nameOf(agent), line: roleOf(agent, roster?.role ?? ""), tabs: tabsOf(ctx, agent, "profile") }));

  const body = make("div", "profile");
  const hero = make("div", "hero");
  hero.append(avatarOf(agent, { size: 96, presence: person.presence }), make("p", "hero-line", person.line));
  body.append(hero);

  const member = person.member;
  if (member !== undefined) {
    const stats = make("div", "stats");
    stats.append(statOf("learned this week", member.learnedThisWeek ?? 0), statOf("used on real work", member.usedThisWeek ?? 0), statOf("made", member.madeThisWeek ?? 0));
    body.append(stats);
    // The newest lesson and where lessons paid off are one story: what they learned and what it did.
    const lesson = [];
    if (member.newestLesson) lesson.push(make("p", "big", member.newestLesson));
    for (const payoff of member.payoffs.slice(0, 3)) {
      const row = make("div", "payoff");
      const same = payoff.title === member.newestLesson || payoff.lesson === member.newestLesson;
      if (!same) row.append(make("b", "", payoff.title ?? payoff.lesson));
      row.append(make("span", "", `Used on ${payoff.project}: ${payoff.result}`), make("span", "meta", agoOf(payoff.at)));
      lesson.push(row);
    }
    if (lesson.length > 0) body.append(sectionOf(member.newestLesson ? "Newest lesson" : "Where it paid off", ...lesson));
    if (member.newRule) body.append(sectionOf("New rule", make("p", "", typeof member.newRule === "string" ? member.newRule : (member.newRule.rule ?? ""))));
    if (member.goals.length > 0) body.append(sectionOf("Goals", ...member.goals.map(barOf)));
  }

  const made = (ctx.state.whiteboard?.gallery ?? []).filter((piece) => piece.agent === agent && piece.kind !== "md").slice(0, 4);
  if (made.length > 0) {
    const shelf = make("div", "made");
    for (const piece of made) {
      const figure = make("figure");
      const image = make("img");
      image.alt = piece.title;
      // A piece that won't load becomes its title on their colour, never a blank tile.
      image.addEventListener("error", () => image.replaceWith(make("span", "made-title", piece.title)));
      image.src = piece.url;
      figure.style.setProperty("--light", coloursOfMember(agent)[0]);
      figure.style.setProperty("--deep", coloursOfMember(agent)[1]);
      figure.append(image, make("figcaption", "", piece.title));
      shelf.append(figure);
    }
    body.append(sectionOf("Made", shelf));
  }

  const learning = (ctx.state.learning?.crew ?? []).find((each) => each.agent === agent);
  const proof = learning?.proof;
  if (proof?.latest) {
    const latest = proof.latest;
    const check = make("p", "big", `${latest.passed} of ${latest.total} with lessons`);
    const without = typeof latest.without === "number" ? [make("p", "meta", `${latest.without} of ${latest.total} without them`)] : [];
    body.append(sectionOf("Role check", check, ...without));
  }
  for (const note of (proof?.notes ?? []).slice(-2)) body.append(sectionOf("Your note", make("p", "", note.note), ...(note.rule ? [make("p", "meta", `Now a rule: ${note.rule.rule}`)] : [])));
  if ((learning?.entries ?? []).length > 0) {
    body.append(
      sectionOf(
        "Their log",
        ...learning.entries.slice(0, 3).map((entry) => {
          const row = make("div", "payoff");
          row.append(make("b", "", entry.topic || entry.date), make("span", "meta", entry.date));
          return row;
        }),
      ),
    );
  }

  if (agent === "benjamin" && ctx.state.money?.set === true) {
    body.append(
      sectionOf(
        "Money lanes",
        ...ctx.state.money.lanes.map((lane) => {
          const row = make("div", "payoff");
          row.append(make("b", "", lane.name), make("span", "", `${dollarsOf(lane.sales ?? 0)} in · ${dollarsOf(lane.costs ?? 0)} out · ${dollarsOf(lane.profit ?? 0)} profit`), make("span", "meta", lane.next ? `Next: ${nameOf(lane.next.who)} ${lane.next.what}` : lane.status));
          return row;
        }),
      ),
    );
  }
  if (agent === "carmina") {
    const broken = (ctx.state.workshop?.items ?? []).filter((item) => item.paused !== true);
    if (broken.length > 0) body.append(sectionOf("What broke", ...broken.slice(0, 5).map((item) => brokenRowOf(item, ctx))));
  }

  if (body.children.length === 1) body.append(make("p", "empty", `${nameOf(agent)} hasn't logged anything yet.`));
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
    seat.append(avatarOf(person.agent, { size: 40, presence: person.presence }), make("span", "", nameOf(person.agent)));
    strip.append(seat);
  }
  return strip;
}

export function groupOf(ctx, prefill) {
  const hall = ctx.state.hall;
  const frame = make("div", "frame");
  const faces = make("span", "stack");
  faces.setAttribute("aria-hidden", "true");
  for (const agent of facesOfRoom(hall, [...ctx.people.keys()]).slice(0, 3)) faces.append(avatarOf(agent, { size: 28 }));
  const topic = hall?.topic?.title ? `Topic: ${hall.topic.title}` : `${ctx.people.size} in the room`;
  frame.append(headOf(ctx, { avatar: faces, title: "Crew chat", line: topic }), roomStripOf(ctx));

  const talk = make("div", "talk");
  const online = [...ctx.people.values()].filter((person) => person.presence === "online").length;
  talk.append(liminalOf(["hexx"], online > 0 ? `The crew · ${online} online` : "The crew"));
  const turns = hallTurnsOf(hall).slice(-HALL_SHOWN);
  for (const turn of turns) talk.append(turn.who === "you" ? myBubbleOf(turn.text) : theirBubbleOf(turn.agent, turn.text, agoOf(turn.at), { showName: true }));
  if (hall?.answering === true) talk.append(typingOf(null));
  if (turns.length === 0 && hall?.answering !== true) talk.append(make("p", "empty", "Say hi. The whole crew hears it."));
  frame.append(talk);
  frame.append(composerOf({ placeholder: "Message the crew", keep: "hall", prefill, send: (text) => ctx.talkToHall(text) }));
  return frame;
}

