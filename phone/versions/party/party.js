// Lobby: Keani's hub as a game lobby. One giant PLAY button for whatever needs
// Keani most, a live ticker of real wins, the crew as a character-select
// squad with stat bars from their real training, and every ask played as a
// mission. Everything shown is read from the phone server's own API.

import { agoWords, memberNamed, partyOf, POINTS_PER_LEVEL, questOf } from "/phone/versions/party/character.js";
import { iconOf, lookOf, portraitOf } from "/phone/versions/party/portraits.js";

const $ = (id) => document.getElementById(id);
const still = matchMedia("(prefers-reduced-motion: reduce)");

/** el("p", { class: "x", text: "hi" }, child, ...): DOM without innerHTML, so nothing read from the hub is ever parsed as markup. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "on") for (const [event, handler] of Object.entries(value)) node.addEventListener(event, handler);
    else node.setAttribute(key, value === true ? "" : value);
  }
  node.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return node;
}

const SEEN_KEY = "lobby-seen-points";
const REVEALED_KEY = "lobby-revealed";
/** Benjamin keeps the books, so the money crew's lanes are his away line. */
const BOOKKEEPER = "benjamin";
const RISK_WORDS = { read: "Read only", change: "Changes files", risky: "Risky" };
/** The API returns a member's 5 newest notes, so the notes bar tops out there. */
const NOTES_SHOWN = 5;

// ---- talking to the hub

class Gate extends Error {
  constructor(locked) {
    super(locked ? "locked" : "unpaired");
    this.locked = locked;
  }
}

async function call(path, body) {
  const init = body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
  let response;
  try {
    response = await fetch(`/api/${path}`, { ...init, credentials: "same-origin", signal: AbortSignal.timeout(15000) });
  } catch {
    $("mac").hidden = false;
    return { ok: false, status: 0, data: null };
  }
  $("mac").hidden = true;
  const data = await response.json().catch(() => null);
  if (response.status === 401) throw new Gate(data?.locked === true);
  return { ok: response.ok, status: response.status, data };
}

const read = async (path) => {
  const answer = await call(path);
  return answer.ok ? answer.data : null;
};

const housePath = (project, what = "") => `houses/${encodeURIComponent(project)}${what === "" ? "" : `/${what}`}`;

// ---- what the lobby knows

const state = {
  houses: [],
  asks: [],
  reads: new Map(),
  cards: new Map(),
  plans: new Map(),
  hall: null,
  learning: null,
  board: null,
  money: null,
  workshop: null,
  roster: [],
  /** Missions answered this visit, so they leave the queue at once. */
  answered: new Set(),
  /** Notes sent this visit per member: shown as pending XP until their school picks them up. */
  sentNotes: new Map(),
  /** Level-ups still to show, worked out once from real points against what this phone saw last. */
  growth: null,
};

const party = () => partyOf(state.roster, state.learning, state.board);
const memberFor = (agent) => party().find((member) => member.agent === agent) ?? null;

/** Every mission waiting (asks, permission prompts, hall handoffs), urgent first, each with the member who brings it. */
function missions() {
  const crew = party();
  const asks = state.asks.map((ask) => {
    const member = memberNamed(ask.from, crew);
    return { kind: "ask", key: `ask:${ask.project}:${ask.askId}`, project: ask.project, urgent: ask.isUrgent, agent: member?.agent ?? String(ask.from), name: member?.name ?? String(ask.from), title: ask.title || ask.type, ask };
  });
  const approvals = [...state.reads.entries()].flatMap(([project, house]) =>
    (house?.approvals ?? []).map((approval) => {
      const who = house.answering ?? house.lastAgent;
      return { kind: "approval", key: `approval:${project}:${approval.id}`, project, urgent: approval.risk === "risky", agent: who?.agent ?? "crew", name: who?.display ?? "The crew", title: approval.plain || approval.words, approval };
    }),
  );
  const handoffs = (state.hall?.turns ?? [])
    .filter((turn) => turn.who === "handoff" && turn.state === "waiting" && typeof turn.id === "string")
    .map((turn) => {
      const member = turn.agent ? memberFor(turn.agent) : null;
      return { kind: "handoff", key: `handoff:${turn.id}`, project: turn.project, urgent: false, agent: member?.agent ?? "crew", name: member?.name ?? "The crew", title: `Hand off to ${turn.project}?`, turn };
    });
  return [...asks, ...approvals, ...handoffs].filter((each) => !state.answered.has(each.key)).sort((one, other) => Number(other.urgent) - Number(one.urgent));
}

// ---- refreshing

async function refreshHouses() {
  const houses = await read("houses");
  if (houses === null) return;
  state.houses = houses.houses;
  // A house's full read only where it's needed: it waits on Keani, or its quest sheet is open.
  const open = sheet.kind === "quest" ? sheet.subject : null;
  const wanted = houses.houses.filter((house) => house.light === "needs-you" || house.project === open || state.reads.get(house.project)?.approvals?.length > 0);
  for (const project of [...state.reads.keys()]) if (!wanted.some((house) => house.project === project)) state.reads.delete(project);
  await Promise.all(
    wanted.map(async (house) => {
      const got = await read(housePath(house.project));
      if (got !== null) state.reads.set(house.project, got);
    }),
  );
}

async function refreshAsks() {
  const asks = await read("asks");
  if (asks !== null) state.asks = asks.asks;
}

async function refreshCards() {
  await Promise.all(
    state.houses.map(async (house) => {
      const [card, plan] = await Promise.all([read(housePath(house.project, "card")), read(housePath(house.project, "plan"))]);
      if (card !== null) state.cards.set(house.project, card);
      if (plan !== null) state.plans.set(house.project, plan);
    }),
  );
}

async function refreshHall() {
  const hall = await read("hall");
  if (hall === null) return;
  state.hall = hall;
  if (hall.roster.length > 0) state.roster = hall.roster;
}

async function refreshTraining() {
  const [learning, board] = await Promise.all([read("learning"), read("whiteboard")]);
  if (learning !== null) state.learning = learning;
  if (board !== null) state.board = board;
}

async function refreshBase() {
  const [money, workshop] = await Promise.all([read("money"), read("workshop")]);
  if (money !== null) state.money = money;
  if (workshop !== null) state.workshop = workshop;
}

