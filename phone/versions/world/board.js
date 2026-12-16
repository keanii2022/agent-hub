// The departure board: the whole operation at a glance, the way a station
// shows it. Lines are the projects (tap one to talk to its crew), freight is
// the money crew's lanes, the manifest is the crew and what they've learned,
// the engine is the hub itself. Read-only except for opening a talk.

import { faceCanvas } from "./crew.js";

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

function make(tag, className = "", words = "") {
  const made = document.createElement(tag);
  if (className !== "") made.className = className;
  if (words !== "") made.textContent = words;
  return made;
}

/** Split-flap letters: each new word flips in once; the same word stays still. */
function flap(element, words, tone = "") {
  element.dataset.tone = tone;
  if (element.dataset.words === words) return;
  element.dataset.words = words;
  element.replaceChildren();
  [...words].forEach((letter, index) => {
    const cell = make("span", "flap-cell", letter === " " ? " " : letter);
    if (!reducedMotion.matches) cell.style.animationDelay = `${Math.min(index, 14) * 28}ms`;
    element.append(cell);
  });
  element.setAttribute("aria-label", words);
}

const STATE_WORDS = { working: "ON THE MOVE", "needs-you": "WAITING ON YOU", idle: "IN THE STATION", dark: "NO SIGNAL" };

function money(amount) {
  if (amount === null || amount === undefined) return "";
  return `${amount < 0 ? "-" : ""}$${Math.abs(amount).toLocaleString()}`;
}

export function startBoard(sheet, { talk, closed }) {
  const close = make("button", "talk-close", "Done");
  close.type = "button";
  const title = make("h2", "board-title", "Departures");
  title.id = "board-title";
  const clock = make("p", "board-clock");
  const top = make("header", "board-top");
  const heading = make("div", "");
  heading.append(title, clock);
  top.append(heading, close);
  const body = make("div", "board-body");
  const panel = make("div", "board-panel");
  panel.append(top, body);
  sheet.replaceChildren(panel);
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");
  sheet.setAttribute("aria-labelledby", "board-title");

  const rows = new Map();
  let open = false;

  function section(key, words) {
    let found = rows.get(`section:${key}`);
    if (found === undefined) {
      found = make("section", "board-section");
      found.append(make("h3", "board-heading", words), make("div", "board-rows"));
      rows.set(`section:${key}`, found);
    }
    return found;
  }

  function lineRow(key, onTap) {
    let found = rows.get(key);
    if (found === undefined) {
      const element = make(onTap === null ? "div" : "button", "board-row");
      if (onTap !== null) {
        element.type = "button";
        element.addEventListener("click", onTap);
      }
      const name = make("span", "board-name");
      const words = make("span", "board-words");
      const state = make("span", "board-state");
      element.append(name, words, state);
      found = { element, name, words, state };
      rows.set(key, found);
    }
    return found;
  }

  function show(picture, station) {
    if (!open) return;
    clock.textContent = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const parts = [];

    const lines = section("lines", "Lines");
    const lineRows = [];
    for (const town of station.towns) {
      const row = lineRow(`line:${town.project}`, () => talk({ project: town.project }));
      row.element.dataset.light = town.light;
      row.name.textContent = town.project;
      row.words.textContent = town.line;
      flap(row.state, STATE_WORDS[town.light] ?? "", town.light === "idle" ? "quiet" : "");
      row.element.setAttribute("aria-label", `${town.project}: ${town.line}. Talk to its crew`);
      lineRows.push(row.element);
    }
    const train = lineRow("line:train", () => talk({ train: true }));
    train.name.textContent = "The whole train";
    train.words.textContent = picture.hall?.answering ? "The crew is talking" : "Talk to everyone at once";
    flap(train.state, picture.hall?.answering ? "TALKING" : "ALL ABOARD");
    train.element.setAttribute("aria-label", "The whole train: talk to everyone at once");
    lineRows.push(train.element);
    lines.lastChild.replaceChildren(...lineRows);
    parts.push(lines);

    const freight = section("freight", "Freight · the money crew");
    const lanes = picture.money?.lanes ?? [];
    const freightRows = lanes.map((lane) => {
      const row = lineRow(`lane:${lane.name}`, null);
      row.name.textContent = lane.name;
      const next = lane.next === null ? "" : `next: ${lane.next.who} ${lane.next.what}`;
      const yours = lane.yours > 0 ? `${lane.yours} for you` : "";
      row.words.textContent = [lane.profit === null ? "" : `${money(lane.profit)} profit`, next, yours].filter(Boolean).join(" · ") || "Nothing moving yet";
      flap(row.state, String(lane.status ?? "").toUpperCase());
      return row.element;
    });
    if (freightRows.length === 0) freightRows.push(make("p", "board-empty", picture.money === null ? "Can't read the money crew yet." : "No freight lanes set up yet."));
    freight.lastChild.replaceChildren(...freightRows);
    parts.push(freight);

    const manifest = section("crew", "Manifest · the crew");
    const learning = new Map((picture.learning?.crew ?? []).map((member) => [member.agent, member]));
    const whiteboard = new Map((picture.whiteboard?.crew ?? []).map((member) => [member.agent, member]));
    const crewRows = (picture.hall?.roster ?? []).map((member) => {
      const row = lineRow(`crew:${member.agent}`, null);
      row.name.replaceChildren(faceCanvas(member.agent, 2), make("span", "", member.name));
      const learned = learning.get(member.agent);
      const lesson = learned?.entries?.[0];
      const latest = learned?.proof?.latest;
      const goals = whiteboard.get(member.agent)?.goals ?? [];
      const said = [
        member.role,
        lesson ? `learned ${lesson.topic}` : "no lessons yet",
        goals.length > 0 ? `${goals.filter((goal) => goal.done >= goal.steps).length}/${goals.length} goals` : "",
      ].filter(Boolean);
      row.words.textContent = said.join(" · ");
      flap(row.state, latest ? `CHECK ${latest.passed}/${latest.total}` : "NO CHECK YET", latest ? "" : "quiet");
      return row.element;
    });
    if (crewRows.length === 0) crewRows.push(make("p", "board-empty", "The crew list hasn't come in yet."));
    manifest.lastChild.replaceChildren(...crewRows);
    parts.push(manifest);

    const engine = section("engine", "Engine · the hub");
    const faults = picture.workshop?.items ?? [];
    const row = lineRow("engine", null);
    row.name.textContent = "Hub";
    row.words.textContent = picture.workshop === null ? "Can't read the engine yet." : faults.length === 0 ? "Nothing failing right now." : faults.map((fault) => fault.title).slice(0, 3).join(" · ");
    flap(row.state, faults.length === 0 ? "RUNNING SMOOTH" : `${faults.length} ${faults.length === 1 ? "FAULT" : "FAULTS"}`);
    row.element.dataset.light = faults.length === 0 ? "idle" : "needs-you";
    engine.lastChild.replaceChildren(row.element);
    parts.push(engine);

    if (parts.some((part, index) => body.children[index] !== part)) body.replaceChildren(...parts);
  }

  function hide() {
    if (!open) return;
    open = false;
    sheet.hidden = true;
    closed();
  }
  close.addEventListener("click", hide);
  sheet.addEventListener("keydown", (event) => {
    if (event.key === "Escape") hide();
  });

  return {
    open(picture, station) {
      open = true;
      sheet.hidden = false;
      show(picture, station);
      close.focus({ preventScroll: true });
    },
    show,
    hide,
    isOpen: () => open,
  };
}
