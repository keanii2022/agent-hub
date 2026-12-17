// Home: the crew as a buddy list in an empty mall at night. One big line on
// top says what needs Keani, with one button. Below, the list folds into
// AIM groups: waiting on you, online, away (with real away messages), idle.
// Asks arrive as IMs with a 3-second Undo; level-ups are revealed once; a
// whoever is talking stands over the chat. Everything comes from the hub.

import { at, button, get, make, post, whenUnpaired } from "./api.js";
import { askThreadOf } from "./answer.js";
import { play, setSound, soundIsOn } from "./chime.js";
import { growthOf, levelsOf, markSeen, nextReveal } from "./levels.js";
import { speakerStageOf } from "./speaker.js";
import { mallOf } from "./mall.js";
import { CREW, faceOf, nameOf, paint, roleOf, standeeOf } from "./people.js";
import { dollarsOf, hallTurnsOf, isOnTheJob, presenceOf } from "./presence.js";
import { trainingOf } from "./training.js";
import { classroomOf, classroomRowOf } from "./classroom.js";
import { facesOfRoom, groupOf, imOf, levelStampOf, profileOf } from "./window.js";
import { walkersOf } from "./walkers.js";

const FAST_MS = 4000;
const TALKING_MS = 2000;
const SLOW_MS = 60_000;
const CARDS_MS = 120_000;
const GLOW_MS = 6000;
const TOAST_MS = 3500;
const FOLD_KEY = "home-folded";
const GROUPS = [
  ["needs", "Waiting on you"],
  ["online", "Online"],
  ["away", "Away"],
  ["idle", "Idle"],
];

const $ = (id) => document.getElementById(id);
const wide = matchMedia("(min-width: 1000px)");
const still = matchMedia("(prefers-reduced-motion: reduce)");

const state = { houses: [], asks: [], reads: new Map(), cards: new Map(), money: null, whiteboard: null, learning: null, classroom: null, workshop: null, hall: null };
let fastReady = false;
let slowReady = false;
let reachable = true;
let view = null;
let growth = null;
const answers = new Map();
const threads = new Map();
const glowing = new Set();
let before = null;
let listSig = "";
let heroSig = "";
let windowSig = "";
let firstList = true;

// ---- who's talking: their bust stands over the chat

const speakerStage = speakerStageOf();
const walkers = walkersOf();
$("hero").prepend(walkers.root);

/** In an IM, the member you're talking to. In the crew chat, the last one who spoke; nobody yet, the crew who are around. */
function showSpeakerFor(shown, ctx) {
  if (shown.kind === "im") return speakerStage.show(shown.agent);
  const last = hallTurnsOf(ctx.state.hall).findLast((turn) => turn.who === "agent")?.agent ?? null;
  const around = [...ctx.people.values()].filter((person) => person.presence === "online" || person.presence === "needs").map((person) => person.agent);
  speakerStage.show(last, around);
}

// ---- talking to the crew

async function sendAndFollow(path, body) {
  try {
    const outcome = await post(path, body);
    if (outcome?.sent === false || typeof outcome?.reason === "string") return { ok: false, words: outcome.reason ?? "The crew didn't get that." };
    setTimeout(pollFast, 600);
    return { ok: true, words: "" };
  } catch {
    return { ok: false, words: "Can't reach the hub. Nothing was sent." };
  }
}

async function fixThis(id) {
  try {
    const outcome = await post("workshop/fix", { id });
    if (outcome?.sent !== true) return { ok: false, words: outcome?.reason ?? "The crew didn't get that." };
    setTimeout(pollFast, 600);
    return { ok: true, words: `Sent to the crew in ${outcome.house ?? "the hub"}.` };
  } catch {
    return { ok: false, words: "Can't reach the hub. Nothing was sent." };
  }
}

function crewNow() {
  const roster = state.hall?.roster ?? [];
  return roster.length > 0 ? roster.map((member) => member.agent) : CREW;
}

