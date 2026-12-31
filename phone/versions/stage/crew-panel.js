// What the glass panel shows under a crew member up close (Talk, Jobs),
// and under the gathered crew (the hall chat). Everything comes from the old
// hub's own APIs; nothing here has a backend of its own.

import { attachFor, attachedPictureOf } from "./chat-attach.js";
import { leavePosts, postsOf } from "./posts.js";
import { onPosts, waitingPosts } from "./posts-data.js";
import { resumesOf } from "./resume.js";
import { agoOf, at, button, get, make, post } from "../home/api.js";
import { nameOf, roleOf } from "../home/people.js";
import { hallTurnsOf, isOnTheJob, onWordsOf, presenceOf } from "../home/presence.js";
import { follow, hasWaiting, keepWaiting, nearBottom, sendInto, settle, tagLine, thinkingLineOf } from "./chat-motion.js";
import { askWhyOf, moveLookOf, moveStatusWordsOf, quietWordsOf, lessonsUsedWordsOf, recentJobsOf, clockOf, dayFeedOf, dayRecapOf, debriefChangesOf, debriefMetaOf, noDebriefWordsOf, recapSentenceOf, timesWordOf } from "./crew-words.js";

const TALK_LINES = 4;
const TABS = ["Talk", "Jobs"];
/** Big Bro keeps the resumes, Mars keeps the posts. */
const THIRD_TABS = { "big-bro": "Resumes", mars: "Posts" };
const tabsOf = (agent) => (agent in THIRD_TABS ? [...TABS, THIRD_TABS[agent]] : TABS);
const markPostsTab = (tab) => tab.classList.toggle("posts-dot", waitingPosts().length > 0);
onPosts(() => document.querySelectorAll('.tab[data-tab="Posts"]').forEach(markPostsTab));
const HALL_SIDES = ["Crew", "Desk"];

const state = { readAt: 0, houses: [], asks: [], hall: null, desk: null, privateChats: null, reads: new Map(), cards: new Map(), whiteboard: null, workshop: null, money: null, moves: null, debriefs: null };
let crew = [];
let people = new Map();

/** Everything the crew panel and the ring's glow read, in the old hub's own shape. */
export async function readCrew(members) {
  crew = members;
  const readAt = Date.now();
  const [houses, asks, hall, whiteboard, desk, moves, debriefs, privately] = await Promise.all(["houses", "asks", "hall", "whiteboard", "hall/desk", "crew/moves", "crew/debriefs", "hall/private"].map((path) => get(path).catch(() => null)));
  state.readAt = readAt;
  state.houses = Array.isArray(houses?.houses) ? houses.houses : [];
  state.asks = Array.isArray(asks?.asks) ? asks.asks : [];
  state.hall = hall;
  state.desk = desk;
  state.whiteboard = whiteboard;
  state.moves = moves;
  state.debriefs = debriefs;
  state.privateChats = privately?.chats ?? null;
  const wanted = state.houses.filter((house) => house.light === "needs-you" || isOnTheJob(house)).map((house) => house.project);
  const reads = await Promise.all(wanted.map(async (project) => [project, await get(`houses/${at(project)}`).catch(() => null)]));
  state.reads = new Map(reads.filter(([, read]) => read !== null && Array.isArray(read?.turns)));
  people = presenceOf(state, crew, new Map()).people;
  return people;
}

/** Whether you've written to them and the answer is still on its way. */
export const thinkingNow = (agent) => {
  return state.privateChats?.[agent]?.answering === true;
};

const lineOf = (who, speaker, text, meta = "", at = "", attached = undefined) => {
  const side = who === "you" ? "you" : "them";
  const line = tagLine(make("li", `line ${side}`), side, text, at);
  line.append(make("span", "line-who", speaker), ...(attached === undefined ? [] : [attachedPictureOf(attached)]), make("span", "line-words", text));
  if (meta !== "") line.append(make("span", "line-meta", meta));
  return line;
};

const logOf = () => {
  const list = make("ul", "lines");
  list.setAttribute("role", "log");
  list.setAttribute("aria-live", "polite");
  return list;
};

/** What arrived on each list's draw, so the scroll can follow it once the list is on screen. */
const arrivalsOf = new WeakMap();

