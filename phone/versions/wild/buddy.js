// Buddy List: the crew as an instant-messenger buddy list. Who's online (on a
// job), away (with a real away message) or idle; asks arrive as IMs and get
// answered right in the chat; the hall is the crew chat. One clear next
// action sits on top. Everything shown comes from the hub as it is now.

import { at, button, get, make, post, whenUnpaired } from "./api.js";
import { askThreadOf } from "./answer.js";
import { play, setSound, soundIsOn } from "./chime.js";
import { avatarOf, CREW, nameOf } from "./people.js";
import { dollarsOf, hallTurnsOf, isOnTheJob, presenceOf } from "./presence.js";
import { facesOfRoom, groupOf, imOf, profileOf } from "./window.js";

const FAST_MS = 4000;
const TALKING_MS = 2000;
const SLOW_MS = 60_000;
const CARDS_MS = 120_000;
const GLOW_MS = 6000;
const GROUPS = [
  ["needs", "Waiting on you"],
  ["online", "Online"],
  ["away", "Away"],
];
const TOAST_MS = 3500;

const $ = (id) => document.getElementById(id);
const wide = matchMedia("(min-width: 1000px)");

const state = { houses: [], asks: [], reads: new Map(), cards: new Map(), money: null, whiteboard: null, learning: null, workshop: null, hall: null };
let fastReady = false;
let slowReady = false;
let reachable = true;
let view = null;
const answers = new Map();
const threads = new Map();
const glowing = new Set();
let before = null;
let listSig = "";
let windowSig = "";
let firstList = true;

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
  const { people, callers } = presenceOf(state, crewNow(), answers);
  return {
    state,
    people,
    callers,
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
  render();
  if (next !== null) $("window").querySelector(".talk, .profile")?.scrollTo?.({ top: 0 });
}

// ---- the list

function nextUpOf(ctx) {
  const box = make("div", "next-card glass-strong");
  const waiting = ctx.callers.filter((caller) => !answers.has(caller.key));
  if (waiting.length > 0) {
    const first = waiting[0];
    box.dataset.kind = "waiting";
    const words = make("div", "next-words");
    words.append(make("b", "", first.kind === "permission" ? `${nameOf(first.from)} wants a yes` : `${nameOf(first.from)} sent you an IM`), make("span", "", waiting.length > 1 ? `${first.title} · +${waiting.length - 1} more` : first.title));
    box.append(avatarOf(first.from, { size: 44, presence: "needs" }), words, button("pill send", "Open", () => open({ kind: "im", agent: first.from })));
    return box;
  }
  const online = [...ctx.people.values()].filter((person) => person.presence === "online");
  const words = make("div", "next-words");
  if (online.length > 0) {
    const names = online.map((person) => nameOf(person.agent));
    words.append(make("b", "", `${names.slice(0, 2).join(" and ")}${names.length > 2 ? ` +${names.length - 2}` : ""} ${names.length === 1 ? "is" : "are"} working`), make("span", "", online[0].line));
    box.append(avatarOf(online[0].agent, { size: 44, presence: "online" }), words, button("pill", "Crew chat", () => open({ kind: "group" })));
    return box;
  }
  words.append(make("b", "", "All quiet"), make("span", "", "Nothing waiting on you."));
  box.append(words, button("pill", "Say hi", () => open({ kind: "group" })));
  return box;
}

function winsOf(ctx) {
  const wins = [];
  const used = state.whiteboard?.payoffsThisWeek ?? 0;
  if (used > 0) wins.push(`${used} ${used === 1 ? "lesson" : "lessons"} used this week`);
  const lanes = state.money?.set === true ? (state.money.lanes ?? []) : [];
  if (lanes.length > 0) wins.push(`${dollarsOf(lanes.reduce((sum, lane) => sum + (lane.profit ?? 0), 0))} profit`);
  const stepped = state.houses.find((house) => house.steps !== null && house.steps.done > 0);
  if (stepped) wins.push(`${stepped.project} ${stepped.steps.done}/${stepped.steps.total} steps`);
  if (answers.size > 0) wins.push(`${answers.size} answered`);
  return wins.slice(0, 3).map((words) => {
    const chip = make("span", "chip");
    chip.append(make("span", "tick", "✓"), make("span", "", words));
    return chip;
  });
}

function buddyRowOf(person, order) {
  const row = button("buddy", "", () => open({ kind: "im", agent: person.agent }), `${nameOf(person.agent)}, ${person.presence === "needs" ? "waiting on you" : person.presence}: ${person.line}`);
  row.dataset.presence = person.presence;
  row.dataset.agent = person.agent;
  if (glowing.has(person.agent)) row.dataset.glow = "yes";
  if (view?.agent === person.agent) row.setAttribute("aria-current", "true");
  if (firstList) row.style.setProperty("--i", String(order));
  const words = make("span", "buddy-words");
  words.append(make("b", "", nameOf(person.agent)), make("span", "", person.line));
  row.append(avatarOf(person.agent, { size: 46, presence: person.presence }), words);
  if (person.waiting.length > 0) row.append(make("span", "badge", String(person.waiting.length)));
  return row;
}

function crewChatRowOf() {
  const hall = state.hall;
  const last = hallTurnsOf(hall).at(-1);
  const preview = hall?.answering === true ? "Someone's typing…" : last ? `${last.who === "you" ? "You" : nameOf(last.agent)}: ${last.text}` : "The whole crew, one room";
  const row = button("buddy room", "", () => open({ kind: "group" }), `Crew chat: ${preview}`);
  if (view?.kind === "group") row.setAttribute("aria-current", "true");
  const faces = make("span", "stack");
  faces.setAttribute("aria-hidden", "true");
  for (const agent of facesOfRoom(hall, crewNow()).slice(0, 3)) faces.append(avatarOf(agent, { size: 30 }));
  const words = make("span", "buddy-words");
  words.append(make("b", "", "Crew chat"), make("span", "", preview));
  row.append(faces, words);
  if (hall?.answering === true) row.dataset.live = "yes";
  return row;
}

