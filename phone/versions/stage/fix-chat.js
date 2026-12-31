// Fix mode (step 179): the small button in the stage's top left and the chat it opens over whatever is up.
// Keani's first line is saved and started by the hub; this shows how it's going, asks for the yes, and once the
// fix is on the phone it reloads the app and comes back to the same screen.

import { button, get, make } from "../home/api.js";
import { nameOf } from "../home/people.js";
import { liftOverKeyboard } from "./keyboard-lift.js";

const POLL_WHILE_GOING_MS = 4000;
/** Closed, but the crew's on one: soon enough to say it's ready. */
const POLL_CLOSED_MS = 15_000;
const POLL_CALM_MS = 60_000;
const ANSWER_WAIT_MS = 8000;
/** The hub restarts to put a fix on the phone; it's normally back well inside this. */
const HUB_AWAY_IS_FINE_MS = 60_000;
const RETURN_KEY = "fix-return";
const RETURN_FRESH_MS = 3 * 60_000;
const REOPEN_LIMIT_MS = 20_000;
const TOAST_MS = 10_000;
const NEAR_BOTTOM_PX = 60;
const NEW = "new";
const LIST = "list";

const CANT_REACH = "Couldn't reach the hub. Your words are still here.";
const LOCKED = "The hub is locked. Unlock it, then send this again.";

const HEADINGS = {
  saved: "Saved",
  working: "Working on it",
  ready: "Ready for you",
  "going-live": "Putting it on your phone…",
  live: "It's on your phone",
  "needs-you": "Needs you",
  dropped: "Dropped",
};
const PLAIN_LINES = {
  saved: "Close this any time. It'll still be here.",
  working: "Stay and talk, or close this. It'll still be here.",
  dropped: "Nothing changed on your phone.",
};
const STEPS = [
  ["looking", "Looking"],
  ["building", "Building"],
  ["checking", "Checking"],
  ["ready", "Ready"],
];
const BUILT = new Set(["ready", "going-live", "live"]);
const GOING = new Set(["saved", "working", "going-live"]);
const WAITS_ON_KEANI = new Set(["ready", "needs-you"]);
const OVER = new Set(["live", "dropped"]);

let stage = { openNow: () => null, open: () => false };
let known = false;
let fixes = new Map();
let view = null;
let timer = 0;
let polling = false;
/** Goes up with everything Keani does, so a read that began before it can't undo it on screen. */
let actions = 0;
let sending = false;
let awaySince = 0;
let justSaved = null;
let landed = null;
let landedCheck = 0;
let endedToast = 0;
let askingToDrop = false;
let lastFocus = null;
const drafts = new Map();
const ui = {};

const isOpen = () => view !== null;
const openFixes = () => [...fixes.values()].filter((fix) => !OVER.has(fix.state)).sort((one, other) => Date.parse(other.updatedAt) - Date.parse(one.updatedAt));
const anyGoingLive = () => openFixes().some((fix) => fix.state === "going-live");
const shownFix = () => fixes.get(view);

// ---- the hub