/** One room's chat: its lines, the ones you sent that the hub hasn't shown back yet, then their thinking bubble, or why the last answer never came. */
function chatOf(lines, empty, room, thinker, thinking, note) {
  const list = logOf();
  list.append(...lines);
  const onTheirWay = keepWaiting(list, room, state.readAt);
  if (onTheirWay || thinking) list.append(thinkingLineOf(thinker));
  else if (typeof note === "string" && note !== "") list.append(make("li", "room-quiet", note));
  if (list.children.length === 0) return calmOf(state.readAt === 0 ? "Opening the chat…" : empty);
  arrivalsOf.set(list, settle(list, room, full));
  return list;
}

/** A chat with nothing in it yet: what it is in one bright line, the rest quietly under it. */
function calmOf(words) {
  const calm = make("p", "focus-calm");
  const [lead, more] = words.split(/(?<=\.) /);
  calm.append(make("span", more === undefined ? "calm-more" : "calm-lead", lead));
  if (more !== undefined) calm.append(" ", make("span", "calm-more", more));
  return calm;
}

/** Your line shows the moment it's sent, in this page's chat, with their thinking bubble behind it. */
const sendIntoPage = (room, thinker) => (text, field, attached) => {
  const page = field.closest(".tab-page");
  let list = page?.querySelector(":scope > .lines") ?? null;
  const calm = page?.querySelector(":scope > .focus-calm") ?? null;
  if (list === null && calm !== null) {
    list = logOf();
    calm.replaceWith(list);
  }
  sendInto(list, field, text, thinker, room, full, attached);
};

function composerOf(room, placeholder, label, send, after, draft = "", onSent = null) {
  const form = make("form", "say");
  const field = make("input", "say-field");
  field.type = "text";
  field.maxLength = 2000;
  field.placeholder = placeholder;
  field.setAttribute("aria-label", label);
  field.autocomplete = "off";
  // The keyboard shrinks the chat: whoever was on the newest line stays on it.
  field.addEventListener("focus", () => {
    const lines = field.closest(".tab-page")?.querySelector(":scope > .lines") ?? null;
    if (nearBottom(lines)) toNewest(lines);
  });
  const go = make("button", "say-go", "Send");
  go.type = "submit";
  // Keeps the focus (and the phone's keyboard) in the field while Send is pressed.
  go.addEventListener("pointerdown", (event) => event.preventDefault());
  const note = make("p", "say-note");
  note.setAttribute("role", "status");
  const extra = attachFor(room, () => (note.textContent = ""));
  form.append(extra.chip, extra.add, field, go, note);
  if (draft !== "") {
    field.value = draft;
    queueMicrotask(() => field.focus());
  }
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const text = field.value.trim();
    const { attached, wait } = extra.ready();
    if (wait !== undefined || (text === "" && attached !== undefined)) {
      note.textContent = wait ?? "Say something about it first.";
      return;
    }
    if (text === "") return;
    go.disabled = true;
    note.textContent = "";
    navigator.vibrate?.(10);
    try {
      const answer = await send(text, attached === undefined ? {} : { attached: attached.id });
      if (answer?.sent === false) note.textContent = answer.reason ?? "That didn't go through.";
      else {
        field.value = "";
        extra.clear();
        note.textContent = "Sent.";
        onSent?.(text, field, attached);
        after();
      }
    } catch {
      note.textContent = "Couldn't reach the hub.";
    } finally {
      go.disabled = false;
    }
  });
  return form;
}

/** The project's room on this same stage, so a need never leaves it. */
const roomOf = (project) => `?open=${encodeURIComponent(project)}`;

const linkOf = (className, words, href) => {
  const link = make("a", className, words);
  link.href = href;
  return link;
};

// ---- Full chat: the sheet grows to the whole screen, right here on the stage.

let full = false;

function setFull(body, on) {
  full = on;
  body.closest(".focus")?.classList.toggle("full", on);
}

// A link, so "Open full chat" reads the same as before, but it never leaves the stage.
function sizeToggleOf(body, draw) {
  const resize = (event) => {
    event.preventDefault();
    setFull(body, !full);
    draw();
    // Safari outlines a button focused by code even after a tap, so only a keyboard press (detail 0) keeps its place.
    if (event.detail === 0) body.querySelector(".size-toggle")?.focus({ preventScroll: true });
  };
  if (!full) {
    const open = linkOf("deeper size-toggle", "Open full chat", "#full-chat");
    open.addEventListener("click", resize);
    return open;
  }
  return button("deeper size-toggle", "Smaller", resize);
}

