// Campfire: Keani's hub as one living scene. The party sits around a fire under
// the real sky; projects are signposts on the horizon; whoever needs Keani walks
// up with a "!"; growth since the last visit is a level-up by the fire. One
// dialogue box does every job. Everything shown is read from the phone server's
// own API; nothing is made up.

import { agoWords, chatterOf, heatOf, memberNamed, partyOf, POINTS_PER_LEVEL, questOf } from "/phone/versions/party/character.js";
import { HEIGHT, WIDTH, drawScene, layoutOf, skyOf } from "/phone/versions/party/scene.js";
import { canvasOf, drawBanner, memberSprite } from "/phone/versions/party/sprites.js";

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

const WORKSHOP_PROJECT = "agent-hub";
const NARRATOR = "big-bro";
const SEEN_KEY = "campfire-seen-points";
const RISK_WORDS = { read: "Just reading.", change: "This changes files.", risky: "This one's risky." };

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

// ---- what the camp knows

const state = {
  houses: [],
  crewOut: null,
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
  /** Encounters answered this visit, so a member sits back down at once. */
  answered: new Set(),
  /** Members holding one of Keani's notes this visit. */
  scrolls: new Set(),
  /** Level-ups still to show, worked out once from real points against what this phone saw last. */
  growth: null,
};

const party = () => partyOf(state.roster, state.learning, state.board);
const memberFor = (agent) => party().find((member) => member.agent === agent) ?? null;

/** Every encounter waiting, each with the member who brings it. */
function encounters() {
  const crew = party();
  const asks = state.asks.map((ask) => {
    const member = memberNamed(ask.from, crew);
    return { kind: "ask", key: `ask:${ask.project}:${ask.askId}`, project: ask.project, urgent: ask.isUrgent, agent: member?.agent ?? String(ask.from), name: member?.name ?? String(ask.from), ask };
  });
  const approvals = [...state.reads.entries()].flatMap(([project, house]) =>
    (house?.approvals ?? []).map((approval) => {
      const who = house.answering ?? house.lastAgent;
      return { kind: "approval", key: `approval:${project}:${approval.id}`, project, urgent: approval.risk === "risky", agent: who?.agent ?? "crew", name: who?.display ?? "The crew", approval };
    }),
  );
  const narrator = memberFor(NARRATOR) ?? crew[0];
  const handoffs = (state.hall?.turns ?? [])
    .filter((turn) => turn.who === "handoff" && turn.state === "waiting" && typeof turn.id === "string")
    .map((turn) => ({ kind: "handoff", key: `handoff:${turn.id}`, project: turn.project, urgent: false, agent: narrator?.agent ?? "crew", name: narrator?.name ?? "The crew", turn }));
  return [...asks, ...approvals, ...handoffs].filter((each) => !state.answered.has(each.key)).sort((one, other) => Number(other.urgent) - Number(one.urgent));
}

// ---- refreshing

