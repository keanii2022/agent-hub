// The hub's door (step 159): pairs this phone (the pair link's #token in Safari,
// or a one-time code in the Home Screen app, whose cookies are its own) and
// opens the Face ID lock, then hands over to the stage, the only hub there is.

import { startLock } from "/phone/lock.js";

const STAGE = "/phone/versions/stage/index.html";
const CANT_REACH = "Can't reach the hub. Is the Mac awake?";

const $ = (id) => document.getElementById(id);
const toStage = () => location.replace(STAGE);
const isHomeScreenApp = () => navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;

/** Answers { status, data }; a 401 is an answer here, not a failure. */
async function call(path, body) {
  const init = body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
  const response = await fetch(`/api/${path}`, { ...init, credentials: "same-origin" });
  return { status: response.status, data: await response.json().catch(() => null) };
}

function show(id) {
  for (const screen of document.querySelectorAll(".screen")) screen.hidden = screen.id !== id;
}

function showPair(reason = "This phone isn't paired yet.") {
  $("pair").dataset.app = isHomeScreenApp() ? "yes" : "no";
  $("pair-words").textContent = reason;
  show("pair");
}

const lock = startLock({
  api: async (path, body) => (await call(path, body)).data,
  enter: () => show("lock"),
  leave: toStage,
  house: () => document.createElement("span"),
  showTitle: (heading, words) => {
    heading.textContent = words;
  },
  lockIsOn: () => {},
});

/** Paired: offers this phone's own passkey when the hub has a setup ticket for it, else the stage. */
function afterPair(outcome) {
  if (outcome.lock?.canSetUp === true) lock.offerSetup(outcome.lock.on);
  else toStage();
}

async function copyWords(node) {
  try {
    await navigator.clipboard.writeText(node.textContent);
    return true;
  } catch {
    // Plain http on a Tailscale address isn't a secure context, so there's no clipboard API: select and copy the old way.
    const range = document.createRange();
    range.selectNodeContents(node);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    return document.execCommand("copy");
  }
}

$("pair-command").addEventListener("click", async () => {
  const copied = await copyWords($("pair-command"));
  $("pair-words").textContent = copied ? "Copied. Paste it in Terminal on the Mac." : "Couldn't copy. Type it in Terminal on the Mac.";
});

$("pair-code").addEventListener("submit", async (event) => {
  event.preventDefault();
  const code = $("code-field").value.replace(/\D/g, "");
  const outcome = await call("pair", { code }).catch(() => null);
  if (outcome?.data?.paired !== true) {
    $("pair-words").textContent = outcome?.data?.reason ?? CANT_REACH;
    return;
  }
  $("code-field").value = "";
  afterPair(outcome.data);
});

async function start() {
  const token = location.hash.length > 1 ? location.hash.slice(1) : null;
  // The token leaves the address bar before anything else happens.
  history.replaceState(null, "", location.pathname);
  if (token !== null) {
    const outcome = await call("pair", { token }).catch(() => null);
    if (outcome?.data?.paired === true) afterPair(outcome.data);
    else showPair(outcome?.data?.reason ?? CANT_REACH);
    return;
  }
  const state = await call("lock/state").catch(() => null);
  if (state === null) return showPair(CANT_REACH);
  if (state.status === 401 && state.data?.locked !== true) return showPair();
  // 404: no lock off the served name, so a paired phone goes straight in.
  if (state.status !== 200) return toStage();
  if (state.data?.canSetUp === true) return lock.offerSetup(state.data.on);
  if (!(await lock.lockedOnReturn())) toStage();
}

start();