/** Set while a poll redraws under Keani reading older lines, so the new list doesn't jump to the bottom. */
let holdScroll = false;

function toNewest(lines) {
  if (holdScroll || lines === null || !lines.classList.contains("lines")) return;
  const pin = () => {
    if (lines.scrollHeight > lines.clientHeight) lines.scrollTop = lines.scrollHeight;
  };
  pin();
  // The sheet keeps growing open after this draw, so the list stays on its newest line until it settles.
  if (typeof ResizeObserver !== "function") return;
  const settling = new ResizeObserver(pin);
  settling.observe(lines);
  setTimeout(() => settling.disconnect(), 1500);
}

// ---- Talk: their thread on the job they're on, else your private chat with them; send goes the same way.

// A draft comes from tapping one of their moves: that question goes to the private chat, where their picks are known.
function talkOf(body, agent, after, draft = "") {
  const person = people.get(agent);
  const parts = [];
  for (const caller of person?.waiting ?? []) {
    const need = linkOf("need", "", roomOf(caller.project));
    need.append(make("span", "need-dot"), make("span", "need-words", caller.title), make("span", "need-go", "›"));
    parts.push(need);
  }
  const name = nameOf(agent);
  const { chat, job, thinker } = talkChatOf(agent, shown.isPrivate);
  const room = `member:${agent}`;
  parts.push(chat);
  if (job !== null) parts.push(composerOf(room, `Message ${name} on ${job.project}`, `Message ${name}`, (text, more) => post(`houses/${at(job.project)}/send`, { message: text, ...more }), after, "", sendIntoPage(room, thinker)));
  else {
    const composer = composerOf(room, `Message ${name}`, `Message ${name}`, (text, more) => post("hall/private-send", { agent, text, ...more }), after, draft, sendIntoPage(room, thinker));
    // Writing here keeps this chat up even if it only came up because their job just ended.
    composer.addEventListener("focusin", () => {
      shown.isPrivate = true;
    });
    parts.push(composer);
  }
  parts.push(sizeToggleOf(body, () => drawMember(body, agent, after, "Talk", "", shown.isPrivate)));
  return parts;
}

/**
 * Decided once, as Talk opens: a job they start later must not swap the private chat out from under Keani.
 * Null until the crew has been read, so the first draw that knows decides.
 */
const opensPrivate = (agent) => (people.has(agent) ? people.get(agent).jobs.length === 0 : null);

/** Talk's chat alone: the thread on the job they're on, else your private chat. */
function talkChatOf(agent, isPrivate) {
  const job = isPrivate ? null : (people.get(agent)?.jobs[0] ?? null);
  const name = nameOf(agent);
  const room = `member:${agent}`;
  const lines = [];
  const shownLines = full ? Infinity : TALK_LINES;
  if (job !== null) {
    const read = state.reads.get(job.project);
    const turns = (read?.turns ?? []).filter((each) => (each.who === "you" || each.who === "agent") && typeof each.text === "string" && each.text.trim() !== "").slice(-shownLines);
    for (const turn of turns) {
      lines.push(lineOf(turn.who, turn.who === "you" ? "You" : nameOf(turn.agent), turn.who === "you" ? turn.text : (turn.short ?? turn.text), turn.who === "you" ? "" : job.project, turn.at, turn.attached));
    }
    const thinker = read?.answering?.display ?? name;
    const thinking = read?.running === true;
    return { chat: chatOf(lines, `Nothing new from ${name} on ${job.project}.`, room, thinker, thinking, read?.note), job, thinker };
  }
  const turns = (state.privateChats?.[agent]?.turns ?? []).slice(-shownLines);
  for (const turn of turns) {
    const line = lineOf(turn.who, turn.who === "you" ? "You" : name, turn.text, agoOf(turn.at), turn.at, turn.attached);
    if (turn.who === "agent") line.append(reactionsOf({ agent, text: turn.text, at: turn.at, private: true }));
    lines.push(line);
  }
  return { chat: chatOf(lines, `Just you and ${name} here. The rest of the crew can't see it.`, room, name, thinkingNow(agent), state.privateChats?.[agent]?.note), job: null, thinker: name };
}

/** The project they're on right now, or null: the Classroom can't send them to class mid-job. */
export const onJobOf = (agent) => people.get(agent)?.jobs?.[0]?.project ?? null;

export function part(title, ...content) {
  const holder = make("div", "focus-part");
  holder.append(make("h3", "", title), ...content);
  return holder;
}

