// The usage ring (step 179), next to the fix button: how much of Claude's 5-hour window is used, from the hub's own
// last reading. No reading, or one from a window that has since reset, is said so and never drawn as an amount.

import { button, get, make } from "../home/api.js";

const POLL_MS = 60_000;
const ANSWER_WAIT_MS = 8000;
/** Older than this, the ring fades: the window has likely moved on since. */
const OLD_READING_MS = 30 * 60_000;
const NEAR_CREW_STOP = 0.1;
const NEARLY_FULL = 0.9;
const SVG = "http://www.w3.org/2000/svg";
const NO_READING = "No reading yet";

let usage = { window: null, week: null };
let timer = 0;
let lastFocus = null;
const ui = {};

const isShare = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0;
const percentOf = (share) => `${Math.round(Math.min(1, share) * 100)}%`;
const msOf = (when) => Date.parse(when ?? "");

/** "unknown", "reset" (its window ended since) or "read". */
function kindOf(reading, now = Date.now()) {
  if (!isShare(reading?.used)) return "unknown";
  return msOf(reading.resetsAt) <= now ? "reset" : "read";
}

function levelOf(reading) {
  if (reading.used >= NEARLY_FULL) return "full";
  if (isShare(reading.crewStopsAt) && reading.used >= reading.crewStopsAt - NEAR_CREW_STOP) return "near";
  return "calm";
}

function clockOf(when) {
  const at = new Date(when);
  const sameDay = at.toDateString() === new Date().toDateString();
  return new Intl.DateTimeFormat(undefined, { ...(!sameDay && { weekday: "short" }), hour: "numeric", minute: "2-digit" }).format(at);
}

