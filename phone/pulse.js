// The pulse (step 96): this Mac's check every 2 hours (RAM, heat, disk, failed
// logins, unknown listeners) and what the crew started since the last one.
// Read-only. The server answers /api/pulse (scripts/hub/pulse.ts). It starts
// itself on import: a one-line strip on the home screen (and a button in the
// More menu) opens the sheet; the strip re-reads every minute while in view.

import { notionLinkOf } from "./learning.js";
import { lineIcon } from "./line-icons.js";

const STRIP_READS_EVERY_MS = 60_000;
const SKIPPED_GROUPS_SHOWN = 3;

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

export function timesOf(count) {
  if (count <= 1) return "";
  return count === 2 ? "twice" : `${count} times`;
}

function countedListOf(groups, countWords) {
  const list = element("ul", "pulse-groups");
  list.append(
    ...groups.map(({ words, count }) => {
      const row = element("li");
      row.append(element("span", "", words));
      const times = countWords(count);
      if (times !== "") row.append(element("span", "pulse-times", times));
      return row;
    }),
  );
  return list;
}

function latestCardOf(pulse, glance) {
  const card = element("section", "pulse-card");
  const problems = pulseProblemsOf(pulse);
  if (problems.length > 0) {
    card.dataset.flag = "yes";
    const flags = element("ul", "pulse-flags");
    flags.append(...problems.map((words) => element("li", "", words)));
    card.append(flags);
  }
  card.append(element("p", "pulse-when", `Since the ${pulseWhenOf(pulse.at)} check`));
  if (glance?.needYou > 0) card.append(element("p", "pulse-need", `${glance.needYou} approval${glance.needYou === 1 ? "" : "s"} waiting on you`));
  const crew = glance?.crew ?? pulse.crew.map((words) => ({ words, count: 1 }));
  card.append(element("h3", "pulse-heading", "What the crew did"));
  if (crew.length === 0) card.append(element("p", "sheet-said", "Nothing. Quiet stretch."));
  else card.append(countedListOf(crew, timesOf));
  const skipped = glance?.skipped ?? [];
  if (skipped.length > 0) {
    card.append(element("h3", "pulse-heading", "Skipped while you were away"));
    // The server's group words already carry their counts ("git commands ×4").
    card.append(countedListOf(skipped.slice(0, SKIPPED_GROUPS_SHOWN), () => ""));
    const rest = skipped.slice(SKIPPED_GROUPS_SHOWN);
    if (rest.length > 0) {
      const more = element("details", "pulse-more");
      more.append(element("summary", "", `+${rest.length} more`), countedListOf(rest, () => ""));
      card.append(more);
    }
  }
  card.append(element("p", "pulse-words", pulseWordsOf(pulse)), element("p", "pulse-commits", commitsWordsOf(pulse.commitsToday)));
  return card;
}

function earlierOf(pulses) {
  const earlier = element("details", "pulse-earlier");
  earlier.append(element("summary", "", `Earlier checks (${pulses.length})`));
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

const REPORT_STATUS_WORDS = { new: "Sent", "picked up": "Picked up", fixed: "Fixed", "needs you": "Needs you" };

export const reportStatusWordsOf = (status) => REPORT_STATUS_WORDS[status] ?? "Sent";

/** The owner's problem reports and where each one stands. */
export function reportsCardOf(reports) {
  const card = element("section", "pulse-card pulse-reports");
  card.append(element("h3", "pulse-heading", "Your reports"));
  const list = element("ul", "pulse-groups");
  list.append(
    ...reports.map((report) => {
      const row = element("li", "pulse-report");
      row.dataset.status = report.status;
      row.append(element("span", "pulse-report-text", report.text), element("span", "pulse-times", reportStatusWordsOf(report.status)), element("span", "pulse-report-note", report.note));
      return row;
    }),
  );
  card.append(list);
  return card;
}

export function pulseRowsOf({ pulses, glance, reports = [] }) {
  const notion = notionLinkOf("Progress in Notion");
  const yours = reports.length === 0 ? [] : [reportsCardOf(reports)];
  if (pulses.length === 0) return [element("p", "sheet-said", "No pulse yet. The crew clock takes one every 2 hours."), ...yours, notion];
  const [latest, ...older] = pulses;
  return [latestCardOf(latest, glance), ...yours, notion, ...(older.length === 0 ? [] : [earlierOf(older)])];
}

/** The home strip's words: the server's one line, or the checks when an older hub sends none. */
export const stripWordsOf = (read) => read?.glance?.line ?? (read?.pulses?.[0] ? pulseWordsOf(read.pulses[0]) : "No pulse yet");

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

  const strip = element("button", "pulse-strip");
  strip.id = "pulse-strip";
  strip.type = "button";
  strip.setAttribute("aria-label", "Pulse");
  const stripWords = element("span", "pulse-strip-words", "Reading the pulse...");
  strip.append(stripWords, lineIcon("chevron"));
  document.querySelector("#home > .bar")?.after(strip);

  const show = (read) => {
    if (read === null) return;
    const flagged = pulseProblemsOf(read.pulses[0]).length > 0;
    for (const target of [button, document.getElementById("more")]) {
      if (flagged) target?.setAttribute("data-pulse", "flagged");
      else target?.removeAttribute("data-pulse");
    }
    stripWords.textContent = stripWordsOf(read);
    // Amber when the Mac needs a look, magenta when approvals wait on the owner.
    if (flagged) strip.dataset.flag = "mac";
    else if ((read.glance?.needYou ?? 0) > 0) strip.dataset.flag = "you";
    else delete strip.dataset.flag;
  };
  const open = makeSheet(show);
  button.addEventListener("click", open);
  strip.addEventListener("click", open);
  const refresh = () => {
    if (document.visibilityState === "visible") readPulses().then(show);
  };
  refresh();
  setInterval(refresh, STRIP_READS_EVERY_MS);
  document.addEventListener("visibilitychange", refresh);
}

if (typeof document !== "undefined") startPulse();