// ---- Jobs: the moves they picked today, what they're on now, then what they did lately.

const FEED_FIRST = 6;
const STAGGER_MOST = 8;
/** What the Today part already showed, so a poll only animates what's new. */
const seenFeed = new Map();
const shownCounts = new Map();
const feedOpen = new Set();
const leadsOpen = new Set();
let polling = false;

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A number that counts up from what was on screen last time to `to`. */
function tickerOf(key, to) {
  const from = shownCounts.get(key) ?? 0;
  shownCounts.set(key, to);
  const number = make("b", "tick", String(to));
  if (from === to || reducedMotion()) return number;
  number.textContent = String(from);
  number.classList.add("ticking");
  const started = performance.now();
  const span = Math.min(900, 260 + Math.abs(to - from) * 40);
  const step = (now) => {
    const t = Math.min(1, (now - started) / span);
    number.textContent = String(Math.round(from + (to - from) * (1 - (1 - t) ** 3)));
    if (t < 1) requestAnimationFrame(step);
    else number.classList.remove("ticking");
  };
  requestAnimationFrame(step);
  return number;
}

function recapLineOf(agent, recap) {
  const line = make("p", "today-recap");
  line.setAttribute("aria-label", recapSentenceOf(recap));
  if (recap.bits.length === 0) {
    line.classList.add("calm");
    line.textContent = recapSentenceOf(recap);
    return line;
  }
  recap.bits.forEach((bit, index) => {
    if (index > 0) line.append(index === recap.bits.length - 1 ? " and " : ", ");
    const words = index === 0 ? `${bit.words.charAt(0).toUpperCase()}${bit.words.slice(1)}` : bit.words;
    const said = bit.unit === "times" ? timesWordOf(bit.count) : null;
    if (said !== null) line.append(`${words} `, make("b", "tick", said));
    else line.append(`${words} `, tickerOf(`${agent}:${bit.words}`, bit.count), ` ${bit.unit}`);
  });
  line.append(".");
  return line;
}

function statsOf(agent, recap) {
  const stats = make("div", "today-stats");
  const chip = (kind, count, words) => {
    const each = make("span", "today-stat");
    each.dataset.kind = kind;
    each.append(tickerOf(`${agent}:stat:${kind}`, count), ` ${words}`);
    stats.append(each);
  };
  chip("ran", recap.ran, "started");
  if (recap.waiting > 0) chip("waiting", recap.waiting, "waiting");
  if (recap.turnedDown > 0) chip("turned down", recap.turnedDown, "turned down");
  if (recap.leads > 0) chip("leads", recap.leads, recap.leads === 1 ? "lead" : "leads");
  return stats;
}

function moveItemOf(row, ask) {
  const body = make("div", "feed-body");
  body.append(make("span", "feed-words", row.words), make("span", "feed-meta", moveStatusWordsOf(row)));
  if (row.end?.words) body.append(make("span", "feed-end", row.end.words));
  if (row.why) body.append(make("span", "move-why", `"${row.why}"`));
  if (row.reason) body.append(make("span", "move-why move-reason", row.reason));
  body.append(button("move-ask", "Ask why", () => ask(askWhyOf(row.words))));
  return body;
}

function leadsItemOf(item) {
  const body = make("div", "feed-body");
  const open = leadsOpen.has(item.key);
  const count = item.leads.length;
  const names = make("ul", "lead-names");
  const fold = make("div", `lead-fold${open ? " open" : ""}`);
  const toggle = button("feed-words feed-toggle", `Found ${count} ${count === 1 ? "lead" : "leads"}`, () => {
    if (leadsOpen.has(item.key)) leadsOpen.delete(item.key);
    else leadsOpen.add(item.key);
    toggle.setAttribute("aria-expanded", String(leadsOpen.has(item.key)));
    fold.classList.toggle("open", leadsOpen.has(item.key));
  });
  toggle.setAttribute("aria-expanded", String(open));
  for (const lead of item.leads) {
    const row = make("li", "lead-name");
    row.append(make("span", "lead-who", lead.name));
    if (lead.detail) row.append(make("span", "lead-detail", lead.detail));
    names.append(row);
  }
  fold.append(names);
  body.append(toggle, make("span", "feed-meta", `on ${item.board}`), fold);
  return body;
}

