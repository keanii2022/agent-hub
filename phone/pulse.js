// The pulse (step 96): this Mac's check every 2 hours (RAM, heat, disk, failed
// logins, unknown listeners) and what the crew started since the last one.
// Read-only. The server answers /api/pulse (scripts/hub/pulse.ts). It starts
// itself on import: a button in the More menu opens the sheet, and the More
// button gets an amber dot when the newest pulse flagged something.

import { lineIcon } from "./line-icons.js";

const CANT_REACH_WORDS = "The phone couldn't reach the hub. Try again.";

function element(tag, className = "", text = "") {
  const made = document.createElement(tag);
  if (className !== "") made.className = className;
  if (text !== "") made.textContent = text;
  return made;
}

export const pulseWordsOf = (pulse) => pulse.checks.map((check) => check.words).join(" · ");

export const pulseProblemsOf = (pulse) => (pulse?.checks ?? []).filter((check) => check.problem).map((check) => check.words);

export function pulseWhenOf(at, now = new Date()) {
  const moment = new Date(at);
  const time = moment.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return moment.toDateString() === now.toDateString() ? time : `${moment.toLocaleDateString([], { weekday: "short" })} ${time}`;
}

export function commitsWordsOf(commitsToday) {
  if (commitsToday.length === 0) return "No commits today.";
  return `Commits today: ${commitsToday.map(({ project, count }) => `${project} ${count}`).join(" · ")}`;
}

function latestCardOf(pulse) {
  const card = element("section", "pulse-card");
  const problems = pulseProblemsOf(pulse);
  if (problems.length > 0) {
    card.dataset.flag = "yes";
    const flags = element("ul", "pulse-flags");
    flags.append(...problems.map((words) => element("li", "", words)));
    card.append(flags);
  }
  card.append(element("p", "pulse-when", pulseWhenOf(pulse.at)), element("p", "pulse-words", pulseWordsOf(pulse)));
  card.append(element("h3", "pulse-heading", "Crew since last pulse"));
  if (pulse.crew.length === 0) card.append(element("p", "sheet-said", "The crew didn't start anything."));
  else {
    const list = element("ul", "pulse-crew");
    list.append(...pulse.crew.map((words) => element("li", "", words)));
    card.append(list);
    if (pulse.crewMore > 0) card.append(element("p", "sheet-said", `${pulse.crewMore} older not shown.`));
  }
  const skipped = pulse.skipped ?? [];
  if (skipped.length > 0) {
    card.append(element("h3", "pulse-heading", "Skipped while you were away"));
    const list = element("ul", "pulse-crew");
    list.append(...skipped.map((words) => element("li", "", words)));
    card.append(list);
  }
  card.append(element("p", "pulse-commits", commitsWordsOf(pulse.commitsToday)));
  return card;
}

function earlierOf(pulses) {
  const earlier = element("details", "pulse-earlier");
  earlier.append(element("summary", "", `Earlier (${pulses.length})`));
  const list = element("ul", "pulse-list");
  list.append(
    ...pulses.map((pulse) => {
      const row = element("li", "pulse-row");
      if (pulseProblemsOf(pulse).length > 0) row.dataset.flag = "yes";
      row.append(element("span", "pulse-when", pulseWhenOf(pulse.at)), element("span", "pulse-words", pulseWordsOf(pulse)));
      return row;
    }),
  );
  earlier.append(list);
  return earlier;
}

export function pulseRowsOf({ pulses }) {
  if (pulses.length === 0) return [element("p", "sheet-said", "No pulse yet. The crew clock takes one every 2 hours.")];
  const [latest, ...older] = pulses;
  return older.length === 0 ? [latestCardOf(latest)] : [latestCardOf(latest), earlierOf(older)];
}

async function readPulses() {
  return fetch("/api/pulse", { credentials: "same-origin" })
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => null);
}

function makeSheet(onRead) {
  const sheet = element("div", "sheet");
  sheet.hidden = true;
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");
  sheet.setAttribute("aria-labelledby", "pulse-title");
  const card = element("div", "sheet-card");
  const bar = element("header", "sheet-bar");
  const title = element("h2", "", "Pulse");
  title.id = "pulse-title";
  const close = element("button", "icon");
  close.type = "button";
  close.setAttribute("aria-label", "Close");
  close.title = "Close";
  close.append(lineIcon("close"));
  const body = element("div", "sheet-body");
  bar.append(title, close);
  card.append(bar, body);
  sheet.append(card);
  document.body.append(sheet);

  let returnFocus = null;
  const hide = () => {
    if (sheet.hidden) return;
    sheet.hidden = true;
    returnFocus?.focus();
  };
  close.addEventListener("click", hide);
  sheet.addEventListener("click", (event) => {
    if (event.target === sheet) hide();
  });
  document.addEventListener("keydown", (event) => {
    if (!sheet.hidden && event.key === "Escape") hide();
  });

  return async () => {
    returnFocus = document.activeElement;
    body.replaceChildren(element("p", "sheet-said", "Reading the pulse..."));
    sheet.hidden = false;
    close.focus();
    const read = await readPulses();
    onRead(read);
    if (sheet.hidden) return;
    body.replaceChildren(...(read === null ? [element("p", "sheet-said", CANT_REACH_WORDS)] : pulseRowsOf(read)));
    body.scrollTop = 0;
  };
}

function startPulse() {
  // The sheet's own look; index.html stays as it is.
  const look = element("link");
  look.rel = "stylesheet";
  look.href = "/phone/pulse.css";
  document.head.append(look);

  const button = element("button", "icon");
  button.id = "pulse";
  button.type = "button";
  button.setAttribute("aria-label", "Pulse");
  button.title = "Pulse";
  button.append(lineIcon("ask"));
  document.getElementById("more-menu")?.append(button);

  const flag = (read) => {
    if (read === null) return;
    const flagged = pulseProblemsOf(read.pulses[0]).length > 0;
    for (const target of [button, document.getElementById("more")]) {
      if (flagged) target?.setAttribute("data-pulse", "flagged");
      else target?.removeAttribute("data-pulse");
    }
  };
  button.addEventListener("click", makeSheet(flag));
  readPulses().then(flag);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") readPulses().then(flag);
  });
}

if (typeof document !== "undefined") startPulse();