async function refreshHouses() {
  const houses = await read("houses");
  if (houses === null) return;
  state.houses = houses.houses;
  state.crewOut = houses.crewOut;
  // A house's full read only where it's needed: it waits on Keani, or its quest is open in the box.
  const open = box.mode === "quest" ? box.subject : null;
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

async function refreshCamp() {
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
  return members
    .filter((member) => seen[member.agent] !== undefined && member.points > seen[member.agent].points)
    .map((member) => ({ member, before: seen[member.agent] }));
}

// ---- the scene

const scene = { layout: null, frame: 0, timer: null };

function placeOf(member, fronted) {
  if (fronted.has(member.agent)) return "front";
  return questOf(member.agent, state.houses)?.project ?? "fire";
}

function buildLayout() {
  const crew = party();
  const waiting = encounters();
  const fronted = new Set(waiting.map((each) => each.agent));
  const growing = new Set((state.growth ?? []).map((each) => each.member.agent));
  const members = crew.map((member) => {
    const at = placeOf(member, fronted);
    return { agent: member.agent, name: member.name, gear: member.gear, at, mood: at === "fire" ? "" : at === "front" ? "" : "working", scroll: state.scrolls.has(member.agent), growing: growing.has(member.agent) };
  });
  // Someone who isn't on the roster (a house's own agent) still walks up to ask.
  for (const encounter of waiting) {
    if (!members.some((member) => member.agent === encounter.agent)) members.push({ agent: encounter.agent, name: encounter.name, gear: [], at: "front", mood: "", scroll: false, growing: false });
  }
  const quests = state.houses.map((house) => {
    const steps = house.steps ?? state.cards.get(house.project)?.steps ?? null;
    return { project: house.project, done: steps?.done ?? 0, total: steps?.total ?? 0, light: house.light };
  });
  const layout = layoutOf(quests, members);
  layout.cartBusy = (state.money?.waiting ?? 0) > 0;
  layout.anvilBroken = (state.workshop?.items ?? []).length > 0;
  layout.heat = heatOf(weekLessons());
  layout.selected = ["member", "encounter", "grow"].includes(box.mode) ? box.subject : null;
  return layout;
}

/** Lessons the whole crew logged in the last 7 days, from the whiteboard; null before it's read. */
function weekLessons() {
  return state.board === null ? null : state.board.crew.reduce((sum, member) => sum + member.learnedThisWeek, 0);
}

function paintScene() {
  const canvas = $("scene");
  if (scene.layout === null) return;
  const sky = skyOf(new Date().getHours());
  // The page around the scene is the same sky, so the camp never sits in a box.
  if (document.body.dataset.sky !== sky.name) {
    document.body.dataset.sky = sky.name;
    document.body.style.backgroundColor = sky.top;
  }
  drawScene(canvas.getContext("2d"), { sky, layout: scene.layout, frame: scene.frame, still: still.matches });
}

// ---- chatter: now and then someone at camp says one true thing about themselves

const CHATTER_EVERY_MS = 12000;
const CHATTER_SHOWN_MS = 3800;

let chatterAt = 0;

function chatter() {
  const bubble = $("chatter");
  if (still.matches || document.hidden || scene.layout === null) return;
  const crew = party();
  const speakers = scene.layout.members
    .filter((placed) => !placed.front && !placed.growing && placed.agent !== scene.layout.selected)
    .map((placed) => ({ placed, words: chatterOf(crew.find((member) => member.agent === placed.agent) ?? { entries: [], goals: [] }, state.houses) }))
    .filter((each) => each.words !== null);
  if (speakers.length === 0) return;
  chatterAt = (chatterAt + 1 + Math.floor(Math.random() * speakers.length)) % speakers.length;
  const { placed, words } = speakers[chatterAt];
  bubble.textContent = words;
  bubble.style.left = pct(placed.x + 8, WIDTH);
  bubble.style.top = pct(placed.y - 2, HEIGHT);
  bubble.classList.toggle("from-right", placed.x > WIDTH * 0.6);
  bubble.classList.toggle("from-left", placed.x < WIDTH * 0.3);
  bubble.hidden = false;
  setTimeout(() => (bubble.hidden = true), CHATTER_SHOWN_MS);
}

const pct = (value, of) => `${(value / of) * 100}%`;

function hotspot(box, label, onTap, className = "") {
  const button = el("button", { type: "button", class: `spot ${className}`, "aria-label": label, on: { click: onTap } });
  button.style.left = pct(box.x, WIDTH);
  button.style.top = pct(box.y, HEIGHT);
  button.style.width = pct(box.w, WIDTH);
  button.style.height = pct(box.h, HEIGHT);
  return button;
}

function memberWords(member) {
  const quest = questOf(member.agent, state.houses);
  if (quest !== null) return `out on ${quest.project}`;
  return "at the fire";
}

let lastSpots = "";

function renderScene() {
  scene.layout = buildLayout();
  paintScene();
  const crew = party();
  const labels = scene.layout.members.map((member) => {
    const known = crew.find((each) => each.agent === member.agent);
    const asking = encounters().filter((each) => each.agent === member.agent);
    if (asking.length > 0) return `${member.name} needs you${asking.length > 1 ? ` (${asking.length} things)` : ""}`;
    if (member.growing) return `${member.name} grew since you last looked`;
    return `${member.name}${known?.role ? `, ${known.role}` : ""}, level ${known?.level ?? 1}, ${known ? memberWords(known) : "here"}`;
  });
  const signature = JSON.stringify([scene.layout, labels, state.workshop?.items?.length, state.money?.waiting]);
  if (signature === lastSpots) return;
  lastSpots = signature;
  const spots = [
    ...scene.layout.signs.map((sign) => hotspot(sign.box, `${sign.project} quest${sign.total > 0 ? `, ${sign.done} of ${sign.total} stages` : ""}${sign.light === "needs-you" ? ", needs you" : ""}`, () => openBox("quest", sign.project), "spot-sign")),
    hotspot(scene.layout.fire.box, "The fire: talk to the whole party", () => openBox("fire")),
    hotspot(scene.layout.cart.box, `The money crew's cart${state.money?.waiting ? `, ${state.money.waiting} waiting on you` : ""}`, () => openBox("cart")),
    hotspot(scene.layout.anvil.box, `The workshop anvil${state.workshop?.items?.length ? `, ${state.workshop.items.length} broken` : ", nothing broken"}`, () => openBox("anvil")),
    ...scene.layout.members.map((member, at) => hotspot(member.box, labels[at], () => tapMember(member.agent), member.front ? "spot-front" : "")),
  ];
  if (scene.layout.hiddenSigns > 0) spots.push(hotspot({ x: WIDTH - 22, y: 2, w: 20, h: 12 }, `${scene.layout.hiddenSigns} more quests`, () => openBox("quests"), "spot-more"));
  $("spots").replaceChildren(...spots);
  const more = scene.layout.hiddenSigns > 0 ? el("span", { class: "more-signs", "aria-hidden": "true", text: `+${scene.layout.hiddenSigns}` }) : null;
  $("labels").replaceChildren(
    ...scene.layout.signs.map((sign) => {
      const label = el("span", { class: "sign-label", "aria-hidden": "true", text: sign.project });
      label.style.left = pct(sign.x + 6, WIDTH);
      label.style.top = pct(25, HEIGHT);
      label.style.maxWidth = `${Math.floor(100 / (scene.layout.signs.length + 1)) - 1}%`;
      return label;
    }),
    ...(more ? [more] : []),
  );
}

function tick() {
  scene.frame += 1;
  paintScene();
}

function startTicking() {
  if (scene.timer === null && !still.matches && !document.hidden) scene.timer = setInterval(tick, 220);
}

function stopTicking() {
  clearInterval(scene.timer);
  scene.timer = null;
}

// ---- the dialogue box: every job happens here, one at a time

const box = { mode: "report", subject: null, signature: "" };

function tapMember(agent) {
  const growing = (state.growth ?? []).find((each) => each.member.agent === agent);
  if (growing) return openBox("grow", agent);
  if (encounters().some((each) => each.agent === agent)) return openBox("encounter", agent);
  openBox("member", agent);
}

function openBox(mode, subject = null) {
  box.mode = mode;
  box.subject = subject;
  box.signature = "";
  renderBox(true);
  renderScene();
  $("box").focus({ preventScroll: true });
  if (mode === "quest") guarded(() => Promise.all([refreshHouses(), refreshCards()]));
  if (mode === "member" || mode === "fire") guarded(refreshHall);
  if (mode === "cart" || mode === "anvil") guarded(refreshCamp);
}

/** Text that writes itself out like an RPG line; tapping the box, or reduced motion, shows it all at once. */
function typed(text, className = "line") {
  const node = el("p", { class: className });
  if (still.matches || text.length === 0) {
    node.textContent = text;
    return node;
  }
  node.setAttribute("aria-label", text);
  let shown = 0;
  const timer = setInterval(() => {
    shown = Math.min(text.length, shown + 2);
    node.textContent = text.slice(0, shown);
    if (shown >= text.length || !node.isConnected) {
      clearInterval(timer);
      node.removeAttribute("aria-label");
    }
  }, 22);
  node.dataset.typing = "yes";
  node.addEventListener("finish", () => {
    clearInterval(timer);
    node.textContent = text;
    node.removeAttribute("aria-label");
  });
  return node;
}

function speaker(agent, name, sub) {
  const member = memberFor(agent);
  return el(
    "div",
    { class: "speaker" },
    memberSprite(agent, { gear: member?.gear ?? [], mood: "" }, "portrait"),
    el("div", {}, el("p", { class: "speaker-name", text: name }), sub ? el("p", { class: "speaker-sub", text: sub }) : null),
  );
}

function closeButton() {
  return el("button", { type: "button", class: "close", "aria-label": "Back to the fire", text: "×", on: { click: () => openBox("report") } });
}

function choiceRow(...buttons) {
  return el("div", { class: "choices" }, buttons);
}

function choice(text, kind, onTap, extra = {}) {
  return el("button", { type: "button", class: `choice choice-${kind}`, text, on: { click: onTap }, ...extra });
}

function said(words, good = true) {
  return el("p", { class: `said ${good ? "good" : "bad"}`, role: "status", text: words });
}

function whenWords(iso) {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return "";
  const words = agoWords(Date.now() - at);
  return words === "just now" ? words : `${words} ago`;
}

// ---- the evening report

function greeting() {
  const hour = new Date().getHours();
  if (hour < 5) return "Late one.";
  if (hour < 12) return "Morning.";
  if (hour < 17) return "Afternoon.";
  return "Evening.";
}

/** A few true lines on how camp stands, told by the chief of staff: what needs Keani first, at most four. */
function reportLines() {
  const crew = party();
  const lines = [];
  const waiting = encounters();
  const askers = [...new Set(waiting.map((each) => each.name))];
  if (waiting.length === 0) lines.push("Nobody needs you right now.");
  else lines.push(`${askers.length === 1 ? `${askers[0]} needs you` : `${askers.slice(0, -1).join(", ")} and ${askers.at(-1)} need you`}. They're up front by the fire.`);
  if ((state.growth ?? []).length > 0) lines.push(`${state.growth.map((each) => each.member.name).join(", ")} grew since you last looked.`);
  if ((state.workshop?.items ?? []).length > 0) lines.push(`The anvil's smoking: ${state.workshop.items.length} ${state.workshop.items.length === 1 ? "thing" : "things"} in the hub broke.`);
  if ((state.money?.waiting ?? 0) > 0) lines.push(`The cart has ${state.money.waiting} money ${state.money.waiting === 1 ? "ask" : "asks"} for you.`);
  const out = crew.map((member) => ({ member, quest: questOf(member.agent, state.houses) })).filter((each) => each.quest !== null);
  if (out.length > 0) lines.push(out.map(({ member, quest }) => `${member.name} is out on ${quest.project}`).join(". ") + ".");
  if (state.crewOut) lines.push(state.crewOut);
  const built = state.houses
    .map((house) => ({ project: house.project, last: state.cards.get(house.project)?.lastBuilt ?? null }))
    .filter((each) => each.last !== null && Date.now() - Date.parse(each.last.at) < 24 * 3600 * 1000);
  if (built.length > 0) lines.push(`Built today: ${built.map((each) => `${each.project} (${each.last.words})`).join("; ")}.`);
  const school = state.board?.schoolToday ?? [];
  if (school.length > 0) lines.push(`${[...new Set(school.map((run) => run.name))].join(", ")} went to school today.`);
  const week = weekLessons();
  if (week !== null) lines.push(week === 0 ? "The fire's low: no lessons logged this week." : `The fire's ${heatOf(week) === 3 ? "roaring" : "going"}: ${week} ${week === 1 ? "lesson" : "lessons"} logged this week.`);
  return lines.slice(0, 4);
}

function reportBox() {
  const narrator = memberFor(NARRATOR) ?? party()[0] ?? null;
  const lines = reportLines();
  const body = el("div", { class: "report" }, typed(`${greeting()} ${lines.join(" ")}`));
  const waiting = encounters();
  const actions = [];
  if (waiting.length > 0) actions.push(choice(`Meet ${waiting[0].name}`, "go", () => openBox("encounter", waiting[0].agent)));
  const growing = state.growth?.[0];
  if (growing) actions.push(choice(`See ${growing.member.name}`, "edit", () => openBox("grow", growing.member.agent)));
  return [narrator === null ? el("p", { class: "speaker-name", text: "Camp" }) : speaker(narrator.agent, narrator.name, "Evening report"), body, actions.length > 0 ? choiceRow(...actions) : null];
}

// ---- encounters

function encounterBox(agent) {
  const mine = encounters().filter((each) => each.agent === agent);
  if (mine.length === 0) return [closeButton(), el("p", { class: "line", text: "All sorted. They've sat back down." }), choiceRow(choice("Back to the fire", "plain", () => openBox("report")))];
  const encounter = mine[0];
  const head = speaker(encounter.agent, encounter.name, `${encounter.project}${encounter.urgent ? " · urgent" : ""}${mine.length > 1 ? ` · 1 of ${mine.length}` : ""}`);
  if (encounter.kind === "ask") return [closeButton(), head, ...askParts(encounter)];
  if (encounter.kind === "approval") return [closeButton(), head, ...approvalParts(encounter)];
  return [closeButton(), head, ...handoffParts(encounter)];
}

/** After an answer: the line, then the member sits down and the next encounter (if any) comes up. */
function afterAnswer(encounter, words, good, note) {
  const area = $("box").querySelector(".outcome");
  area.replaceChildren(said(words, good));
  if (!good) return;
  state.answered.add(encounter.key);
  if (note) state.scrolls.add(encounter.agent);
  renderScene();
  const next = encounters()[0];
  area.append(choiceRow(next ? choice(`Next: ${next.name}`, "go", () => openBox("encounter", next.agent)) : choice("Back to the fire", "plain", () => openBox("report"))));
  refreshSoon();
}

function disableChoices() {
  for (const button of $("box").querySelectorAll(".choices button")) button.disabled = true;
}

function enableChoices() {
  for (const button of $("box").querySelectorAll(".choices button")) button.disabled = false;
}

function askParts(encounter) {
  const { ask } = encounter;
  const parts = [];
  if (ask.title) parts.push(el("p", { class: "ask-title", text: ask.title }));
  if (ask.redraft) parts.push(el("p", { class: "redraft", text: `Draft ${ask.redraft.version}, redone from your note: “${ask.redraft.note}”` }));
  parts.push(typed(ask.fullText, "line ask-text"));
  const notePlace = el("div", { class: "note-place" });
  const outcome = el("div", { class: "outcome" });
  const send = async (picked, note) => {
    disableChoices();
    const answer = (await call("asks/answer", { project: ask.project, askId: ask.askId, choice: picked.id, ...(note ? { note } : {}) })).data;
    const accepted = answer?.outcome === "accepted";
    let words = answer?.words ?? answer?.reason ?? "That didn't reach the Mac. Nothing was sent.";
    if (accepted && note) words = `${encounter.name} takes your note and tucks it away to study. ${words}`;
    if (!accepted) enableChoices();
    afterAnswer(encounter, words, accepted, accepted ? note : "");
  };
  const askNote = (picked) => {
    const field = el("textarea", { rows: "3", "aria-label": "Your note", placeholder: picked.role === "edit" ? "What should change?" : "Why not?" });
    notePlace.replaceChildren(
      el("p", { class: "hint", text: `Your note goes back to ${encounter.name} as a lesson.` }),
      field,
      choiceRow(
        choice("Never mind", "plain", () => notePlace.replaceChildren()),
        choice(`Hand over the note`, picked.role === "no" ? "no" : "edit", () => {
          const note = field.value.trim();
          if (picked.needsNote && note === "") return outcome.replaceChildren(said("Write the note first. It's how they learn.", false));
          send(picked, note);
        }),
      ),
    );
    field.focus();
  };
  const buttons = ask.choices.map((picked) => {
    const kind = picked.role === "go" ? "go" : picked.role === "edit" ? "edit" : picked.role === "no" ? "no" : "plain";
    const words = picked.role === "edit" ? `${picked.label || picked.words}…` : picked.needsNote ? `${picked.label || picked.words}…` : picked.label || picked.words;
    return choice(words, kind, () => (picked.needsNote || picked.role === "edit" ? askNote(picked) : send(picked, "")));
  });
  parts.push(choiceRow(...buttons), notePlace, outcome);
  return parts;
}

function approvalParts(encounter) {
  const { approval, project } = encounter;
  const outcome = el("div", { class: "outcome" });
  const detail = el("details", { class: "detail" }, el("summary", { text: "Exactly what" }), el("p", { class: "mono", text: approval.words }));
  detail.addEventListener("toggle", async () => {
    if (!detail.open || !approval.truncated) return;
    const whole = await read(housePath(project, `approvals/${encodeURIComponent(approval.id)}`));
    if (whole?.fullWords) detail.querySelector("p").textContent = whole.fullWords;
    approval.opened = true;
  });
  const answer = async (picked) => {
    if (picked === "allow" && approval.truncated && !approval.opened) return outcome.replaceChildren(said("Open “Exactly what” and read it all first.", false));
    disableChoices();
    const got = (await call(housePath(project, "answer"), { id: approval.id, choice: picked })).data;
    const answered = got?.answered === true;
    if (!answered) enableChoices();
    afterAnswer(encounter, answered ? (picked === "allow" ? "Allowed. Back to work they go." : "Denied. They'll find another way or ask you again.") : (got?.reason ?? "That didn't reach the Mac."), answered, "");
  };
  const allow = choice(approval.risk === "risky" ? "Hold to allow" : "Allow", "go", () => approval.risk !== "risky" && answer("allow"));
  if (approval.risk === "risky") holdToAllow(allow, () => answer("allow"));
  return [typed(`${approval.plain || approval.words}. ${RISK_WORDS[approval.risk] ?? ""}`.trim(), "line ask-text"), detail, choiceRow(choice("Deny", "no", () => answer("deny")), allow), outcome];
}

function holdToAllow(button, allow) {
  let timer = null;
  const release = () => {
    clearTimeout(timer);
    button.classList.remove("holding");
  };
  button.addEventListener("pointerdown", () => {
    button.classList.add("holding");
    timer = setTimeout(() => {
      release();
      allow();
    }, 900);
  });
  for (const event of ["pointerup", "pointerleave", "pointercancel"]) button.addEventListener(event, release);
}

function handoffParts(encounter) {
  const { turn } = encounter;
  const outcome = el("div", { class: "outcome" });
  const answer = async (picked) => {
    disableChoices();
    const got = (await call("hall/handoff", { id: turn.id, choice: picked })).data;
    if (got?.answered !== true) enableChoices();
    afterAnswer(encounter, got?.answered ? (picked === "yes" ? `Sent to the ${turn.project} crew.` : "Dropped.") : (got?.reason ?? "That didn't reach the Mac."), got?.answered === true, "");
  };
  return [typed(`From the fire: should this go to the ${turn.project} crew? “${turn.job || turn.text}”`, "line ask-text"), choiceRow(choice("No", "no", () => answer("no")), choice("Yes, send it", "go", () => answer("yes"))), outcome];
}

// ---- level-ups

function growBox(agent) {
  const growing = (state.growth ?? []).find((each) => each.member.agent === agent);
  if (!growing) return memberBox(agent);
  const { member, before } = growing;
  const gained = [
    [member.lessons - (before.lessons ?? 0), "lesson", "lessons"],
    [member.made - (before.made ?? 0), "thing made", "things made"],
    [member.rules - (before.rules ?? 0), "rule from your notes", "rules from your notes"],
  ]
    .filter(([count]) => count > 0)
    .map(([count, one, many]) => `+${count} ${count === 1 ? one : many}`);
  const levelled = member.level > (before.level ?? 1);
  const newest = member.entries[0];
  const words = `${levelled ? `Level ${before.level ?? 1} → ${member.level}!` : "Growing."} ${gained.join(", ")}.${newest ? ` Newest lesson: “${newest.topic}”. ${newest.summary}` : ""}`;
  const done = () => {
    state.growth = state.growth.filter((each) => each.member.agent !== agent);
    rememberPoints([member]);
    renderScene();
    const next = state.growth[0];
    if (next) openBox("grow", next.member.agent);
    else openBox("member", agent);
  };
  return [speaker(member.agent, member.name, `${member.role} · level ${member.level}`), el("p", { class: "level-up", text: levelled ? "LEVEL UP" : "+XP" }), typed(words), choiceRow(choice("Nice work", "go", done))];
}

// ---- one member: talk, and their sheet

const drafts = new Map();

function talkForm(placeholder, key, send) {
  const field = el("textarea", { rows: "2", placeholder, "aria-label": placeholder, enterkeyhint: "send" });
  field.value = drafts.get(key) ?? "";
  field.addEventListener("input", () => drafts.set(key, field.value));
  const status = el("p", { class: "said", role: "status" });
  const submit = el("button", { type: "submit", class: "choice choice-go", text: "Say it" });
  const form = el("form", { class: "talk" }, field, submit, status);
  const go = async () => {
    const text = field.value.trim();
    if (text === "" || submit.disabled) return;
    submit.disabled = true;
    const outcome = await send(text);
    submit.disabled = false;
    if (outcome?.sent === false || outcome === null) status.textContent = outcome?.reason ?? "That didn't reach the Mac. Try again.";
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

function exchange(turns, empty) {
  if (turns.length === 0) return el("p", { class: "hint", text: empty });
  return el(
    "ol",
    { class: "exchange" },
    turns.map((turn) =>
      turn.who === "you"
        ? el("li", { class: "you" }, el("span", { class: "who", text: "You" }), el("p", { text: turn.text }))
        : turn.who === "agent"
          ? el("li", {}, el("span", { class: "who", text: turn.name ?? turn.label ?? turn.agent }), el("p", { text: turn.short ?? turn.text }))
          : el("li", { class: "event" }, el("p", { text: turn.who === "noted" ? `Noted: ${turn.text}` : turn.text })),
    ),
  );
}

let sheetOpen = false;

function memberBox(agent) {
  const member = memberFor(agent);
  if (member === null) return [closeButton(), el("p", { class: "line", text: "They aren't on the roster." })];
  const quest = questOf(member.agent, state.houses);
  const mention = new RegExp(`^@${member.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
  const turns = (state.hall?.turns ?? []).filter((turn) => (turn.who === "agent" && turn.agent === member.agent) || (turn.who === "you" && mention.test(turn.text))).slice(-3);
  const status = quest !== null ? `Out on ${quest.project}${quest.working ? `: ${quest.working.toLowerCase()}` : ""}.` : member.learnedToday ? `At school today: ${member.learnedToday}.` : "Resting at the fire.";
  const parts = [
    closeButton(),
    speaker(member.agent, member.name, `${member.role ? `${member.role} · ` : ""}level ${member.level}`),
    el("p", { class: "line", text: status }),
    exchange(turns, `Say something to ${member.name}. It goes to the hall with @${member.name}, so the crew sees it too.`),
    state.hall?.answering ? el("p", { class: "hint thinking", text: "The crew is answering…" }) : null,
    talkForm(`Say something to ${member.name}`, `member:${agent}`, async (text) => (await call("hall/send", { text: `@${member.name} ${text}` })).data),
  ];
  const toggle = el("button", { type: "button", class: "sheet-toggle", "aria-expanded": String(sheetOpen), text: sheetOpen ? "Hide their sheet" : `${member.name}'s sheet: stats and proof` });
  toggle.addEventListener("click", () => {
    sheetOpen = !sheetOpen;
    renderBox(true);
  });
  parts.push(toggle);
  if (sheetOpen) parts.push(sheetOf(member));
  return parts;
}

function bar(value, total, className = "") {
  const fill = el("span", { class: "bar-fill" });
  fill.style.width = `${total > 0 ? Math.min(100, Math.round((value / total) * 100)) : 0}%`;
  return el("span", { class: `bar ${className}`, role: "presentation" }, fill);
}

const NEXT_WORDS = { followed: "The next draft came back and you let it through.", "sent back again": "The next draft got sent back again.", waiting: "They're reworking it now.", "not sent": "This note didn't reach them.", unknown: "" };

function sheetOf(member) {
  const most = Math.max(1, ...party().map((each) => Math.max(each.lessons, each.made, each.rules)));
  const stat = (label, value, max, words) => el("div", { class: "stat" }, el("span", { class: "stat-label", text: label }), bar(value, max), el("span", { class: "stat-value", text: words ?? String(value) }));
  const sheet = el("div", { class: "sheet" });
  sheet.append(
    el("div", { class: "xp-line" }, el("span", { class: "dim", text: `Lv ${member.level}` }), bar(POINTS_PER_LEVEL - member.toNext, POINTS_PER_LEVEL, "xp"), el("span", { class: "dim", text: `${member.toNext} to Lv ${member.level + 1}` })),
    el(
      "div",
      { class: "stats" },
      member.check === null ? stat("Role check", 0, 1, "not yet") : stat("Role check", member.check.passed, member.check.total, `${member.check.passed}/${member.check.total}`),
      stat("Lessons", member.lessons, most),
      stat("Made", member.made, most),
      stat("Your rules", member.rules, most),
    ),
  );
  if (member.check !== null && member.edge !== null) {
    sheet.append(el("p", { class: `proof-line ${member.edge > 0 ? "good" : ""}`, text: `On their latest check: ${member.check.passed}/${member.check.total} with their lessons, ${member.check.without}/${member.check.total} without.` }));
  } else if (member.check === null) sheet.append(el("p", { class: "hint", text: "No role check yet. Their first one sets the starting line." }));
  if (member.runs.length > 1) {
    const top = Math.max(...member.runs.map((run) => run.total), 1);
    sheet.append(
      el(
        "div",
        { class: "runs", role: "img", "aria-label": `Role check scores: ${member.runs.map((run) => `${run.date} ${run.passed} of ${run.total}`).join(", ")}` },
        member.runs.map((run) => {
          const column = el("span", { class: "run-bar" });
          column.style.height = `${Math.max(8, Math.round((run.passed / top) * 100))}%`;
          return el("span", { class: "run" }, column);
        }),
      ),
    );
  }
  for (const flip of member.flips) sheet.append(el("p", { class: `flip flip-${flip.to}`, text: `${flip.to === "pass" ? "Now passes" : "Now fails"}: ${flip.title}${flip.lesson ? `, after “${flip.lesson.topic}”` : ""}.` }));
  if (member.notes.length > 0) {
    sheet.append(
      el("p", { class: "sheet-head", text: "Your notes to them" }),
      el(
        "ul",
        { class: "notes" },
        member.notes.map((note) =>
          el(
            "li",
            {},
            el("p", { text: `“${note.note}”` }),
            note.rule === null ? el("p", { class: "dim", text: "No rule from it yet." }) : el("p", { class: "rule", text: `${note.rule.earned ? "Rule" : "Trying"}: ${note.rule.rule}` }),
            NEXT_WORDS[note.next] ? el("p", { class: "dim", text: NEXT_WORDS[note.next] }) : null,
          ),
        ),
      ),
    );
  }
  if (member.goals.length > 0) {
    sheet.append(
      el("p", { class: "sheet-head", text: "Their own quests" }),
      el("ul", { class: "goals" }, member.goals.map((goal) => el("li", {}, el("span", { text: goal.goal }), el("span", { class: "pips", role: "img", "aria-label": `${goal.done} of ${goal.steps}` }, Array.from({ length: Math.min(goal.steps, 10) }, (_, at) => el("i", { class: at < goal.done ? "pip on" : "pip" })))))),
    );
  }
  if (member.entries.length > 0) {
    sheet.append(
      el("p", { class: "sheet-head", text: "Skills learned" }),
      el(
        "ul",
        { class: "skills" },
        member.entries.slice(0, 8).map((entry) =>
          el(
            "li",
            {},
            el("details", {}, el("summary", { text: `${entry.topic} · ${entry.date}` }), el("p", { text: entry.summary }), entry.files.length > 0 ? el("p", { class: "files" }, entry.files.map((file) => fileLink(member.agent, file))) : null),
          ),
        ),
      ),
    );
  }
  return sheet;
}

const fileLink = (agent, file) =>
  el("a", { class: "file", href: `/api/learning/file/${encodeURIComponent(agent)}/${file.path.split("/").map(encodeURIComponent).join("/")}`, target: "_blank", rel: "noopener", text: file.path.split("/").at(-1) });

// ---- the fire: the whole party

function fireBox() {
  const turns = (state.hall?.turns ?? []).filter((turn) => turn.who !== "handoff").slice(-5);
  return [
    closeButton(),
    el("p", { class: "speaker-name", text: "Around the fire" }),
    el("p", { class: "hint", text: "Everyone hears this, and whoever it's for answers." }),
    exchange(turns, "Quiet so far. Say what's on your mind."),
    state.hall?.answering ? el("p", { class: "hint thinking", text: "The crew is answering…" }) : null,
    talkForm("Talk to the whole party", "fire", async (text) => (await call("hall/send", { text })).data),
  ];
}

// ---- a quest

function trail(project) {
  const plan = state.plans.get(project);
  if (!plan || plan.steps.length === 0) return el("p", { class: "hint", text: "No plan steps to read yet." });
  const now = plan.steps.find((step) => step.status === "now");
  return el(
    "div",
    { class: "trail-wrap" },
    el(
      "ol",
      { class: "trail", role: "img", "aria-label": `${plan.steps.filter((step) => step.status === "done").length} stages cleared of ${plan.steps.length + plan.more}` },
      plan.steps.map((step) => el("li", { class: `stone stone-${step.status}`, title: `${step.number}. ${step.title}` })),
      plan.more > 0 ? el("li", { class: "stone stone-more", text: `+${plan.more}` }) : null,
    ),
    now ? el("p", { class: "now", text: `Now: ${now.number}. ${now.title}` }) : null,
  );
}

function questBox(project) {
  const house = state.houses.find((each) => each.project === project);
  if (house === undefined) return [closeButton(), el("p", { class: "line", text: "That quest isn't on the street any more." })];
  const card = state.cards.get(project);
  const steps = house.steps ?? card?.steps ?? null;
  const banner = canvasOf(14, 16, "portrait");
  drawBanner(banner, project, steps?.done ?? 0, steps?.total ?? 0);
  const houseRead = state.reads.get(project);
  const who = house.answering ?? null;
  const turns = (houseRead?.turns ?? []).slice(-3);
  return [
    closeButton(),
    el("div", { class: "speaker" }, banner, el("div", {}, el("p", { class: "speaker-name", text: project }), el("p", { class: "speaker-sub", text: steps ? `${steps.done} of ${steps.total} stages cleared` : "Quest" }))),
    el("p", { class: "line", text: card?.where ?? "Where it's at isn't written down yet." }),
    trail(project),
    card?.lastBuilt ? el("p", { class: "hint", text: `Last built: ${card.lastBuilt.words}, ${whenWords(card.lastBuilt.at)}.` }) : null,
    card?.doneMeans ? el("p", { class: "hint", text: `Done means ${card.doneMeans}` }) : null,
    who ? el("p", { class: "line" }, `${who.display} is there${house.working ? `: ${house.working.toLowerCase()}` : ""}.`) : el("p", { class: "hint", text: house.lastAgent ? `Nobody's there right now. ${house.lastAgent.display} was there last.` : "Nobody's been out here yet." }),
    exchange(turns, `Send word and the ${project} crew picks it up.`),
    houseRead?.running ? choiceRow(choice("Call them back (stop)", "plain", async () => (await call(housePath(project, "stop"), {}), refreshSoon()))) : null,
    talkForm(`Send word to the ${project} crew`, `quest:${project}`, async (message) => (await call(housePath(project, "send"), { message })).data),
  ];
}

function questsBox() {
  return [
    closeButton(),
    el("p", { class: "speaker-name", text: "Every quest" }),
    el(
      "div",
      { class: "choices column" },
      state.houses.map((house) => choice(`${house.project}${house.steps ? ` · ${house.steps.done}/${house.steps.total}` : ""}`, house.light === "needs-you" ? "edit" : "plain", () => openBox("quest", house.project))),
    ),
  ];
}

// ---- the cart and the anvil

function cartBox() {
  const money = state.money;
  const parts = [closeButton(), el("p", { class: "speaker-name", text: "The money crew's cart" })];
  if (money === null) return [...parts, el("p", { class: "hint", text: "Opening the cart…" })];
  if (!money.set || money.lanes.length === 0) return [...parts, el("p", { class: "line", text: "No lanes on the cart yet. When the money crew sets one up, it shows here." })];
  const dollars = (value) => (value === null ? "no number yet" : `$${value.toLocaleString("en-US")}`);
  if (money.waiting > 0) parts.push(el("p", { class: "line", text: `${money.waiting} money ${money.waiting === 1 ? "ask waits" : "asks wait"} on you. They come up front at the fire.` }));
  parts.push(
    el(
      "ul",
      { class: "lanes" },
      money.lanes.map((lane) =>
        el(
          "li",
          { class: `lane lane-${lane.status}` },
          el("p", {}, el("b", { text: lane.name }), el("span", { class: "tag", text: lane.status })),
          el("p", { class: "dim", text: `Sales ${dollars(lane.sales)} · costs ${dollars(lane.costs)}${lane.profit === null ? "" : ` · profit ${dollars(lane.profit)}`}` }),
          lane.next ? el("p", { text: `Next: ${lane.next.who}, ${lane.next.what}` }) : null,
          lane.yours > 0 ? el("p", { class: "yours", text: `${lane.yours} ${lane.yours === 1 ? "to-do is" : "to-dos are"} yours.` }) : null,
        ),
      ),
    ),
  );
  if (money.moves.length > 0) parts.push(el("p", { class: "hint", text: `Last move: ${money.moves[0].who} ${money.moves[0].moved} (${money.moves[0].lane}, ${whenWords(money.moves[0].at)}).` }));
  return parts;
}

function anvilBox() {
  const shop = state.workshop;
  const parts = [closeButton(), el("p", { class: "speaker-name", text: "The workshop anvil" })];
  if (shop === null) return [...parts, el("p", { class: "hint", text: "Checking the anvil…" })];
  const status = el("div", { class: "outcome" });
  const fix = async (body, button) => {
    button.disabled = true;
    const outcome = (await call("workshop/fix", body)).data;
    button.disabled = false;
    status.replaceChildren(said(outcome?.sent ? "Sent to the agent-hub crew. They'll head out to fix it." : (outcome?.reason ?? "That didn't reach the Mac."), outcome?.sent === true));
    if (outcome?.sent) refreshSoon();
  };
  if (shop.items.length === 0) parts.push(el("p", { class: "line", text: "Cold and quiet. Nothing in the hub is broken right now." }));
  else {
    parts.push(
      el(
        "ul",
        { class: "repairs" },
        shop.items.map((item) => {
          const button = choice(item.paused ? "Paused" : "Fix this", "go", () => fix({ id: item.id }, button), { disabled: item.paused === true });
          return el("li", {}, el("div", {}, el("b", { text: item.title }), item.detail ? el("p", { class: "mono", text: item.detail }) : null, el("p", { class: "dim", text: `${item.count > 1 ? `${item.count} times, ` : ""}last ${whenWords(item.lastAt)}` })), button);
        }),
      ),
    );
  }
  const field = el("input", { type: "text", placeholder: "Something's off? Say what.", "aria-label": "Something's off? Say what.", maxlength: "500" });
  const send = el("button", { type: "submit", class: "choice choice-plain", text: "Send" });
  const form = el("form", { class: "talk inline" }, field, send);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (field.value.trim() !== "") fix({ text: field.value }, send).then(() => (field.value = ""));
  });
  return [...parts, form, status];
}

// ---- drawing the box

function boxSignature() {
  const { mode, subject } = box;
  if (mode === "report") return JSON.stringify(reportLines());
  if (mode === "encounter") return JSON.stringify(encounters().filter((each) => each.agent === subject).map((each) => each.key));
  if (mode === "member") return JSON.stringify([memberFor(subject), state.hall?.turns?.length, state.hall?.answering, state.houses.map((house) => house.answering?.agent)]);
  if (mode === "fire") return JSON.stringify([state.hall?.turns?.length, state.hall?.answering]);
  if (mode === "quest") return JSON.stringify([state.houses.find((house) => house.project === subject), state.cards.get(subject), state.plans.get(subject), state.reads.get(subject)?.turns, state.reads.get(subject)?.running]);
  if (mode === "quests") return JSON.stringify(state.houses);
  if (mode === "cart") return JSON.stringify(state.money);
  if (mode === "anvil") return JSON.stringify(state.workshop);
  return mode;
}

function isTyping() {
  const active = document.activeElement;
  return active !== null && $("box").contains(active) && (active.tagName === "TEXTAREA" || active.tagName === "INPUT");
}

function renderBox(force = false) {
  const signature = `${box.mode}|${box.subject}|${boxSignature()}`;
  if (!force && signature === box.signature) return;
  // A reply landing never wipes a note or message mid-type; it shows on the next quiet refresh.
  if (!force && (isTyping() || $("box").querySelector(".outcome:not(:empty)") !== null)) return;
  box.signature = signature;
  const { mode, subject } = box;
  const parts =
    mode === "encounter"
      ? encounterBox(subject)
      : mode === "grow"
        ? growBox(subject)
        : mode === "member"
          ? memberBox(subject)
          : mode === "fire"
            ? fireBox()
            : mode === "quest"
              ? questBox(subject)
              : mode === "quests"
                ? questsBox()
                : mode === "cart"
                  ? cartBox()
                  : mode === "anvil"
                    ? anvilBox()
                    : reportBox();
  $("box").dataset.mode = mode;
  $("box").replaceChildren(...parts.filter(Boolean));
}

// ---- the gate: this page rides on the main hub's pairing and lock

let gated = false;

function showGate(locked) {
  gated = true;
  for (const timer of timers) clearInterval(timer);
  timers.length = 0;
  stopTicking();
  $("box").replaceChildren(
    el("p", { class: "speaker-name", text: locked ? "The hub is locked." : "This phone isn't paired yet." }),
    el("p", { class: "line", text: locked ? "Unlock it with Face ID on the main hub, then come back to camp." : "Open your pair link once on the main hub, then come back to camp." }),
    el("a", { class: "choice choice-go link", href: "/", text: "Open the main hub" }),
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
  if (state.growth === null && state.learning !== null && state.roster.length > 0) state.growth = growthOf(party());
  renderScene();
  renderBox();
}

let soon = null;
function refreshSoon() {
  clearTimeout(soon);
  soon = setTimeout(() => guarded(() => Promise.all([refreshHouses(), refreshAsks(), refreshHall(), refreshCamp()])), 700);
}

function every(ms, work) {
  timers.push(
    setInterval(() => {
      if (!document.hidden) guarded(work);
    }, ms),
  );
}

async function start() {
  $("scene").width = WIDTH;
  $("scene").height = HEIGHT;
  $("box").addEventListener("click", () => {
    for (const line of $("box").querySelectorAll("[data-typing]")) line.dispatchEvent(new Event("finish"));
  });
  still.addEventListener("change", () => (still.matches ? stopTicking() : startTicking()));
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopTicking();
    else {
      startTicking();
      refreshSoon();
    }
  });
  await guarded(() => Promise.all([refreshHouses(), refreshAsks(), refreshHall(), refreshTraining(), refreshCamp()]));
  if (gated) return;
  await guarded(refreshCards);
  startTicking();
  timers.push(setInterval(chatter, CHATTER_EVERY_MS));
  // Quick while someone talks, slow when it's quiet: the Mac is shared.
  every(4000, async () => {
    const talking = (box.mode === "quest" && state.reads.get(box.subject)?.running) || ((box.mode === "member" || box.mode === "fire") && state.hall?.answering);
    await Promise.all([refreshHouses(), talking || box.mode === "member" || box.mode === "fire" ? refreshHall() : null]);
  });
  every(15000, () => Promise.all([refreshAsks(), refreshHall()]));
  every(60000, () => Promise.all([refreshCards(), refreshTraining(), refreshCamp()]));
}

start();