function todayPartOf(agent, ask, redrawFeed) {
  const mine = state.moves?.members?.[agent];
  const rows = Array.isArray(mine?.moves) ? mine.moves : [];
  const leads = Array.isArray(mine?.leads) ? mine.leads : [];
  const recap = dayRecapOf(rows, leads);
  const items = dayFeedOf(rows, leads);
  const seen = seenFeed.get(agent) ?? new Set();
  const fresh = !polling;
  const list = make("ol", "feed");
  const all = feedOpen.has(agent);
  let staggered = 0;
  for (const item of all ? items : items.slice(0, FEED_FIRST)) {
    const row = make("li", "feed-item");
    row.dataset.status = item.kind === "leads" ? "leads" : moveLookOf(item.row);
    const time = make("time", "feed-time", clockOf(item.at));
    time.dateTime = item.at;
    time.title = agoOf(item.at);
    row.append(time, make("span", "feed-dot"), item.kind === "leads" ? leadsItemOf(item) : moveItemOf(item.row, ask));
    if (!reducedMotion() && (fresh || !seen.has(item.key))) {
      row.classList.add("arrive");
      row.style.setProperty("--i", String(Math.min(staggered, STAGGER_MOST)));
      staggered += 1;
    }
    list.append(row);
  }
  seenFeed.set(agent, new Set([...seen, ...items.map((item) => item.key)]));
  const content = [recapLineOf(agent, recap), statsOf(agent, recap)];
  if (items.length === 0) content.push(make("p", "focus-calm", "No moves picked yet today."));
  else content.push(list);
  if (items.length > FEED_FIRST) {
    const more = button("feed-more", all ? "Show less" : `Show all ${items.length}`, () => {
      if (feedOpen.has(agent)) feedOpen.delete(agent);
      else feedOpen.add(agent);
      redrawFeed();
    });
    more.classList.toggle("flip", all);
    content.push(more);
  }
  content.push(make("p", "focus-line move-quiet", quietWordsOf(mine?.quiet ?? 0, mine?.asked ?? 0)));
  const holder = part("Today", ...content);
  holder.classList.add("today");
  if (!fresh) holder.classList.add("settled");
  return holder;
}

// ---- Debriefs: what they said at the end of a window, and what they changed on their own sheet.

const debriefsOpen = new Set();
const olderOpen = new Set();

function changeRowOf(change) {
  const row = make("li", "debrief-change");
  row.append(make("span", "debrief-label", change.label));
  for (const was of change.was) row.append(make("del", "debrief-was", was));
  if (change.now !== null) row.append(make("ins", "debrief-now", change.now));
  return row;
}

function debriefOf(debrief, redraw) {
  const holder = make("div", "debrief");
  if (debrief.said) holder.append(make("p", "debrief-said", debrief.said));
  holder.append(make("p", "focus-line move-quiet", debriefMetaOf(debrief, agoOf(debrief.at))));
  const changes = debriefChangesOf(debrief);
  if (changes.length === 0) return holder;
  const open = debriefsOpen.has(debrief.id);
  const fold = make("div", `lead-fold${open ? " open" : ""}`);
  const inside = make("div", "debrief-inside");
  inside.inert = !open;
  const toggle = button("feed-toggle debrief-toggle", "What changed", () => {
    if (debriefsOpen.has(debrief.id)) debriefsOpen.delete(debrief.id);
    else debriefsOpen.add(debrief.id);
    const nowOpen = debriefsOpen.has(debrief.id);
    toggle.setAttribute("aria-expanded", String(nowOpen));
    fold.classList.toggle("open", nowOpen);
    inside.inert = !nowOpen;
  });
  toggle.setAttribute("aria-expanded", String(open));
  const list = make("ul", "debrief-changes");
  list.append(...changes.map(changeRowOf));
  inside.append(list);
  if (debrief.canPutBack) {
    const told = make("p", "focus-line move-quiet");
    told.setAttribute("role", "status");
    const back = button("move-ask debrief-back", "Put it back", async () => {
      back.disabled = true;
      const answer = await post("crew/debriefs/put-back", { id: debrief.id }).catch(() => null);
      if (answer?.done === true) {
        Object.assign(debrief, { canPutBack: false, putBackAt: new Date().toISOString() });
        redraw();
        return;
      }
      told.textContent = answer?.reason ?? "Couldn't reach the hub. Nothing changed.";
      back.disabled = false;
    });
    inside.append(back, told);
  }
  fold.append(inside);
  holder.append(toggle, fold);
  return holder;
}

