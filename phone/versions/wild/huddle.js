// Huddle: the crew's stand-up. The hub's data becomes a short deck of turns
// (deck.js); each turn is one card held up at the table (turns.js); once the
// deck is done the table stays live. Only what changed since the last huddle
// steps up next time.

import { at, button, get, make, post, whenUnpaired } from "./api.js";
import { callersOf, isOnTheJob, newTurnsOf, turnsOf } from "./deck.js";
import { nameOf } from "./faces.js";
import { startMemberSheet } from "./member.js";
import { createScene } from "./scene.js";
import { cardOf, cardTopOf, closeOf } from "./turns.js";

const SEEN_KEY = "wild-huddle-seen";
const LAST_HUDDLE_KEY = "wild-huddle-last";
/** Big Bro's rundown opens a huddle only after a real gap, not on every quick look. */
const RUNDOWN_AFTER_MS = 3 * 60 * 60 * 1000;
const FAST_MS = 4000;
const TALKING_MS = 2000;
const SLOW_MS = 60_000;
const CARDS_MS = 120_000;
const SWIPE_PX = 60;
const CREW = ["benjamin", "big-bro", "carmina", "hexx", "jig", "mars", "maya", "mello", "neo", "sora"];

const $ = (id) => document.getElementById(id);
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

const state = { houses: [], crewOut: null, asks: [], reads: new Map(), cards: new Map(), money: null, whiteboard: null, learning: null, workshop: null, hall: null };
let fastReady = false;
let slowReady = false;
let reachable = true;
let mode = "loading";
let deck = [];
let place = 0;
const cache = new Map();
const answers = new Map();
let follow = { kind: "hall" };
let shownSig = "";
let cardsAt = 0;

let seen = {};
try {
  seen = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "{}") ?? {};
} catch {
  seen = {};
}
const saveSeen = () => localStorage.setItem(SEEN_KEY, JSON.stringify(seen));

const scene = createScene($("scene"), { onTap: (agent) => members.open(agent, contextNow()) });
const members = startMemberSheet();

// ---- talking to the crew

function conversationOf() {
  const turns = follow.kind === "hall" ? (state.hall?.turns ?? []) : (state.reads.get(follow.project)?.turns ?? []);
  const lastYou = turns.findLastIndex((turn) => turn.who === "you");
  const answering = follow.kind === "hall" ? state.hall?.answering === true : state.reads.get(follow.project)?.running === true;
  if (lastYou === -1) return { you: null, replies: [], answering };
  const replies = turns.slice(lastYou + 1).filter((turn) => turn.who === "agent" && typeof turn.text === "string" && turn.text.trim() !== "");
  return { you: turns[lastYou].text, replies, answering };
}

async function talkTo(target, text) {
  try {
    const outcome = target.kind === "hall" ? await post("hall/send", { text }) : await post(`houses/${at(target.project)}/send`, { message: text });
    if (outcome?.sent === false || typeof outcome?.reason === "string") return { ok: false, words: outcome.reason ?? "The crew didn't get that." };
    follow = target;
    setTimeout(pollFast, 600);
    return { ok: true, words: "Sent. Their answer shows up at the end." };
  } catch {
    return { ok: false, words: "Can't reach the hub. Nothing was sent." };
  }
}

async function fixThis(what) {
  try {
    const outcome = await post("workshop/fix", what);
    if (outcome?.sent !== true) return { ok: false, words: outcome?.reason ?? "The crew didn't get that." };
    follow = { kind: "house", project: outcome.house ?? "agent-hub" };
    setTimeout(pollFast, 600);
    return { ok: true, words: `The crew is on it in ${follow.project}. Their answer shows up at the end.` };
  } catch {
    return { ok: false, words: "Can't reach the hub. Nothing was sent." };
  }
}

function contextNow() {
  const callers = callersOf(state.asks, state.reads);
  return {
    state,
    callers,
    callerCount: callers.filter((caller) => !answers.has(caller.key)).length,
    answers,
    follow,
    conversation: conversationOf(),
    talkTo,
    fixThis,
    setFollow(target) {
      follow = target;
      pollFast();
      render();
    },
    answered(key, words, choice) {
      answers.set(key, words);
      const caller = callersOf(state.asks, state.reads).find((each) => each.key === key);
      if (caller?.from) scene.react(caller.from, choice?.role === "go" ? "✓" : choice?.role === "edit" ? "✎" : "✕");
      setTimeout(pollFast, 300);
      setTimeout(() => {
        if (mode === "huddle" && deck[place] === key) next();
      }, 1800);
    },
    openTurn,
  };
}

// ---- the deck

function liveTurns() {
  const turns = turnsOf(state);
  for (const turn of turns) cache.set(turn.key, turn);
  return turns;
}

function startHuddle(withOpen) {
  const fresh = newTurnsOf(liveTurns(), seen).map((turn) => turn.key);
  deck = [...(withOpen ? ["open"] : []), ...fresh, "close"];
  place = 0;
  mode = "huddle";
  shownSig = "";
  render();
}