// ---- growth since the last visit

function seenPoints() {
  try {
    const seen = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "null");
    return seen !== null && typeof seen === "object" ? seen : null;
  } catch {
    return null;
  }
}

function rememberPoints(members) {
  const seen = seenPoints() ?? {};
  for (const member of members) seen[member.agent] = { points: member.points, lessons: member.lessons, made: member.made, rules: member.rules, level: member.level };
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
  } catch {
    // A private tab can't keep it; the next visit just shows no level-ups.
  }
}

/** Who grew since this phone last looked. A first visit only takes note: there's no "before" to compare yet. */
function growthOf(members) {
  const seen = seenPoints();
  if (seen === null) {
    rememberPoints(members);
    return [];
  }
  return members.filter((member) => seen[member.agent] !== undefined && member.points > seen[member.agent].points).map((member) => ({ member, before: seen[member.agent] }));
}

const grew = (agent) => (state.growth ?? []).find((each) => each.member.agent === agent) ?? null;

// ---- the level-up reveal: once per level-up, then the card keeps a glow ring until tapped

function revealedPoints() {
  try {
    return JSON.parse(localStorage.getItem(REVEALED_KEY) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

function maybeReveal() {
  const revealed = revealedPoints();
  const growing = (state.growth ?? []).find((each) => revealed[each.member.agent] !== each.member.points);
  if (!growing || still.matches) return;
  const { member, before } = growing;
  revealed[member.agent] = member.points;
  try {
    localStorage.setItem(REVEALED_KEY, JSON.stringify(revealed));
  } catch {
    // Without storage the reveal may show again next visit; harmless.
  }
  const gained = member.points - (before.points ?? 0);
  const levelled = member.level > (before.level ?? 1);
  const fill = el("span", { class: "bar-fill" });
  const close = () => {
    overlay.classList.add("leaving");
    setTimeout(() => overlay.remove(), 300);
  };
  const overlay = el(
    "div",
    { class: "reveal", role: "dialog", "aria-modal": "true", "aria-label": `${member.name} levelled up`, on: { click: close } },
    paint(
      el(
        "div",
        { class: "reveal-card" },
        el("span", { class: "card-glow", "aria-hidden": "true" }),
        portraitOf(member.agent, member.name),
        el("p", { class: "reveal-stamp", text: levelled ? `Level ${member.level}` : "+XP" }),
        el("p", { class: "card-name", text: member.name }),
        el("span", { class: "bar reveal-bar" }, fill),
        el("span", { class: "reveal-plus", text: `+${gained}` }),
      ),
      member.agent,
    ),
    el("button", { type: "button", class: "btn btn-go reveal-go", text: "Nice" }),
  );
  fill.style.width = levelled ? "100%" : `${Math.round(((POINTS_PER_LEVEL - member.toNext) / POINTS_PER_LEVEL) * 100)}%`;
  document.body.append(overlay);
  overlay.querySelector(".reveal-go").focus();
}

// ---- small pieces

function whenWords(iso) {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return "";
  const words = agoWords(Date.now() - at);
  return words === "just now" ? words : `${words} ago`;
}

/** A card's colours, as CSS custom properties (CSSOM, which the CSP allows). */
function paint(node, agent) {
  const look = lookOf(agent);
  node.style.setProperty("--from", look.from);
  node.style.setProperty("--to", look.to);
  return node;
}

function bar(value, total, className = "") {
  const fill = el("span", { class: "bar-fill" });
  fill.style.width = `${total > 0 ? Math.min(100, Math.round((value / total) * 100)) : 0}%`;
  return el("span", { class: `bar ${className}`.trim() }, fill);
}

function button(text, kind, onTap, extra = {}) {
  return el("button", { type: "button", class: `btn btn-${kind}`, on: { click: onTap }, ...extra }, text);
}

function said(words, good = true) {
  return el("p", { class: `said ${good ? "good" : "bad"}`, role: "status", text: words });
}

/** The four stats on a card, all real counts. Bars scale against the crew's best so they mean something side by side. */
function statsOf(member, crew) {
  const mostLessons = Math.max(5, ...crew.map((each) => each.lessons));
  const mostRules = Math.max(3, ...crew.map((each) => each.rules));
  return [
    { label: "Lessons", value: member.lessons, max: mostLessons, words: String(member.lessons) },
    { label: "Rules", value: member.rules, max: mostRules, words: String(member.rules) },
    { label: "Notes", value: member.notes.length, max: NOTES_SHOWN, words: String(member.notes.length) },
    member.check === null ? { label: "Check", value: 0, max: 1, words: "–" } : { label: "Check", value: member.check.passed, max: member.check.total, words: `${member.check.passed}/${member.check.total}` },
  ];
}

/**
 * A card's bars: only stats above zero, Lessons and Check first. Phones keep
 * the first two; the rest are marked extra. No stats at all is one honest line.
 */
function statRows(member, crew) {
  const order = ["Lessons", "Check", "Rules", "Notes"];
  const shown = statsOf(member, crew)
    .filter((stat) => stat.value > 0)
    .sort((one, other) => order.indexOf(one.label) - order.indexOf(other.label));
  if (shown.length === 0) return el("p", { class: "fresh", text: "Fresh. No lessons yet" });
  return el(
    "dl",
    { class: "stats" },
    shown.map((stat, at) => el("div", { class: `stat ${at >= 2 ? "extra" : ""}`.trim() }, el("dt", { text: stat.label }), el("dd", {}, bar(stat.value, stat.max), el("span", { class: "stat-num", text: stat.words })))),
  );
}

const sameMember = (who, member) => [member.agent, member.name.toLowerCase()].includes(String(who ?? "").trim().toLowerCase());

/** A hall reply that only repeats what Keani just said (a test echo) isn't news. */
function isEcho(turn, turns) {
  const before = turns.slice(0, turns.indexOf(turn)).reverse().find((each) => each.who === "you");
  return before !== undefined && before.text.trim() !== "" && String(turn.text).includes(before.text.trim());
}

/**
 * What a member is up to, from real records only, like a buddy list's away
 * message. `doing` means something is going on today: on a quest, a to-do,
 * the books, a lesson today. Older history (last job, studying, goals) still
 * shows, but doesn't count as around.
 */
function presenceOf(member) {
  const quest = questOf(member.agent, state.houses);
  if (quest !== null) return { online: true, doing: true, words: `On ${quest.project}` };
  const lanes = state.money?.lanes ?? [];
  const todo = lanes.find((lane) => lane.next && sameMember(lane.next.who, member));
  if (todo) return { online: false, doing: true, words: `To do: ${todo.next.what}` };
  if (member.agent === BOOKKEEPER && lanes.length > 0) {
    const profit = lanes.reduce((sum, lane) => sum + (lane.profit ?? 0), 0);
    return { online: false, doing: true, words: `${lanes.length} ${lanes.length === 1 ? "lane" : "lanes"} · $${profit.toLocaleString("en-US")} profit` };
  }
  if (member.learnedToday) return { online: false, doing: true, words: `Learned ${member.learnedToday}` };
  const lastOn = state.houses.find((house) => house.lastAgent?.agent === member.agent);
  if (lastOn) return { online: false, doing: false, words: `Last on ${lastOn.project}` };
  if (member.entries[0]) return { online: false, doing: false, words: `Studying ${member.entries[0].topic}` };
  if (member.goals[0]) return { online: false, doing: false, words: `Goal: ${member.goals[0].goal}` };
  const turns = state.hall?.turns ?? [];
  const said = [...turns].reverse().find((turn) => turn.who === "agent" && turn.agent === member.agent && !isEcho(turn, turns));
  if (said) return { online: false, doing: false, words: `“${said.short ?? said.text}”` };
  return { online: false, doing: false, words: "Away" };
}

// ---- the lobby

const drawn = new Map();

/** Re-renders a part only when what it shows changed, so idle motion never restarts on a poll. */
function draw(id, signature, build) {
  if (drawn.get(id) === signature) return;
  drawn.set(id, signature);
  $(id).replaceChildren(...[build()].flat().filter(Boolean));
}

/** The one thing that needs Keani most right now, in order: missions, level-ups, money, broken things, then the next quest step. */
function topNeed() {
  const waiting = missions();
  if (waiting.length > 0) {
    const first = waiting[0];
    return { big: `${waiting.length} waiting`, sub: `${first.name} · ${first.title}`, go: `Answer ${first.name}`, agent: first.agent, open: () => openSheet("mission", first.key), urgent: first.urgent };
  }
  const growing = (state.growth ?? [])[0];
  if (growing) return { big: "Level up", sub: `${growing.member.name} hit level ${growing.member.level}`, go: `Meet ${growing.member.name}`, agent: growing.member.agent, open: () => openSheet("member", growing.member.agent) };
  if ((state.money?.waiting ?? 0) > 0) return { big: "Money", sub: `${state.money.waiting} for you`, go: "Open money", agent: null, icon: "money", open: () => openSheet("money") };
  const broken = state.workshop?.items ?? [];
  if (broken.length > 0) return { big: `${broken.length} broke`, sub: broken[0].title, go: "Fix it", agent: null, icon: "fix", open: () => openSheet("workshop") };
  const next = state.houses.find((house) => house.answering) ?? state.houses.find((house) => house.steps && house.steps.done < house.steps.total) ?? state.houses[0];
  if (next) {
    const now = state.plans.get(next.project)?.steps.find((step) => step.status === "now");
    return { big: "All clear", sub: `${next.project}${now ? ` · ${now.title}` : ""}`, go: "Send word", agent: next.answering?.agent ?? null, icon: "clear", open: () => openSheet("quest", next.project) };
  }
  return { big: "All clear", sub: "Nothing on the Mac yet", go: null, agent: null, icon: "clear", open: null };
}

function renderPlay() {
  const need = topNeed();
  draw("play", JSON.stringify([need.big, need.sub, need.go, need.agent, need.urgent]), () => {
    const art = need.agent ? el("div", { class: "play-art" }, portraitOf(need.agent, need.big)) : el("div", { class: "play-art" }, iconOf(need.icon));
    const go = need.go ? el("button", { type: "button", class: "play-go", "aria-label": `${need.go}: ${need.big}, ${need.sub}`, on: { click: need.open } }, el("span", { class: "play-tri", "aria-hidden": "true" }), el("span", { text: need.go })) : null;
    return el("div", { class: `play-card ${need.urgent ? "urgent" : ""}`.trim() }, art, el("p", { class: "play-big", text: need.big }), el("p", { class: "play-sub", text: need.sub }), go);
  });
}

function renderPresence() {
  const around = party().filter((member) => presenceOf(member).doing).length;
  draw("presence", String(around), () => [el("span", { class: `dot ${around > 0 ? "on" : ""}`.trim() }), around > 0 ? `${around} around` : "Nobody around"]);
}

/** Squad order: whoever brings a mission, then whoever's online, then everyone else as on the roster. */
function squadOrder(crew) {
  const asking = new Set(missions().map((each) => each.agent));
  const rank = (member) => {
    if (asking.has(member.agent)) return 0;
    if (grew(member.agent)) return 1;
    const presence = presenceOf(member);
    return presence.online ? 2 : presence.doing ? 3 : 4;
  };
  return [...crew].sort((one, other) => rank(one) - rank(other));
}

function memberCard(member, crew, asking) {
  const presence = presenceOf(member);
  const growth = grew(member.agent);
  const card = el(
    "button",
    { type: "button", class: ["card", presence.online && "online", asking && "asking", growth && "levelled"].filter(Boolean).join(" "), "aria-label": `${member.name}, ${member.role || "crew"}, level ${member.level}${asking ? ", needs you" : ""}${growth ? ", levelled up" : ""}`, on: { click: () => openSheet("member", member.agent) } },
    el("span", { class: "card-glow", "aria-hidden": "true" }),
    portraitOf(member.agent, member.name),
    el("span", { class: "card-level", text: `LV ${member.level}` }),
    asking ? el("span", { class: "card-flag", text: "Needs you" }) : growth ? el("span", { class: "card-flag up", text: "Level up" }) : null,
    el("span", { class: `card-name ${member.name.length > 7 ? "long" : ""}`.trim(), text: member.name }),
    el("span", { class: "card-role", text: member.role || "Crew" }),
    el("span", { class: "card-status" }, el("span", { class: `dot ${presence.online ? "on" : ""}`.trim() }), el("span", { class: "status-words", text: presence.words })),
    statRows(member, crew),
  );
  return paint(card, member.agent);
}

function renderSquad() {
  const crew = party();
  const asking = new Set(missions().map((each) => each.agent));
  const order = squadOrder(crew);
  $("squad-count").textContent = crew.length > 0 ? String(crew.length) : "";
  draw("squad", JSON.stringify([order, order.map(presenceOf), [...asking], (state.growth ?? []).map((each) => each.member.agent)]), () => {
    if (crew.length === 0) return el("p", { class: "empty", text: "Loading the squad…" });
    return order.map((member) => memberCard(member, crew, asking.has(member.agent)));
  });
}

function renderQuests() {
  draw("quests", JSON.stringify([state.houses, [...state.plans.entries()]]), () => {
    if (state.houses.length === 0) return el("p", { class: "empty", text: "No projects yet." });
    return state.houses.map((house) => {
      const steps = house.steps;
      const now = state.plans.get(house.project)?.steps.find((step) => step.status === "now");
      const tag = { "needs-you": "Needs you", working: "Live", idle: "Idle", dark: "Asleep" }[house.light] ?? house.light;
      return el(
        "button",
        { type: "button", class: `quest light-${house.light}`, "aria-label": `${house.project}${steps ? `, ${steps.done} of ${steps.total} steps` : ""}, ${tag}`, on: { click: () => openSheet("quest", house.project) } },
        el("span", { class: "quest-top" }, el("span", { class: "quest-name", text: house.project }), el("span", { class: "tag", text: tag })),
        steps ? bar(steps.done, steps.total, "quest-bar") : null,
        el("span", { class: "quest-now", text: now ? `${now.number} · ${now.title}` : steps ? `${steps.done}/${steps.total}` : "No plan yet" }),
      );
    });
  });
}

function renderBase() {
  draw("base", JSON.stringify([state.money, state.workshop?.items]), () => {
    const money = state.money;
    const profit = (money?.lanes ?? []).reduce((sum, lane) => sum + (lane.profit ?? 0), 0);
    const broken = state.workshop?.items ?? [];
    return [
      el(
        "button",
        { type: "button", class: "tile tile-money", "aria-label": `Money crew${money?.waiting ? `, ${money.waiting} for you` : ""}`, on: { click: () => openSheet("money") } },
        el("span", { class: "tile-label", text: "Money" }),
        el("span", { class: "tile-big", text: money === null ? "…" : money.set && money.lanes.length > 0 ? `$${profit.toLocaleString("en-US")}` : "–" }),
        el("span", { class: "tile-sub", text: money === null ? "" : money.set && money.lanes.length > 0 ? `profit · ${money.lanes.length} ${money.lanes.length === 1 ? "lane" : "lanes"}` : "No lanes yet" }),
        money?.waiting ? el("span", { class: "tile-badge", text: String(money.waiting) }) : null,
      ),
      el(
        "button",
        { type: "button", class: `tile tile-shop ${broken.length > 0 ? "hot" : ""}`.trim(), "aria-label": `Workshop, ${broken.length} broken`, on: { click: () => openSheet("workshop") } },
        el("span", { class: "tile-label", text: "Workshop" }),
        el("span", { class: "tile-big", text: state.workshop === null ? "…" : broken.length > 0 ? String(broken.length) : "OK" }),
        el("span", { class: "tile-sub", text: state.workshop === null ? "" : broken.length > 0 ? (broken.length === 1 ? "thing broke" : "things broke") : "Nothing broken" }),
      ),
    ];
  });
}

function renderLobby() {
  renderPresence();
  renderPlay();
  renderSquad();
  renderQuests();
  renderBase();
  refreshTicker();
}

// ---- the live ticker: real wins and activity float in, one at a time

const ticker = { events: [], at: 0 };

/** Everything true and recent worth a chip. Nothing is invented: with no events, one quiet chip. */
function tickerEvents() {
  const events = [];
  for (const house of state.houses) if (house.answering) events.push({ kind: "live", text: `${house.answering.display} · ${house.working ? house.working.toLowerCase() : "on"} ${house.project}` });
  for (const [project, card] of state.cards) {
    if (card.lastBuilt && Date.now() - Date.parse(card.lastBuilt.at) < 24 * 3600 * 1000) events.push({ kind: "win", text: `${project} · ${card.lastBuilt.words}` });
  }
  for (const growing of state.growth ?? []) events.push({ kind: "win", text: `${growing.member.name} · level ${growing.member.level}` });
  for (const member of state.board?.crew ?? []) if (member.learnedToday) events.push({ kind: "learn", text: `${member.name} learned ${member.learnedToday}` });
  for (const lane of state.money?.lanes ?? []) if ((lane.profit ?? 0) > 0) events.push({ kind: "win", text: `${lane.name} · $${lane.profit.toLocaleString("en-US")} profit` });
  const turns = state.hall?.turns ?? [];
  const lastWord = [...turns].reverse().find((turn) => turn.who === "agent" && !isEcho(turn, turns));
  if (lastWord) events.push({ kind: "talk", text: `${lastWord.name ?? lastWord.agent}: ${lastWord.short ?? lastWord.text}` });
  return events.length > 0 ? events : [{ kind: "quiet", text: "Quiet on the Mac" }];
}

const TICKER_SHOWN = 3;
const TICKER_EVERY_MS = 3500;

function chip(event) {
  return el("li", { class: `chip chip-${event.kind}` }, el("span", { class: "chip-mark", "aria-hidden": "true" }), el("span", { class: "chip-text", text: event.text }));
}

function refreshTicker() {
  const events = tickerEvents();
  if (JSON.stringify(events) === JSON.stringify(ticker.events)) return;
  ticker.events = events;
  ticker.at = 0;
  $("ticker").replaceChildren(...events.slice(0, TICKER_SHOWN).map(chip));
}

function stepTicker() {
  if (still.matches || document.hidden || ticker.events.length <= TICKER_SHOWN) return;
  ticker.at = (ticker.at + 1) % ticker.events.length;
  const list = $("ticker");
  list.firstElementChild?.remove();
  list.append(chip(ticker.events[(ticker.at + TICKER_SHOWN - 1) % ticker.events.length]));
}

// ---- sheets: one full job at a time, over the lobby

const sheet = { kind: null, subject: null, signature: "", outcome: false, levelled: null };

function openSheet(kind, subject = null) {
  sheet.kind = kind;
  sheet.subject = subject;
  sheet.outcome = false;
  $("sheet").hidden = false;
  $("lobby").inert = true;
  document.body.classList.add("sheet-open");
  renderSheet(true);
  $("sheet").scrollTop = 0;
  $("sheet").querySelector(".sheet-panel")?.focus();
  if (kind === "quest") refreshSoon();
}

function closeSheet() {
  sheet.kind = null;
  sheet.subject = null;
  sheet.levelled = null;
  $("sheet").hidden = true;
  $("lobby").inert = false;
  document.body.classList.remove("sheet-open");
  renderLobby();
}

const closer = () => el("div", { class: "sheet-bar" }, el("button", { type: "button", class: "close", "aria-label": "Close", on: { click: closeSheet } }, "×"));

// ---- missions

function missionSheet(key) {
  const waiting = missions();
  const mission = waiting.find((each) => each.key === key) ?? waiting[0];
  if (!mission) return [el("p", { class: "sheet-name", text: "All clear" }), el("div", { class: "actions" }, button("Back to lobby", "go", closeSheet))];
  sheet.subject = mission.key;
  const at = waiting.indexOf(mission) + 1;
  const member = memberFor(mission.agent);
  const hero = paint(
    el(
      "div",
      { class: "hero" },
      portraitOf(mission.agent, mission.name),
      el("div", { class: "hero-who" }, el("p", { class: "kicker", text: `Mission ${at}/${waiting.length}${mission.urgent ? " · urgent" : ""}` }), el("p", { class: "sheet-name", text: mission.name }), el("p", { class: "dim", text: [member?.role, mission.project].filter(Boolean).join(" · ") })),
    ),
    mission.agent,
  );
  const body = mission.kind === "ask" ? askParts(mission) : mission.kind === "approval" ? approvalParts(mission) : handoffParts(mission);
  return [hero, ...body];
}

/** After an answer: the result, any XP that went to the member, then the next mission. */
function afterAnswer(mission, words, good, note) {
  const area = $("sheet").querySelector(".outcome");
  if (!good) return area.replaceChildren(said(words, false));
  sheet.outcome = true;
  state.answered.add(mission.key);
  for (const done of $("sheet").querySelectorAll(".actions, .note-place, .detail")) done.remove();
  const parts = [];
  if (note) {
    state.sentNotes.set(mission.agent, (state.sentNotes.get(mission.agent) ?? 0) + 1);
    parts.push(xpBurst(mission));
  } else parts.push(el("p", { class: "stamp", text: "Done" }));
  parts.push(el("p", { class: "dim result", text: words }));
  const next = missions()[0];
  parts.push(el("div", { class: "actions" }, next ? button("Next mission", "go", () => openSheet("mission", next.key)) : button("Back to lobby", "go", closeSheet)));
  area.replaceChildren(...parts);
  renderLobby();
  refreshSoon();
}

/** A note becomes a lesson when the member studies it, so it shows as pending XP on their notes bar, not a made-up level. */
function xpBurst(mission) {
  const member = memberFor(mission.agent);
  const pending = state.sentNotes.get(mission.agent) ?? 1;
  const have = member?.notes.length ?? 0;
  const total = Math.max(NOTES_SHOWN, have + pending);
  const fill = el("span", { class: "bar-fill" });
  const extra = el("span", { class: "bar-pending" });
  fill.style.width = `${Math.round((have / total) * 100)}%`;
  extra.style.left = `${Math.round((have / total) * 100)}%`;
  extra.style.width = `${Math.round((pending / total) * 100)}%`;
  return paint(
    el(
      "div",
      { class: "xp" },
      el("p", { class: "xp-big", text: "+1 note" }),
      el("p", { class: "xp-to", text: `to ${mission.name}` }),
      el("span", { class: "bar xp-track" }, fill, extra),
      el("p", { class: "dim", text: "Counts once they study it" }),
    ),
    mission.agent,
  );
}

function disableActions() {
  for (const each of $("sheet").querySelectorAll(".actions button")) each.disabled = true;
}

function enableActions() {
  for (const each of $("sheet").querySelectorAll(".actions button")) each.disabled = false;
}

function askParts(mission) {
  const { ask } = mission;
  const notePlace = el("div", { class: "note-place" });
  const outcome = el("div", { class: "outcome" });
  const choices = el("div", { class: "actions" });
  const send = async (picked, note) => {
    disableActions();
    const answer = (await call("asks/answer", { project: ask.project, askId: ask.askId, choice: picked.id, ...(note ? { note } : {}) })).data;
    const accepted = answer?.outcome === "accepted";
    if (!accepted) enableActions();
    afterAnswer(mission, answer?.words ?? answer?.reason ?? "Didn't reach the Mac. Nothing sent.", accepted, accepted ? note : "");
  };
  const askNote = (picked) => {
    const field = el("textarea", { rows: "3", "aria-label": "Your note", placeholder: picked.role === "edit" ? "What should change?" : "Why not?" });
    choices.hidden = true;
    notePlace.replaceChildren(
      el("p", { class: "kicker", text: `${picked.label || picked.words} · note to ${mission.name}` }),
      field,
      el(
        "div",
        { class: "actions row" },
        button("Cancel", "plain", () => {
          notePlace.replaceChildren();
          outcome.replaceChildren();
          choices.hidden = false;
        }),
        button("Send note", picked.role === "no" ? "no" : "edit", () => {
          const note = field.value.trim();
          if (picked.needsNote && note === "") return outcome.replaceChildren(said("Write the note first.", false));
          send(picked, note);
        }),
      ),
    );
    field.focus();
  };
  choices.append(
    ...ask.choices.map((picked) => {
      const kind = picked.role === "go" ? "go" : picked.role === "edit" ? "edit" : picked.role === "no" ? "no" : "plain";
      return button(picked.label || picked.words, kind, () => (picked.needsNote || picked.role === "edit" ? askNote(picked) : send(picked, "")));
    }),
  );
  return [
    el("h2", { class: "mission-title", text: mission.title }),
    ask.redraft ? el("p", { class: "redraft", text: `Draft ${ask.redraft.version} · from your note “${ask.redraft.note}”` }) : null,
    el("div", { class: "glass mission-text" }, el("p", { text: ask.fullText })),
    choices,
    notePlace,
    outcome,
  ];
}

function approvalParts(mission) {
  const { approval, project } = mission;
  const outcome = el("div", { class: "outcome" });
  const detail = el("details", { class: "detail glass" }, el("summary", { text: "Exactly what" }), el("p", { class: "mono", text: approval.words }));
  detail.addEventListener("toggle", async () => {
    if (!detail.open || !approval.truncated) return;
    const whole = await read(housePath(project, `approvals/${encodeURIComponent(approval.id)}`));
    if (whole?.fullWords) detail.querySelector("p").textContent = whole.fullWords;
    approval.opened = true;
  });
  const answer = async (picked) => {
    if (picked === "allow" && approval.truncated && !approval.opened) return outcome.replaceChildren(said("Open “Exactly what” first.", false));
    disableActions();
    const got = (await call(housePath(project, "answer"), { id: approval.id, choice: picked })).data;
    const answered = got?.answered === true;
    if (!answered) enableActions();
    afterAnswer(mission, answered ? (picked === "allow" ? "Allowed. Back to work." : "Denied. They'll find another way.") : (got?.reason ?? "Didn't reach the Mac."), answered, "");
  };
  const allow = button(approval.risk === "risky" ? "Hold to allow" : "Allow", "go", () => approval.risk !== "risky" && answer("allow"));
  if (approval.risk === "risky") holdToAllow(allow, () => answer("allow"));
  return [
    el("h2", { class: "mission-title", text: approval.plain || approval.words }),
    el("p", { class: `risk risk-${approval.risk}`, text: RISK_WORDS[approval.risk] ?? approval.risk }),
    detail,
    el("div", { class: "actions row" }, button("Deny", "no", () => answer("deny")), allow),
    outcome,
  ];
}

function holdToAllow(target, allow) {
  let timer = null;
  const release = () => {
    clearTimeout(timer);
    target.classList.remove("holding");
  };
  target.addEventListener("pointerdown", () => {
    target.classList.add("holding");
    timer = setTimeout(() => {
      release();
      allow();
    }, 900);
  });
  for (const event of ["pointerup", "pointerleave", "pointercancel"]) target.addEventListener(event, release);
}

function handoffParts(mission) {
  const { turn } = mission;
  const outcome = el("div", { class: "outcome" });
  const answer = async (picked) => {
    disableActions();
    const got = (await call("hall/handoff", { id: turn.id, choice: picked })).data;
    if (got?.answered !== true) enableActions();
    afterAnswer(mission, got?.answered ? (picked === "yes" ? `Sent to ${turn.project}.` : "Dropped.") : (got?.reason ?? "Didn't reach the Mac."), got?.answered === true, "");
  };
  return [
    el("h2", { class: "mission-title", text: mission.title }),
    el("div", { class: "glass mission-text" }, el("p", { text: turn.job || turn.text })),
    el("div", { class: "actions row" }, button("No", "no", () => answer("no")), button("Send it", "go", () => answer("yes"))),
    outcome,
  ];
}

// ---- a member's profile

const drafts = new Map();

function talkForm(placeholder, key, send) {
  const field = el("textarea", { rows: "2", placeholder, "aria-label": placeholder, enterkeyhint: "send" });
  field.value = drafts.get(key) ?? "";
  field.addEventListener("input", () => drafts.set(key, field.value));
  const status = el("p", { class: "said", role: "status" });
  const submit = el("button", { type: "submit", class: "btn btn-go send", text: "Send" });
  const form = el("form", { class: "talk" }, field, submit, status);
  const go = async () => {
    const text = field.value.trim();
    if (text === "" || submit.disabled) return;
    submit.disabled = true;
    const outcome = await send(text);
    submit.disabled = false;
    if (outcome?.sent === false || outcome === null) status.textContent = outcome?.reason ?? "Didn't reach the Mac. Try again.";
    else {
      field.value = "";
      drafts.delete(key);
      status.textContent = "";
    }
    refreshSoon();
  };
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    go();
  });
  field.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) go();
  });
  return form;
}