function debriefPartOf(agent, redraw) {
  const mine = state.debriefs?.members?.[agent] ?? [];
  if (mine.length === 0) return part("Debrief", make("p", "focus-calm", noDebriefWordsOf(state.debriefs)));
  const all = olderOpen.has(agent);
  const content = (all ? mine : mine.slice(0, 1)).map((debrief) => debriefOf(debrief, redraw));
  if (mine.length > 1) {
    const more = button("feed-more", all ? "Show less" : "Show older debriefs", () => {
      if (olderOpen.has(agent)) olderOpen.delete(agent);
      else olderOpen.add(agent);
      redraw();
    });
    more.classList.toggle("flip", all);
    content.push(more);
  }
  return part("Debrief", ...content);
}

function jobsOf(agent, ask, redrawFeed) {
  const person = people.get(agent);
  const now = (person?.jobs ?? []).map((house) => ({ project: house.project, words: onWordsOf(house, state.cards.get(house.project)) }));
  const parts = [todayPartOf(agent, ask, redrawFeed)];
  if (now.length > 0) {
    const list = make("ul", "job-list");
    for (const job of now) {
      const row = make("li", "job now");
      row.append(make("span", "job-words", job.words), make("span", "job-meta", job.project));
      list.append(row);
    }
    parts.push(part("On now", list));
  } else {
    parts.push(part("On now", make("p", "focus-line", "Not on a job right now.")));
  }
  const member = (state.whiteboard?.crew ?? []).find((each) => each.agent === agent);
  const lastProjects = state.houses.filter((house) => house.lastAgent?.agent === agent).map((house) => house.project);
  const recent = recentJobsOf(member?.payoffs, lastProjects, now.map((job) => job.project));
  const list = make("ul", "job-list");
  for (const job of recent) {
    const row = make("li", "job recent");
    row.append(make("span", "job-words", job.words), make("span", "job-meta", job.at === null ? "" : agoOf(job.at)));
    const lessons = lessonsUsedWordsOf(job.lessons);
    if (lessons !== null) row.append(make("p", "job-lessons", lessons));
    list.append(row);
  }
  parts.push(part("Recent", recent.length > 0 ? list : make("p", "focus-calm", "No runs on record yet.")));
  parts.push(debriefPartOf(agent, redrawFeed));
  return parts;
}

// ---- the panel itself

let shown = null;

/** A member's Jobs tab is up: the stage reads again now and then so Today stays live. */
export function jobsOpen() {
  return shown !== null && shown.agent !== null && shown.tab === "Jobs";
}

/** Fills the panel for one member, on the tab picked (Talk first). `after` reads again once a message is sent. */
export function showMember(body, agent, after, tab = "Talk") {
  setFull(body, false);
  drawMember(body, agent, after, tab);
}

function drawMember(body, agent, after, tab, draft = "", isPrivate = draft !== "" || null) {
  shown = { agent, tab, isPrivate: isPrivate ?? (tab === "Talk" ? opensPrivate(agent) : null) };
  const tabs = make("div", "tabs");
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", `${nameOf(agent)}`);
  const page = make("div", "tab-page");
  page.setAttribute("role", "tabpanel");
  page.id = "tab-page";
  for (const name of tabsOf(agent)) {
    const tabButton = button("tab", name, () => {
      // Tapping Talk while it's already up isn't leaving, so the chat stays the one it was.
      if (shown.tab !== name) shown.isPrivate = name === "Talk" ? opensPrivate(agent) : null;
      shown.tab = name;
      for (const each of tabs.children) each.setAttribute("aria-selected", String(each === tabButton));
      fillTab(body, page, agent, name, after);
      toNewest(page.querySelector(".lines"));
    });
    tabButton.dataset.tab = name;
    if (name === "Posts") markPostsTab(tabButton);
    tabButton.setAttribute("role", "tab");
    tabButton.setAttribute("aria-controls", "tab-page");
    tabButton.setAttribute("aria-selected", String(name === tab));
    tabs.append(tabButton);
  }
  fillTab(body, page, agent, tab, after, draft);
  body.replaceChildren(tabs, page);
  const lines = page.querySelector(".lines");
  if (lines !== null) toNewest(lines);
}

