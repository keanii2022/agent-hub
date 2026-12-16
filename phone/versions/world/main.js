// Afterglow: wires the hub's reads to the hallway, the glow, the floating
// wins and the glass sheets. Pairing and the Face ID lock stay the main hub's
// job; this page only says so, or takes a pair code.

import { onlineOf, startBuddies } from "./buddies.js";
import { startTable } from "./card.js";
import { startChips } from "./chips.js";
import { makeSheet } from "./glass.js";
import { pairWithCode, startHub } from "./hub.js";
import { startPlaces } from "./places.js";
import { startSpace } from "./space.js";
import { startTalk } from "./talk.js";
import { chipWordsOf, lineOf, markRead, needsAnswer, placesOf, progressChipsOf, readVisits } from "./visits.js";

const $ = (id) => document.getElementById(id);
const NUMBER_WORDS = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
const MOMENT_SHOWN_MS = 14_000;
const EMPTY_SHEET_CLOSES_MS = 1200;

const read = readVisits();
let places = [];
let line = [];
// Things that just happened while the page was open: answers Keani sent, and
// crew members signing on to a project. Each floats up as a chip for a moment.
const moments = [];
let onBefore = null;
// Set while one sheet hands over to another, so closing the first doesn't step the history back.
let switching = false;

const space = startSpace($("space"));
const chips = startChips($("chips"));

function sheetOpened() {
  if (history.state?.sheet === true) return;
  history.pushState({ sheet: true }, "");
}

function sheetClosed() {
  if (switching) return;
  if (history.state?.sheet === true) history.back();
  hub.refresh("houses");
}

const yes = makeSheet($("yes"), { id: "yes", title: "For you", closed: sheetClosed });
const talk = startTalk($("talk"), { changed: () => hub.refresh("houses"), closed: sheetClosed });
const placesSheet = startPlaces($("places"), { talk: (where) => openTalk(where), closed: sheetClosed });
const crewSheet = startBuddies($("crew"), { talk: (where) => openTalk(where), closed: sheetClosed });
const sheets = [yes, talk, placesSheet, crewSheet];

/** Opens one sheet, closing any other without stepping back through the history. */
function openSheet(open) {
  switching = true;
  for (const sheet of sheets) sheet.hide();
  switching = false;
  sheetOpened();
  open();
}

const openTalk = (where) => openSheet(() => talk.open(where));

const table = startTable(yes.body, {
  talk: (where) => openTalk(where),
  refresh: (kind) => hub.refresh(kind),
  shown: (visit) => {
    if (visit !== null || !yes.isOpen()) return;
    setTimeout(() => {
      if (table.current() === null) yes.hide();
    }, EMPTY_SHEET_CLOSES_MS);
  },
  markRead: (key) => {
    markRead(read, key);
    render(hub.picture);
  },
  won: (words) => {
    addMoment(words, "you");
    render(hub.picture);
  },
});

function openYes(key = null) {
  openSheet(() => yes.open());
  table.show(line, hub.picture);
  if (key !== null) table.focus(key);
}

const numberWords = (count) => NUMBER_WORDS[count] ?? String(count);

function namesOf(visits) {
  const names = [...new Set(visits.map((visit) => visit.name))];
  if (names.length <= 1) return names[0] ?? "";
  const shown = names.slice(0, 3);
  const more = names.length - shown.length;
  return more > 0 ? `${shown.join(", ")} and ${more} more` : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
}

/** The one big line, the words under it and the one thing to press. */
function moodOf(picture) {
  const waiting = line.filter(needsAnswer);
  if (picture.offline && (picture.houses ?? []).length === 0) return { mood: "quiet", headline: "Can't reach the hub.", sub: "It'll pick up when the Mac is back.", go: null };
  if (waiting.length === 1) {
    const [visit] = waiting;
    const headline = { ask: `${visit.name} needs your yes.`, approval: `${visit.name} is waiting on you.`, handoff: "A job wants to start." }[visit.kind];
    const about = visit.kind === "ask" ? visit.ask.title : visit.kind === "approval" ? visit.approval.plain : visit.handoff.job ?? visit.handoff.text;
    return { mood: "needs-you", headline, sub: [about, visit.project].filter(Boolean).join(" · "), go: { words: "Take a look", press: () => openYes(visit.key) } };
  }
  if (waiting.length > 1) {
    return { mood: "needs-you", headline: `${numberWords(waiting.length)} things want your yes.`, sub: `From ${namesOf(waiting)}.`, go: { words: `Start with ${waiting[0].name}`, press: () => openYes(waiting[0].key) } };
  }
  const online = [...onlineOf(places)];
  if (online.length > 0) {
    const [, place] = online[0];
    const others = online.length - 1;
    return { mood: "working", headline: "The crew's on it.", sub: `${place.line} on ${place.project}${others > 0 ? `, and ${others} more at work` : ""}.`, go: { words: "Talk to the crew", press: () => openTalk({ crew: true }) } };
  }
  return { mood: "quiet", headline: "All quiet.", sub: "Nothing needs you. Wins float in here.", go: { words: "Talk to the crew", press: () => openTalk({ crew: true }) } };
}

