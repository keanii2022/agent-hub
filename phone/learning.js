// The Learning sheet (step 113): each crew member's dated learning log with
// its sources, and the files they kept (opened, downloaded, pictures shown in
// place), then the hub report. Read-only. The server answers /api/learning,
// /api/learning/file/... and /api/hub-report (scripts/hub/phone-learning.ts).
// It starts itself on import: a button in the More menu opens the sheet.

import { lineIcon } from "./line-icons.js";
import { sizeWordsOf } from "./shelf.js";

const CANT_REACH_WORDS = "The phone couldn't reach the hub. Try again.";
const PICTURE = /\.(png|jpe?g|gif|webp|svg)$/i;
const LINK = /https?:\/\/[^\s<>()\]]+[^\s<>()\].,;:!?'"]/g;
const KIND_HEADINGS = { research: "Research", summary: "Summaries", creation: "Made" };
const LABEL_LETTERS_AT_MOST = 80;

function element(tag, className = "", text = "") {
  const made = document.createElement(tag);
  if (className !== "") made.className = className;
  if (text !== "") made.textContent = text;
  return made;
}

/** What one tap names, for the owner's log: the button's id (or its words) and label, and the screen it was on; null when it wasn't a button. */
export function tapOf(target, screen) {
  const button = typeof target?.closest === "function" ? target.closest("button, [role='button'], a[href]") : null;
  if (button === null) return null;
  const label = (button.getAttribute("aria-label") || button.dataset?.label || button.title || button.textContent || "").replace(/\s+/g, " ").trim().slice(0, LABEL_LETTERS_AT_MOST);
  const id = button.id || label;
  if (id === "") return null;
  const sheet = button.closest("[role='dialog'], [role='alertdialog']");
  const title = sheet?.getAttribute("aria-labelledby") ? document.getElementById(sheet.getAttribute("aria-labelledby"))?.textContent : null;
  return { button: id, label: label || id, screen: title ? `${screen}/${title.trim()}` : screen };
}

/** Where the phone reads a member's file; `download` asks for it saved, not shown. */
export function fileAddressOf(agent, path, download = false) {
  const address = `/api/learning/file/${encodeURIComponent(agent)}/${path.split("/").map(encodeURIComponent).join("/")}`;
  return download ? `${address}?download=1` : address;
}

/** Text with its web links made clickable, built from nodes so nothing in it is read as markup. */
export function linkedTextOf(text) {
  const paragraph = element("p", "learning-text");
  let from = 0;
  for (const found of text.matchAll(LINK)) {
    paragraph.append(text.slice(from, found.index));
    const link = element("a", "", found[0]);
    link.href = found[0];
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    paragraph.append(link);
    from = found.index + found[0].length;
  }
  paragraph.append(text.slice(from));
  return paragraph;
}

function fileRowOf(agent, file) {
  const row = element("li", "shelf-item");
  const top = element("p", "shelf-top");
  const day = new Date(file.at).toLocaleDateString([], { month: "short", day: "numeric" });
  top.append(element("span", "shelf-name", file.path.slice(file.path.indexOf("/") + 1)), element("span", "shelf-when", `${sizeWordsOf(file.bytes)} · ${day}`));
  row.append(top);
  if (PICTURE.test(file.path)) {
    const picture = element("img", "learning-picture");
    picture.src = fileAddressOf(agent, file.path);
    picture.alt = file.path;
    picture.loading = "lazy";
    row.append(picture);
  }
  const links = element("p", "learning-links");
  const open = element("a", "", "Open");
  open.href = fileAddressOf(agent, file.path);
  open.target = "_blank";
  open.rel = "noopener";
  const save = element("a", "", "Download");
  save.href = fileAddressOf(agent, file.path, true);
  save.download = "";
  links.append(open, save);
  row.append(links);
  return row;
}

export function memberRowsOf(member) {
  const rows = [element("h3", "shelf-heading", member.agent)];
  if (member.entries.length === 0 && member.files.length === 0) return [...rows, element("p", "sheet-said", "Nothing learned yet.")];
  if (member.entries.length > 0) {
    const list = element("ul", "shelf-list");
    for (const entry of member.entries) {
      const row = element("li", "shelf-item");
      row.append(element("p", "shelf-when", entry.date), linkedTextOf(entry.text));
      list.append(row);
    }
    rows.push(list);
    if (member.moreEntries > 0) rows.push(element("p", "sheet-said", `${member.moreEntries} older entries not shown.`));
  }
  for (const [kind, heading] of Object.entries(KIND_HEADINGS)) {
    const files = member.files.filter((file) => file.kind === kind);
    if (files.length === 0) continue;
    const list = element("ul", "shelf-list");
    list.append(...files.map((file) => fileRowOf(member.agent, file)));
    rows.push(element("p", "learning-kind", heading), list);
  }
  if (member.moreFiles > 0) rows.push(element("p", "sheet-said", `${member.moreFiles} older files not shown.`));
  return rows;
}