function contextNow() {
  const crew = crewNow();
  const { people, callers } = presenceOf(state, crew, answers);
  const levels = levelsOf(state.learning, state.classroom, crew);
  if (growth === null && state.classroom !== null) growth = growthOf(levels);
  return {
    state,
    people,
    callers,
    levels,
    open,
    close: () => open(null),
    talkToHall: (text) => sendAndFollow("hall/send", { text }),
    talkToHouse: (project, text) => sendAndFollow(`houses/${at(project)}/send`, { message: text }),
    fixThis,
    /** Threads Keani answered here whose ask the hub has since closed: they stay in the chat for this visit. */
    pastThreads: (agent, open) => [...threads.values()].filter((thread) => thread.dataset.from === agent && thread.dataset.answered === "yes" && !open.has(thread.dataset.key)),
    // The same thread element stays put across redraws, so a picked choice or a half-written note survives a poll.
    askThread(caller) {
      if (!threads.has(caller.key)) {
        threads.set(
          caller.key,
          askThreadOf(caller, {
            answered: (words) => {
              answers.set(caller.key, words);
              setTimeout(pollFast, 300);
              render();
            },
          }),
        );
      }
      return threads.get(caller.key);
    },
  };
}

function open(next) {
  view = next;
  windowSig = "";
  if (next?.kind === "profile") seeGrowthOf(next.agent);
  render();
  if (next !== null) $("window").querySelector(".talk, .profile")?.scrollTo?.({ top: 0 });
}

/** Opening someone's profile is looking at their level-up: it stops being news. */
function seeGrowthOf(agent) {
  const grown = (growth ?? []).find((each) => each.member.agent === agent);
  if (grown === undefined) return;
  markSeen(grown.member);
  growth = growth.filter((each) => each !== grown);
  listSig = "";
  heroSig = "";
}

// ---- the one big line

const namesOf = (agents) => {
  const names = agents.map(nameOf);
  return names.length <= 2 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
};

/** How each member says "I need you", in their own voice. The what stays behind the tap. */
const NEED_LINES = {
  mars: "Yo. Need you a sec.",
  benjamin: "Bro. Need you real quick.",
  "big-bro": "Got one. Let's get it.",
  carmina: "Yo, come look.",
  hexx: "Need you. Quick one.",
  jig: "Hey. I need you on this.",
  maya: "Found something. Need you.",
  mello: "Need your call.",
  neo: "Come here. Need you.",
  sora: "Need your eye.",
};

function heroOf(ctx) {
  if (!reachable) return { mood: "quiet", line: "Can't reach the hub.", sub: "It picks up when the Mac is back.", go: null };
  const waiting = ctx.callers.filter((caller) => !answers.has(caller.key));
  if (waiting.length > 0) {
    // The one who needs you is the button: their face, their words, no spoiler. The rest queue behind.
    const [first, ...rest] = [...new Set(waiting.map((caller) => caller.from))];
    return { mood: "needs", line: NEED_LINES[first] ?? "I need you.", sub: "", go: { caller: first, queue: rest } };
  }
  const grown = (growth ?? [])[0];
  if (grown !== undefined) {
    const { member, before: was } = grown;
    const levelled = member.level > (was.level ?? 0);
    return { mood: "level", line: levelled ? `${nameOf(member.agent)} hit level ${member.level}.` : `${nameOf(member.agent)} learned something.`, sub: "", go: { words: `See ${nameOf(member.agent)}`, who: member.agent, press: () => open({ kind: "profile", agent: member.agent }) } };
  }
  const online = [...ctx.people.values()].filter((person) => person.presence === "online");
  if (online.length > 0) return { mood: "working", line: `${namesOf(online.slice(0, 2).map((person) => person.agent))}${online.length > 2 ? ` +${online.length - 2}` : ""} ${online.length === 1 ? "is" : "are"} on it.`, sub: "", go: { words: "Jump in", press: () => open({ kind: "group" }) } };
  return { mood: "quiet", line: "All quiet.", sub: "", go: { words: "Ping the crew", press: () => open({ kind: "group" }) } };
}

/** The line types itself in, letter by letter, when it changes. */
function typeIn(target, words) {
  target.replaceChildren();
  target.setAttribute("aria-label", words);
  [...words].forEach((letter, index) => {
    const each = make("span", "letter", letter);
    each.setAttribute("aria-hidden", "true");
    each.style.setProperty("--n", String(index));
    target.append(each);
  });
}

