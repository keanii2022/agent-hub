// The money crew's shelf (step 95): what the crew learned, made and saved,
// newest first, and how much of the shelf's cap it uses. Read-only. The server
// answers /api/shelf (scripts/hub/phone-shelf.ts). It starts itself on import:
// a button in the More menu opens the sheet.

import { lineIcon } from "./line-icons.js";

const CANT_REACH_WORDS = "The phone couldn't reach the hub. Try again.";
const SECTIONS = [
  { part: "learned", heading: "Learned", empty: "Nothing learned yet." },
  { part: "made", heading: "Made", empty: "Nothing made yet." },
  { part: "research", heading: "Research", empty: "No research saved." },
];

function element(tag, className = "", text = "") {
  const made = document.createElement(tag);
  if (className !== "") made.className = className;
  if (text !== "") made.textContent = text;
  return made;
}

export function sizeWordsOf(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${Math.round(bytes / (1024 * 1024))} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

export function shelfUseWordsOf({ usedBytes, capBytes, overCap }) {
  const used = `${sizeWordsOf(usedBytes)} of ${sizeWordsOf(capBytes)} used.`;
  return overCap ? `${used} Over the cap: summaries and made work are never dropped on their own, so clear some by hand.` : used;
}

function meterOf(shelf) {
  const meter = element("div", "shelf-meter");
  if (shelf.overCap) meter.dataset.over = "yes";
  const bar = element("span", "shelf-meter-bar");
  bar.setAttribute("aria-hidden", "true");
  const fill = element("i");
  fill.style.width = `${Math.round(Math.min(shelf.usedBytes / shelf.capBytes, 1) * 100)}%`;
  bar.append(fill);
  meter.append(bar, element("p", "shelf-meter-words", shelfUseWordsOf(shelf)));
  return meter;
}

function itemOf(item, part) {
  const row = element("li", "shelf-item");
  const top = element("p", "shelf-top");
  const day = new Date(item.at).toLocaleDateString([], { month: "short", day: "numeric" });
  top.append(element("span", "shelf-name", item.name), element("span", "shelf-when", part === "research" ? `${sizeWordsOf(item.bytes)} · ${day}` : day));
  row.append(top);
  if (item.gist) row.append(element("p", "shelf-gist", item.gist));
  return row;
}

export function shelfRowsOf(shelf) {
  if (!shelf.set) return [element("p", "sheet-said", "The crew has no shelf yet. Run npm run money:setup to make one.")];
  const rows = [meterOf(shelf)];
  for (const { part, heading, empty } of SECTIONS) {
    const { items, more } = shelf[part];
    rows.push(element("h3", "shelf-heading", heading));
    if (items.length === 0) {
      rows.push(element("p", "sheet-said", empty));
      continue;
    }
    const list = element("ul", "shelf-list");
    list.append(...items.map((item) => itemOf(item, part)));
    rows.push(list);
    if (more > 0) rows.push(element("p", "sheet-said", `${more} older not shown.`));
  }
  return rows;
}

function makeSheet() {
  const sheet = element("div", "sheet");
  sheet.hidden = true;
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");
  sheet.setAttribute("aria-labelledby", "shelf-title");
  const card = element("div", "sheet-card");
  const bar = element("header", "sheet-bar");
  const title = element("h2", "", "Shelf");
  title.id = "shelf-title";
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
    body.replaceChildren(element("p", "sheet-said", "Reading the shelf..."));
    sheet.hidden = false;
    close.focus();
    const shelf = await fetch("/api/shelf", { credentials: "same-origin" })
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null);
    if (sheet.hidden) return;
    body.replaceChildren(...(shelf === null ? [element("p", "sheet-said", CANT_REACH_WORDS)] : shelfRowsOf(shelf)));
    body.scrollTop = 0;
  };
}

function startShelf() {
  // The sheet's own look; index.html stays as it is.
  const look = element("link");
  look.rel = "stylesheet";
  look.href = "/phone/shelf.css";
  document.head.append(look);

  const show = makeSheet();
  const button = element("button", "icon");
  button.id = "shelf";
  button.type = "button";
  button.setAttribute("aria-label", "Shelf");
  button.title = "Shelf";
  button.append(lineIcon("picture"));
  document.getElementById("more-menu")?.append(button);
  button.addEventListener("click", show);
}

if (typeof document !== "undefined") startShelf();