export function learningRowsOf(learning) {
  if (learning.crew.length === 0) return [element("p", "sheet-said", "Nothing learned yet.")];
  return learning.crew.flatMap(memberRowsOf);
}

const percentOf = (rate) => (rate === null ? "none finished" : `${Math.round(rate * 100)}% ok`);
const durationOf = (ms) => (ms < 60000 ? `${Math.round(ms / 1000)}s` : `${Math.round(ms / 60000)} min`);
const dayOf = (at) => new Date(at).toLocaleDateString([], { month: "short", day: "numeric" });

function listOf(lines, empty) {
  if (lines.length === 0) return element("p", "sheet-said", empty);
  const list = element("ul", "learning-report");
  list.append(...lines.map((line) => element("li", "", line)));
  return list;
}

export function reportRowsOf(report) {
  const { health, usage } = report;
  return [
    element("h3", "shelf-heading", "Hub report"),
    element("p", "sheet-said", `Last 30 days: ${usage.taps} taps, ${usage.messages} messages.`),
    element("p", "learning-kind", "Runs"),
    listOf(health.jobs.map((job) => `${job.job}: ${job.runs} runs, ${percentOf(job.successRate)}, ${durationOf(job.averageMs)} on average`), "No runs logged yet."),
    element("p", "learning-kind", "Commonest failures"),
    listOf(health.failures.map((failure) => `${failure.count}× ${failure.words}`), "No failures logged."),
    element("p", "learning-kind", "Longest waits on you"),
    listOf(health.longestWaits.map((wait) => `${durationOf(wait.waitedMs)} · ${wait.project}: ${wait.words}`), "No waits logged."),
    element("p", "learning-kind", "Buttons you use"),
    listOf(usage.used.map((button) => `${button.count}× ${button.label} · last ${dayOf(button.lastAt)}`), "No taps logged yet."),
    element("p", "learning-kind", "Buttons never used"),
    listOf(usage.taps === 0 ? [] : usage.neverUsed.map((button) => button.label), usage.taps === 0 ? "Shows once taps are logged." : "Every button got used."),
    element("p", "learning-kind", "You keep typing (could be a button)"),
    listOf(usage.typedOften.map((phrase) => `${phrase.count}× "${phrase.words}"`), "Nothing repeated yet."),
  ];
}

function makeSheet() {
  const sheet = element("div", "sheet");
  sheet.hidden = true;
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");
  sheet.setAttribute("aria-labelledby", "learning-title");
  const card = element("div", "sheet-card");
  const bar = element("header", "sheet-bar");
  const title = element("h2", "", "Learning");
  title.id = "learning-title";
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

  const read = (path) =>
    fetch(path, { credentials: "same-origin" })
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null);

  return async () => {
    returnFocus = document.activeElement;
    body.replaceChildren(element("p", "sheet-said", "Reading what the crew learned..."));
    sheet.hidden = false;
    close.focus();
    const [learning, report] = await Promise.all([read("/api/learning"), read("/api/hub-report")]);
    if (sheet.hidden) return;
    if (learning === null && report === null) {
      body.replaceChildren(element("p", "sheet-said", CANT_REACH_WORDS));
      return;
    }
    body.replaceChildren(
      ...(learning === null ? [element("p", "sheet-said", CANT_REACH_WORDS)] : learningRowsOf(learning)),
      ...(report === null ? [element("p", "sheet-said", CANT_REACH_WORDS)] : reportRowsOf(report)),
    );
    body.scrollTop = 0;
  };
}

function startLearning() {
  const look = element("link");
  look.rel = "stylesheet";
  look.href = "/phone/learning.css";
  document.head.append(look);

  const show = makeSheet();
  const button = element("button", "icon");
  button.id = "learning";
  button.type = "button";
  button.setAttribute("aria-label", "Learning");
  button.title = "Learning";
  button.append(lineIcon("book"));
  document.getElementById("more-menu")?.append(button);
  button.addEventListener("click", show);
}

if (typeof document !== "undefined") startLearning();