async function ask(path, body) {
  const options = { credentials: "same-origin", signal: AbortSignal.timeout(ANSWER_WAIT_MS) };
  if (body !== undefined) Object.assign(options, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const response = await fetch(`/api/fixes${path}`, options);
  // api.js's own read raises the stage's lock screen.
  if (response.status === 401) get("fixes").catch(() => {});
  return { status: response.status, ok: response.ok, data: await response.json().catch(() => null) };
}

const isFix = (data) => typeof data?.id === "string" && typeof data?.state === "string";
const pathOf = (id) => `/${encodeURIComponent(id)}`;

/** What went wrong with something Keani sent, in plain words; null when it went through. */
function refusalOf(answer) {
  if (answer.status === 401) return LOCKED;
  if (answer.ok && (isFix(answer.data) || typeof answer.data?.reason !== "string")) return null;
  return answer.data?.reason ?? CANT_REACH;
}

function keep(fix) {
  const before = fixes.get(fix.id);
  // The list may leave the messages out; the ones already read stay.
  fixes.set(fix.id, { ...before, ...fix, messages: fix.messages ?? before?.messages });
  if (before !== undefined && before.state !== "live" && fix.state === "live") landed ??= fix.id;
  if (before?.state === "working" && !isOpen()) sayItEnded(fix);
}

/** The end of a run, for when the chat is closed. */
function sayItEnded(fix) {
  if (!WAITS_ON_KEANI.has(fix.state)) return;
  toast(fix.state === "ready" ? "Your fix is ready. Tap the wrench to see it." : "Hexx needs you on a fix. Tap the wrench.");
  clearTimeout(endedToast);
  endedToast = setTimeout(() => landed === null && hideToast(), TOAST_MS);
}

async function read() {
  clearTimeout(timer);
  if (document.hidden || polling) return;
  polling = true;
  const began = actions;
  let answer = null;
  const details = [];
  try {
    answer = await ask("");
    if (Array.isArray(answer.data?.fixes)) {
      const listed = new Set(answer.data.fixes.map((fix) => fix.id));
      const wanted = new Set(openFixes().filter((fix) => fix.state === "going-live" && !listed.has(fix.id)).map((fix) => fix.id));
      if (view !== null && view !== NEW && view !== LIST) wanted.add(view);
      for (const id of wanted) {
        const detail = await ask(pathOf(id));
        if (isFix(detail.data)) details.push(detail.data);
      }
    }
  } catch {
    // Away: what was last known stays up.
  }
  polling = false;
  if (began !== actions) return void read();
  if (Array.isArray(answer?.data?.fixes)) {
    awaySince = 0;
    known = true;
    const kept = new Set([...answer.data.fixes, ...details].map((fix) => fix.id));
    for (const id of [...fixes.keys()]) if (!kept.has(id) && id !== view && fixes.get(id).state !== "going-live") fixes.delete(id);
    answer.data.fixes.forEach(keep);
    details.forEach(keep);
  } else if (answer?.status === 404 && !isOpen() && !anyGoingLive()) known = false;
  else if (answer?.status !== 401) {
    if (awaySince === 0) awaySince = Date.now();
    // A hub that has fixes but trips over them still gets the button: that's when it's needed.
    if (answer !== null && answer.status !== 404) known = true;
  }
  drawAll();
  document.dispatchEvent(new CustomEvent("fixes-read"));
  if (landed !== null) comeBackFixed();
  readLater();
}

function readLater() {
  clearTimeout(timer);
  const soon = anyGoingLive() || (isOpen() && (awaySince > 0 || openFixes().some((fix) => GOING.has(fix.state))));
  const isGoing = openFixes().some((fix) => GOING.has(fix.state));
  timer = setTimeout(read, soon ? POLL_WHILE_GOING_MS : isGoing ? POLL_CLOSED_MS : POLL_CALM_MS);
}

// ---- what Keani does

async function act(run) {
  if (sending) return false;
  sending = true;
  ui.said.textContent = "";
  drawFoot();
  let done = false;
  try {
    const answer = await run();
    actions += 1;
    const refused = refusalOf(answer);
    if (refused === null) done = true;
    else ui.said.textContent = refused;
    if (isFix(answer.data)) keep(answer.data);
  } catch {
    ui.said.textContent = CANT_REACH;
  }
  sending = false;
  return done;
}

async function send() {
  const text = ui.field.value.trim();
  if (text === "") return;
  const sentFrom = view;
  if (sentFrom === NEW) {
    let made = null;
    const done = await act(async () => {
      const answer = await ask("", { text, screen: screenName() });
      if (isFix(answer.data)) made = answer.data;
      return answer;
    });
    if (done && made !== null) {
      drafts.delete(NEW);
      if (view === NEW) {
        ui.field.value = "";
        justSaved = made.id;
        show(made.id);
      }
    } else if (done) ui.said.textContent = "The hub didn't say it was saved. Your words are still here.";
  } else {
    const had = fixes.get(sentFrom)?.messages?.length ?? 0;
    const done = await act(() => ask(`${pathOf(sentFrom)}/say`, { text }));
    if (done) {
      const fix = fixes.get(sentFrom);
      if (fix !== undefined && (fix.messages?.length ?? 0) === had) fix.messages = [...(fix.messages ?? []), { who: "you", text, at: new Date().toISOString() }];
      drafts.delete(sentFrom);
      if (view === sentFrom) {
        ui.field.value = "";
        ui.thread.scrollTop = ui.thread.scrollHeight;
      }
    }
  }
  growField();
  drawAll();
  read();
}

async function sayYes() {
  const id = view;
  const done = await act(() => ask(`${pathOf(id)}/yes`, {}));
  const fix = fixes.get(id);
  if (done && fix?.state === "ready") fix.state = "going-live";
  drawAll();
  read();
}

async function drop() {
  const id = view;
  askingToDrop = false;
  const done = await act(() => ask(`${pathOf(id)}/drop`, {}));
  const fix = fixes.get(id);
  if (done && fix !== undefined) fix.state = "dropped";
  drawAll();
  read();
}

// ---- where Keani is, and getting back there

const isUp = (id) => document.getElementById(id)?.hidden === false;
const ownedBy = (name) => `${name}'s`;

function screenName() {
  if (isUp("settings")) return isUp("settings-workshop") ? "Something's off, in Settings" : "Settings";
  if (isUp("sheet")) return "the Projects list";
  const place = stage.openNow();
  if (place === null) return "the stage";
  if (place.kind === "hall") return "the Hall";
  if (place.kind === "classroom") return "the Classroom";
  if (place.kind === "member") return `${ownedBy(nameOf(place.name))} panel`;
  return `${ownedBy(place.name.replace(/-/g, " "))} room`;
}

/** Words typed anywhere on the page, in this chat's other drafts too: a reload would throw them away. */
function hasUnsentWords() {
  if (sending) return true;
  for (const [of, words] of drafts) if (of !== view && words.trim() !== "") return true;
  return [...document.querySelectorAll("textarea, input:not([type]), input[type='text'], input[type='search']")].some((field) => field.value.trim() !== "" && field.value !== field.defaultValue);
}

function comeBackFixed() {
  clearInterval(landedCheck);
  if (!hasUnsentWords()) return reload();
  landedCheck = setInterval(() => {
    if (!hasUnsentWords()) reload();
  }, 1000);
  drawAll();
}

function reload() {
  clearInterval(landedCheck);
  const picked = document.querySelector("#focus [role='tab'][aria-selected='true']");
  const back = {
    at: Date.now(),
    place: stage.openNow(),
    tab: picked?.textContent ?? null,
    full: document.getElementById("focus").classList.contains("full"),
    settings: isUp("settings"),
    workshop: isUp("settings-workshop"),
    projects: isUp("sheet"),
  };
  try {
    sessionStorage.setItem(RETURN_KEY, JSON.stringify(back));
  } catch {
    // Without storage the app still refreshes, just onto the stage.
  }
  // An old ?open= would open its own project over the screen being returned to.
  const address = new URL(location.href);
  address.searchParams.delete("open");
  history.replaceState(null, "", address);
  location.reload();
}

function takeReturn() {
  try {
    const back = JSON.parse(sessionStorage.getItem(RETURN_KEY));
    sessionStorage.removeItem(RETURN_KEY);
    return back !== null && Date.now() - back.at < RETURN_FRESH_MS ? back : null;
  } catch {
    return null;
  }
}

function reopen(back) {
  const startedAt = Date.now();
  let placed = back.place === null;
  const settleIn = setInterval(() => {
    const late = Date.now() - startedAt > REOPEN_LIMIT_MS;
    // The ring and the crew arrive on their own time, so the screen may not be there to open yet.
    if (!placed && stage.openNow() !== null) placed = true;
    else if (!placed && stage.open(back.place)) {
      placed = true;
      const tab = [...document.querySelectorAll("#focus [role='tab']")].find((each) => each.textContent === back.tab);
      if (tab?.getAttribute("aria-selected") === "false") tab.click();
      if (back.full) document.querySelector("#focus .size-toggle")?.click();
      document.activeElement?.blur();
    }
    if (!late && (!placed || document.body.classList.contains("loading"))) return;
    clearInterval(settleIn);
    toast("Fixed, have a look");
    setTimeout(hideToast, TOAST_MS);
  }, 150);
  // settings.js runs after this file, so its buttons only answer once every script has run.
  document.addEventListener("DOMContentLoaded", () => {
    if (back.projects) document.getElementById("edit").click();
    if (back.settings) document.getElementById("settings-open").click();
    if (back.settings && back.workshop) document.getElementById("workshop-open").click();
  });
}

function toast(words, onRefresh = null) {
  ui.toast.classList.add("shown");
  if (ui.toastWords.textContent !== words) ui.toastWords.textContent = words;
  ui.toastGo.hidden = onRefresh === null;
}

function hideToast() {
  ui.toast.classList.remove("shown");
  ui.toastWords.textContent = "";
  ui.toastGo.hidden = true;
}

// ---- drawing

/** Redraws `holder` only when what it shows changed, so a poll never moves a scroll, a focus or a picture. */
function drawInto(holder, facts, drawn) {
  const key = JSON.stringify(facts);
  if (holder.dataset.drawn === key) return false;
  holder.dataset.drawn = key;
  holder.replaceChildren(...drawn());
  return true;
}

function drawAll() {
  drawButton();
  const holding = landed !== null;
  if (holding && !isOpen()) toast("Fixed. It'll show once you've sent what you typed.", reload);
  else if (holding) hideToast();
  if (!isOpen()) return;
  // Measured first and scrolled last: the words above and the buttons below both change the thread's height.
  const atEnd = ui.thread.scrollHeight - ui.thread.scrollTop - ui.thread.clientHeight < NEAR_BOTTOM_PX;
  drawHead();
  drawProgress();
  drawStatus();
  const changedList = drawThread();
  drawFoot();
  if (changedList) ui.thread.scrollTop = 0;
  else if (atEnd) ui.thread.scrollTop = ui.thread.scrollHeight;
}

function drawButton() {
  ui.open.hidden = !known;
  const all = openFixes();
  const waiting = all.filter((fix) => WAITS_ON_KEANI.has(fix.state)).length;
  const working = all.some((fix) => GOING.has(fix.state) && !(fix.state === "saved" && fix.waitsFor));
  ui.open.classList.toggle("waiting", waiting > 0);
  ui.open.classList.toggle("working", working);
  const more = waiting > 1 ? `. ${waiting} are waiting on you` : waiting === 1 ? ". One is waiting on you" : working ? ". The crew's on one now" : "";
  ui.open.setAttribute("aria-label", `Fix something${more}`);
}

function headingOf(fix) {
  if (fix.state === "saved" && fix.waitsFor) return "Saved, not started yet";
  return HEADINGS[fix.state] ?? "Saved";
}

function drawHead() {
  const fix = shownFix();
  ui.title.textContent = view === NEW ? "What's off?" : view === LIST ? "Open fixes" : fix === undefined ? "Opening it…" : headingOf(fix);
  ui.panel.dataset.state = fix?.state ?? view;
  const others = openFixes().filter((each) => each.id !== view).length;
  ui.back.hidden = view === LIST || others === 0;
  const count = openFixes().length;
  ui.back.textContent = count === 1 ? "1 open fix" : `${count} open fixes`;
}

// The hub sends either a thing ("the fix before it") or a sentence without its full stop.
function waitingWordsOf(waitsFor) {
  const words = waitsFor.replace(/\.$/, "");
  return /^[a-z]/.test(words) ? `Waiting for ${words}.` : `Waiting. ${words}.`;
}

function statusLinesOf(fix) {
  if (landed === fix.id) return ["Fixed. It'll show once you've sent what you typed."];
  if (awaySince > 0 && fix.state === "going-live") {
    return [Date.now() - awaySince < HUB_AWAY_IS_FINE_MS ? "The hub is restarting. This takes up to a minute." : "The hub isn't back yet. Still checking."];
  }
  const lines = [];
  // Until the crew has said something: from then on the thread itself shows it was heard.
  if (justSaved === fix.id && fix.state !== "saved" && !(fix.messages ?? []).some((each) => each.who === "crew")) lines.push("Saved.");
  const isWaiting = fix.state === "saved" && Boolean(fix.waitsFor);
  if (isWaiting) lines.push(waitingWordsOf(fix.waitsFor));
  else if (fix.progress?.doing) lines.push(fix.progress.doing);
  else if (fix.note) lines.push(fix.note);
  else if (PLAIN_LINES[fix.state]) lines.push(PLAIN_LINES[fix.state]);
  if (awaySince > 0) lines.push("Can't reach the hub right now. Still trying.");
  return lines;
}

function drawStatus() {
  const fix = shownFix();
  const lines = fix === undefined ? [] : statusLinesOf(fix);
  drawInto(ui.status, lines, () => lines.map((words) => make("p", "", words)));
}

function minutesWordsOf(minutes) {
  return minutes < 1 ? "Just started" : `${minutes} min so far`;
}

/** How far it is: filled steps are done, the glowing one is now. A hub that doesn't say draws nothing. */
function drawProgress() {
  const fix = shownFix();
  const isBuilt = BUILT.has(fix?.state);
  const at = isBuilt ? STEPS.length : STEPS.findIndex(([step]) => step === fix?.progress?.step);
  const minutes = isBuilt ? null : (fix?.progress?.minutes ?? null);
  ui.progress.hidden = at === -1;
  if (at === -1) return;
  drawInto(ui.progress, [view, at, fix.state, minutes], () => {
    const steps = make("ol", "fix-steps");
    STEPS.forEach(([, name], place) => {
      const isNow = place === at;
      const step = make("li", place < at ? "done" : isNow ? "now" : "", place === STEPS.length - 1 && fix.state === "live" ? "Done" : name);
      if (isNow) step.setAttribute("aria-current", "step");
      steps.append(step);
    });
    return minutes === null ? [steps] : [steps, make("p", "fix-minutes", minutesWordsOf(minutes))];
  });
}

function unreadWordsOf(fix) {
  const unread = fix?.progress?.unread ?? 0;
  if (unread === 0) return "";
  return `Got ${unread === 1 ? "it" : "them"}. Hexx reads ${unread === 1 ? "this" : "these"} as soon as this round is done.`;
}

function messagesOf(fix) {
  const said = (fix.messages ?? []).filter((each) => typeof each?.text === "string" && each.text.trim() !== "");
  const first = said.find((each) => each.who === "you");
  return first?.text.trim() === fix.text?.trim() || !fix.text ? said : [{ who: "you", text: fix.text }, ...said];
}

function bubbleOf(message) {
  const mine = message.who === "you";
  const line = make("li", mine ? "fix-line mine" : "fix-line");
  line.append(make("span", "fix-who", mine ? "You" : "The crew"), make("span", "", message.text));
  return line;
}

function pictureOf(kind, url, fix) {
  const holder = make("figure", "fix-picture");
  const caption = make("figcaption", "", kind);
  const open = button("fix-picture-open", "", () => enlarge(kind, fix.id), `See the ${kind.toLowerCase()} picture bigger`);
  const image = make("img");
  image.alt = "";
  image.src = url;
  image.addEventListener("error", () => open.replaceWith(make("span", "fix-picture-gone", "This picture didn't load.")));
  open.append(image);
  holder.append(open, caption);
  return holder;
}

const picturesOf = (fix) => [["Before", fix?.pictures?.before], ["After", fix?.pictures?.after]].filter(([, url]) => typeof url === "string" && url !== "");

function rowOf(fix) {
  const row = make("li");
  const pick = button(`fix-pick${WAITS_ON_KEANI.has(fix.state) ? " waiting" : ""}`, "", () => show(fix.id));
  pick.append(make("span", "fix-pick-words", fix.text), make("span", "fix-pick-state", headingOf(fix)));
  row.append(pick);
  return row;
}

function drawThread() {
  const fix = shownFix();
  const list = view === LIST ? openFixes() : [];
  ui.thread.hidden = view === NEW;
  const messages = fix === undefined ? [] : messagesOf(fix);
  const changedList = drawInto(ui.list, list.map((each) => [each.id, each.text, each.state, each.waitsFor]), () => list.map(rowOf));
  drawInto(ui.lines, [view, messages.map((each) => [each.who, each.text])], () => messages.map(bubbleOf));
  const unread = unreadWordsOf(fix);
  if (ui.unread.textContent !== unread) ui.unread.textContent = unread;
  const pictures = picturesOf(fix);
  drawInto(ui.pictures, [view, pictures], () => pictures.map(([kind, url]) => pictureOf(kind, url, fix)));
  return changedList;
}

function actionsOf(fix) {
  if (view === LIST) return [button("fix-quiet", "Something else", () => show(NEW))];
  if (fix === undefined) return [];
  if (landed === fix.id) return [button("fix-yes", "Refresh now", reload)];
  if (OVER.has(fix.state)) return [button("fix-quiet", "Something else", () => show(NEW))];
  if (!WAITS_ON_KEANI.has(fix.state)) return [];
  if (askingToDrop) {
    return [
      button("fix-quiet", "Keep it", () => askDrop(false)),
      button("fix-quiet fix-drop", "Yes, drop it", drop),
    ];
  }
  const dropIt = button("fix-quiet", "Drop it", () => askDrop(true));
  return fix.state === "ready" ? [button("fix-yes", "Put it on my phone", sayYes), dropIt] : [dropIt];
}

function askDrop(on) {
  askingToDrop = on;
  drawFoot();
  ui.actions.querySelector("button:last-child")?.focus({ preventScroll: true });
}

function drawFoot() {
  const fix = shownFix();
  drawInto(ui.actions, [view, fix?.state, landed, askingToDrop], () => actionsOf(fix));
  for (const each of ui.actions.children) each.disabled = sending;
  ui.form.hidden = view === LIST || (fix !== undefined && (OVER.has(fix.state) || fix.state === "going-live")) || (view !== NEW && fix === undefined);
  // Words typed before it went on stay where they can be seen and copied.
  if (view !== LIST && ui.field.value.trim() !== "") ui.form.hidden = false;
  ui.other.hidden = view === NEW || view === LIST || fix === undefined || OVER.has(fix.state);
  const placeholder = view === NEW ? "Say what looks wrong" : fix?.state === "needs-you" ? "Answer the crew" : fix?.state === "ready" ? "Or say what to change" : "Add something";
  ui.field.placeholder = placeholder;
  ui.field.setAttribute("aria-label", placeholder);
  ui.go.disabled = sending;
  ui.go.textContent = sending ? "Sending…" : "Send";
}

function growField() {
  ui.field.style.height = "auto";
  ui.field.style.height = `${Math.min(ui.field.scrollHeight + 2, 120)}px`;
}

// ---- a picture, bigger

let enlarged = null;

function enlarge(kind, id) {
  enlarged = { kind, id, from: enlarged?.from ?? document.activeElement };
  const pictures = picturesOf(fixes.get(id));
  const found = pictures.find(([each]) => each === kind);
  const other = pictures.find(([each]) => each !== kind);
  if (found === undefined) return;
  ui.big.src = found[1];
  ui.big.alt = `${kind} the fix`;
  ui.bigName.textContent = kind;
  ui.bigOther.hidden = other === undefined;
  if (other !== undefined) ui.bigOther.textContent = `See ${other[0].toLowerCase()}`;
  ui.viewer.hidden = false;
  ui.bigClose.focus({ preventScroll: true });
}

function shrink() {
  ui.viewer.hidden = true;
  ui.big.removeAttribute("src");
  enlarged?.from?.focus?.({ preventScroll: true });
  enlarged = null;
}

// ---- open, close, and moving between fixes

function show(next) {
  if (view !== null) drafts.set(view, ui.field.value);
  if (next !== view) askingToDrop = false;
  if (justSaved !== next) justSaved = null;
  view = next;
  ui.said.textContent = "";
  ui.field.value = drafts.get(next) ?? "";
  drawAll();
  growField();
  ui.thread.scrollTop = next === LIST ? 0 : ui.thread.scrollHeight;
  if (next === NEW) ui.field.focus({ preventScroll: true });
  else ui.title.focus({ preventScroll: true });
  read();
}

/** A fix as last read, for a screen that shows how far it is; "fixes-read" on the document says when to look again. */
export const fixNow = (id) => fixes.get(id) ?? null;

/** Opens the fix chat over whatever is up: on `id`, else the one open fix, the list of several, or a fresh one. */
export function openFixChat(id = null) {
  // An id came from the hub just now, so it has fixes even if the first look at them isn't back.
  if (!known && id === null) return false;
  if (!isOpen()) lastFocus = document.activeElement;
  document.dispatchEvent(new CustomEvent("corner-open", { detail: "fix" }));
  ui.panel.hidden = false;
  ui.scrim.hidden = false;
  ui.open.setAttribute("aria-expanded", "true");
  const open = openFixes();
  show(id ?? (open.length === 0 ? NEW : open.length === 1 ? open[0].id : LIST));
  return true;
}

function closeFixChat({ giveBack = true } = {}) {
  if (!isOpen()) return;
  if (enlarged !== null) shrink();
  drafts.set(view, ui.field.value);
  // The box keeps showing nothing while closed, so the drafts alone say whether words are unsent.
  ui.field.value = "";
  view = null;
  justSaved = null;
  askingToDrop = false;
  const hadFocus = ui.panel.contains(document.activeElement);
  ui.panel.hidden = true;
  ui.scrim.hidden = true;
  ui.open.setAttribute("aria-expanded", "false");
  if (hadFocus && giveBack && lastFocus?.isConnected) lastFocus.focus({ preventScroll: true });
  lastFocus = null;
  drawAll();
  readLater();
}

function wrenchIcon() {
  const space = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(space, "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  const shape = document.createElementNS(space, "path");
  shape.setAttribute("d", "M20 7.6a5.2 5.2 0 0 1-7 5.1L7 18.8a2 2 0 0 1-2.8-2.8l6.1-6a5.2 5.2 0 0 1 6.3-6.8l-3 3 .5 3.2 3.2.5z");
  icon.append(shape);
  return icon;
}

/** Tab stays inside whatever is on top; Escape closes only that, never the screen under it. */
function onKey(event) {
  if (!isOpen()) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (enlarged !== null) shrink();
    else closeFixChat();
    return;
  }
  if (event.key !== "Tab") return;
  const holder = enlarged === null ? ui.panel : ui.viewer;
  const stops = [...holder.querySelectorAll("button, textarea")].filter((each) => !each.disabled && each.getClientRects().length > 0);
  if (stops.length === 0) return;
  const here = stops.indexOf(document.activeElement);
  const next = event.shiftKey ? (here <= 0 ? stops.length - 1 : here - 1) : here === -1 || here === stops.length - 1 ? 0 : here + 1;
  event.preventDefault();
  stops[next].focus();
}

function build() {
  ui.open = button("corner-button glass", "", () => (isOpen() ? closeFixChat() : openFixChat()), "Fix something");
  ui.open.id = "fix-open";
  ui.open.hidden = true;
  ui.open.setAttribute("aria-haspopup", "dialog");
  ui.open.setAttribute("aria-expanded", "false");
  ui.open.append(wrenchIcon());
  document.getElementById("fix-mount").append(ui.open);

  ui.scrim = make("div", "corner-scrim");
  ui.scrim.hidden = true;
  ui.scrim.addEventListener("click", () => closeFixChat());

  ui.panel = make("section", "fix-chat glass");
  ui.panel.id = "fix-chat";
  ui.panel.hidden = true;
  ui.panel.setAttribute("role", "dialog");
  ui.panel.setAttribute("aria-modal", "true");
  ui.panel.setAttribute("aria-labelledby", "fix-title");
  const head = make("div", "fix-head");
  const words = make("div", "fix-head-words");
  ui.back = button("fix-back", "", () => show(LIST));
  ui.title = make("h2");
  ui.title.id = "fix-title";
  ui.title.tabIndex = -1;
  words.append(ui.back, ui.title);
  head.append(words, button("shut", "", () => closeFixChat(), "Close the fix chat"));
  ui.progress = make("div", "fix-progress");
  ui.status = make("div", "fix-status");
  ui.status.setAttribute("role", "status");
  ui.thread = make("div", "fix-thread");
  ui.list = make("ul", "fix-list");
  ui.lines = make("ul", "fix-lines");
  ui.lines.setAttribute("role", "log");
  ui.lines.setAttribute("aria-label", "This fix's chat");
  ui.pictures = make("div", "fix-pictures");
  ui.unread = make("p", "fix-unread");
  ui.unread.setAttribute("role", "status");
  ui.thread.append(ui.list, ui.lines, ui.unread, ui.pictures);
  ui.actions = make("div", "fix-actions");
  ui.form = make("form", "fix-say");
  ui.field = make("textarea", "fix-field");
  ui.field.rows = 1;
  ui.field.maxLength = 2000;
  ui.field.autocomplete = "off";
  ui.field.enterKeyHint = "send";
  ui.go = make("button", "fix-send", "Send");
  ui.go.type = "submit";
  // Keeps the phone's keyboard up while Send is pressed.
  ui.go.addEventListener("pointerdown", (event) => event.preventDefault());
  ui.form.append(ui.field, ui.go);
  ui.said = make("p", "fix-said");
  ui.said.setAttribute("role", "alert");
  ui.other = button("fix-other", "Something else is off", () => show(NEW));
  ui.panel.append(head, ui.progress, ui.status, ui.thread, ui.actions, ui.form, ui.said, ui.other);

  ui.viewer = make("div", "fix-viewer");
  ui.viewer.hidden = true;
  ui.viewer.setAttribute("role", "dialog");
  ui.viewer.setAttribute("aria-modal", "true");
  ui.viewer.setAttribute("aria-labelledby", "fix-big-name");
  const top = make("div", "fix-viewer-top");
  ui.bigName = make("h2");
  ui.bigName.id = "fix-big-name";
  ui.bigClose = button("shut", "", shrink, "Close the picture");
  ui.big = make("img");
  ui.bigOther = button("fix-quiet", "", () => enlarge(enlarged.kind === "Before" ? "After" : "Before", enlarged.id));
  top.append(ui.bigName, ui.bigClose);
  ui.viewer.append(top, ui.big, ui.bigOther);
  ui.viewer.addEventListener("click", (event) => {
    if (event.target === ui.viewer) shrink();
  });

  ui.toast = make("div", "fix-toast glass");
  ui.toastWords = make("p");
  ui.toastWords.setAttribute("role", "status");
  ui.toastGo = button("fix-quiet", "Refresh now", reload);
  ui.toastGo.hidden = true;
  ui.toast.append(ui.toastWords, ui.toastGo);
  document.body.append(ui.scrim, ui.panel, ui.viewer, ui.toast);

  ui.form.addEventListener("submit", (event) => {
    event.preventDefault();
    send();
  });
  ui.field.addEventListener("input", growField);
  ui.field.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    send();
  });
  liftOverKeyboard(ui.panel);
}

/**
 * `openNow()` says what's up close as { kind, name } (null for the bare stage); `open(place)` brings one back and
 * answers false while it isn't there to open yet.
 */
export function startFixChat(hooks) {
  stage = hooks;
  build();
  window.addEventListener("keydown", onKey, { capture: true });
  document.addEventListener("corner-open", (event) => {
    if (event.detail !== "fix") closeFixChat({ giveBack: false });
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) read();
  });
  const back = takeReturn();
  if (back !== null) reopen(back);
  read();
}