function renderHero(ctx) {
  const hero = heroOf(ctx);
  const sig = JSON.stringify([hero.mood, hero.line, hero.sub, hero.go?.words, hero.go?.caller, hero.go?.queue]);
  if (sig === heroSig) return;
  const lineChanged = !heroSig.includes(JSON.stringify(hero.line));
  heroSig = sig;
  $("hero").dataset.mood = hero.mood;
  if (lineChanged) typeIn($("hero-line"), hero.line);
  $("hero-sub").textContent = hero.sub;
  $("hero-go").replaceChildren(...(hero.go === null ? [] : [goKeyOf(hero.go)]));
}

/** Opening someone's ask from their face: the face itself flies into the chat and becomes who's talking. */
function openFrom(face, agent) {
  const go = () => open({ kind: "im", agent });
  if (typeof document.startViewTransition !== "function" || matchMedia("(prefers-reduced-motion: reduce)").matches) return go();
  face.style.viewTransitionName = "caller";
  document.startViewTransition(() => {
    face.style.viewTransitionName = "";
    go();
    const landing = $("window").querySelector(`.speaker-bust[data-agent="${agent}"]`);
    if (landing) landing.style.viewTransitionName = "caller";
  }).finished.finally(() => $("window").querySelectorAll(".speaker-bust").forEach((bust) => { bust.style.viewTransitionName = ""; }));
}

/**
 * The one who needs you, big, breathing, as the button. It's a small stage: a front mark where they stand
 * and a queue where anyone else waiting lines up behind. Each slot holds one figure, so walking sprites
 * can replace the busts later without moving the layout.
 */
function callerKeysOf({ caller, queue }) {
  const bust = standeeOf(caller);
  const key = make("button", "caller");
  key.type = "button";
  key.dataset.agent = caller;
  key.setAttribute("aria-label", `${nameOf(caller)} needs you`);
  key.append(bust, make("span", "caller-name", nameOf(caller)));
  key.addEventListener("click", () => openFrom(bust, caller));
  const front = make("div", "front-mark");
  front.append(key);
  const behind = make("div", "queue");
  for (const [index, agent] of queue.slice(0, 3).entries()) {
    const face = faceOf(agent, { size: 52, presence: "needs", pop: true });
    const next = make("button", "caller-next");
    next.type = "button";
    next.style.setProperty("--i", String(index));
    next.setAttribute("aria-label", `${nameOf(agent)} needs you too`);
    next.append(face);
    next.addEventListener("click", () => openFrom(face, agent));
    behind.append(next);
  }
  if (queue.length > 3) {
    const more = make("span", "caller-more", `+${queue.length - 3}`);
    more.setAttribute("aria-label", `${queue.length - 3} more waiting`);
    behind.append(more);
  }
  const stage = make("div", "callers");
  stage.append(front, behind);
  return stage;
}

/** The hero key: whoever it's about rides on the front of it, so it reads as a control for that person. */
function goKeyOf(go) {
  if (go.caller) return callerKeysOf(go);
  const key = button("go", go.words, go.press);
  if (go.who) key.prepend(faceOf(go.who, { size: 30 }));
  return key;
}

function winsOf() {
  const wins = [];
  const used = state.whiteboard?.payoffsThisWeek ?? 0;
  if (used > 0) wins.push(`${used} ${used === 1 ? "lesson" : "lessons"} used this week`);
  const lanes = state.money?.set === true ? (state.money.lanes ?? []) : [];
  const profit = lanes.reduce((sum, lane) => sum + (lane.profit ?? 0), 0);
  if (profit > 0) wins.push(`${dollarsOf(profit)} profit`);
  const stepped = state.houses.find((house) => house.steps !== null && house.steps?.done > 0);
  if (stepped) wins.push(`${stepped.project} · ${stepped.steps.done}/${stepped.steps.total} steps`);
  if (answers.size > 0) wins.push(`${answers.size} answered`);
  return wins.slice(0, 3).map((words, index) => {
    const win = make("p", "win", words);
    win.style.setProperty("--i", String(index));
    return win;
  });
}

// ---- the list

