// Night Train: wires the hub's reads to the car, the table, the board and
// the talks. Pairing and the Face ID lock stay the main hub's job; this page
// only says so, or takes a pair code.

import { startBoard } from "./board.js";
import { startTable } from "./card.js";
import { pairWithCode, startHub } from "./hub.js";
import { startScene } from "./scene.js";
import { startTalk } from "./talk.js";
import { lineOf, markRead, readVisits, townsOf } from "./visits.js";

const $ = (id) => document.getElementById(id);

const read = readVisits();
let towns = [];
let passing = null;
// Set while one sheet hands over to another, so closing the first doesn't step the history back.
let switching = false;

const scene = startScene($("car"), (town) => {
  passing = town?.project ?? null;
  showCaption();
});

function showCaption() {
  const caption = $("passing");
  if (towns.length === 0) {
    caption.disabled = true;
    caption.dataset.light = "dark";
    caption.textContent = "No projects on this line yet";
    caption.removeAttribute("aria-label");
    return;
  }
  // Between two towns the last one's words stay up.
  const town = towns.find((each) => each.project === passing);
  if (town === undefined) return;
  caption.disabled = false;
  caption.dataset.light = town.light;
  const name = document.createElement("b");
  name.textContent = town.project;
  caption.replaceChildren(document.createTextNode("Passing "), name, document.createTextNode(` · ${town.line}`));
  caption.setAttribute("aria-label", `Passing ${town.project}: ${town.line}. Talk to its crew`);
}

function sheetOpened() {
  if (history.state?.sheet === true) return;
  history.pushState({ sheet: true }, "");
}

function sheetClosed() {
  if (switching) return;
  if (history.state?.sheet === true) history.back();
  hub.refresh("houses");
}

const talk = startTalk($("talk"), { changed: () => hub.refresh("houses"), closed: sheetClosed });
const board = startBoard($("board"), {
  talk: (where) => openTalk(where),
  closed: sheetClosed,
});

function openTalk(where) {
  switching = true;
  board.hide();
  switching = false;
  sheetOpened();
  talk.open(where);
}

const table = startTable($("table"), {
  talk: (where) => openTalk(where),
  refresh: (kind) => hub.refresh(kind),
  seat: (visit) => scene.seat(visit),
  markRead: (key) => markRead(read, key),
});

function render(picture) {
  $("pair").hidden = true;
  $("ride").hidden = false;
  const line = lineOf(picture, read);
  towns = townsOf(picture, line);
  scene.setTowns(towns);
  $("car").setAttribute("aria-label", carWordsOf(picture, towns));
  showCaption();
  table.show(line, picture);
  board.show(picture, { towns });
  const waiting = towns.filter((town) => town.light === "needs-you").length;
  $("board-open").dataset.waiting = waiting > 0 ? "yes" : "no";
  $("offline").hidden = !picture.offline;
}

/** What the car shows, in words, for screen readers. */
function carWordsOf(picture, list) {
  const nameOf = (agent) => picture.hall?.roster?.find((member) => member.agent === agent)?.name ?? agent;
  const busy = list.filter((town) => town.worker !== null).slice(0, 2).map((town) => `${nameOf(town.worker)} is working on ${town.project}`);
  const working = busy.length === 0 ? "Nobody is working right now." : `${busy.join(". ")}.`;
  return `The lounge car. Each town out the window is a project, lit by what its crew is doing. ${working}`;
}

function problem(kind) {
  if (kind === "offline") {
    $("offline").hidden = false;
    return;
  }
  hub.stop();
  $("ride").hidden = true;
  $("pair").hidden = false;
  $("pair-locked").hidden = kind !== "locked";
  $("pair-code").hidden = kind === "locked";
  $("pair-words").textContent = kind === "locked" ? "The hub is locked. Unlock it with Face ID in the main hub, then come back." : "This phone isn't on the train yet. On the Mac, run npm run hub:phone -- pair and type the 6-digit code here.";
}

const hub = startHub({ changed: render, problem });

$("board-open").addEventListener("click", () => {
  sheetOpened();
  board.open(hub.picture, { towns });
});
$("passing").addEventListener("click", () => {
  if (passing !== null) openTalk({ project: passing });
});

window.addEventListener("popstate", () => {
  switching = true;
  board.hide();
  talk.hide();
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