function finish() {
  const turns = liveTurns();
  const keep = {};
  for (const turn of turns) keep[turn.key] = turn.sig;
  seen = keep;
  saveSeen();
  localStorage.setItem(LAST_HUDDLE_KEY, String(Date.now()));
  mode = "done";
  shownSig = "";
  render();
  scene.celebrate();
  $("stage").focus();
}

function next() {
  if (mode !== "huddle") return;
  const turn = cache.get(deck[place]);
  if (turn !== undefined) seen[turn.key] = turn.sig;
  saveSeen();
  if (place >= deck.length - 1) return finish();
  place += 1;
  shownSig = "";
  render();
}

function back() {
  if (mode !== "huddle" || place === 0) return;
  place -= 1;
  shownSig = "";
  render();
}

function openTurn(key) {
  if (mode !== "huddle") {
    deck = [key, "close"];
    place = 0;
    mode = "huddle";
  } else if (deck.includes(key)) place = deck.indexOf(key);
  else deck.splice(place, 0, key);
  shownSig = "";
  render();
}

/** New turns that turn up mid-huddle join before the end. */
function addArrivals(turns) {
  if (mode !== "huddle") return;
  for (const turn of newTurnsOf(turns, seen)) {
    if (!deck.includes(turn.key)) deck.splice(deck.length - 1, 0, turn.key);
  }
}

// ---- drawing

function keepInputs(stage) {
  const kept = new Map();
  for (const field of stage.querySelectorAll("[data-keep]")) kept.set(field.dataset.keep, { value: field.value, focused: field === document.activeElement, start: field.selectionStart, end: field.selectionEnd });
  const open = new Set([...stage.querySelectorAll("details[open] > summary")].map((summary) => summary.textContent));
  return (fresh) => {
    for (const field of fresh.querySelectorAll("[data-keep]")) {
      const was = kept.get(field.dataset.keep);
      if (was === undefined) continue;
      field.value = was.value;
      if (was.focused) {
        field.focus();
        field.setSelectionRange?.(was.start, was.end);
      }
    }
    for (const summary of fresh.querySelectorAll("details > summary")) if (open.has(summary.textContent)) summary.parentElement.open = true;
  };
}

function renderSigOf(turn, ctx) {
  const extra =
    turn.kind === "work"
      ? [state.reads.get(turn.project)?.turns?.length, state.houses.find((house) => house.project === turn.project)?.working]
      : turn.kind === "open"
        ? [state.cards.size, ctx.callerCount, state.crewOut]
        : turn.kind === "close"
          ? [ctx.conversation, follow, ctx.callerCount]
          : turn.kind === "ask"
            ? [answers.get(turn.key) ?? null, turn.gone === true]
            : [];
  return JSON.stringify([mode, turn.key, turn.sig, extra]);
}

function captionOf(ctx) {
  if (!reachable) return "Can't reach the hub right now. Trying again…";
  const working = state.houses.filter((house) => house.answering !== null).map((house) => nameOf(house.answering.agent));
  const hands = [...new Set(ctx.callers.filter((caller) => !answers.has(caller.key)).map((caller) => nameOf(caller.from)))];
  const parts = [];
  if (working.length > 0) parts.push(`${[...new Set(working)].join(" and ")} ${working.length === 1 ? "is" : "are"} working`);
  if (hands.length > 0) parts.push(`${hands.join(" and ")} ${hands.length === 1 ? "has a hand" : "have hands"} up`);
  return parts.length === 0 ? "Everyone's resting." : `${parts.join(" · ")}.`;
}

function render() {
  if (mode === "loading") return;
  const turns = liveTurns();
  addArrivals(turns);
  const ctx = contextNow();
  const live = new Map(turns.map((turn) => [turn.key, turn]));

  let turn;
  if (mode === "huddle") {
    const key = deck[place];
    turn = live.get(key) ?? { ...cache.get(key), gone: true };
  } else turn = { key: "done", kind: "close", speaker: null, sig: "done" };

  const roster = state.hall?.roster?.length > 0 ? state.hall.roster : CREW.map((agent) => ({ agent }));
  const working = new Map(state.houses.filter((house) => house.answering !== null).map((house) => [house.answering.agent, house.project]));
  const hands = new Set(ctx.callers.filter((caller) => !answers.has(caller.key)).map((caller) => caller.from));
  const talking = new Set(state.houses.filter((house) => house.answering !== null && (house.working === null || house.working === undefined)).map((house) => house.answering.agent));
  if (follow.kind === "hall" && state.hall?.answering === true) for (const reply of ctx.conversation.replies.slice(-1)) talking.add(reply.agent);
  scene.update({ roster, working, hands, speaker: mode === "huddle" ? turn.speaker : null, talking, caption: captionOf(ctx) });

  const stage = $("stage");
  const sig = renderSigOf(turn, ctx);
  if (sig !== shownSig) {
    const restore = keepInputs(stage);
    const card =
      mode === "huddle"
        ? cardOf(turn, ctx)
        : (() => {
            const done = make("article", "card");
            done.dataset.kind = "done";
            done.append(cardTopOf(null, "Live"), closeOf(ctx, { done: true }));
            return done;
          })();
    const fresh = !shownSig.startsWith(JSON.stringify([mode, turn.key]).slice(0, -1));
    if (fresh && !reduceMotion.matches) card.classList.add("enter");
    stage.replaceChildren(card);
    restore(stage);
    if (fresh) stage.scrollTop = 0;
    shownSig = sig;
  }
  renderNav();
}