function folded() {
  try {
    return new Set(JSON.parse(localStorage.getItem(FOLD_KEY) ?? '["idle"]'));
  } catch {
    return new Set(["idle"]);
  }
}

function toggleFold(presence) {
  const now = folded();
  if (now.has(presence)) now.delete(presence);
  else now.add(presence);
  try {
    localStorage.setItem(FOLD_KEY, JSON.stringify([...now]));
  } catch {
    // Without storage the fold lasts this visit only.
  }
  listSig = "";
  render();
}

function buddyRowOf(person, order, ctx) {
  const character = ctx.levels.get(person.agent);
  const grown = (growth ?? []).some((each) => each.member.agent === person.agent);
  const row = button("buddy", "", () => open({ kind: grown ? "profile" : "im", agent: person.agent }), `${nameOf(person.agent)}, ${person.presence === "needs" ? "waiting on you" : person.presence}: ${person.line}`);
  row.dataset.presence = person.presence;
  row.dataset.agent = person.agent;
  if (glowing.has(person.agent)) row.dataset.glow = "yes";
  if (view?.agent === person.agent) row.setAttribute("aria-current", "true");
  if (firstList) row.style.setProperty("--i", String(order));
  const words = make("span", "buddy-words");
  words.append(make("b", "", nameOf(person.agent)), make("span", "buddy-line", person.line));
  // Who's lit stands closest: the nearer the presence, the bigger the bust.
  const size = person.presence === "needs" || person.presence === "online" ? 58 : person.presence === "away" ? 50 : 44;
  row.append(faceOf(person.agent, { size, presence: person.presence, pop: true }), words);
  if (person.waiting.length > 0) row.append(make("span", "badge", String(person.waiting.length)));
  else if (grown) row.append(make("span", "level-stamp up", "Level up"));
  else if (character !== undefined && character.level > 0) row.append(levelStampOf(character.level, "small"));
  return row;
}

function crewChatRowOf() {
  const hall = state.hall;
  const last = hallTurnsOf(hall).at(-1);
  const preview = hall?.answering === true ? "Someone's typing…" : last ? `${last.who === "you" ? "You" : nameOf(last.agent)}: ${last.text}` : "Say hi. Everyone hears it.";
  const row = button("buddy room", "", () => open({ kind: "group" }), `Crew chat: ${preview}`);
  if (view?.kind === "group") row.setAttribute("aria-current", "true");
  const faces = make("span", "stack");
  faces.setAttribute("aria-hidden", "true");
  for (const agent of facesOfRoom(hall, crewNow()).slice(0, 3)) faces.append(faceOf(agent, { size: 28 }));
  const words = make("span", "buddy-words");
  words.append(make("b", "", "Crew chat"), make("span", "buddy-line", preview));
  row.append(faces, words);
  if (hall?.answering === true) row.dataset.live = "yes";
  return row;
}

/** Changes when anyone earns a step, so the Classroom row relights. */
const classroomMarkOf = () => (state.classroom?.crew ?? []).map((member) => (member.goals ?? []).reduce((sum, goal) => sum + goal.done, 0)).join(",");