function exchange(turns) {
  if (turns.length === 0) return null;
  return el(
    "ol",
    { class: "exchange" },
    turns.map((turn) =>
      turn.who === "you"
        ? el("li", { class: "you" }, el("p", { text: turn.text }))
        : turn.who === "agent"
          ? el("li", {}, el("span", { class: "who", text: turn.name ?? turn.label ?? turn.agent }), el("p", { text: turn.short ?? turn.text }))
          : el("li", { class: "event" }, el("p", { text: turn.who === "noted" ? `Noted: ${turn.text}` : turn.text })),
    ),
  );
}

function memberSheet(agent) {
  const member = memberFor(agent);
  if (member === null) return [el("p", { class: "sheet-name", text: "Not on the roster" })];
  const crew = party();
  const growth = grew(agent);
  if (growth) {
    // Seen now: the next visit compares against today. The banner stays while this sheet is open.
    rememberPoints([member]);
    state.growth = state.growth.filter((each) => each.member.agent !== agent);
    sheet.levelled = { agent, from: growth.before.level ?? 1 };
  }
  const levelled = sheet.levelled?.agent === agent ? sheet.levelled : null;
  const presence = presenceOf(member);
  const mention = new RegExp(`^@${member.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
  const turns = (state.hall?.turns ?? []).filter((turn) => (turn.who === "agent" && turn.agent === member.agent) || (turn.who === "you" && mention.test(turn.text))).slice(-3);
  const pending = state.sentNotes.get(agent) ?? 0;
  const hero = paint(
    el(
      "div",
      { class: "hero" },
      portraitOf(member.agent, member.name),
      el(
        "div",
        { class: "hero-who" },
        levelled ? el("p", { class: "level-up", text: levelled.from < member.level ? `Level up · ${levelled.from} → ${member.level}` : "New XP" }) : null,
        el("p", { class: "sheet-name", text: member.name }),
        el("p", { class: "dim", text: member.role || "Crew" }),
        el("p", { class: "card-status" }, el("span", { class: `dot ${presence.online ? "on" : ""}`.trim() }), presence.words),
      ),
    ),
    member.agent,
  );
  const parts = [
    hero,
    el("div", { class: "xp-line" }, el("span", { class: "xp-level", text: `LV ${member.level}` }), bar(POINTS_PER_LEVEL - member.toNext, POINTS_PER_LEVEL, "xp-bar"), el("span", { class: "dim", text: `${member.toNext} XP to LV ${member.level + 1}` })),
    proofOf(member),
    el(
      "div",
      { class: "big-stats" },
      statsOf(member, crew)
        .filter((stat) => stat.label !== "Check")
        .map((stat) => el("div", { class: "big-stat" }, el("span", { class: "big-num", text: stat.words }), el("span", { class: "big-label", text: stat.label }))),
    ),
    pending > 0 ? el("p", { class: "pending", text: `+${pending} ${pending === 1 ? "note" : "notes"} pending` }) : null,
  ];
  if (member.goals.length > 0) {
    parts.push(
      el(
        "ul",
        { class: "goals" },
        member.goals.map((goal) => el("li", {}, el("span", { text: goal.goal }), el("span", { class: "pips", role: "img", "aria-label": `${goal.done} of ${goal.steps}` }, Array.from({ length: Math.min(goal.steps, 10) }, (_, at) => el("i", { class: at < goal.done ? "pip on" : "pip" }))))),
      ),
    );
  }
  if (member.entries.length > 0 || member.flips.length > 0) {
    parts.push(
      el(
        "details",
        { class: "more" },
        el("summary", { text: `What they learned · ${member.lessons}` }),
        member.flips.map((flip) => el("p", { class: `flip flip-${flip.to}`, text: `${flip.to === "pass" ? "Now passes" : "Now fails"}: ${flip.title}` })),
        el("ul", { class: "lessons", "aria-label": "Newest lessons" }, member.entries.slice(0, 6).map((entry) => el("li", { title: entry.summary, text: entry.topic }))),
      ),
    );
  }
  parts.push(
    exchange(turns),
    state.hall?.answering ? el("p", { class: "dim thinking", text: "Typing…" }) : null,
    talkForm(`Message ${member.name}`, `member:${agent}`, async (text) => (await call("hall/send", { text: `@${member.name} ${text}` })).data),
  );
  return parts;
}

/** The role check as one big score, with how many more it passes thanks to the lessons (▲) or fewer (▼). */
function proofOf(member) {
  if (member.check === null) return el("p", { class: "proof none", text: "No role check yet" });
  const edge = member.edge;
  return el(
    "div",
    { class: "proof", "aria-label": `Role check ${member.check.passed} of ${member.check.total}${edge === null ? "" : `, ${edge >= 0 ? "+" : ""}${edge} from lessons`}` },
    el("span", { class: "proof-big", text: `${member.check.passed}/${member.check.total}` }),
    edge === null || edge === 0 ? null : el("span", { class: `proof-edge ${edge > 0 ? "up" : "down"}`, text: `${edge > 0 ? "▲" : "▼"}${Math.abs(edge)}` }),
    el("span", { class: "big-label", text: "Role check" }),
  );
}

// ---- a quest

function questSheet(project) {
  const house = state.houses.find((each) => each.project === project);
  if (house === undefined) return [el("p", { class: "sheet-name", text: "Gone" })];
  const card = state.cards.get(project);
  const plan = state.plans.get(project);
  const steps = house.steps ?? card?.steps ?? null;
  const houseRead = state.reads.get(project);
  const who = house.answering ?? null;
  return [
    el("p", { class: "kicker", text: "Quest" }),
    el("p", { class: "sheet-name", text: project }),
    steps ? el("div", { class: "xp-line" }, bar(steps.done, steps.total, "xp-bar"), el("span", { class: "dim", text: `${steps.done}/${steps.total}` })) : null,
    card?.where ? el("p", { class: "where", text: card.where }) : null,
    plan && plan.steps.length > 0
      ? el(
          "ol",
          { class: "trail" },
          plan.steps.map((step) => el("li", { class: `step step-${step.status}` }, el("span", { class: "step-num", text: String(step.number) }), el("span", { text: step.title }))),
          plan.more > 0 ? el("li", { class: "step step-more" }, el("span", { text: `+${plan.more} more` })) : null,
        )
      : null,
    card?.lastBuilt ? el("p", { class: "dim", text: `Last built ${whenWords(card.lastBuilt.at)} · ${card.lastBuilt.words}` }) : null,
    who ? el("p", { class: "card-status" }, el("span", { class: "dot on" }), `${who.display}${house.working ? ` · ${house.working.toLowerCase()}` : ""}`) : null,
    exchange((houseRead?.turns ?? []).slice(-3)),
    houseRead?.running ? el("div", { class: "actions" }, button("Stop", "plain", async () => (await call(housePath(project, "stop"), {}), refreshSoon()))) : null,
    talkForm(`Send word to ${project}`, `quest:${project}`, async (message) => (await call(housePath(project, "send"), { message })).data),
  ];
}

// ---- base: money and workshop

function moneySheet() {
  const money = state.money;
  const parts = [el("p", { class: "kicker", text: "Base" }), el("p", { class: "sheet-name", text: "Money" })];
  if (money === null) return [...parts, el("p", { class: "dim", text: "Loading…" })];
  if (!money.set || money.lanes.length === 0) return [...parts, el("p", { class: "dim", text: "No lanes yet." })];
  const dollars = (value) => (value === null ? "–" : `$${value.toLocaleString("en-US")}`);
  parts.push(
    el(
      "ul",
      { class: "lanes" },
      money.lanes.map((lane) =>
        el(
          "li",
          { class: `glass lane lane-${lane.status}` },
          el("p", { class: "lane-top" }, el("b", { text: lane.name }), el("span", { class: "tag", text: lane.status })),
          el("p", { class: "lane-profit", text: lane.profit === null ? "No profit yet" : `${dollars(lane.profit)} profit` }),
          el("p", { class: "dim", text: `Sales ${dollars(lane.sales)} · costs ${dollars(lane.costs)}` }),
          lane.next ? el("p", { text: `Next: ${lane.next.who} · ${lane.next.what}` }) : null,
          lane.yours > 0 ? el("p", { class: "yours", text: `${lane.yours} ${lane.yours === 1 ? "to-do" : "to-dos"} for you` }) : null,
        ),
      ),
    ),
  );
  return parts;
}

function workshopSheet() {
  const shop = state.workshop;
  const parts = [el("p", { class: "kicker", text: "Base" }), el("p", { class: "sheet-name", text: "Workshop" })];
  if (shop === null) return [...parts, el("p", { class: "dim", text: "Loading…" })];
  const status = el("div", { class: "outcome" });
  const fix = async (body, target) => {
    target.disabled = true;
    const outcome = (await call("workshop/fix", body)).data;
    target.disabled = false;
    status.replaceChildren(said(outcome?.sent ? "Sent to the agent-hub crew." : (outcome?.reason ?? "Didn't reach the Mac."), outcome?.sent === true));
    if (outcome?.sent) refreshSoon();
  };
  if (shop.items.length === 0) parts.push(el("p", { class: "dim", text: "Nothing broken." }));
  else {
    parts.push(
      el(
        "ul",
        { class: "repairs" },
        shop.items.map((item) => {
          const fixButton = button(item.paused ? "Paused" : "Fix", "go", () => fix({ id: item.id }, fixButton), { disabled: item.paused === true });
          return el(
            "li",
            { class: "glass" },
            el("div", {}, el("b", { text: item.title }), item.detail ? el("p", { class: "mono", text: item.detail }) : null, el("p", { class: "dim", text: `${item.count > 1 ? `${item.count}× · ` : ""}${whenWords(item.lastAt)}` })),
            fixButton,
          );
        }),
      ),
    );
  }
  const field = el("input", { type: "text", placeholder: "Something off?", "aria-label": "Something off?", maxlength: "500" });
  const send = el("button", { type: "submit", class: "btn btn-plain send", text: "Send" });
  const form = el("form", { class: "talk inline" }, field, send);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (field.value.trim() !== "") fix({ text: field.value }, send).then(() => (field.value = ""));
  });
  return [...parts, form, status];
}

// ---- drawing the sheet

function sheetSignature() {
  const { kind, subject } = sheet;
  if (kind === "mission") return JSON.stringify(missions().map((each) => each.key));
  if (kind === "member") return JSON.stringify([memberFor(subject), state.hall?.turns?.length, state.hall?.answering, state.houses.map((house) => house.answering?.agent)]);
  if (kind === "quest") return JSON.stringify([state.houses.find((house) => house.project === subject), state.cards.get(subject), state.plans.get(subject), state.reads.get(subject)?.turns, state.reads.get(subject)?.running]);
  if (kind === "money") return JSON.stringify(state.money);
  if (kind === "workshop") return JSON.stringify(state.workshop);
  return String(kind);
}

function isTyping() {
  const active = document.activeElement;
  return active !== null && $("sheet").contains(active) && (active.tagName === "TEXTAREA" || active.tagName === "INPUT");
}

function renderSheet(force = false) {
  if (sheet.kind === null) return;
  const signature = `${sheet.kind}|${sheet.subject}|${sheetSignature()}`;
  if (!force && signature === sheet.signature) return;
  // A poll never wipes a note mid-type, an open note form, or a result Keani is reading.
  if (!force && (isTyping() || sheet.outcome || $("sheet").querySelector(".note-place:not(:empty)") !== null)) return;
  sheet.signature = signature;
  const { kind, subject } = sheet;
  const parts = kind === "mission" ? missionSheet(subject) : kind === "member" ? memberSheet(subject) : kind === "quest" ? questSheet(subject) : kind === "money" ? moneySheet() : workshopSheet();
  $("sheet").replaceChildren(el("div", { class: `sheet-panel sheet-${kind}`, tabindex: "-1", role: "dialog", "aria-modal": "true", "aria-label": kind }, closer(), ...parts.filter(Boolean)));
}

// ---- the gate: this page rides on the main hub's pairing and lock

let gated = false;

function showGate(locked) {
  gated = true;
  for (const timer of timers) clearInterval(timer);
  timers.length = 0;
  $("sheet").hidden = true;
  $("lobby").replaceChildren(
    el(
      "section",
      { class: "gate" },
      el("p", { class: "wordmark", text: "Lobby" }),
      el("p", { class: "play-big", text: locked ? "Locked" : "Not paired" }),
      el("p", { class: "play-sub", text: locked ? "Unlock with Face ID on the main hub." : "Open your pair link on the main hub once." }),
      el("a", { class: "btn btn-go", href: "/", text: "Open the main hub" }),
    ),
  );
}

// ---- running

const timers = [];

async function guarded(work) {
  try {
    await work();
  } catch (problem) {
    if (problem instanceof Gate) {
      showGate(problem.locked);
      return;
    }
    throw problem;
  }
  if (gated) return;
  if (state.growth === null && state.learning !== null && state.roster.length > 0) {
    state.growth = growthOf(party());
    maybeReveal();
  }
  renderLobby();
  renderSheet();
}

let soon = null;
function refreshSoon() {
  clearTimeout(soon);
  soon = setTimeout(() => guarded(() => Promise.all([refreshHouses(), refreshAsks(), refreshHall(), refreshBase()])), 700);
}

function every(ms, work) {
  timers.push(
    setInterval(() => {
      if (!document.hidden) guarded(work);
    }, ms),
  );
}

async function start() {
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && sheet.kind !== null) closeSheet();
  });
  $("sheet").addEventListener("click", (event) => {
    if (event.target === $("sheet")) closeSheet();
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refreshSoon();
  });
  await guarded(() => Promise.all([refreshHouses(), refreshAsks(), refreshHall(), refreshTraining(), refreshBase()]));
  if (gated) return;
  await guarded(refreshCards);
  timers.push(setInterval(stepTicker, TICKER_EVERY_MS));
  // Quick while someone's talking, slower when quiet: the Mac is shared.
  every(4000, async () => {
    const talking = (sheet.kind === "quest" && state.reads.get(sheet.subject)?.running) || (sheet.kind === "member" && state.hall?.answering);
    await Promise.all([refreshHouses(), talking || sheet.kind === "member" ? refreshHall() : null]);
  });
  every(15000, () => Promise.all([refreshAsks(), refreshHall()]));
  every(60000, () => Promise.all([refreshCards(), refreshTraining(), refreshBase()]));
}

start();