function fillTab(body, page, agent, tab, after, draft = "") {
  leavePosts();
  page.dataset.tab = tab;
  const ask = (question) => drawMember(body, agent, after, "Talk", question);
  const jobsAgain = () => {
    polling = true;
    try {
      fillTab(body, page, agent, "Jobs", after);
    } finally {
      polling = false;
    }
  };
  page.replaceChildren(...(tab === "Talk" ? talkOf(body, agent, after, draft) : tab === "Resumes" ? resumesOf() : tab === "Posts" ? postsOf({ ask }) : jobsOf(agent, ask, jobsAgain)));
}

/** The gathered crew: the hall's group chat, the whole topic, with its name on top; or the front desk beside it. */
export function showHall(body, after) {
  setFull(body, false);
  drawHall(body, after, "Crew");
}

function drawHall(body, after, side) {
  shown = { agent: null, tab: "Hall", side };
  if (side === "Desk") drawDesk(body, after);
  else drawCrewHall(body, after);
  body.prepend(sidesOf(body, after, side));
}

/** The two-way switch on top of the Hall: the crew's chat, or the orchestrator's front desk. */
function sidesOf(body, after, side) {
  const sides = make("div", "tabs hall-sides");
  sides.setAttribute("role", "tablist");
  sides.setAttribute("aria-label", "Hall");
  for (const name of HALL_SIDES) {
    const sideButton = button("tab", name, () => drawHall(body, after, name));
    sideButton.setAttribute("role", "tab");
    sideButton.setAttribute("aria-selected", String(name === side));
    sides.append(sideButton);
  }
  return sides;
}

function deskChatOf() {
  const turns = state.desk?.turns ?? [];
  const lines = turns.map((turn) => lineOf(turn.who, turn.who === "you" ? "You" : "Desk", turn.text, agoOf(turn.at), turn.at, turn.attached));
  return chatOf(lines, "Plan it here. The desk hands each job to the right crew member.", "desk", "Desk", state.desk?.answering === true, state.desk?.note);
}

function drawDesk(body, after) {
  const page = make("div", "tab-page hall-page desk-page");
  const said = deskChatOf();
  const composer = composerOf("desk", "Message the desk", "Message the desk", (text, more) => post("hall/desk-send", { text, ...more }), after, "", sendIntoPage("desk", "Desk"));
  page.append(said, composer, sizeToggleOf(body, () => drawHall(body, after, "Desk")));
  body.replaceChildren(page);
  toNewest(said);
}

/** Lines Keani already reacted to this visit, so a poll's redraw keeps the "sent" state. */
const reacted = new Map();

/** Step 162: 👍 or "That's off" under a crew member's line, in the Hall or your private chat, sent back to that member's training. */
function reactionsOf(turn) {
  const key = `${turn.at}|${turn.agent}`;
  const row = make("div", "line-react");
  const settle = (words) => row.replaceChildren(make("span", "line-react-sent", words));
  if (reacted.has(key)) {
    settle(reacted.get(key));
    return row;
  }
  async function send(reaction, words = "") {
    row.querySelectorAll("button").forEach((each) => (each.disabled = true));
    try {
      const answer = await post("hall/react", { agent: turn.agent, line: turn.text, reaction, words, ...(turn.private === true && { private: true }) });
      const shown = answer?.kept ? `Sent to ${answer.to}'s training` : (answer?.reason ?? "Couldn't send that.");
      if (answer?.kept) reacted.set(key, shown);
      settle(shown);
    } catch {
      settle("Couldn't reach the hub.");
    }
  }
  const up = button("line-react-up", "👍", () => send("up"), `Good line from ${nameOf(turn.agent)}`);
  const off = button("line-react-off", "That's off", () => {
    const form = make("form", "line-react-why");
    const field = make("input", "say-field line-react-field");
    field.type = "text";
    field.maxLength = 500;
    field.placeholder = "What's off? (optional)";
    field.setAttribute("aria-label", `What's off about ${nameOf(turn.agent)}'s line`);
    form.append(field, make("button", "line-react-send", "Send"));
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      send("off", field.value);
    });
    row.replaceChildren(form);
    field.focus();
  });
  row.append(up, off);
  return row;
}

const HALL_THINKER = "The crew";

function hallChatOf() {
  const turns = hallTurnsOf(state.hall).filter((turn) => turn.who === "you" || turn.who === "agent");
  const lines = turns.map((turn) => {
    const line = lineOf(turn.who, turn.who === "you" ? "You" : nameOf(turn.agent), turn.text, agoOf(turn.at), turn.at, turn.attached);
    if (turn.who === "agent") line.append(reactionsOf(turn));
    return line;
  });
  return chatOf(lines, "Say hi. The whole crew hears it.", "hall", HALL_THINKER, state.hall?.answering === true, state.hall?.note);
}