function renderList(ctx) {
  const people = [...ctx.people.values()];
  const sig = JSON.stringify([people.map((person) => [person.agent, person.presence, person.line, person.waiting.length, ctx.levels.get(person.agent)?.level]), [...glowing], view, answers.size, state.hall?.turns?.length, state.hall?.answering, reachable, (growth ?? []).length, classroomMarkOf()]);
  if (sig === listSig) return;
  listSig = sig;

  const around = people.filter((person) => person.presence === "online" || person.presence === "needs").length;
  $("signed").textContent = !reachable ? "Trying the hub again…" : around > 0 ? `Signed on · ${around} around` : "Signed on";
  const wins = winsOf();
  const winsSig = wins.map((win) => win.textContent).join("|");
  // Only a new win re-runs the arrival; the poll alone shouldn't make them drift in again.
  if (winsSig !== $("wins").dataset.sig) {
    $("wins").dataset.sig = winsSig;
    $("wins").replaceChildren(...wins);
  }

  const shut = folded();
  const list = [crewChatRowOf(), classroomRowOf(state.classroom, { current: view?.kind === "classroom", open })];
  let order = 1;
  for (const [presence, title] of GROUPS) {
    const members = people.filter((person) => person.presence === presence);
    if (presence === "needs") members.sort((one, other) => ctx.callers.indexOf(one.waiting[0]) - ctx.callers.indexOf(other.waiting[0]));
    if (members.length === 0) continue;
    const group = make("section", "group");
    group.dataset.presence = presence;
    const isShut = shut.has(presence);
    const head = button("group-title", "", () => toggleFold(presence));
    head.setAttribute("aria-expanded", String(!isShut));
    head.append(make("span", "fold"), make("span", "group-name", title), make("span", "group-count", ` (${members.length}/${people.length})`));
    group.append(head);
    if (!isShut) group.append(...members.map((person) => buddyRowOf(person, order++, ctx)));
    else {
      // A shut group still shows who's in it, as a row of small faces.
      const faces = make("div", "folded-faces");
      for (const person of members) faces.append(faceOf(person.agent, { size: 26 }));
      group.append(faces);
    }
    list.push(group);
  }
  $("buddies").dataset.arrive = firstList && !still.matches ? "yes" : "no";
  $("buddies").replaceChildren(...list);
  firstList = false;
}

// ---- the window

function keepInputs(root) {
  const kept = new Map();
  for (const field of root.querySelectorAll("[data-keep]")) kept.set(field.dataset.keep, { value: field.value, focused: field === document.activeElement });
  const scrolled = root.querySelector(".talk, .profile");
  const pinnedToEnd = scrolled !== null && scrolled.scrollHeight - scrolled.scrollTop - scrolled.clientHeight < 40;
  const offset = scrolled?.scrollTop ?? 0;
  return () => {
    for (const field of root.querySelectorAll("[data-keep]")) {
      const was = kept.get(field.dataset.keep);
      if (was === undefined) continue;
      field.value = was.value;
      if (was.focused) field.focus();
    }
    const fresh = root.querySelector(".talk, .profile");
    if (fresh !== null) fresh.scrollTop = pinnedToEnd && fresh.classList.contains("talk") ? fresh.scrollHeight : offset;
  };
}

function defaultView(ctx) {
  const first = ctx.callers.find((caller) => !answers.has(caller.key));
  return first ? { kind: "im", agent: first.from } : { kind: "group" };
}

function renderWindow(ctx) {
  const shown = view ?? (wide.matches ? defaultView(ctx) : null);
  $("app").dataset.view = view === null ? "list" : "window";
  const box = $("window");
  box.inert = shown === null;
  if (shown === null) {
    if (windowSig !== "none") box.replaceChildren();
    windowSig = "none";
    return;
  }
  const talking = shown.kind !== "profile" && shown.kind !== "classroom";
  if (talking) showSpeakerFor(shown, ctx);
  const person = shown.agent ? ctx.people.get(shown.agent) : null;
  const read = person?.jobs.map((house) => state.reads.get(house.project)?.turns?.length) ?? [];
  const sig = JSON.stringify([shown, person?.presence, person?.line, person?.waiting.map((caller) => caller.key), ctx.callers.filter((caller) => caller.from === shown.agent).map((caller) => caller.key), read, answers.size, shown.kind === "group" ? [state.hall?.turns?.length, state.hall?.answering, state.hall?.topic?.title, [...ctx.people.values()].map((each) => each.presence)] : null, shown.kind === "profile" ? [person?.member, ctx.levels.get(shown.agent), state.workshop?.items?.length, state.money?.lanes] : null, shown.kind === "classroom" ? state.classroom : null]);
  if (sig === windowSig) return;
  const fresh = !windowSig.startsWith(JSON.stringify([shown]).slice(0, -1));
  const restore = fresh ? () => box.querySelector(".talk")?.scrollTo({ top: box.querySelector(".talk").scrollHeight }) : keepInputs(box);
  windowSig = sig;
  const frame = shown.kind === "group" ? groupOf(ctx, shown.prefill ?? "") : shown.kind === "profile" ? profileOf(shown.agent, ctx) : shown.kind === "classroom" ? classroomOf(shown.agent, ctx) : imOf(shown.agent, ctx);
  // The speaker stands between the header and the talk, the same element across redraws so a bust doesn't re-enter.
  if (talking) frame.querySelector(".window-top")?.after(speakerStage.element);
  const training = shown.kind === "profile" ? trainingOf(shown.agent, state.learning) : null;
  if (training !== null) frame.querySelector(".stage")?.after(training);
  box.replaceChildren(frame);
  restore();
  if (fresh && shown.prefill) box.querySelector(".composer input")?.focus();
}