let goPress = null;

function drawGlow(picture) {
  const { mood, headline, sub, go } = moodOf(picture);
  const waiting = line.filter(needsAnswer).length;
  const glow = $("glow");
  glow.dataset.mood = mood;
  $("glow-count").textContent = waiting > 0 ? String(waiting) : "";
  glow.setAttribute("aria-label", waiting > 0 ? `${waiting} waiting on you. Open the first` : line.length > 0 ? "Open what the crew has to show" : "Open the crew");
  if ($("headline").textContent !== headline) $("headline").textContent = headline;
  $("subline").textContent = sub;
  $("go").hidden = go === null;
  if (go !== null) $("go").textContent = go.words;
  goPress = go?.press ?? null;
}

function addMoment(words, kind) {
  moments.unshift({ key: `moment:${Date.now()}:${words}`, words, kind, at: Date.now() });
  setTimeout(() => render(hub.picture), MOMENT_SHOWN_MS + 50);
}

/** A crew member who wasn't on at the last read and is now: they signed on. */
function noticeSignOns(picture) {
  const on = onlineOf(places);
  if (onBefore !== null) {
    for (const [agent, place] of on) {
      if (onBefore.has(agent)) continue;
      const name = picture.hall?.roster?.find((member) => member.agent === agent)?.name ?? agent;
      addMoment(`${name} signed on · ${place.project}`, "online");
    }
  }
  onBefore = new Set(on.keys());
}

function drawChips() {
  const now = Date.now();
  while (moments.length > 0 && now - moments.at(-1).at > MOMENT_SHOWN_MS) moments.pop();
  const reports = line.filter((visit) => !needsAnswer(visit)).map((visit) => ({ key: visit.key, words: chipWordsOf(visit), kind: visit.kind === "fault" ? "alert" : "win", onTap: () => openYes(visit.key) }));
  const progress = progressChipsOf(places).map((chip) => ({ key: chip.key, words: chip.words, kind: "win", onTap: () => openTalk({ project: chip.project }) }));
  const fresh = moments.map((moment) => ({ key: moment.key, words: moment.words, kind: moment.kind, onTap: null }));
  chips.show([...fresh, ...reports, ...progress]);
}

function placeFocus() {
  const box = $("glow").getBoundingClientRect();
  if (box.width === 0) return;
  space.setFocus((box.left + box.width / 2) / window.innerWidth, (box.top + box.height / 2) / window.innerHeight);
}

function render(picture) {
  $("pair").hidden = true;
  $("home").hidden = false;
  line = lineOf(picture, read);
  places = placesOf(picture, line);
  space.setDoors(places);
  if (!picture.offline && picture.houses !== null) noticeSignOns(picture);
  drawGlow(picture);
  drawChips();
  const online = onlineOf(places).size;
  $("online-words").textContent = online > 0 ? `${online} on now` : "Crew";
  $("crew-open").dataset.online = online > 0 ? "yes" : "no";
  $("offline").hidden = !picture.offline;
  if (yes.isOpen()) table.show(line, picture);
  placesSheet.show(picture, places);
  crewSheet.show(picture, places);
  placeFocus();
}

function problem(kind) {
  if (kind === "offline") {
    $("offline").hidden = false;
    return;
  }
  hub.stop();
  $("home").hidden = true;
  $("pair").hidden = false;
  $("pair-locked").hidden = kind !== "locked";
  $("pair-code").hidden = kind === "locked";
  $("pair-words").textContent = kind === "locked" ? "The hub is locked. Unlock it with Face ID in the main hub, then come back." : "On the Mac, run npm run hub:phone -- pair, then type the 6-digit code here.";
}

const hub = startHub({ changed: render, problem });

$("glow").addEventListener("click", () => {
  const first = line.find(needsAnswer) ?? line[0];
  if (first !== undefined) openYes(first.key);
  else openSheet(() => crewSheet.open(hub.picture, places));
});
$("go").addEventListener("click", () => goPress?.());
$("places-open").addEventListener("click", () => openSheet(() => placesSheet.open(hub.picture, places)));
$("crew-open").addEventListener("click", () => openSheet(() => crewSheet.open(hub.picture, places)));
$("talk-open").addEventListener("click", () => openTalk({ crew: true }));
window.addEventListener("resize", placeFocus);

window.addEventListener("popstate", () => {
  switching = true;
  for (const sheet of sheets) sheet.hide();
  switching = false;
  hub.refresh("houses");
});

$("pair-code").addEventListener("submit", async (event) => {
  event.preventDefault();
  const said = $("pair-said");
  said.textContent = "Pairing…";
  const outcome = await pairWithCode($("code-field").value);
  if (!outcome.paired) {
    said.textContent = outcome.reason;
    return;
  }
  said.textContent = "";
  hub.begin();
});

hub.begin();
