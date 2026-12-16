// Whether the phone may send to the crew right now: not while the Mac is quiet
// (asleep or out of reach) and not while the crew is resting out of usage.
// The shell sets it; every screen with a Send reads it.
//
// For other screens:
//   canSendNow()            true when sending is fine
//   onSendGate(listener)    listener({ canSend, why }) on every change; returns an unsubscribe
//   body[data-cant-send="yes"], body[data-offline="yes"], body[data-resting="yes"] for CSS
//
// Until hall.js and asks.js read it themselves, this file holds their Sends shut
// while the gate is closed (see guardSends below).

export const SEND_GATE_EVENT = "hub:send-gate";

/** The hall's composer and the asks panel's Send: the sends this gate holds for screens that don't read it yet. */
const GUARDED_SENDS = "#hall-send, #hall-call-start, .ask-panel .popup-yes";
const GUARDED_FIELDS = "#hall-field";

let macQuiet = false;
/** { until, limit, reason } from the hub, or null. */
let resting = null;

/** "Resting till 6pm (weekly limit)": `until` is a time the hub gives; a day other than today is named. */
export function restingWordsOf(rest, now = new Date()) {
  const limit = rest.limit === "weekly" ? "weekly limit" : "5-hour limit";
  const at = new Date(rest.until);
  if (Number.isNaN(at.getTime())) return `Resting till ${rest.until} (${limit})`;
  const clock = at.toLocaleTimeString("en-US", { hour: "numeric", minute: at.getMinutes() === 0 ? undefined : "2-digit" }).replace(/\s/g, "").toLowerCase();
  const sameDay = at.toDateString() === now.toDateString();
  const day = sameDay ? "" : `${at.toLocaleDateString("en-US", { weekday: "short" })} `;
  return `Resting till ${day}${clock} (${limit})`;
}

function whyNot() {
  if (macQuiet) return "The Mac is asleep.";
  if (resting !== null) return `The crew's ${restingWordsOf(resting).replace(/^Resting/, "resting")}.`;
  return null;
}

export const canSendNow = () => whyNot() === null;

export function onSendGate(listener) {
  const heard = (event) => listener(event.detail);
  window.addEventListener(SEND_GATE_EVENT, heard);
  return () => window.removeEventListener(SEND_GATE_EVENT, heard);
}

function changed(before) {
  const why = whyNot();
  const body = document.body.dataset;
  if (macQuiet) body.offline = "yes";
  else delete body.offline;
  if (resting !== null) body.resting = "yes";
  else delete body.resting;
  if (why !== null) body.cantSend = "yes";
  else delete body.cantSend;
  for (const control of document.querySelectorAll(`${GUARDED_SENDS}, ${GUARDED_FIELDS}`)) {
    if (why === null) control.removeAttribute("aria-disabled");
    else control.setAttribute("aria-disabled", "true");
  }
  if (before !== why) window.dispatchEvent(new CustomEvent(SEND_GATE_EVENT, { detail: { canSend: why === null, why } }));
}

export function setMacQuiet(quiet) {
  if (macQuiet === quiet) return;
  const before = whyNot();
  macQuiet = quiet;
  changed(before);
}

export function setResting(rest) {
  const next = rest ?? null;
  if (JSON.stringify(next) === JSON.stringify(resting)) return;
  const before = whyNot();
  resting = next;
  changed(before);
}

export const restingNow = () => resting;

// hall.js and asks.js set their own buttons' disabled from their own state, so this
// doesn't touch `disabled` (it would fight them): it stops the send itself, before their listeners.
function guardSends() {
  const stop = (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  document.addEventListener("click", (event) => {
    if (!canSendNow() && event.target instanceof Element && event.target.closest(GUARDED_SENDS) !== null) stop(event);
  }, { capture: true });
  document.addEventListener("submit", (event) => {
    if (!canSendNow() && event.target instanceof Element && event.target.id === "hall-composer") stop(event);
  }, { capture: true });
  document.addEventListener("keydown", (event) => {
    if (!canSendNow() && event.key === "Enter" && !event.shiftKey && event.target instanceof Element && event.target.matches(GUARDED_FIELDS)) stop(event);
  }, { capture: true });
}

guardSends();