// ---- who just came back: the AIM door

function noticeArrivals(ctx) {
  const now = new Map([...ctx.people.values()].map((person) => [person.agent, person.presence]));
  if (before !== null) {
    for (const [agent, presence] of now) {
      const was = before.get(agent);
      if (was === presence || (presence !== "needs" && presence !== "online")) continue;
      if (was === "needs" && presence === "online") continue;
      glowing.add(agent);
      setTimeout(() => {
        glowing.delete(agent);
        render();
      }, GLOW_MS);
      play(presence === "needs" ? "message" : "signOn");
      toast(agent, presence === "needs" ? `${nameOf(agent)} sent you an IM` : `${nameOf(agent)} signed on`);
    }
  }
  before = now;
}

let toastTimer = 0;
function toast(agent, words) {
  const note = $("toast");
  const door = make("span", "door");
  door.setAttribute("aria-hidden", "true");
  door.append(make("span", "door-leaf"));
  note.replaceChildren(door, faceOf(agent, { size: 30 }), make("span", "", words));
  note.hidden = false;
  note.classList.remove("show");
  void note.offsetWidth;
  note.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (note.hidden = true), TOAST_MS);
}

// ---- the level-up reveal: once per level-up, on this phone

function maybeReveal(ctx) {
  // Reduced motion still gets the news; the CSS just holds every part still.
  if (growth === null || growth.length === 0 || document.querySelector(".reveal") !== null) return;
  const growing = nextReveal(growth);
  if (growing === null) return;
  const { member, before: was } = growing;
  const levelled = member.level > (was.level ?? 0);
  const fill = make("span", "bar-fill");
  fill.style.setProperty("--fill", levelled ? "100%" : `${Math.round(member.fill * 100)}%`);
  const bar = make("span", "bar reveal-bar");
  bar.append(fill);
  const card = paint(make("div", "reveal-card"), member.agent);
  const light = make("span", "slab");
  const floor = make("span", "pedestal");
  // The news is the flat block: "Level 3" when they crossed one, "+2 XP" when they're on the way.
  const plus = make("span", "reveal-plus", `+${member.points - (was.points ?? 0)}`);
  const stamp = make("p", "reveal-stamp");
  if (levelled) stamp.append(`Level ${member.level}`);
  else stamp.append(plus, " XP");
  const who = make("p", "reveal-who");
  who.append(make("span", "reveal-name", nameOf(member.agent)), make("span", "reveal-role", roleOf(member.agent)));
  if (levelled) who.append(plus);
  const next = make("p", "reveal-next", `${member.toNext} XP to level ${member.level + 1}`);
  card.append(light, floor, standeeOf(member.agent), stamp, who, bar, next);
  const overlay = make("div", "reveal");
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", `${nameOf(member.agent)} levelled up`);
  const close = () => {
    overlay.classList.add("leaving");
    setTimeout(() => overlay.remove(), 300);
  };
  const nice = button("go", "Nice", close);
  overlay.append(card, nice);
  overlay.addEventListener("click", (event) => event.target === overlay && close());
  document.body.append(overlay);
  nice.focus();
  void ctx;
}

function render() {
  if (!fastReady || !slowReady) return;
  const ctx = contextNow();
  noticeArrivals(ctx);
  renderHero(ctx);
  walkers.update(ctx.people, ctx.callers);
  renderList(ctx);
  renderWindow(ctx);
  maybeReveal(ctx);
}

// ---- reading the hub

