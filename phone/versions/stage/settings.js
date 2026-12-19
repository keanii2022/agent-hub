// The stage's Settings (step 156): the crew clock's switch, what the crew may do
// without asking, the Big Bro pager, and "something's off" (the workshop, as a
// second step of the same sheet). A 401 shows stage.js's gate through api.js.

import { agoOf, button, get, make, post } from "../home/api.js";

const CANT_REACH = "Couldn't reach the hub.";
const OLD_HUB = "/phone/versions/home/index.html";

const sheet = document.getElementById("settings");
const main = document.getElementById("settings-main");
const note = document.getElementById("settings-note");
const clockSwitch = document.getElementById("clock-switch");
const clockSub = document.getElementById("clock-sub");
const crewOpen = document.getElementById("crew-open");
const crewLines = document.getElementById("crew-lines");
const pagerWords = document.getElementById("pager-words");
const workshop = document.getElementById("settings-workshop");
const wsList = document.getElementById("ws-list");
const wsForm = document.getElementById("ws-off");
const wsText = document.getElementById("ws-text");
const wsSend = document.getElementById("ws-send");
const wsNote = document.getElementById("ws-note");

function showClock(clock) {
  clockSwitch.setAttribute("aria-checked", String(clock.on));
  clockSwitch.disabled = !clock.canSwitch;
  clockSub.textContent = !clock.canSwitch ? "Only runs on a Mac" : clock.on ? `On · ticks every ${clock.everyMinutes} min` : "Off · the crew waits for you";
}

function listOf(heading, lines, className) {
  const block = make("div", `crew-block ${className}`);
  const list = make("ul");
  for (const line of lines) list.append(make("li", "", line));
  block.append(make("p", "crew-head", heading), list);
  return block;
}

function showCrew(crew) {
  crewLines.replaceChildren(
    listOf("Can", crew.may, "may"),
    listOf("Never", crew.never, "never"),
    make("p", "crew-line", crew.parallel),
    make("p", "crew-line", crew.asks),
    make("p", "crew-parked", crew.parked),
  );
}

async function load() {
  note.textContent = "";
  try {
    const settings = await get("settings");
    if (settings?.clock === undefined) throw new Error("no settings");
    showClock(settings.clock);
    showCrew(settings.crew);
    pagerWords.textContent = settings.pager.words;
  } catch {
    clockSub.textContent = "";
    note.textContent = CANT_REACH;
  }
}

clockSwitch.addEventListener("click", async () => {
  const turnOn = clockSwitch.getAttribute("aria-checked") !== "true";
  clockSwitch.disabled = true;
  note.textContent = "";
  try {
    const switched = await post("settings/clock", { on: turnOn });
    showClock(switched);
    if (switched.done !== true) note.textContent = switched.said;
  } catch {
    clockSwitch.disabled = false;
    note.textContent = CANT_REACH;
  }
});

crewOpen.addEventListener("click", () => {
  const opening = crewLines.hidden;
  crewLines.hidden = !opening;
  crewOpen.setAttribute("aria-expanded", String(opening));
});

// ---- the workshop step

function showStep(onWorkshop) {
  main.hidden = onWorkshop;
  workshop.hidden = !onWorkshop;
  wsNote.textContent = "";
  document.getElementById("settings-title").textContent = onWorkshop ? "Something's off" : "Settings";
}

let busy = false;

async function startFix(what, pressed) {
  if (busy) return;
  busy = true;
  pressed.disabled = true;
  wsNote.textContent = "";
  let outcome = null;
  try {
    outcome = await post("workshop/fix", what);
  } catch {
    // The note below says it.
  }
  busy = false;
  pressed.disabled = false;
  if (outcome?.marked === true) {
    pressed.closest(".ws-item")?.remove();
    if (wsList.children.length === 0) wsList.append(make("li", "ws-empty", "Nothing's broken right now."));
    return;
  }
  if (outcome?.sent !== true) {
    wsNote.textContent = outcome?.reason ?? CANT_REACH;
    return;
  }
  wsText.value = "";
  wsNote.replaceChildren(`Sent to ${outcome.house ?? "agent-hub"}'s crew. The reply shows in the `, Object.assign(make("a", "", "Old hub"), { href: OLD_HUB }), ".");
}

function itemOf(item, now) {
  const row = make("li", "ws-item");
  const words = make("div", "ws-words");
  words.append(make("p", "ws-title", item.title), make("p", "ws-detail", item.detail), make("p", "ws-when", agoOf(item.lastAt, now)));
  row.append(words);
  // A usage limit isn't broken, just resting: nothing to fix.
  if (item.paused === true) {
    row.classList.add("paused");
    return row;
  }
  const buttons = make("div", "ws-buttons");
  const fix = button("ws-fix", "Fix this", () => startFix({ id: item.id }, fix), `Fix this: ${item.title}`);
  buttons.append(fix);
  if (typeof item.report === "string") {
    const done = button("ws-done", "Fixed", () => startFix({ fixed: item.id }, done), `Tick off as fixed: ${item.title}`);
    buttons.append(done);
  }
  row.append(buttons);
  return row;
}

async function loadWorkshop() {
  wsList.replaceChildren(make("li", "ws-empty", "Checking the hub…"));
  let answer = null;
  try {
    answer = await get("workshop");
  } catch {
    // Shown as can't reach.
  }
  if (!Array.isArray(answer?.items)) {
    wsList.replaceChildren(make("li", "ws-empty", CANT_REACH));
    return;
  }
  const now = Date.now();
  wsList.replaceChildren(...(answer.items.length === 0 ? [make("li", "ws-empty", "Nothing's broken right now.")] : answer.items.map((item) => itemOf(item, now))));
}

document.getElementById("workshop-open").addEventListener("click", () => {
  showStep(true);
  loadWorkshop();
});
document.getElementById("workshop-back").addEventListener("click", () => showStep(false));
wsForm.addEventListener("submit", (event) => {
  event.preventDefault();
  startFix({ text: wsText.value }, wsSend);
});

// ---- open and close; one sheet up at a time

const projectsSheet = document.getElementById("sheet");

function close() {
  sheet.hidden = true;
}

document.getElementById("settings-open").addEventListener("click", () => {
  projectsSheet.hidden = true;
  showStep(false);
  sheet.hidden = false;
  load();
});
document.getElementById("settings-close").addEventListener("click", close);
document.getElementById("edit").addEventListener("click", close);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !sheet.hidden) close();
});