function renderList(ctx) {
  const people = [...ctx.people.values()];
  const sig = JSON.stringify([people.map((person) => [person.agent, person.presence, person.line, person.waiting.length]), [...glowing], view, answers.size, state.hall?.turns?.length, state.hall?.answering, reachable, state.whiteboard?.payoffsThisWeek, state.money?.lanes?.length]);
  if (sig === listSig) return;
  listSig = sig;

  const busy = people.filter((person) => person.presence === "online").length;
  const waiting = people.filter((person) => person.presence === "needs").length;
  $("signed").textContent = !reachable ? "Can't reach the hub. Trying again…" : waiting > 0 ? `${waiting} waiting on you${busy > 0 ? ` · ${busy} online` : ""}` : busy > 0 ? `Signed on · ${busy} online` : "Signed on · all quiet";
  $("next").replaceChildren(nextUpOf(ctx));
  $("wins").replaceChildren(...winsOf(ctx));

  const list = [crewChatRowOf()];
  let order = 1;
  for (const [presence, title] of GROUPS) {
    const members = people.filter((person) => person.presence === presence);
    if (presence === "needs") members.sort((one, other) => ctx.callers.indexOf(one.waiting[0]) - ctx.callers.indexOf(other.waiting[0]));
    if (members.length === 0) continue;
    const rows = members.map((person) => buddyRowOf(person, order++));
    const group = make("div", "group");
    group.append(make("h2", "group-title", `${title} · ${members.length}`), ...rows);
    list.push(group);
  }
  const idle = people.filter((person) => person.presence === "idle");
  if (idle.length > 0) {
    // Idle members fold into one quiet row of marks; a tap still opens their chat.
    const strip = make("div", "idle-row");
    strip.append(make("h2", "group-title", `Idle · ${idle.length}`));
    const marks = make("div", "idle-marks");
    for (const person of idle) marks.append(button("idle-mark", "", () => open({ kind: "im", agent: person.agent }), `${nameOf(person.agent)}, idle`));
    marks.querySelectorAll(".idle-mark").forEach((mark, at) => mark.append(avatarOf(idle[at].agent, { size: 34 })));
    strip.append(marks);
    list.push(strip);
  }
  $("buddies").dataset.arrive = firstList ? "yes" : "no";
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
  const person = shown.agent ? ctx.people.get(shown.agent) : null;
  const read = person?.jobs.map((house) => state.reads.get(house.project)?.turns?.length) ?? [];
  const sig = JSON.stringify([shown, person?.presence, person?.line, person?.waiting.map((caller) => caller.key), ctx.callers.filter((caller) => caller.from === shown.agent).map((caller) => caller.key), read, answers.size, shown.kind === "group" ? [state.hall?.turns?.length, state.hall?.answering, state.hall?.topic?.title, [...ctx.people.values()].map((each) => each.presence)] : null, shown.kind === "profile" ? [person?.member, state.workshop?.items?.length, state.money?.lanes] : null]);
  if (sig === windowSig) return;
  const fresh = !windowSig.startsWith(JSON.stringify([shown]).slice(0, -1));
  const restore = fresh ? () => box.querySelector(".talk")?.scrollTo({ top: box.querySelector(".talk").scrollHeight }) : keepInputs(box);
  windowSig = sig;
  const frame = shown.kind === "group" ? groupOf(ctx, shown.prefill ?? "") : shown.kind === "profile" ? profileOf(shown.agent, ctx) : imOf(shown.agent, ctx);
  box.replaceChildren(frame);
  restore();
  if (fresh && shown.prefill) box.querySelector(".composer input")?.focus();
}

function defaultView(ctx) {
  const first = ctx.callers.find((caller) => !answers.has(caller.key));
  return first ? { kind: "im", agent: first.from } : { kind: "group" };
}

// ---- who just came back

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
/** The AIM door: a small note at the top when someone signs on or comes back with something. */
function toast(agent, words) {
  const note = $("toast");
  note.replaceChildren(avatarOf(agent, { size: 28 }), make("span", "", words));
  note.hidden = false;
  note.classList.remove("show");
  void note.offsetWidth;
  note.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (note.hidden = true), TOAST_MS);
}

function render() {
  if (!fastReady || !slowReady) return;
  const ctx = contextNow();
  noticeArrivals(ctx);
  renderList(ctx);
  renderWindow(ctx);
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
  const [money, whiteboard, learning, workshop] = await Promise.all(["money", "whiteboard", "learning", "workshop"].map((path) => get(path).catch(() => null)));
  state.money = money;
  state.whiteboard = whiteboard;
  state.learning = learning;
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

// ---- sound, keys

function showSound() {
  const on = soundIsOn();
  $("sound").textContent = on ? "Sound on" : "Sound off";
  $("sound").setAttribute("aria-pressed", String(on));
}
$("sound").addEventListener("click", () => {
  setSound(!soundIsOn());
  showSound();
});
showSound();

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && view !== null && !event.target.closest?.("input, textarea")) open(null);
});

// ---- pairing

whenUnpaired((locked, reason) => {
  clearTimeout(fastTimer);
  $("app").hidden = true;
  $("pair").hidden = false;
  $("pair-words").textContent = locked ? "The hub is locked. Unlock it with Face ID in the main hub, then come back." : (reason ?? "This phone isn't paired yet.");
  $("pair-form").hidden = locked;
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