function renderNav() {
  const nav = $("nav");
  if (mode === "huddle") {
    const pips = make("span", "pips");
    pips.setAttribute("aria-hidden", "true");
    deck.forEach((key, at) => {
      const pip = make("span", "pip");
      pip.dataset.state = at < place ? "past" : at === place ? "now" : "next";
      if (answers.has(key)) pip.dataset.answered = "yes";
      pips.append(pip);
    });
    const where = make("span", "where", `${place + 1} of ${deck.length}`);
    const backButton = button("quiet", "Back", back);
    backButton.disabled = place === 0;
    const atEnd = place === deck.length - 1;
    const nextButton = button("next", atEnd ? "Done" : "Next", next);
    nav.replaceChildren(backButton, pips, where, nextButton);
    return;
  }
  const fresh = newTurnsOf(liveTurns(), seen).filter((turn) => !answers.has(turn.key));
  if (fresh.length === 0) {
    nav.replaceChildren(make("span", "where", "All caught up"), button("quiet", "Huddle again", () => startHuddle(true)));
    return;
  }
  nav.replaceChildren(make("span", "where", `${fresh.length} new since`), button("next", "Step up", () => startHuddle(false)));
}

// ---- reading the hub

async function pollFast() {
  try {
    const [houses, asks, hall] = await Promise.all([get("houses"), get("asks"), get("hall")]);
    state.houses = Array.isArray(houses?.houses) ? houses.houses : [];
    state.crewOut = houses?.crewOut ?? null;
    state.asks = Array.isArray(asks?.asks) ? asks.asks : [];
    state.hall = hall;
    const wanted = new Set(state.houses.filter((house) => house.light === "needs-you" || isOnTheJob(house)).map((house) => house.project));
    if (follow.kind === "house") wanted.add(follow.project);
    const reads = await Promise.all([...wanted].map(async (project) => [project, await get(`houses/${at(project)}`).catch(() => null)]));
    state.reads = new Map(reads.filter(([, read]) => read !== null && Array.isArray(read.turns)));
    reachable = true;
  } catch (problem) {
    if (problem?.message === "not paired") return;
    reachable = false;
  }
  fastReady = true;
  if (Date.now() - cardsAt > CARDS_MS) readCards();
  begin();
  render();
}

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
  begin();
  render();
}

function begin() {
  if (mode !== "loading" || !fastReady || !slowReady) return;
  document.body.dataset.ready = "yes";
  const fresh = newTurnsOf(liveTurns(), seen);
  const lastHuddle = Number(localStorage.getItem(LAST_HUDDLE_KEY) ?? 0);
  if (Date.now() - lastHuddle > RUNDOWN_AFTER_MS) startHuddle(true);
  else if (fresh.length > 0) startHuddle(false);
  else {
    mode = "done";
    render();
  }
}

let fastTimer = 0;
function loopFast() {
  clearTimeout(fastTimer);
  const busy = state.hall?.answering === true || state.reads.get(follow.project ?? "")?.running === true;
  fastTimer = setTimeout(async () => {
    if (!document.hidden) await pollFast();
    loopFast();
  }, busy ? TALKING_MS : FAST_MS);
}
setInterval(() => !document.hidden && pollSlow(), SLOW_MS);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) pollFast();
});

// ---- moving through the deck by hand

const stage = $("stage");
let swipeFrom = null;
const isControl = (target) => target.closest("input, textarea, button, a, summary, select, .ask-text") !== null;
stage.addEventListener("pointerdown", (event) => {
  swipeFrom = mode === "huddle" && !isControl(event.target) ? { x: event.clientX, y: event.clientY } : null;
});
stage.addEventListener("pointerup", (event) => {
  if (swipeFrom === null) return;
  const dx = event.clientX - swipeFrom.x;
  const dy = event.clientY - swipeFrom.y;
  swipeFrom = null;
  if (Math.abs(dx) < SWIPE_PX || Math.abs(dy) > Math.abs(dx)) return;
  if (dx < 0) next();
  else back();
});
document.addEventListener("keydown", (event) => {
  if (event.target.closest?.("input, textarea, [role=dialog]") || !$("pair").hidden) return;
  if (event.key === "ArrowRight") next();
  if (event.key === "ArrowLeft") back();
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

function greet() {
  const hour = new Date().getHours();
  $("when").textContent = `${new Date().toLocaleDateString("en", { weekday: "long" })} ${hour < 5 ? "night" : hour < 12 ? "morning" : hour < 17 ? "afternoon" : hour < 21 ? "evening" : "night"}`;
}
greet();
setInterval(greet, 60_000);

pollFast().then(loopFast);
pollSlow();