function readAgoOf(reading) {
  const at = msOf(reading.readAt);
  if (!Number.isFinite(at)) return "no time on this reading";
  const minutes = Math.floor(Math.max(0, Date.now() - at) / 60_000);
  if (minutes < 1) return "read just now";
  if (minutes < 60) return `read ${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `read ${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.floor(hours / 24);
  return `read ${days} ${days === 1 ? "day" : "days"} ago`;
}

/** The words that go with the colour, so the colour is never the only sign. */
function levelWordsOf(reading) {
  if (reading.used >= 1) return "Full until it resets.";
  if (reading.used >= NEARLY_FULL) return "Nearly full.";
  if (!isShare(reading.crewStopsAt)) return "";
  if (reading.used >= reading.crewStopsAt) return "The crew has stopped until it resets.";
  return levelOf(reading) === "near" ? "Close to where the crew stops." : "";
}

async function read() {
  clearTimeout(timer);
  if (document.hidden) return;
  try {
    const response = await fetch("/api/usage", { credentials: "same-origin", signal: AbortSignal.timeout(ANSWER_WAIT_MS) });
    if (response.status === 401) get("usage").catch(() => {});
    if (response.status === 404) {
      close();
      ui.open.hidden = true;
      return;
    }
    if (response.ok) {
      const answer = await response.json();
      usage = { window: answer?.window ?? null, week: answer?.week ?? null };
      ui.open.hidden = false;
    }
  } catch {
    // Offline: the last reading stays, and its age says how old it is.
  }
  draw();
  timer = setTimeout(read, POLL_MS);
}

// ---- drawing

function draw() {
  const reading = usage.window;
  const kind = kindOf(reading);
  ui.open.dataset.kind = kind;
  ui.open.dataset.level = kind === "read" ? levelOf(reading) : "calm";
  ui.open.classList.toggle("old", kind === "read" && !(Date.now() - msOf(reading.readAt) < OLD_READING_MS));
  const share = kind === "read" ? Math.min(1, reading.used) : 0;
  ui.fill.setAttribute("stroke-dasharray", `${share * 100} 100`);
  ui.number.textContent = kind === "read" ? percentOf(reading.used) : "–";
  const words = kind === "read" ? `${percentOf(reading.used)} of this window used, ${readAgoOf(reading)}` : kind === "reset" ? "this window has reset, no new reading yet" : "no reading yet";
  ui.open.setAttribute("aria-label", `Claude usage: ${words}`);
  if (ui.card.hidden) return;
  const bars = [barOf("This window", usage.window), barOf("This week", usage.week)];
  // Left alone when nothing changed, so a poll never flickers the card.
  if (bars.some((bar, index) => !bar.isEqualNode(ui.bars.children[index] ?? null))) ui.bars.replaceChildren(...bars);
}

function barOf(title, reading) {
  const kind = kindOf(reading);
  const holder = make("div", "usage-part");
  holder.dataset.level = kind === "read" ? levelOf(reading) : "calm";
  const head = make("div", "usage-head");
  head.append(make("h3", "", title), make("span", kind === "read" ? "usage-share" : "usage-none", kind === "read" ? `${percentOf(reading.used)} used` : kind === "reset" ? "It has reset" : NO_READING));
  const bar = make("div", `usage-bar ${kind}`);
  const hasMark = isShare(reading?.crewStopsAt) && reading.crewStopsAt <= 1;
  if (kind === "read") {
    const fill = make("span", "usage-fill");
    fill.style.width = `${Math.min(1, reading.used) * 100}%`;
    bar.append(fill);
  }
  holder.append(head, bar);
  if (hasMark) {
    const mark = make("span", "usage-mark");
    mark.style.left = `${reading.crewStopsAt * 100}%`;
    bar.append(mark);
    const label = make("p", "usage-stop", "the crew stops here");
    // Past the middle the words end at the mark, so they never run off the card.
    if (reading.crewStopsAt > 0.5) {
      label.classList.add("ends");
      label.style.paddingRight = `${(1 - reading.crewStopsAt) * 100}%`;
    } else label.style.paddingLeft = `${reading.crewStopsAt * 100}%`;
    holder.append(label);
  }
  if (kind === "unknown") return holder;
  const level = kind === "read" ? levelWordsOf(reading) : "";
  if (level !== "") holder.append(make("p", "usage-level", level));
  const ago = readAgoOf(reading);
  const resets = Number.isFinite(msOf(reading.resetsAt)) ? `Resets ${clockOf(reading.resetsAt)}` : "No reset time yet";
  holder.append(make("p", "usage-when", kind === "reset" ? `Reset ${clockOf(reading.resetsAt)}. No new reading since.` : `${resets} · ${ago}`));
  return holder;
}

// ---- open and close

const isOpen = () => !ui.card.hidden;

function open() {
  lastFocus = document.activeElement;
  document.dispatchEvent(new CustomEvent("corner-open", { detail: "usage" }));
  ui.card.hidden = false;
  ui.scrim.hidden = false;
  ui.open.setAttribute("aria-expanded", "true");
  draw();
  ui.title.focus({ preventScroll: true });
  read();
}

function close({ giveBack = true } = {}) {
  if (!isOpen()) return;
  const hadFocus = ui.card.contains(document.activeElement);
  ui.card.hidden = true;
  ui.scrim.hidden = true;
  ui.open.setAttribute("aria-expanded", "false");
  if (hadFocus && giveBack && lastFocus?.isConnected) lastFocus.focus({ preventScroll: true });
  lastFocus = null;
}

function circleOf(className) {
  const circle = document.createElementNS(SVG, "circle");
  for (const [name, value] of Object.entries({ class: className, cx: 22, cy: 22, r: 18, pathLength: 100 })) circle.setAttribute(name, String(value));
  return circle;
}

function build() {
  ui.open = button("corner-button glass", "", () => (isOpen() ? close() : open()), "Claude usage");
  ui.open.id = "usage-open";
  ui.open.hidden = true;
  ui.open.setAttribute("aria-haspopup", "dialog");
  ui.open.setAttribute("aria-expanded", "false");
  const ring = document.createElementNS(SVG, "svg");
  ring.setAttribute("viewBox", "0 0 44 44");
  ring.setAttribute("aria-hidden", "true");
  ui.fill = circleOf("usage-ring-fill");
  ring.append(circleOf("usage-ring-track"), ui.fill);
  ui.number = make("span", "usage-number");
  ui.open.append(ring, ui.number);
  document.getElementById("usage-mount").append(ui.open);

  ui.scrim = make("div", "corner-scrim");
  ui.scrim.hidden = true;
  ui.scrim.addEventListener("click", () => close());
  ui.card = make("section", "usage-card glass");
  ui.card.id = "usage-card";
  ui.card.hidden = true;
  ui.card.setAttribute("role", "dialog");
  ui.card.setAttribute("aria-modal", "true");
  ui.card.setAttribute("aria-labelledby", "usage-title");
  const head = make("div", "usage-top");
  ui.title = make("h2", "", "Claude usage");
  ui.title.id = "usage-title";
  ui.title.tabIndex = -1;
  ui.shut = button("shut", "", () => close(), "Close usage");
  head.append(ui.title, ui.shut);
  ui.bars = make("div", "usage-bars");
  ui.card.append(head, ui.bars);
  document.body.append(ui.scrim, ui.card);
}

export function startUsageRing() {
  build();
  window.addEventListener(
    "keydown",
    (event) => {
      if (!isOpen()) return;
      if (event.key === "Tab") {
        event.preventDefault();
        ui.shut.focus();
      }
      if (event.key !== "Escape") return;
      // Only the card closes, never the screen under it.
      event.stopImmediatePropagation();
      close();
    },
    { capture: true },
  );
  document.addEventListener("corner-open", (event) => {
    if (event.detail !== "usage") close({ giveBack: false });
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) read();
  });
  read();
}
