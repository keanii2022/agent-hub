// The hub's workshop (step 141): the heart building on the street. One sheet
// with what's broken or failing in the hub right now (GET /api/workshop, from
// the hub's own logs), a "Fix this" on each that starts a chat with agent-hub's
// crew about it, and a free "Something's off?" box that does the same with the
// owner's own words. Sending opens that chat (by its #hash, as a house link does).
// The owner's own reports also get a "Fixed" tick, which takes them off the list.

import { lineIcon } from "./line-icons.js";

const CANT_REACH_WORDS = "The phone couldn't reach the hub. Try again.";
const WORKSHOP_HOUSE = "agent-hub";

function element(tag, className = "", text = "") {
  const made = document.createElement(tag);
  if (className !== "") made.className = className;
  if (text !== "") made.textContent = text;
  return made;
}

/** "5 min ago", "3 h ago", "2 days ago". */
export function agoOf(at, now) {
  const minutes = Math.max(0, Math.round((now - Date.parse(at)) / 60_000));
  if (Number.isNaN(minutes)) return "";
  if (minutes < 60) return minutes <= 1 ? "just now" : `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

async function post(path, body) {
  const response = await fetch(path, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return response.json();
}

let open = null;

function makeSheet() {
  const sheet = element("div", "sheet workshop-sheet");
  sheet.hidden = true;
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");
  sheet.setAttribute("aria-labelledby", "workshop-title");
  const card = element("div", "sheet-card ws-card");
  const bar = element("header", "sheet-bar");
  const title = element("h2", "", "Workshop");
  title.id = "workshop-title";
  const close = element("button", "icon");
  close.type = "button";
  close.setAttribute("aria-label", "Close the workshop");
  close.title = "Close";
  close.append(lineIcon("close"));
  bar.append(title, close);
  const body = element("div", "sheet-body ws-body");
  const lead = element("p", "ws-lead", "Where the hub gets fixed. This is what's broken or failing right now.");
  const list = element("ul", "ws-list");
  list.setAttribute("aria-label", "What's broken now");
  const said = element("p", "ws-said");
  said.setAttribute("role", "status");
  const off = element("form", "ws-off");
  const offLabel = element("label", "ws-off-label", "Something's off?");
  offLabel.htmlFor = "workshop-off";
  const offField = element("textarea");
  offField.id = "workshop-off";
  offField.rows = 2;
  offField.placeholder = "Say what looks wrong";
  const offSend = element("button", "ws-send", "Send to the crew");
  offSend.type = "submit";
  off.append(offLabel, offField, offSend);
  body.append(lead, list, said, off);
  card.append(bar, body);
  sheet.append(card);
  document.body.append(sheet);

  let returnFocus = null;
  let busy = false;
  const hide = () => {
    if (sheet.hidden) return;
    sheet.hidden = true;
    returnFocus?.focus?.();
  };
  close.addEventListener("click", hide);
  sheet.addEventListener("click", (event) => {
    if (event.target === sheet) hide();
  });
  document.addEventListener("keydown", (event) => {
    if (!sheet.hidden && event.key === "Escape") hide();
  });

  async function start(what, button) {
    if (busy) return;
    busy = true;
    button.disabled = true;
    said.textContent = "";
    const outcome = await post("/api/workshop/fix", what).catch(() => null);
    busy = false;
    button.disabled = false;
    if (outcome?.marked === true) {
      button.closest(".ws-item")?.remove();
      if (list.children.length === 0) list.append(element("li", "ws-empty", "Nothing's broken right now."));
      return;
    }
    if (outcome?.sent !== true) {
      said.textContent = outcome?.reason ?? CANT_REACH_WORDS;
      return;
    }
    offField.value = "";
    sheet.hidden = true;
    location.hash = `#${encodeURIComponent(outcome.house ?? WORKSHOP_HOUSE)}`;
  }

  off.addEventListener("submit", (event) => {
    event.preventDefault();
    start({ text: offField.value }, offSend);
  });

  function itemOf(item, now) {
    const row = element("li", "ws-item");
    const words = element("div", "ws-words");
    words.append(element("p", "ws-title", item.title), element("p", "ws-detail", item.detail), element("p", "ws-when", agoOf(item.lastAt, now)));
    // A usage limit isn't broken, just resting: nothing to fix, so no button.
    if (item.paused === true) {
      row.classList.add("ws-paused");
      row.append(words);
      return row;
    }
    const fix = element("button", "ws-fix", "Fix this");
    fix.type = "button";
    fix.setAttribute("aria-label", `Fix this: ${item.title}`);
    fix.addEventListener("click", () => start({ id: item.id }, fix));
    if (typeof item.report !== "string") {
      row.append(words, fix);
      return row;
    }
    const done = element("button", "ws-done", "Fixed");
    done.type = "button";
    done.setAttribute("aria-label", `Tick off as fixed: ${item.title}`);
    done.addEventListener("click", () => start({ fixed: item.id }, done));
    const buttons = element("div", "ws-buttons");
    buttons.append(fix, done);
    row.append(words, buttons);
    return row;
  }

  function render(answer) {
    if (answer === null) {
      list.replaceChildren(element("li", "ws-empty", CANT_REACH_WORDS));
      return;
    }
    const now = Date.now();
    list.replaceChildren(...(answer.items.length === 0 ? [element("li", "ws-empty", "Nothing's broken right now.")] : answer.items.map((item) => itemOf(item, now))));
  }

  return async () => {
    returnFocus = document.activeElement;
    said.textContent = "";
    list.replaceChildren(element("li", "ws-empty", "Checking the hub…"));
    sheet.hidden = false;
    close.focus();
    const answer = await fetch("/api/workshop", { credentials: "same-origin" })
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null);
    if (!sheet.hidden) render(answer);
  };
}

/** The heart's tap. */
export function openWorkshop() {
  if (open === null) {
    const look = document.createElement("link");
    look.rel = "stylesheet";
    look.href = "/phone/workshop.css";
    document.head.append(look);
    open = makeSheet();
  }
  open();
}