async function pollFast() {
  try {
    const [houses, asks, hall] = await Promise.all([get("houses"), get("asks"), get("hall")]);
    state.houses = Array.isArray(houses?.houses) ? houses.houses : [];
    state.asks = Array.isArray(asks?.asks) ? asks.asks : [];
    state.hall = hall;
    // Reading a house is also what lets its waiting yes/no be answered.
    const wanted = state.houses.filter((house) => house.light === "needs-you" || isOnTheJob(house)).map((house) => house.project);
    const reads = await Promise.all(wanted.map(async (project) => [project, await get(`houses/${at(project)}`).catch(() => null)]));
    state.reads = new Map(reads.filter(([, read]) => read !== null && Array.isArray(read.turns)));
    reachable = true;
  } catch (problem) {
    if (problem?.message === "not paired") return;
    reachable = false;
  }
  fastReady = true;
  if (Date.now() - cardsAt > CARDS_MS) readCards();
  ready();
  render();
}

let cardsAt = 0;
async function readCards() {
  cardsAt = Date.now();
  for (const house of state.houses) {
    const card = await get(`houses/${at(house.project)}/card`).catch(() => null);
    if (card !== null && card.project === house.project) state.cards.set(house.project, card);
  }
  render();
}

async function pollSlow() {
  const [money, whiteboard, learning, classroom, workshop] = await Promise.all(["money", "whiteboard", "learning", "classroom", "workshop"].map((path) => get(path).catch(() => null)));
  state.money = money;
  state.whiteboard = whiteboard;
  state.learning = learning;
  state.classroom = classroom;
  state.workshop = workshop;
  slowReady = true;
  ready();
  render();
}

function ready() {
  if (fastReady && slowReady && document.body.dataset.ready !== "yes") {
    document.body.dataset.ready = "yes";
    play("signOn");
  }
}

let fastTimer = 0;
function loopFast() {
  clearTimeout(fastTimer);
  const busy = state.hall?.answering === true || [...state.reads.values()].some((read) => read.running === true);
  fastTimer = setTimeout(async () => {
    if (!document.hidden) await pollFast();
    loopFast();
  }, busy ? TALKING_MS : FAST_MS);
}
setInterval(() => !document.hidden && pollSlow(), SLOW_MS);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) pollFast();
});
wide.addEventListener("change", () => {
  windowSig = "";
  render();
});

// ---- the place, sound, keys

$("backdrop").prepend(mallOf());

function showSound() {
  const on = soundIsOn();
  $("sound").setAttribute("aria-pressed", String(on));
  $("sound").textContent = on ? "Sound on" : "Sound off";
}
$("sound").addEventListener("click", () => {
  setSound(!soundIsOn());
  showSound();
});
showSound();

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && view !== null && !event.target.closest?.("input, textarea")) open(null);
});

// ---- the report card alert: phone/sw.js opens #classroom cold, or messages an open page

const CLASSROOM_HASH = "#classroom";
function openClassroomFromAlert() {
  history.replaceState(null, "", location.pathname);
  open({ kind: "classroom", agent: null });
}
if (location.hash === CLASSROOM_HASH) openClassroomFromAlert();
window.addEventListener("hashchange", () => {
  if (location.hash === CLASSROOM_HASH) openClassroomFromAlert();
});
navigator.serviceWorker?.addEventListener("message", (event) => {
  if (event.data?.open === CLASSROOM_HASH.slice(1)) openClassroomFromAlert();
});

// ---- pairing

whenUnpaired((locked, reason) => {
  clearTimeout(fastTimer);
  $("app").hidden = true;
  $("pair").hidden = false;
  $("pair-words").textContent = locked ? "The hub is locked. Unlock it with Face ID in the main hub, then come back." : (reason ?? "This phone isn't paired yet.");
  $("pair-form").hidden = locked;
  $("pair-title").textContent = locked ? "Hub is locked" : "Can't get in yet";
  $("pair-hub").textContent = locked ? "Unlock in the main hub" : "Open the main hub";
  $("pair-hub").classList.toggle("go", locked);
});

$("pair-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const code = $("pair-code").value.replace(/\D/g, "");
  const outcome = await post("pair", { code }).catch(() => null);
  if (outcome?.paired === true) location.reload();
  else $("pair-words").textContent = outcome?.reason ?? "Can't reach the hub.";
});

pollFast().then(loopFast);
pollSlow();
