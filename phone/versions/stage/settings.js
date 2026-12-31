// The stage's Settings (step 156): the crew clock's switch, the sound switch, what the crew may do
// without asking, and "something's off" (the workshop, as a
// second step of the same sheet). A 401 shows stage.js's gate through api.js.

import { agoOf, button, get, make, post } from "../home/api.js";
import { fixNow, openFixChat } from "./fix-chat.js";
import { startStageSound } from "./stage-sound.js";

const CANT_REACH = "Couldn't reach the hub.";

const sheet = document.getElementById("settings");
const main = document.getElementById("settings-main");
const note = document.getElementById("settings-note");
const clockSwitch = document.getElementById("clock-switch");
const clockSub = document.getElementById("clock-sub");
const crewOpen = document.getElementById("crew-open");
const crewLines = document.getElementById("crew-lines");
const workshop = document.getElementById("settings-workshop");
const wsList = document.getElementById("ws-list");
const wsNote = document.getElementById("ws-note");

function showClock(clock) {
  clockSwitch.setAttribute("aria-checked", String(clock.on));
  clockSwitch.disabled = !clock.canSwitch;
  clockSub.textContent = !clock.canSwitch ? "Only runs on a Mac" : clock.on ? `On · ticks every ${clock.everyMinutes} min` : "Off · the crew waits for you";
}

function listOf(heading, rows, className) {
  const block = make("div", `crew-block ${className}`);
  const list = make("ul");
  list.append(...rows);
  block.append(make("p", "crew-head", heading), list);
  return block;
}

function canRowOf(line) {
  const row = make("li", line.on ? "" : "off");
  const flip = button("switch small", "", () => switchCan(line, flip), line.words);
  flip.setAttribute("role", "switch");
  flip.setAttribute("aria-checked", String(line.on));
  row.append(make("span", "crew-words", line.words), flip);
  return row;
}

// A Never line has no switch: nothing on this screen can ever allow it.
function neverRowOf(words) {
  const row = make("li");
  const lock = make("span", "crew-lock");
  lock.setAttribute("role", "img");
  lock.setAttribute("aria-label", "Locked");
  row.append(make("span", "crew-words", words), lock);
  return row;
}

function showCrew(crew) {
  crewLines.replaceChildren(
    listOf("Can", crew.may.map(canRowOf), "may"),
    make("p", "crew-off", crew.off),
    listOf("Never", crew.never.map(neverRowOf), "never"),
    make("p", "crew-line", crew.parallel),
    make("p", "crew-line", crew.asks),
  );
}

async function switchCan(line, flip) {
  flip.disabled = true;
  note.textContent = "";
  try {
    const crew = await post("settings/crew", { switch: line.switch, on: !line.on });
    if (!Array.isArray(crew?.may)) throw new Error("no crew");
    showCrew(crew);
    crewLines.querySelector(`[aria-label="${CSS.escape(line.words)}"]`)?.focus();
  } catch {
    flip.disabled = false;
    note.textContent = CANT_REACH;
  }
}

async function load() {
  note.textContent = "";
  try {
    const settings = await get("settings");
    if (settings?.clock === undefined) throw new Error("no settings");
    showClock(settings.clock);
    showCrew(settings.crew);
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

const sound = startStageSound({ storage: localStorage });
const soundSwitch = document.getElementById("sound-switch");

function showSound() {
  soundSwitch.setAttribute("aria-checked", String(sound.on));
  document.getElementById("sound-sub").textContent = sound.on ? "On · ambience, taps and transitions" : "Off";
}

soundSwitch.addEventListener("click", () => {
  sound.setOn(!sound.on);
  showSound();
});
showSound();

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
/** Each "how far" line on the list, with its fix. */
const farLines = new Map();

const FIX_STEPS = { looking: "Looking into it", building: "Building the fix", checking: "Checking it works" };
const FIX_STATES = { saved: "Saved. It starts in a moment", working: "Being fixed", ready: "Ready for your yes", "needs-you": "Needs you", "going-live": "Going on your phone" };

/** How far a fix is, from the fix chat's own newest read when it has one. */
function fixWordsOf({ id, state }) {
  const fix = fixNow(id) ?? { state, progress: null };
  const step = fix.state === "working" ? FIX_STEPS[fix.progress?.step] : undefined;
  const minutes = fix.progress?.minutes ?? 0;
  return `${step ?? FIX_STATES[fix.state] ?? "Being fixed"}${step !== undefined && minutes > 0 ? ` · ${minutes} min` : ""}`;
}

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
  openFixChat(outcome.fix);
  loadWorkshop({ quietly: true });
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
  if (item.fix !== undefined) {
    const far = make("p", "ws-far", fixWordsOf(item.fix));
    far.setAttribute("role", "status");
    words.append(far);
    farLines.set(far, item.fix);
    buttons.append(button("ws-fix", "Open", () => openFixChat(item.fix.id), `Open the fix: ${item.title}`));
    row.append(buttons);
    return row;
  }
  const fix = button("ws-fix", "Fix this", () => startFix({ id: item.id }, fix), `Fix this: ${item.title}`);
  buttons.append(fix);
  if (typeof item.report === "string") {
    const done = button("ws-done", "Fixed", () => startFix({ fixed: item.id }, done), `Tick off as fixed: ${item.title}`);
    buttons.append(done);
  }
  row.append(buttons);
  return row;
}

/** `quietly`: what's up stays up until the new list is here. */
async function loadWorkshop({ quietly = false } = {}) {
  if (!quietly) wsList.replaceChildren(make("li", "ws-empty", "Checking the hub…"));
  let answer = null;
  try {
    answer = await get("workshop");
  } catch {
    // Shown as can't reach.
  }
  if (!Array.isArray(answer?.items)) {
    if (quietly) return;
    wsList.replaceChildren(make("li", "ws-empty", CANT_REACH));
    return;
  }
  const now = Date.now();
  farLines.clear();
  wsList.replaceChildren(...(answer.items.length === 0 ? [make("li", "ws-empty", "Nothing's broken right now.")] : answer.items.map((item) => itemOf(item, now))));
}

document.getElementById("workshop-open").addEventListener("click", () => {
  showStep(true);
  loadWorkshop();
});
document.getElementById("workshop-back").addEventListener("click", () => showStep(false));
document.getElementById("ws-say").addEventListener("click", () => {
  if (!openFixChat()) wsNote.textContent = CANT_REACH;
});

document.addEventListener("fixes-read", () => {
  if (workshop.hidden || farLines.size === 0) return;
  for (const [line, fix] of farLines) {
    const words = fixWordsOf(fix);
    if (line.textContent !== words) line.textContent = words;
  }
  // One that ended comes off the list, or gets its "Fix this" back.
  if ([...farLines.values()].some(({ id }) => ["live", "dropped"].includes(fixNow(id)?.state))) loadWorkshop({ quietly: true });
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
