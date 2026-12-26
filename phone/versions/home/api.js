// Same-origin calls to the hub. A 401 means this browser isn't paired (or the
// hub is locked); the page shows its pair screen instead of failing quietly.

let unpaired = () => {};

/** `then(locked, reason)` runs when the hub turns this browser away. */
export function whenUnpaired(then) {
  unpaired = then;
}

async function answerOf(response) {
  const data = await response.json().catch(() => null);
  if (response.status === 401) {
    unpaired(data?.locked === true, typeof data?.reason === "string" ? data.reason : null);
    throw new Error("not paired");
  }
  return data;
}

export const at = (...parts) => parts.map((part) => encodeURIComponent(part)).join("/");

export async function get(path) {
  // The hub keeps a hidden page's polls from counting as the app being open.
  const headers = document.hidden ? { "x-hub-hidden": "yes" } : {};
  return answerOf(await fetch(`/api/${path}`, { credentials: "same-origin", headers }));
}

export async function post(path, body = {}) {
  return answerOf(await fetch(`/api/${path}`, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
}

/** A file as it is, for the Mac to read. */
export async function postBytes(path, bytes) {
  return answerOf(await fetch(`/api/${path}`, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/octet-stream" }, body: bytes }));
}

/** "now", "4m", "2h", "3d" ago. */
export function agoOf(when, now = Date.now()) {
  const at = typeof when === "number" ? when : Date.parse(when);
  if (!Number.isFinite(at)) return "";
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export function make(tag, className = "", words = "") {
  const made = document.createElement(tag);
  if (className !== "") made.className = className;
  if (words !== "") made.textContent = words;
  return made;
}

export function button(className, words, onPress, label = "") {
  const made = make("button", className, words);
  made.type = "button";
  if (label !== "") made.setAttribute("aria-label", label);
  made.addEventListener("click", onPress);
  return made;
}