function drawCrewHall(body, after) {
  const page = make("div", "tab-page hall-page");
  const said = hallChatOf();
  const composer = composerOf("hall", "Message the crew", "Message the crew", (text, more) => post("hall/send", { text, ...more }), after, "", sendIntoPage("hall", HALL_THINKER));
  page.append(topicOf(body, composer, after), said, composer, sizeToggleOf(body, () => drawHall(body, after, "Crew")));
  body.replaceChildren(page);
  toNewest(said);
}

/** The hub calls a topic nobody has written in yet "New topic", which reads like the button beside it. */
const UNNAMED_TOPIC = "New topic";

function topicNameOf(topic) {
  return topic?.title === undefined || topic.title === UNNAMED_TOPIC ? "No topic yet" : topic.title;
}

function topicOf(body, composer, after) {
  const top = make("div", "hall-top");
  const words = make("div", "hall-topic-words");
  words.append(make("p", "hall-kicker", "Topic"), make("h3", "hall-topic", topicNameOf(state.hall?.topic)));
  const fresh = button("hall-new", "New topic", async () => {
    const note = composer.querySelector(".say-note");
    fresh.disabled = true;
    try {
      const answer = await post("hall/new");
      // A switch answers the new hall itself; a refusal answers only { reason }.
      if (answer?.topic === undefined) note.textContent = answer?.reason ?? "Couldn't start a new topic.";
      else {
        state.hall = answer;
        drawHall(body, after, "Crew");
        after();
      }
    } catch {
      note.textContent = "Couldn't reach the hub.";
    } finally {
      fresh.disabled = false;
    }
  });
  top.append(words, fresh);
  return top;
}

/**
 * After a poll: draw the open panel again. Mid-message, only the chat lines are drawn again so the
 * reply box and the keyboard stay put.
 */
export function redraw(body, after) {
  // The resumes and posts look after themselves: a poll here would wipe half-typed answers and stop a clip.
  if (shown === null || shown.tab === "Resumes" || shown.tab === "Posts") return;
  const typing = [...body.querySelectorAll(".say-field")].some((field) => field.value !== "" || field === document.activeElement);
  const old = body.querySelector(".tab-page > .lines, .tab-page > .focus-calm");
  const oldList = old?.classList.contains("lines") ? old : null;
  const wasNear = nearBottom(oldList);
  const top = oldList?.scrollTop ?? 0;
  const hadPill = body.querySelector(".new-below") !== null;
  if (typing) {
    const fresh = old === null ? null : freshChatOf();
    if (fresh === null) return;
    body.querySelector(".new-below")?.remove();
    old.replaceWith(fresh);
    keepPlace(fresh, wasNear, top, hadPill);
    return;
  }
  holdScroll = !wasNear;
  polling = true;
  const scroller = body.closest(".focus");
  const pageTop = body.querySelector(".tab-page")?.scrollTop ?? 0;
  const panelTop = scroller?.scrollTop ?? 0;
  try {
    if (shown.agent === null) drawHall(body, after, shown.side);
    else drawMember(body, shown.agent, after, shown.tab, "", shown.isPrivate);
  } finally {
    holdScroll = false;
    polling = false;
  }
  // Jobs reads top-down: a poll keeps the reader where they were.
  if (shown.tab === "Jobs") {
    if (scroller !== null) scroller.scrollTop = panelTop;
    const page = body.querySelector(".tab-page");
    if (page !== null) page.scrollTop = pageTop;
  }
  keepPlace(body.querySelector(".tab-page > .lines"), wasNear, top, hadPill);
}

function freshChatOf() {
  if (shown.agent === null) return shown.side === "Desk" ? deskChatOf() : hallChatOf();
  return shown.tab === "Talk" ? talkChatOf(shown.agent, shown.isPrivate).chat : null;
}

function keepPlace(list, wasNear, top, hadPill) {
  if (list === null) return;
  list.scrollTop = wasNear ? list.scrollHeight : top;
  follow(list, arrivalsOf.get(list) ?? { theirs: 0, yours: 0 }, wasNear, hadPill);
}

export const forget = () => {
  shown = null;
  full = false;
  document.querySelector(".focus.full")?.classList.remove("full");
};

export const roleWordsOf = (agent) => roleOf(agent, "");
