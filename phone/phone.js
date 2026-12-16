// The hub on the phone (step 61): a living street of pixel houses (step 61f, phone/street.js), and each house's
// crew chat. Served by scripts/hub/phone-server.ts, which answers the /api calls
// with the same functions the widget's chat command uses. The village's drawing
// code and palette come from the built widget package, and the chat's pure
// helpers (glyphs, chips, colours, markdown, sounds) from the widget's own files,
// so the phone and the desktop panel stay one look.

import { chat as village, engine, houses, plaza } from "/village/index.js";
import { agentColourOf, endCardOf, replyLinesOf, statusChipsOf, turnLooksOf } from "/widget/chat.js";
import { HUB_MESSAGE_LETTERS_AT_MOST } from "/widget/hub-limits.js";
import { NOTES, loadAmbient, startSounds, volumeGain } from "/widget/sounds.js";
import { makeSpace, spacesOf, withSpaceAfter } from "/widget/make-space.js";
import { startTypingPulse } from "/widget/typing-pulse.js";
import { DONE_NOTES, HOTBAR_LABELS, voiceOf, answerNoteOf, cardTitleOf, isNoiseTurn, logItemsOf, pairLinkIn, planRowsOf, serverLinkOf, statusLineOf, tldrOf, turnFinished, whatOf, workshopStateOf } from "/phone/chat-look.js";
import { hearHouse } from "/phone/crew-activity.js";
import { startHouseCard } from "/phone/house-card.js";
import { startGame, terminalNoteNodes } from "/phone/game.js";
import { startHall } from "/phone/hall.js";
import { cheerWorkshop, hideWorkshop, isCheering, listenWorkshop, nudgeWorkshop, showWorkshop, startWorkshop } from "/phone/house-scene.js";
import { startKnocks, swipeToAnswer } from "/phone/knock.js";
import { startLedger } from "/phone/ledger.js";
import { startMoney } from "/phone/money.js";
import "/phone/shelf.js";
import { tapOf } from "/phone/learning.js";
import "/phone/pulse.js";
import "/phone/art.js";
import { startLock } from "/phone/lock.js";
import { startMail } from "/phone/mail.js";
import { lineIcon, speakerIconAt } from "/phone/line-icons.js";
import { MODE_NAMES, startPicker, startSoundtrack } from "/phone/soundtrack.js";
import { setAway, showStreet, startStreet, wakeStreet, windowGlassOf } from "/phone/street.js";
import "/phone/keyboard-fit.js";
import { startActions } from "/phone/asks.js";
import { opensBig } from "/phone/picture-tray.js";
import { startThemePicker } from "/phone/theme.js";
import { canSendNow, onSendGate, restingNow, restingWordsOf, setMacQuiet, setResting } from "/phone/send-gate.js";
import { forgetStreet, keepStreet, lastStreet } from "/phone/offline-street.js";

const CHAT_EVERY_MS = 2000;
const HOME_EVERY_MS = 6000;
const PARALLEL_SESSION = ":parallel";
const CANT_REACH_WORDS = "The phone couldn't reach the hub.";
const TRY_AGAIN_WORDS = `${CANT_REACH_WORDS} Try again.`;
// How long a refusal or problem stays in the status line before a poll may clear it.
const KEEP_SAID_MS = 6000;
const TOO_LONG_WORDS = `That's too long for the chat box (${HUB_MESSAGE_LETTERS_AT_MOST.toLocaleString("en")} letters at most).`;
const LIGHT_WORDS = { "needs-you": "needs you", working: "working", idle: "resting", dark: "dark" };
const NOTHING_TO_MOVE_IN_WORDS = "No project folder is free to move in.";
// A Mac asleep over Tailscale can leave a fetch hanging for a minute or more; this lets the page say so sooner.
const API_WAIT_MS = 10000;
/** Hearing 30 s of speech or saying a long turn takes the Mac a while. */
const VOICE_WAIT_MS = 60000;
/** scripts/hub/talk-to-house.ts DENIED_WORDS. */
const DENIED_NOTE = "Something the crew asked to do wasn't allowed.";
const QUICK_GLYPHS = { next: "next", left: "left", commit: "commit", phone: "phone" };
const VOLUME_STEPS = [0, 50, 100];
/** How near the bottom still counts as reading the newest. */
const NEWEST_SLACK_PX = 24;
/** How far from the top the log counts as scrolled away, so the room folds. */
const TOP_SLACK_PX = 4;
/** About what folding the room picture and status gives the log; a log that overflows by less stays unfolded. */
const FOLD_GAIN_PX = 200;
const BLUR_SETTLE_MS = 150;
const SILENT = 0.0001;
/** The phone's master level before its compressor: the notes hit it hot, so 100% is loud on a phone speaker. */
const MASTER_GAIN = 1.8;

const $ = (id) => document.getElementById(id);
const screens = { pair: $("pair"), home: $("home"), chat: $("chat"), hall: $("hall"), lock: $("lock") };

// Every button tap goes to the owner's log (step 113), so the hub report can say which buttons earn their place.
document.addEventListener(
  "click",
  (event) => {
    const screen = Object.entries(screens).find(([, element]) => element !== null && !element.hidden)?.[0] ?? "";
    const tap = tapOf(event.target, screen);
    if (tap === null) return;
    fetch("/api/taps", { method: "POST", credentials: "same-origin", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify(tap) }).catch(() => {});
  },
  { capture: true },
);
/** The community hall's link, #hall. */
const HALL_HASH = "hall";
/** The report card alert's name (step report day): it opens Home's classroom, never a chat with this name. */
const CLASSROOM_HASH = "classroom";
const HOME_CLASSROOM_ADDRESS = "/phone/versions/home/index.html#classroom";
// Replace, not assign: back from the classroom shouldn't land on #classroom and bounce there again.
const openClassroom = () => location.replace(HOME_CLASSROOM_ADDRESS);
const palette = engine.palette;

for (const [name, colour] of Object.entries(palette)) document.documentElement.style.setProperty(`--${name}`, colour);

// ---- talking to the phone server

class NotPaired extends Error {}
class Locked extends Error {}

/** One call to the phone server: a poll while hidden is marked, a quiet Mac is noticed, and 401 means unpaired or locked. */
async function reach(path, init, waitMs = API_WAIT_MS) {
  // A poll from the background doesn't count as use, so the lock still closes while the app sits unseen.
  const seen = document.hidden ? { "x-hub-hidden": "yes" } : {};
  let response;
  try {
    response = await fetch(`/api/${path}`, { ...init, credentials: "same-origin", headers: { ...init.headers, ...seen }, signal: AbortSignal.timeout(waitMs) });
  } catch (problem) {
    macWentQuiet();
    throw problem;
  }
  macAnswered();
  if (response.status === 401) {
    const refusal = await response.json().catch(() => null);
    if (refusal?.locked !== true) throw new NotPaired();
    lock.showLocked();
    throw new Locked();
  }
  return response;
}

/** `raw` answers { status, data } instead of the body, for a call whose "not here" (404) means something. */
async function api(path, body, { raw = false } = {}) {
  const response = await reach(path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (raw) return { status: response.status, data: await response.json().catch(() => null) };
  return response.json();
}

/** The hall's voice calls: `bytes` posts raw sound. Answers { status, data, audio }, audio being the bytes of a sound answer. */
async function voiceApi(path, { body, bytes } = {}) {
  const init =
    bytes !== undefined
      ? { method: "POST", headers: { "content-type": "application/octet-stream" }, body: bytes }
      : body !== undefined
        ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
        : {};
  const response = await reach(path, init, VOICE_WAIT_MS);
  const isSound = response.ok && (response.headers.get("content-type") ?? "").startsWith("audio/");
  return { status: response.status, data: isSound ? null : await response.json().catch(() => null), audio: isSound ? await response.arrayBuffer() : null };
}

const houseApi = (project, what = "") => `houses/${encodeURIComponent(project)}${what === "" ? "" : `/${what}`}`;

// ---- small pieces

const glyph = lineIcon;

/** Screen titles are plain type; the pixel letters stay on the street's signs. */
function showTitle(heading, words) {
  heading.textContent = words;
}

/** A button that shows a glyph and says its words to screen readers and on a long press. */
function iconButton(button, name, words) {
  button.replaceChildren(typeof name === "string" ? glyph(name) : name);
  button.setAttribute("aria-label", words);
  button.title = words;
  return button;
}

function glyphButton(name, words, look = "") {
  const button = document.createElement("button");
  button.type = "button";
  button.className = look;
  button.append(glyph(name), document.createTextNode(words));
  return button;
}

function replyNodes(text) {
  return replyLinesOf(text).map((line) => {
    const row = document.createElement(line.bullet ? "li" : "p");
    for (const part of line.parts) {
      if (part.kind === "text") row.append(part.text);
      else {
        const mark = document.createElement(part.kind === "bold" ? "strong" : "code");
        mark.textContent = part.text;
        row.append(mark);
      }
    }
    return row;
  });
}

const colourOf = (agent) => agentColourOf(agent, plaza.plazaLayout.cottages, palette);
const signedName = (label) => label.split(" · ")[0];

// ---- sounds: the widget's note recipes, played with Web Audio (Safari plays nothing before a tap)

const RECIPES = { ...NOTES, done: DONE_NOTES };

// One AudioContext for the chimes and the soundtrack: iOS limits how many a page may run, and each one costs battery.
let sharedAudio = null;
const audioContext = () => (sharedAudio ??= new AudioContext());

function webAudioPlayer() {
  let audio = null;
  let bus = null;
  let gain = 0;
  return {
    setGain(next) {
      gain = next;
    },
    unlock() {
      if (audio === null) {
        audio = audioContext();
        // Step 61k: the notes go through a hot master and a compressor, so 100% is really loud and stacked notes never clip.
        const squeeze = audio.createDynamicsCompressor();
        squeeze.threshold.value = -12;
        squeeze.knee.value = 6;
        squeeze.ratio.value = 12;
        squeeze.attack.value = 0.002;
        squeeze.release.value = 0.12;
        bus = audio.createGain();
        bus.gain.value = MASTER_GAIN;
        bus.connect(squeeze).connect(audio.destination);
      }
      if (audio.state === "suspended") audio.resume();
    },
    play(name, pitch = 1) {
      if (audio === null || gain <= 0) return;
      const start = audio.currentTime + 0.01;
      for (const note of RECIPES[name]) {
        const tone = audio.createOscillator();
        const level = audio.createGain();
        tone.type = note.type;
        tone.frequency.setValueAtTime(note.from * pitch, start + note.at);
        if (note.to !== undefined) tone.frequency.exponentialRampToValueAtTime(note.to * pitch, start + note.at + note.length);
        // Exponential ramps can't reach 0, so each note starts and ends just above it, as make-sounds.ts renders them.
        level.gain.setValueAtTime(SILENT, start + note.at);
        level.gain.exponentialRampToValueAtTime(note.peak * gain, start + note.at + note.attack);
        level.gain.exponentialRampToValueAtTime(SILENT, start + note.at + note.length);
        if (note.wobble !== undefined) {
          const shake = audio.createOscillator();
          const depth = audio.createGain();
          shake.frequency.value = note.wobble.rate;
          depth.gain.value = note.wobble.depth;
          shake.connect(depth).connect(tone.frequency);
          shake.start(start + note.at);
          shake.stop(start + note.at + note.length + 0.02);
        }
        tone.connect(level).connect(bus);
        tone.start(start + note.at);
        tone.stop(start + note.at + note.length + 0.02);
      }
    },
  };
}

const player = webAudioPlayer();
const sounds = startSounds({ storage: localStorage, player });
// Step 76a: the old ambient loop lives on as the soundtrack's Village mode, the default unless it was switched off.
const soundtrack = startSoundtrack({ storage: localStorage, fallback: loadAmbient(localStorage) ? "village" : "off", makeAudio: audioContext });
soundtrack.setGain(volumeGain(sounds.volume));
const unlockAudio = () => {
  sounds.unlock();
  soundtrack.unlock();
};
document.addEventListener("pointerdown", unlockAudio, { capture: true });
document.addEventListener(
  "keydown",
  (event) => {
    if (event.key === "Enter" || event.key === " ") unlockAudio();
  },
  { capture: true },
);

function showVolume() {
  const words = sounds.volume === 0 ? "Sounds off" : `Sounds at ${sounds.volume}%`;
  iconButton($("volume"), speakerIconAt(sounds.volume), words);
  $("volume").dataset.volume = String(sounds.volume);
}
$("volume").addEventListener("click", () => {
  sounds.setVolume(VOLUME_STEPS[(VOLUME_STEPS.indexOf(sounds.volume) + 1) % VOLUME_STEPS.length] ?? 0);
  soundtrack.setGain(volumeGain(sounds.volume));
  sounds.preview();
  showVolume();
});
showVolume();

// The street's "⋯" menu holds the less-used buttons; volume and alerts keep it open so their new state shows on their own row.
function startMoreMenu() {
  const more = $("more");
  const menu = $("more-menu");
  iconButton(more, "more", "More");
  const setOpen = (open) => {
    menu.hidden = !open;
    more.setAttribute("aria-expanded", String(open));
  };
  more.addEventListener("click", () => setOpen(menu.hidden));
  menu.addEventListener("click", (event) => {
    const chosen = event.target.closest("button");
    if (chosen !== null && chosen.id !== "volume" && chosen.id !== "alerts" && !chosen.classList.contains("theme-swatch")) setOpen(false);
  });
  document.addEventListener("pointerdown", (event) => {
    if (!menu.hidden && !event.target.closest(".more")) setOpen(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !menu.hidden) {
      setOpen(false);
      more.focus();
    }
  });
}
startMoreMenu();
startThemePicker($("more-menu"));

const newHubsButton = glyphButton("play", "Try the new hubs");
newHubsButton.id = "new-hubs";
// Same tab on purpose: the home-screen app keeps its own sign-in, which Safari doesn't share.
newHubsButton.addEventListener("click", () => location.assign("/phone/versions/index.html"));
$("more-menu").prepend(newHubsButton);

function showMusic() {
  const words = `Music: ${MODE_NAMES[soundtrack.mode]}`;
  for (const button of [$("music")]) {
    iconButton(button, "music", words);
    button.dataset.on = soundtrack.mode === "off" ? "no" : "yes";
    button.dataset.mode = soundtrack.mode;
  }
}
startPicker({ sheet: $("tune"), openers: [$("music")], soundtrack });
soundtrack.onChange(showMusic);
// Hidden (another app, the phone locked), the music fades out, and back in on return.
document.addEventListener("visibilitychange", () => soundtrack.setVisible(document.visibilityState === "visible"));
showMusic();
const mail = startMail({ api, glyph, sounds, colourOf });

// ---- alerts while the app is closed (step 72): web push, which iOS gives only to a Home Screen app opened over https

const ALERTS_NEED_WORDS = "Alerts need the Home Screen app, added from the hub's https link.";
const ALERTS_DENIED_WORDS = "Alerts are blocked for this app. Allow them in the iPhone's Settings, Notifications.";
let homeKeptUntil = 0;
let alertsOn = false;

function homeSaid(words) {
  $("home-said").textContent = words;
  homeKeptUntil = Date.now() + KEEP_SAID_MS;
}

const canAlert = () => isSecureContext && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const alertsWorker = canAlert() ? navigator.serviceWorker.register("/sw.js", { scope: "/" }).then(() => navigator.serviceWorker.ready) : null;

function showAlerts() {
  iconButton($("alerts"), "bell", alertsOn ? "Alerts on" : "Alerts off");
  $("alerts").dataset.on = alertsOn ? "yes" : "no";
}

/** The server's key as the bytes PushManager wants. */
function keyBytesOf(base64url) {
  const plain = atob(base64url.replaceAll("-", "+").replaceAll("_", "/").padEnd(Math.ceil(base64url.length / 4) * 4, "="));
  return Uint8Array.from(plain, (letter) => letter.charCodeAt(0));
}

async function turnAlertsOn(worker) {
  // Asked straight from the tap: iOS refuses a permission prompt that isn't.
  if ((await Notification.requestPermission()) !== "granted") return homeSaid(ALERTS_DENIED_WORDS);
  const { key } = await api("push/key");
  const subscription = await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytesOf(key) });
  const outcome = await api("push/subscribe", { subscription: subscription.toJSON() });
  if (outcome?.subscribed !== true) {
    await subscription.unsubscribe();
    return homeSaid(outcome?.reason ?? CANT_REACH_WORDS);
  }
  alertsOn = true;
  homeSaid("Alerts on: the phone hears when a house needs you.");
}

async function turnAlertsOff(worker) {
  const subscription = await worker.pushManager.getSubscription();
  if (subscription !== null) {
    await api("push/unsubscribe", { endpoint: subscription.endpoint });
    await subscription.unsubscribe();
  }
  alertsOn = false;
  homeSaid("Alerts off.");
}

$("alerts").addEventListener("click", async () => {
  if (alertsWorker === null) return homeSaid(ALERTS_NEED_WORDS);
  try {
    const worker = await alertsWorker;
    await (alertsOn ? turnAlertsOff(worker) : turnAlertsOn(worker));
  } catch (problem) {
    if (problem instanceof NotPaired) showPair();
    else homeSaid(alertsOn ? "Couldn't turn alerts off. Try again." : "Couldn't turn alerts on. Try again.");
  }
  showAlerts();
});

alertsWorker
  ?.then(async (worker) => {
    alertsOn = (await worker.pushManager.getSubscription()) !== null;
    showAlerts();
  })
  .catch(() => {});
// A tapped alert while the app is already open: the worker asks the page to open that house.
navigator.serviceWorker?.addEventListener("message", (event) => {
  if (event.data?.open === CLASSROOM_HASH) openClassroom();
  else if (typeof event.data?.open === "string" && event.data.open !== "") openChat(event.data.open);
});
showAlerts();

// ---- the knock (step 61f): a waiting house's crew member at the glass

const knocks = startKnocks({ open: (project) => openChat(project), play: (name) => player.play(name) });
startWorkshop($("workshop"));
let atTheGlass = new Set();
knocks.onKnockersChange((projects) => {
  const now = new Set(projects);
  for (const project of atTheGlass) if (!now.has(project)) setAway(project, false);
  for (const project of now) if (!atTheGlass.has(project)) setAway(project, true);
  atTheGlass = now;
});
/** Who answers in each house, from the last houses read: the chat's othersNeedYou names only the house. */
const crewOfHouse = new Map();
const UNKNOWN_CREW = { agent: null, display: "The crew" };
let askedWhoAt = 0;

function knockerOf(project) {
  const who = crewOfHouse.get(project) ?? UNKNOWN_CREW;
  return { project, agent: who.agent, display: who.display };
}

function noteCrew(list) {
  for (const house of list) {
    const who = house.answering ?? house.lastAgent;
    if (who) crewOfHouse.set(house.project, who);
  }
}

/** In a chat, whoever else needs the owner, and the open house's own crew stepped aside while its request shows. */
function knockInChat(read) {
  const who = read.answering ?? read.lastAgent;
  if (who) crewOfHouse.set(openHouse, who);
  const others = read.othersNeedYou ?? [];
  const waiting = others.map(knockerOf);
  if (read.approvals.length > 0) waiting.push(knockerOf(openHouse));
  knocks.show(waiting, { where: "chat", aside: openHouse });
  // A house opened by link has no houses read yet: ask once a minute at most who's knocking.
  if (others.some((project) => !crewOfHouse.has(project)) && Date.now() - askedWhoAt > 60000) {
    askedWhoAt = Date.now();
    api("houses")
      .then((answer) => {
        noteCrew(answer.houses);
        if (lastRead !== null) knockInChat(lastRead);
      })
      .catch(() => {});
  }
}

// ---- screens and polling

let timer = null;
let openHouse = null;

function show(name) {
  for (const [key, screen] of Object.entries(screens)) screen.hidden = key !== name;
}

function pollAgain(step, everyMs) {
  clearTimeout(timer);
  timer = setTimeout(step, document.hidden ? everyMs * 3 : everyMs);
}

function lost(problem, said) {
  if (problem instanceof Locked) return true;
  if (problem instanceof NotPaired) {
    showPair();
    return true;
  }
  const words = quietSince === null ? CANT_REACH_WORDS : `Mac not answering since ${quietSince.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}, maybe asleep.`;
  if (said.textContent !== words) said.textContent = words;
  return false;
}

// ---- the Mac asleep or out of reach: a grey street, no sending, back by itself with the next poll that lands

// Opened with the Mac already asleep, the kept street's time is the last time the hub was heard.
let lastHeard = lastStreet()?.at ?? null;
let quietSince = null;

function macAnswered() {
  lastHeard = new Date();
  if (quietSince === null) return;
  quietSince = null;
  setMacQuiet(false);
}

function macWentQuiet() {
  if (quietSince !== null) return;
  quietSince = lastHeard ?? new Date();
  setMacQuiet(true);
}

// ---- the crew resting out of usage: a calm strip on the street, no sending till it's back

/** Only the Face ID lock known off lets the street be kept for offline opens. */
let lockKnownOff = false;

function showResting() {
  const rest = restingNow();
  const strip = $("resting");
  strip.hidden = rest === null;
  const words = rest === null ? "" : restingWordsOf(rest);
  if (strip.textContent !== words) strip.textContent = words;
}

async function readResting() {
  const answer = await api("resting").catch(() => null);
  if (answer !== null) setResting(answer.resting ?? null);
}

onSendGate(({ canSend }) => {
  showResting();
  // A chat read sets these again from the house's state; when it can't land, they stay shut.
  if (!canSend) for (const button of document.querySelectorAll("#quick button, #send")) button.disabled = true;
  else if (lastRead !== null && openHouse !== null) showRunning(lastRead);
});

// ---- home: the street

function houseCanvas(build, isDark, isLit = false) {
  const sprite = houses.bodySprite(build, isDark);
  const surface = engine.createSurface(houses.BODY_WIDTH, houses.BODY_HEIGHT + houses.ROWS_ABOVE_ROOF);
  engine.drawSprite(surface, sprite, 0, 0);
  const canvas = document.createElement("canvas");
  canvas.width = surface.width;
  canvas.height = surface.height;
  const pen = canvas.getContext("2d");
  pen.putImageData(new ImageData(surface.pixels, surface.width, surface.height), 0, 0);
  if (isLit) {
    pen.globalAlpha = 0.6;
    pen.fillStyle = palette.lamp;
    for (const glass of windowGlassOf(build)) pen.fillRect(glass.x, glass.y, glass.width, glass.height);
  }
  canvas.setAttribute("aria-hidden", "true");
  return canvas;
}

function crewWords(house, who) {
  const doing = house.doing ?? "on it";
  if (house.light === "working") return who === null ? doing : `${who.display} · ${doing}`;
  if (house.light === "needs-you") return who === null ? "needs you" : `${who.display} · needs you`;
  return null;
}

let roadHouse = null;
// What the clock has out with no house to light (money crew, school), from the houses read.
let crewOutNow = null;

/** The bar along the bottom: how many houses need you, the first one tap away, or how quiet the street is. */
function showRoad(list) {
  const road = $("road");
  const needy = list.filter((house) => house.light === "needs-you");
  const busy = list.filter((house) => house.light === "working").length;
  roadHouse = needy[0]?.project ?? null;
  road.hidden = list.length === 0;
  road.disabled = needy.length === 0;
  road.dataset.tone = needy.length === 0 ? "quiet" : "needs-you";
  const needWords = needy.length === 1 ? `${needy[0].project} needs you` : `${needy.length} houses need you`;
  const out = crewOutNow === null ? "" : ` ${crewOutNow}`;
  road.textContent = needy.length > 0 ? `${needWords} →` : busy === 0 ? `All quiet.${out}` : `${busy} ${busy === 1 ? "crew" : "crews"} on it.${out}`;
  if (needy.length > 0) road.setAttribute("aria-label", `${needWords}: open ${needy[0].project}`);
  else road.removeAttribute("aria-label");
}
$("road").addEventListener("click", () => {
  if (roadHouse !== null) openChat(roadHouse);
});

// An old-school receiver, cups down: the thin tilted one read as an arrow on the phone.
const hall = startHall({
  api,
  voiceApi,
  lockNow: () => lock.lockNow(),
  lost,
  back: () => backHome(),
  replyNodes,
  iconButton,
  showTitle,
  ding: (agent) => {
    if (!document.hidden && sounds.volume > 0) player.play("reply", voiceOf(agent));
  },
  sent: () => sounds.sent(),
  moreGlyph: () => glyph("more"),
  micGlyph: () => glyph("mic"),
  callGlyph: () => glyph("call"),
  broomGlyph: () => glyph("space"),
  pictureGlyph: () => glyph("picture"),
  closeGlyph: () => glyph("close"),
});

function openHall({ push = true, draft = null } = {}) {
  if (push) history.pushState({ hall: true }, "", `#${HALL_HASH}`);
  clearTimeout(timer);
  openHouse = null;
  actions.openedHouse(null);
  closeStreetPanel();
  sounds.forget();
  knocks.moveTo("chat", null);
  show("hall");
  hall.open({ draft });
  readResting();
  money.openedHouse(null);
}
// The whiteboard can't reach the hall itself, so "ask about it" on a lesson comes through here.
document.addEventListener("whiteboard:ask", (event) => openHall({ draft: event.detail?.draft ?? null }));

startStreet({
  wrap: $("street"),
  onHall: () => openHall(),
  list: $("houses"),
  canvas: $("scene"),
  onOpen: (project) => openChat(project),
  onForSale: () => openForSale(),
  onMoveOut: (project) => openHouseMenu(project),
  labelOf: (house) => `${house.project}: ${LIGHT_WORDS[house.light]}${house.answering ? `, ${house.answering.display} answering` : ""}`,
  crewWordsOf: (house) => crewWords(house, house.answering ?? house.lastAgent),
});

/** The street's houses as last read, in the street file's order: home and the chat's switcher both show them. */
let streetHouses = [];
let canMoveIn = false;
let candidatesFor = null;

/** Asks which folders can move in only when the street itself changed, not on every poll. */
function checkForSale(list) {
  const key = list.map((house) => house.project).join("\n");
  if (key === candidatesFor) return;
  candidatesFor = key;
  api("street/candidates")
    .then((answer) => {
      canMoveIn = (answer.candidates ?? []).length > 0;
      if (openHouse === null) showStreet(streetHouses, { forSale: canMoveIn });
    })
    .catch(() => {});
}

// Houses keep their spot on the street; their light shows how each stands, never the order.
function showHouses(list) {
  streetHouses = list;
  showRoad(list);
  noteCrew(list);
  if (openHouse === null) knocks.show(list.filter((house) => house.light === "needs-you").map((house) => knockerOf(house.project)), { where: "home" });
  readForPopup(list.filter((house) => house.light === "needs-you").map((house) => house.project));
  showStreet(list, { forSale: canMoveIn });
  actions.markStreet();
  checkForSale(list);
}

// ---- moving houses in and out (step 71): the street's own list of folders, never a path typed here

const streetPanel = $("street-panel");
const streetYes = streetPanel.querySelector(".yes");
const streetNo = streetPanel.querySelector(".no");
let streetAction = null;

function openStreetPanel(words, { lots = [], yes = null } = {}) {
  streetPanel.querySelector("p").textContent = words;
  streetPanel.querySelector(".lots").replaceChildren(...lots);
  streetPanel.querySelector(".lots").hidden = lots.length === 0;
  streetYes.hidden = yes === null;
  if (yes !== null) streetYes.replaceChildren(glyph("allow"), yes);
  streetNo.replaceChildren(glyph("close"), yes === null && lots.length === 0 ? "Close" : "Not now");
  streetPanel.hidden = false;
}

function closeStreetPanel() {
  streetPanel.hidden = true;
  streetAction = null;
}

function askStreet(words, yes, then) {
  streetAction = then;
  openStreetPanel(words, { yes });
}

async function openForSale() {
  openStreetPanel("Looking for folders…");
  const answer = await api("street/candidates").catch((problem) => {
    if (problem instanceof NotPaired) showPair();
    return null;
  });
  if (streetPanel.hidden) return;
  if (answer === null) {
    openStreetPanel(TRY_AGAIN_WORDS);
    return;
  }
  const candidates = answer.candidates ?? [];
  if (candidates.length === 0) {
    openStreetPanel(NOTHING_TO_MOVE_IN_WORDS);
    return;
  }
  const lots = candidates.map(({ project }) => {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = project;
    button.addEventListener("click", () => askStreet(`Move ${project} in?`, "Move in", () => moveHouse("move-in", project)));
    item.append(button);
    return item;
  });
  openStreetPanel("Move in", { lots });
}

function lotButton(words, onPick) {
  const item = document.createElement("li");
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = words;
  button.addEventListener("click", onPick);
  item.append(button);
  return item;
}

/** A held house: move it out, or swap it for a project off the street, which keeps its lot even when the street is full. */
async function openHouseMenu(project) {
  askStreet(`Move ${project} out?`, "Move out", () => moveHouse("move-out", project));
  const answer = await api("street/swaps", { project }).catch(() => null);
  const candidates = answer?.candidates ?? [];
  if (streetPanel.hidden || candidates.length === 0) return;
  const lots = candidates.map(({ project: other }) =>
    lotButton(`Swap for ${other}`, () => askStreet(`Put ${other} in ${project}'s place?`, "Swap", () => swapHouse(project, other))),
  );
  streetAction = () => moveHouse("move-out", project);
  openStreetPanel(`Move ${project} out, or swap it for another project?`, { lots, yes: "Move out" });
}

async function swapHouse(project, other) {
  openStreetPanel(`Swapping ${project} for ${other}…`);
  const outcome = await api("street/swap", { project, for: other }).catch(() => null);
  if (outcome?.moved === true) {
    closeStreetPanel();
    candidatesFor = null;
    homeStep();
  } else openStreetPanel(outcome?.reason ?? TRY_AGAIN_WORDS);
}

async function moveHouse(what, project) {
  openStreetPanel(what === "move-in" ? `Moving ${project} in…` : `Moving ${project} out…`);
  const outcome = await api(`street/${what}`, { project }).catch(() => null);
  if (outcome?.moved === true) {
    closeStreetPanel();
    candidatesFor = null;
    homeStep();
  } else openStreetPanel(outcome?.reason ?? TRY_AGAIN_WORDS);
}

streetNo.addEventListener("click", closeStreetPanel);
streetYes.addEventListener("click", () => {
  const then = streetAction;
  streetAction = null;
  then?.();
});

/** Opened while the Mac is quiet: the kept street, greyed by the offline look, with the road saying it's not live. */
let showingKept = false;
function showKeptStreet() {
  if (streetHouses.length > 0 || showingKept) return;
  const kept = lastStreet();
  if (kept === null) return;
  showingKept = true;
  showStreet(kept.houses);
  const road = $("road");
  road.hidden = false;
  road.disabled = true;
  road.dataset.tone = "quiet";
  road.textContent = "The street as it last was.";
}

async function homeStep() {
  if (quietSince !== null) showKeptStreet();
  try {
    const answer = await api("houses");
    crewOutNow = answer.crewOut ?? null;
    setResting(answer.resting ?? null);
    showingKept = false;
    showHouses(answer.houses);
    if (lockKnownOff) keepStreet(answer.houses);
    const words = answer.houses.length === 0 ? "No houses on the street yet." : "";
    if (Date.now() >= homeKeptUntil && $("home-said").textContent !== words) $("home-said").textContent = words;
  } catch (problem) {
    if (lost(problem, $("home-said"))) return;
    if (quietSince !== null) showKeptStreet();
  }
  if (openHouse === null && !hall.isOpen) pollAgain(homeStep, HOME_EVERY_MS);
}

function showHome() {
  hall.close();
  openHouse = null;
  actions.openedHouse(null);
  closeStreetPanel();
  sounds.forget();
  show("home");
  knocks.moveTo("home");
  wakeStreet();
  homeStep();
}

// ---- chat: one house's crew

let lastRead = null;
let shownLog = "";
let shownApprovals = "";
let shownStatus = "";
let keptUntil = 0;
const openedWhole = new Map();
let shownTurns = 0;
const draftKey = (project) => `draft:${project}`;
// How long a risky request's Allow is held down before it answers (step 61e).
const HOLD_MS = 600;
const LOCKED_WORDS = "Open the whole request first.";
/** The Allow and Deny lines each house's log shows, kept while the page is open: project -> [{ afterYou, words }]. */
const answerNotes = new Map();
// Set by an Allow, cleared when the reply ends: the Stop button shows its word, big, until then.
let allowedThisReply = false;

iconButton($("back"), "back", "Back to the houses");
iconButton($("send"), "send", "Send");
iconButton($("stop"), "stop", "Stop the reply");
iconButton($("space"), "space", "Make space");
iconButton($("pinned").querySelector("button"), "close", "Unpin the link");

const stopWords = document.createElement("span");
stopWords.className = "words";
stopWords.textContent = "Stop";
$("stop").append(stopWords);

// #said and #answering are live regions: rewriting them with the same words makes VoiceOver say them again.
function chatSaid(words, kept = false) {
  if ($("said").textContent !== words) $("said").textContent = words;
  $("said").dataset.kept = kept ? "yes" : "no";
}

/** Says words that the next polls leave alone for a few seconds, or until the next tap or key. */
function keepSaying(words) {
  chatSaid(words, true);
  keptUntil = Date.now() + KEEP_SAID_MS;
}
for (const kind of ["pointerdown", "keydown"]) document.addEventListener(kind, () => (keptUntil = 0), { capture: true });

function showAnswering(read) {
  const who = read.answering ?? read.lastAgent;
  const line = $("answering");
  const state = isCheering() ? "done" : workshopStateOf(read);
  // Step 125b: at rest the title stands alone; "replied last" said what the log already shows.
  line.hidden = who === null || (state === "idle" && !ownerTyping);
  if (line.hidden) {
    line.querySelector(".name").textContent = "";
    return;
  }
  line.querySelector(".dot").style.setProperty("--agent-colour", colourOf(who.agent));
  const idleWords = ownerTyping ? `${who.display} is listening` : `${who.display} replied last`;
  const words = { done: `${who.display} is done`, "needs-you": `${who.display} needs you`, working: `${who.display} is working`, idle: idleWords }[state];
  const name = line.querySelector(".name");
  if (name.textContent !== words) name.textContent = words;
  line.dataset.live = read.answering ? "yes" : "no";
  line.dataset.state = state;
}

// On the served name the link opens the hub's preview, after telling the hub which house to show.
// The tab opens on the tap itself: Safari blocks one opened after waiting on the hub.
$("server").addEventListener("click", async (event) => {
  const link = serverLinkOf(location, "");
  if (!link.throughPreview || openHouse === null) return;
  event.preventDefault();
  const tab = window.open("", "_blank");
  if (tab !== null) tab.opener = null;
  const outcome = await api(houseApi(openHouse, "preview"), {}).catch(() => null);
  if (outcome?.chosen === true) {
    if (tab !== null) tab.location.href = link.href;
    else location.href = link.href;
    return;
  }
  tab?.close();
  keepSaying(outcome?.reason ?? TRY_AGAIN_WORDS);
});

/** One quiet line (step 61e): a progress bar, "49/60 · Next: <step>", git words when not zero, the dev server's port. */
function showStatus(read) {
  const written = JSON.stringify([read.plan ?? null, read.status ?? null]);
  if (written === shownStatus) return;
  shownStatus = written;
  const line = statusLineOf(read.plan ?? null, read.status ?? null);
  const box = $("status");
  box.hidden = line.progress === null && line.gitWords === "" && line.server === null && line.liveWords === "" && line.funWords === "";
  box.querySelector(".progress").hidden = line.progress === null;
  box.querySelector(".progress i").style.width = line.progress === null || line.progress.total === 0 ? "0" : `${(100 * line.progress.done) / line.progress.total}%`;
  box.querySelector(".words").textContent = line.liveWords || line.planWords || line.gitWords || (line.server === null ? line.funWords : `Server ${line.server} up`);
  const details = $("details");
  details.querySelector(".git").textContent = line.gitWords;
  details.querySelector(".fun").textContent = line.funWords;
  game.showStats(line);
  const spoken = [line.liveWords || line.planWords, line.gitWords].filter((words) => words !== "").join(", ");
  $("status-line").setAttribute("aria-label", spoken === "" ? "Details" : `${spoken}. Details`);
  const server = $("server");
  server.hidden = line.server === null;
  if (line.server !== null) {
    server.href = serverLinkOf(location, line.server).href;
    server.textContent = line.server;
  }
  $("plan").replaceChildren(
    ...planRowsOf(read.plan ?? null).map((row) => {
      const each = document.createElement("p");
      each.dataset.kind = row.kind;
      each.textContent = row.words;
      return each;
    }),
  );
}
// Step 125b: one status line up top; the plan rows, git, fun stats, server link and last run sit behind it.
$("status-line").addEventListener("click", () => {
  const details = $("details");
  details.hidden = !details.hidden;
  $("status-line").setAttribute("aria-expanded", String(!details.hidden));
});
/** "5m ago", "3h ago", "2d ago": how long since a run's picture or words. */
function agoOf(iso) {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)}h ago`;
  return `${Math.round(minutes / (60 * 24))}d ago`;
}

/** Step 104: the newest picture a run saved and the run's own last words, folded under the plan. */
async function showLastRun(project) {
  const box = $("last-run");
  box.hidden = true;
  box.open = false;
  const run = await api(houseApi(project, "run")).catch(() => null);
  if (run === null || openHouse !== project || (run.picture === null && run.words === null)) return;
  const img = box.querySelector("img");
  img.hidden = run.picture === null;
  if (run.picture !== null) {
    img.src = run.picture;
    img.alt = `What the last run built: ${run.pictureName}`;
  } else img.removeAttribute("src");
  box.querySelector(".words").textContent = run.words ?? "";
  const newest = [run.pictureAt, run.wordsAt].filter((at) => at !== null).sort().at(-1);
  box.querySelector(".when").textContent = newest === undefined ? "" : agoOf(newest);
  box.hidden = false;
  const status = $("status");
  if (status.hidden) {
    status.hidden = false;
    status.querySelector(".words").textContent ||= "Last run";
  }
}
const houseCard = startHouseCard({ api, houseApi, box: $("house-card"), field: $("field"), more: $("house-more"), menu: $("house-menu"), details: $("details"), detailsButton: $("house-details") });
startLedger({ api, glyph, openHouseNow: () => openHouse });
const game = startGame({ openHouseNow: () => openHouse });
const money = startMoney({ api, board: $("money"), glyph });

let shownPin = null;
function showPinned(link) {
  const pinned = $("pinned");
  pinned.hidden = link === null || link === undefined;
  const appeared = !pinned.hidden && link !== shownPin;
  shownPin = pinned.hidden ? null : link;
  // A newly pinned link pulls the chat to the newest, as the widget does, so it's seen.
  if (appeared) {
    atNewest = true;
    toNewest();
  }
  if (pinned.hidden) return;
  const anchor = pinned.querySelector("a");
  anchor.href = link;
  anchor.textContent = link;
}

// Whether the chat is at its newest, kept from the owner's own scrolling. Measuring at each read broke
// when the strips around the log changed height after a scroll (status wrapping, Stop for Send, the
// end card): the newest slid just out of view and every later reply was taken as "scrolled up".
// Only a scroll that moved up lets go: the browser's own scroll events when the log shrinks keep the
// same scrollTop, so they never count as the owner scrolling away.
let atNewest = true;
let lastScrollTop = 0;
function toNewest() {
  const log = $("log");
  log.scrollTop = log.scrollHeight;
  $("newer").hidden = true;
}
$("log").addEventListener(
  "scroll",
  () => {
    const log = $("log");
    if (log.scrollTop < lastScrollTop - 1) atNewest = false;
    if (log.scrollHeight - log.scrollTop - log.clientHeight <= NEWEST_SLACK_PX) atNewest = true;
    if (atNewest) $("newer").hidden = true;
    lastScrollTop = log.scrollTop;
    showRoom();
  },
  { passive: true },
);
$("newer").addEventListener("click", () => {
  atNewest = true;
  toNewest();
});

// Step 70: while reading or typing, the room picture folds to a strip and the status to one line.
let typing = false;
function showRoom() {
  const chat = $("chat");
  const log = $("log");
  // Folding only when the log runs well past its box: folding a nearly-fitting log would leave nothing
  // to scroll, snap it back to the top and unfold it again.
  const roomy = chat.dataset.compact === "yes" || log.scrollHeight - log.clientHeight > FOLD_GAIN_PX;
  const reading = log.scrollTop > TOP_SLACK_PX && roomy;
  const compact = reading || typing ? "yes" : "no";
  if (chat.dataset.compact !== compact) chat.dataset.compact = compact;
  const keyboard = typing ? "yes" : "no";
  if (chat.dataset.keyboard !== keyboard) chat.dataset.keyboard = keyboard;
}
$("field").addEventListener("focus", () => {
  typing = true;
  showRoom();
});
$("field").addEventListener("blur", () => {
  typing = false;
  // Unfolding at once would move the log under the finger whose tap closed the keyboard.
  setTimeout(showRoom, BLUR_SETTLE_MS);
});

// iOS Safari keeps 100dvh under the keyboard: the chat takes the visual viewport's height and top
// instead, so the box sits on the keyboard. Pinch zoom also shrinks the visual viewport, so it's left alone then.
function fitToKeyboard() {
  const view = window.visualViewport;
  for (const screen of [$("chat"), $("hall")]) {
    if (view === null || view === undefined || Math.abs(view.scale - 1) > 0.01) {
      screen.style.removeProperty("--view-height");
      screen.style.removeProperty("--view-top");
      continue;
    }
    screen.style.setProperty("--view-height", `${Math.round(view.height)}px`);
    screen.style.setProperty("--view-top", `${Math.round(view.offsetTop)}px`);
  }
}
$("hall-field").addEventListener("focus", () => {
  $("hall").dataset.keyboard = "yes";
});
$("hall-field").addEventListener("blur", () => {
  setTimeout(() => {
    if (document.activeElement !== $("hall-field")) $("hall").dataset.keyboard = "no";
  }, BLUR_SETTLE_MS);
});
for (const kind of ["resize", "scroll"]) window.visualViewport?.addEventListener(kind, fitToKeyboard);
fitToKeyboard();
new ResizeObserver(() => {
  if (atNewest) toNewest();
}).observe($("log"));

const sentPictures = new Map();

/** One picture sent with a message, fetched once per file: the house's turn only names it. */
function sentPictureOf(project, file) {
  const image = document.createElement("img");
  image.className = "sent-picture";
  image.alt = "The picture you sent";
  opensBig(image);
  const known = sentPictures.get(file);
  if (known !== undefined) image.src = known;
  else
    api(houseApi(project, "picture"), { file })
      .then((answer) => {
        if (typeof answer?.screenshot !== "string") return;
        sentPictures.set(file, answer.screenshot);
        image.src = answer.screenshot;
      })
      .catch(() => {});
  return image;
}

function showLog(read) {
  const notes = answerNotes.get(openHouse) ?? [];
  const spaces = spacesOf(localStorage, openHouse, read.turns.length);
  const typingWho = read.running && read.approvals.length === 0 ? read.answering : null;
  const written = JSON.stringify([read.turns, read.running, notes, spaces, typingWho]);
  if (written === shownLog) return;
  const log = $("log");
  const firstShow = shownLog === "";
  shownLog = written;
  const arrived = !firstShow && read.turns.length > shownTurns;
  // Only turns new since the last draw spring in; the ones already there sit still.
  const freshFrom = firstShow ? Infinity : shownTurns;
  shownTurns = read.turns.length;
  const looks = turnLooksOf(read.turns, read.running);
  // The crew's chatter shows only while it's the newest thing, as one quiet line; a real reply after it replaces it.
  const isNoise = (entry) => "turnAt" in entry && isNoiseTurn(read.turns[entry.turnAt]);
  const allEntries = logItemsOf(read.turns, notes);
  const lastReal = allEntries.findLastIndex((entry) => !isNoise(entry));
  const entries = allEntries.filter((entry, at) => !isNoise(entry) || at === lastReal + 1);
  const items = entries.map((entry) => {
      const item = document.createElement("li");
      if (isNoise(entry)) {
        item.className = "crew-noise";
        item.textContent = "crew working…";
        return item;
      }
      if ("note" in entry) {
        item.className = "note";
        item.append(...terminalNoteNodes(entry.note));
        return item;
      }
      const at = entry.turnAt;
      const turn = read.turns[at];
      if (turn.who === "clock") {
        item.className = "note";
        item.textContent = turn.text;
        return item;
      }
      item.className = `turn ${turn.who}`;
      item.dataset.age = looks[at].age;
      if (at >= freshFrom) item.dataset.fresh = "yes";
      if (looks[at].live) item.dataset.live = "yes";
      if (turn.who === "you") {
        // A turn from before several pictures could go names only `screenshot`.
        const sent = Array.isArray(turn.screenshots) ? turn.screenshots : typeof turn.screenshot === "string" ? [turn.screenshot] : [];
        if (sent.length > 0) {
          const row = document.createElement("div");
          row.className = "sent-pictures";
          row.dataset.count = String(sent.length);
          row.append(...sent.map((file) => sentPictureOf(openHouse, file)));
          item.append(row);
        }
        if (turn.text !== "") item.append(...replyNodes(village.ownerWordsOf(turn.text)));
        return item;
      }
      item.style.setProperty("--agent-colour", colourOf(turn.agent));
      const name = document.createElement("span");
      name.className = "signed";
      name.textContent = signedName(turn.label);
      const tldr = tldrOf(turn);
      const body = document.createElement("p");
      body.className = "reply tldr";
      body.textContent = tldr.short;
      item.append(name, body);
      if (looks[at].live && typingWho !== null) item.append(typingDots());
      if (tldr.hasMore && !looks[at].live) item.append(fullAnswerButton(signedName(turn.label), tldr.full, turn.agent));
      if (looks[at].latestReply && !read.running && turn.agent !== PARALLEL_SESSION) {
        const display = signedName(turn.label);
        const chips = document.createElement("div");
        chips.className = "chips-row";
        for (const [words, message, purpose] of [
          ["Simplify", village.simplerMessageFor(display), "say it simpler"],
          ["Elaborate", village.deeperMessageFor(display), "go deeper"],
          ["Teach me", village.teachMessageFor(display), "teach you what they're doing"],
        ]) {
          const chip = document.createElement("button");
          chip.type = "button";
          chip.textContent = words;
          chip.setAttribute("aria-label", `${words}: ask ${display} to ${purpose}`);
          chip.addEventListener("click", () => sendMessage(message));
          chips.append(chip);
        }
        item.append(chips);
      }
      return item;
    });
  const turnsUpTo = (_, at) => ("note" in entries[at] ? null : entries[at].turnAt + 1);
  const shown = withSpaceAfter(items, spaces, spacer, turnsUpTo);
  if (typingWho !== null && read.turns.at(-1)?.who !== "agent") shown.push(typingBubble(typingWho));
  log.replaceChildren(...shown);
  if (firstShow) atNewest = true;
  if (atNewest) toNewest();
  else if (arrived) $("newer").hidden = false;
}

/** Three dots bouncing in the crew member's colour, the way a friend's "typing..." shows. */
function typingDots() {
  const dots = document.createElement("span");
  dots.className = "typing-dots";
  dots.setAttribute("aria-hidden", "true");
  dots.append(...[0, 1, 2].map(() => document.createElement("i")));
  return dots;
}

/** The answering crew member's bubble before their first words: their name, then the dots. */
function typingBubble(who) {
  const item = document.createElement("li");
  item.className = "turn agent typing";
  item.style.setProperty("--agent-colour", colourOf(who.agent));
  const name = document.createElement("span");
  name.className = "signed";
  name.textContent = signedName(who.display);
  item.setAttribute("aria-label", `${who.display} is typing`);
  item.append(name, typingDots());
  return item;
}

/** "Full answer": the whole reply in its own sheet, so a long one never covers the chat (step 125b). */
function fullAnswerButton(who, full, agent) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "full-open";
  button.textContent = "Full answer";
  button.setAttribute("aria-label", `${who}'s full answer`);
  button.addEventListener("click", () => openFullAnswer(who, full, agent));
  return button;
}

let fullAnswerBackTo = null;
function openFullAnswer(who, full, agent) {
  const sheet = $("full-answer");
  fullAnswerBackTo = document.activeElement;
  sheet.style.setProperty("--agent-colour", colourOf(agent));
  sheet.querySelector("h2").textContent = who;
  const body = sheet.querySelector(".sheet-body");
  body.replaceChildren(...replyNodes(full));
  body.scrollTop = 0;
  sheet.hidden = false;
  sheet.querySelector(".sheet-bar button").focus();
}
function closeFullAnswer() {
  const sheet = $("full-answer");
  if (sheet.hidden) return;
  sheet.hidden = true;
  fullAnswerBackTo?.focus();
}
$("full-answer").addEventListener("click", (event) => {
  if (event.target === event.currentTarget) closeFullAnswer();
});
$("full-answer").querySelector(".sheet-bar button").append(glyph("close"));
$("full-answer").querySelector(".sheet-bar button").addEventListener("click", closeFullAnswer);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeFullAnswer();
});

function spacer() {
  const item = document.createElement("li");
  item.className = "space";
  item.setAttribute("aria-label", "Space made here; earlier talk is above");
  const words = document.createElement("span");
  words.textContent = "earlier talk is above";
  item.append(words);
  return item;
}

function noteAnswer(choice, what) {
  const youSent = (lastRead?.turns ?? []).filter((turn) => turn.who === "you").length;
  const notes = answerNotes.get(openHouse) ?? [];
  answerNotes.set(openHouse, [...notes, { afterYou: youSent, words: answerNoteOf(choice, what) }]);
  if (lastRead !== null) showLog(lastRead);
}

/**
 * A risky request's Allow answers only after a press held for HOLD_MS, a lamp fill
 * showing how long is left; a tap or a click does nothing. Extra friction, never a shortcut.
 */
function holdToAllow(allow, answer) {
  let timer = null;
  const release = () => {
    clearTimeout(timer);
    timer = null;
    allow.classList.remove("holding");
  };
  const press = (event) => {
    if (allow.disabled || timer !== null) return;
    if (event.type === "keydown" && (event.repeat || (event.key !== "Enter" && event.key !== " "))) return;
    event.preventDefault();
    allow.classList.add("holding");
    timer = setTimeout(() => {
      release();
      answer();
    }, HOLD_MS);
  };
  allow.addEventListener("pointerdown", press);
  allow.addEventListener("keydown", press);
  for (const kind of ["pointerup", "pointerleave", "pointercancel", "keyup", "blur"]) allow.addEventListener(kind, release);
  allow.addEventListener("contextmenu", (event) => event.preventDefault());
}

function showApprovals(read) {
  const written = JSON.stringify(read.approvals);
  if (written === shownApprovals) return;
  shownApprovals = written;
  const display = read.answering?.display ?? "";
  const hadFocus = $("approvals").contains(document.activeElement);
  $("approvals").replaceChildren(
    ...read.approvals.map((request) => {
      const what = whatOf(request.words, display);
      const risk = request.risk ?? "risky";
      const card = document.createElement("section");
      card.className = "approval";
      card.dataset.risk = risk;
      card.setAttribute("aria-label", request.words);
      const words = document.createElement("p");
      words.className = "title";
      words.append(glyph("ask"), cardTitleOf(request.words, display));
      const allow = glyphButton("allow", risk === "risky" ? "Hold to allow" : "Allow", "yes");
      const deny = glyphButton("close", "Deny", "no");
      const row = document.createElement("div");
      row.className = "row";
      row.append(deny, allow);
      card.append(words);
      if (risk === "risky") {
        const why = document.createElement("p");
        why.className = "why";
        why.textContent = request.why ?? "It reaches past this house's files.";
        card.append(why);
        allow.title = "Press and hold to allow";
      }
      if (request.truncated === true) {
        const whole = document.createElement("pre");
        const more = document.createElement("button");
        iconButton(more, "more", "Show the whole request");
        more.className = "icon";
        more.setAttribute("aria-expanded", "false");
        const opened = openedWhole.get(request.id);
        whole.hidden = opened === undefined;
        if (opened !== undefined) whole.textContent = opened;
        else {
          allow.disabled = true;
          allow.title = "Open the whole request first";
        }
        more.addEventListener("click", async () => {
          if (!whole.hidden) {
            whole.hidden = true;
            more.setAttribute("aria-expanded", "false");
            return;
          }
          const answer = await api(houseApi(openHouse, `approvals/${encodeURIComponent(request.id)}`)).catch(() => null);
          if (typeof answer?.fullWords !== "string") {
            keepSaying(answer?.reason ?? TRY_AGAIN_WORDS);
            return;
          }
          openedWhole.set(request.id, answer.fullWords);
          whole.textContent = answer.fullWords;
          whole.hidden = false;
          more.setAttribute("aria-expanded", "true");
          if (!deny.disabled) allow.disabled = false;
          if (risk === "risky") allow.title = "Press and hold to allow";
          else allow.removeAttribute("title");
        });
        words.append(more);
        card.append(whole);
      }
      card.append(row);
      const asked = [...card.childNodes];
      const answer = async (choice) => {
        allow.disabled = true;
        deny.disabled = true;
        if (choice === "allow") {
          // Flipped before the hub answers, so the tap lands at once; put back below if the hub says no.
          const done = document.createElement("p");
          done.className = "done";
          done.append(glyph("allow"), answerNoteOf("allow", what));
          card.dataset.answered = "allow";
          // The focused button is about to go; the line that replaces it keeps keyboard focus in the chat.
          const hadFocus = card.contains(document.activeElement);
          done.tabIndex = -1;
          card.replaceChildren(done);
          if (hadFocus) done.focus({ preventScroll: true });
          player.play("send");
        }
        const outcome = await api(houseApi(openHouse, "answer"), { id: request.id, choice }).catch(() => null);
        if (outcome?.answered === true) {
          if (choice === "allow") allowedThisReply = true;
          noteAnswer(choice, what);
        } else {
          // The next poll may see the same request and skip the redraw, so the buttons come back here.
          delete card.dataset.answered;
          card.replaceChildren(...asked);
          deny.disabled = false;
          allow.disabled = request.truncated === true && !openedWhole.has(request.id);
          keepSaying(outcome?.reason ?? TRY_AGAIN_WORDS);
        }
        chatStep();
      };
      if (risk === "risky") holdToAllow(allow, () => answer("allow"));
      else allow.addEventListener("click", () => answer("allow"));
      deny.addEventListener("click", () => answer("deny"));
      swipeToAnswer(card, {
        risk,
        isLocked: () => request.truncated === true && !openedWhole.has(request.id),
        canAnswer: () => !deny.disabled,
        answer,
        onLocked: () => keepSaying(LOCKED_WORDS),
      });
      return card;
    }),
  );
  const everyday = read.approvals.filter((request) => (request.risk ?? "risky") !== "risky" && request.truncated !== true);
  if (everyday.length > 1) {
    const allowAll = glyphButton("allow", `Allow all ${everyday.length}`, "yes");
    allowAll.classList.add("allow-all");
    allowAll.title = "Allows every everyday ask here. Risky ones still need their own hold.";
    allowAll.addEventListener("click", async () => {
      allowAll.disabled = true;
      const outcome = await api(houseApi(openHouse, "answer-all"), { ids: everyday.map((request) => request.id) }).catch(() => null);
      if (typeof outcome?.allowed === "number" && outcome.allowed > 0) {
        allowedThisReply = true;
        player.play("send");
        keepSaying(`Allowed ${outcome.allowed}.${outcome.left > 0 ? ` ${outcome.left} risky ${outcome.left === 1 ? "one waits" : "ones wait"} for you.` : ""}`);
      } else {
        allowAll.disabled = false;
        keepSaying(outcome?.reason ?? TRY_AGAIN_WORDS);
      }
      chatStep();
    });
    $("approvals").prepend(allowAll);
  }
  // Never onto the next card's buttons, where a second Enter would answer a request not yet read.
  if (hadFocus) $("log").focus({ preventScroll: true });
}

// ---- the big yes/no: any other house's request, over everything, until Allow or Deny

// Tests of the knockers and the road bar switch it off: it sits over both.
const POPUP_OFF = (() => {
  try {
    return sessionStorage.getItem("agent-hub-popup") === "off";
  } catch {
    return false;
  }
})();
const popupPending = new Map();
const popupAnswered = new Set();
const popupBuzzed = new Set();
const popupOpened = new Map();
const popupAgents = new Map();
let popupWanted = new Set();
let popupShown = null;

/** Reads the houses that wait on a yes, then shows the first request not yet answered. */
async function readForPopup(projects) {
  if (POPUP_OFF) return;
  popupWanted = new Set(projects);
  for (const project of [...popupPending.keys()]) if (!popupWanted.has(project)) popupPending.delete(project);
  await Promise.all(projects.map(async (project) => {
    const read = await api(houseApi(project)).catch(() => null);
    if (!popupWanted.has(project)) return;
    popupPending.set(project, Array.isArray(read?.approvals) ? read.approvals : []);
    popupAgents.set(project, read?.answering ?? read?.lastAgent ?? null);
  }));
  paintPopup();
}

function paintPopup() {
  let next = null;
  for (const [project, requests] of popupPending) {
    const request = requests.find((each) => !popupAnswered.has(each.id));
    if (project !== openHouse && request !== undefined) {
      next = { project, request };
      break;
    }
  }
  const layer = $("popup");
  if (next === null) {
    layer.hidden = true;
    popupShown = null;
    return;
  }
  const wasHidden = layer.hidden;
  layer.hidden = false;
  if (popupShown?.request.id === next.request.id) return;
  popupShown = next;
  const { project, request } = next;
  const risky = (request.risk ?? "risky") === "risky";
  layer.querySelector(".popup-house").textContent = project;
  const asker = layer.querySelector(".popup-agent");
  const agent = popupAgents.get(project) ?? null;
  asker.hidden = agent === null;
  asker.textContent = agent?.display ?? "";
  if (agent !== null) asker.style.setProperty("--agent-colour", colourOf(agent.agent));
  layer.querySelector(".popup-line").textContent = request.plain || request.words;
  const why = layer.querySelector(".popup-why");
  why.hidden = !risky;
  why.textContent = request.why ?? "It reaches past this house's files.";
  const whole = layer.querySelector(".popup-whole");
  whole.hidden = true;
  whole.textContent = popupOpened.get(request.id) ?? request.words;
  const details = layer.querySelector(".popup-details");
  details.textContent = "See details";
  details.setAttribute("aria-expanded", "false");
  layer.querySelector(".popup-said").textContent = "";
  // A fresh Allow each time, so a risky request's hold never carries over to the next one.
  const allow = layer.querySelector(".popup-yes").cloneNode(false);
  layer.querySelector(".popup-yes").replaceWith(allow);
  allow.textContent = risky ? "Hold to allow" : "Allow";
  allow.disabled = request.truncated === true && !popupOpened.has(request.id);
  if (risky) holdToAllow(allow, () => answerPopup("allow"));
  else allow.addEventListener("click", () => answerPopup("allow"));
  layer.querySelector(".popup-no").disabled = false;
  if (!popupBuzzed.has(request.id)) {
    popupBuzzed.add(request.id);
    buzz();
  }
  if (wasHidden) layer.querySelector(".popup-no").focus({ preventScroll: true });
}

const HAPTIC_TICKS = 3;
const HAPTIC_GAP_MS = 120;

/** Android buzzes through vibrate; iPhone Safari has none, but tapping a switch's label gives a haptic tick (iOS 18+). */
function buzz() {
  if (typeof navigator.vibrate === "function") {
    navigator.vibrate([180, 90, 180]);
    return;
  }
  const tick = $("haptic-tick");
  for (let at = 0; at < HAPTIC_TICKS; at += 1) {
    setTimeout(() => {
      // A label's click focuses its switch; put focus back so the tick never moves it off Deny.
      const focused = document.activeElement;
      tick.click();
      if (document.activeElement?.id !== "haptic-switch") return;
      document.activeElement.blur();
      if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
    }, at * HAPTIC_GAP_MS);
  }
}

async function answerPopup(choice) {
  const shown = popupShown;
  if (shown === null) return;
  const allow = $("popup").querySelector(".popup-yes");
  const deny = $("popup").querySelector(".popup-no");
  allow.disabled = true;
  deny.disabled = true;
  const outcome = await api(houseApi(shown.project, "answer"), { id: shown.request.id, choice }).catch(() => null);
  if (outcome?.answered === true) {
    popupAnswered.add(shown.request.id);
    paintPopup();
    return;
  }
  $("popup").querySelector(".popup-said").textContent = outcome?.reason ?? TRY_AGAIN_WORDS;
  deny.disabled = false;
  allow.disabled = shown.request.truncated === true && !popupOpened.has(shown.request.id);
}

$("popup").querySelector(".popup-no").addEventListener("click", () => answerPopup("deny"));
$("popup").querySelector(".popup-details").addEventListener("click", async (event) => {
  const details = event.currentTarget;
  const whole = $("popup").querySelector(".popup-whole");
  if (!whole.hidden || popupShown === null) {
    whole.hidden = true;
    details.textContent = "See details";
    details.setAttribute("aria-expanded", "false");
    return;
  }
  const { project, request } = popupShown;
  if (request.truncated === true && !popupOpened.has(request.id)) {
    const answer = await api(houseApi(project, `approvals/${encodeURIComponent(request.id)}`)).catch(() => null);
    if (typeof answer?.fullWords !== "string") {
      $("popup").querySelector(".popup-said").textContent = answer?.reason ?? TRY_AGAIN_WORDS;
      return;
    }
    popupOpened.set(request.id, answer.fullWords);
    whole.textContent = answer.fullWords;
    const allow = $("popup").querySelector(".popup-yes");
    if (!$("popup").querySelector(".popup-no").disabled) allow.disabled = false;
  }
  whole.hidden = false;
  details.textContent = "Hide details";
  details.setAttribute("aria-expanded", "true");
});
// While it is up, Esc does nothing: no answering or closing anything behind it.
document.addEventListener("keydown", (event) => {
  if ($("popup").hidden || event.key !== "Escape") return;
  event.preventDefault();
  event.stopImmediatePropagation();
}, { capture: true });

function onItWords(read) {
  const who = read.answering?.display ?? "The crew";
  if (read.approvals.length > 0) return `${who} needs you.`;
  return read.working === null || read.working === "Thinking" ? `${who} is on it...` : `${who} is on it (${read.working})...`;
}

/** A hotbar slot: a 20px glyph above an 11px word. */
function hotbarButton(name, words) {
  const button = glyphButton(name, "");
  const label = document.createElement("span");
  label.textContent = words;
  button.append(label);
  return button;
}

/** Asks first, "Not now" left and the yes right, before a button that pushes or runs a whole plan. */
function askFirst(words, yes, then) {
  const confirm = $("confirm");
  confirm.querySelector("p").textContent = words;
  confirmYes.replaceChildren(glyph("allow"), yes);
  confirmAction = then;
  confirm.hidden = false;
  showAsking();
}

// The push ask commits and pushes, so it asks first, as Parallel does (step 61e).
const PUSH_ASK_ID = "commit";
const quickButtons = village.QUICK_ASKS.map((ask) => {
  const button = hotbarButton(QUICK_GLYPHS[ask.id] ?? "next", HOTBAR_LABELS[ask.id] ?? ask.label);
  button.setAttribute("aria-label", ask.label);
  button.dataset.ask = ask.id;
  button.addEventListener("click", () => {
    if (ask.id !== PUSH_ASK_ID) sendMessage(ask.message);
    else askFirst(`Commit and push ${openHouse}? Hexx commits the finished work and pushes it.`, "Push it", () => sendMessage(ask.message));
  });
  return button;
});
const resumeButton = hotbarButton("resume", "Resume");
// Hidden until the first read says a reply stopped; otherwise Next and Resume both show while the house loads.
resumeButton.hidden = true;
resumeButton.addEventListener("click", () => {
  if (resumeButton.dataset.parallel === "yes") askFirst(village.parallelConfirmWords(openHouse), "Run it", runParallel);
  else if (lastRead?.lastAgent) sendMessage(village.resumeMessageFor(lastRead.lastAgent.display));
});

/** The widget's end card: how a reply stopped, timed out or errored, and its last step; a Parallel run's Resume runs Parallel again. */
function showEnded(read) {
  const card = endCardOf(read.ended ?? null, read.running);
  const box = $("ended");
  box.hidden = card === null || (!card.parallel && !read.lastAgent);
  const parallel = !box.hidden && card.parallel;
  resumeButton.dataset.parallel = parallel ? "yes" : "no";
  const label = document.createElement("span");
  label.textContent = parallel ? "Parallel again" : "Resume";
  resumeButton.replaceChildren(glyph(parallel ? "parallel" : "resume"), label);
  if (box.hidden) return;
  box.querySelector(".how").textContent = card.words;
  box.querySelector(".last").textContent = card.lastDone ?? "";
  box.setAttribute("aria-label", card.lastDone === null ? card.words : `${card.words}: ${card.lastDone}`);
}
const parallelButton = hotbarButton("parallel", village.PARALLEL_LABEL);
parallelButton.classList.add("parallel");
parallelButton.addEventListener("click", () => askFirst(village.parallelConfirmWords(openHouse), "Run it", runParallel));
const [nextButton, ...otherQuickButtons] = quickButtons;
const pushButton = otherQuickButtons.find((button) => button.dataset.ask === PUSH_ASK_ID);
pushButton?.classList.add("risky");
parallelButton.classList.add("risky");
const linkButton = otherQuickButtons.find((button) => button.dataset.ask === "phone");
const actions = startActions({ api, houseApi, askFirst, say: keepSaying, hotbarButton, glyph, answered: (project) => money.answered(project) });
// Step 143: one place to act. The thumb row keeps only the everyday ask (Next, or Resume after a stop);
// Link and the buttons that push or run a whole plan live in the header's one "⋯", below a line.
// "To do" is gone: the house card already lists what's left.
const houseMenu = $("house-menu");
for (const button of [linkButton, pushButton, parallelButton, actions.runButton].filter(Boolean)) {
  button.classList.add("menu-item");
  houseMenu.append(button);
}
(linkButton ?? pushButton)?.classList.add("menu-split");
const everydayRow = document.createElement("div");
everydayRow.className = "quick-row";
everydayRow.append(nextButton, resumeButton);
$("quick").append(everydayRow);

const confirmYes = $("confirm").querySelector(".yes");
const confirmNo = $("confirm").querySelector(".no");
let confirmAction = runParallel;
confirmYes.replaceChildren(glyph("allow"), "Run it");
confirmNo.replaceChildren(glyph("close"), "Not now");
confirmNo.addEventListener("click", () => {
  $("confirm").hidden = true;
  showAsking();
});
confirmYes.addEventListener("click", () => {
  $("confirm").hidden = true;
  showAsking();
  confirmAction?.();
});

async function runParallel() {
  const outcome = await api(houseApi(openHouse, "parallel"), { confirm: true }).catch(() => null);
  if (outcome?.sent !== true) keepSaying(outcome?.reason ?? TRY_AGAIN_WORDS);
  else sounds.sent();
  chatStep();
}

/** While a request or a confirm is up it takes the bottom: the hotbar and the said line go, the log dims. */
function showAsking() {
  const asking = $("approvals").childElementCount > 0 || !$("confirm").hidden;
  $("chat").dataset.asking = asking ? "yes" : "no";
}

/** Another house waits on the owner: a lamp badge by Back, a tap opens it. Its crew member knocks on the glass (phone/knock.js). */
function showElsewhere(others) {
  const list = others ?? [];
  const badge = $("elsewhere");
  badge.hidden = list.length === 0;
  if (list.length === 0) return;
  const words = list.length === 1 ? `${list[0]} needs you` : `${list[0]} and ${list.length - 1} more need you`;
  badge.setAttribute("aria-label", words);
  badge.title = words;
  badge.dataset.project = list[0];
}
$("elsewhere").addEventListener("click", () => {
  const project = $("elsewhere").dataset.project;
  if (project) openChat(project);
});

const WORKSHOP_PROJECT = "agent-hub";

// ---- the switcher: a tiny house per project under the chat's header, so another house is one tap away

function showSwitcher(needYou) {
  const strip = $("switcher");
  strip.hidden = streetHouses.length < 2;
  const key = JSON.stringify([streetHouses.map((house) => house.project), openHouse, needYou]);
  if (strip.dataset.key === key) return;
  strip.dataset.key = key;
  const hasHeart = streetHouses.some((house) => house.build === "heart");
  const tabs = streetHouses.filter((house) => !(hasHeart && house.build !== "heart" && house.project === WORKSHOP_PROJECT));
  const buttons = tabs.map((house) => {
    // The heart is the hub's workshop (step 141), so its tab is the workshop's chat (agent-hub), not the old approval-desk's.
    const isHeart = house.build === "heart";
    const project = isHeart ? WORKSHOP_PROJECT : house.project;
    const name = isHeart ? "workshop" : house.project;
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = name;
    button.dataset.project = project;
    const here = project === openHouse;
    const needs = needYou.includes(project);
    if (here) button.setAttribute("aria-current", "page");
    if (needs) button.dataset.needs = "yes";
    button.setAttribute("aria-label", `${name}${needs ? ": needs you" : ""}`);
    return button;
  });
  strip.replaceChildren(...buttons);
  // After a frame: the strip is often still hidden while the chat screen opens, so it has no width yet.
  requestAnimationFrame(() => {
    const here = strip.querySelector('[aria-current="page"]');
    if (here === null) return;
    const gap = here.getBoundingClientRect().left - strip.getBoundingClientRect().left;
    strip.scrollLeft += gap - (strip.clientWidth - here.offsetWidth) / 2;
  });
}
$("switcher").addEventListener("click", (event) => {
  const project = event.target.closest("button")?.dataset.project;
  if (project === undefined || project === openHouse) return;
  // In place of the open house, so Back still goes to the street.
  history.replaceState({ house: project }, "", `#${encodeURIComponent(project)}`);
  openChat(project, { push: false });
});

function showRunning(read) {
  const running = read.running;
  for (const button of [...quickButtons, parallelButton, $("send")]) button.disabled = running || !canSendNow();
  showEnded(read);
  resumeButton.hidden = running || (!read.resumable && resumeButton.dataset.parallel !== "yes");
  nextButton.hidden = !resumeButton.hidden;
  if (!running) allowedThisReply = false;
  // Stop takes Send's place while a reply runs.
  $("stop").hidden = !running;
  $("send").hidden = running;
  $("stop").dataset.big = allowedThisReply ? "yes" : "no";
  $("said").dataset.busy = running ? "yes" : "no";
}

function showRead(read) {
  const finished = turnFinished(lastRead, read);
  const replied = newReplyIn(lastRead, read);
  // A house with talk in it opens on the card's one line, so the chat gets the room; tap it for the rest.
  if (lastRead === null && read.turns?.length > 0) houseCard.fold(true);
  lastRead = read;
  hearHouse(openHouse, read);
  // The reply ding is rung here in the answering crew member's own voice; a finished turn rings "done" in its place,
  // and only where it can be seen.
  sounds.hear(read, ["reply"]);
  if (finished && !document.hidden && sounds.volume > 0) player.play("done");
  else if (replied !== null && !document.hidden && sounds.volume > 0) player.play("reply", voiceOf(replied));
  showWorkshop(workshopStateOf(read), read.answering ?? read.lastAgent);
  if (finished) cheerWorkshop();
  else if (replied !== null) nudgeWorkshop("replied");
  showAnswering(read);
  showStatus(read);
  showPinned(read.pinned);
  showLog(read);
  showApprovals(read);
  showAsking();
  showElsewhere(read.othersNeedYou);
  showSwitcher(read.othersNeedYou ?? []);
  readForPopup(read.othersNeedYou ?? []);
  knockInChat(read);
  showRunning(read);
  if (read.running) chatSaid(onItWords(read));
  else if (Date.now() < keptUntil) return;
  // The "wasn't allowed" note gave nothing to act on; a denial you made already shows in the log.
  else chatSaid(read.note === DENIED_NOTE ? "" : (read.note ?? ""));
}

/** The agent of a reply that arrived since `before` in the same house, or null; the first read of a house never counts. */
function newReplyIn(before, read) {
  if (before === null || before === undefined || before.project !== read.project) return null;
  const fresh = read.turns.slice(before.turns.length).findLast((turn) => turn.who === "agent");
  return fresh?.agent ?? null;
}

/** The server turned the house down (not on the street): say why, stop polling, offer the way back. */
function showGone(reason) {
  clearTimeout(timer);
  hideWorkshop();
  chatSaid(reason);
  $("chat").dataset.gone = "yes";
  $("gone").hidden = false;
}

async function chatStep() {
  const project = openHouse;
  if (project === null) return;
  try {
    const read = await api(houseApi(project));
    if (project !== openHouse) return;
    if (!Array.isArray(read.turns) && typeof read.reason === "string") {
      showGone(read.reason);
      return;
    }
    showRead(read);
  } catch (problem) {
    if (lost(problem, $("said"))) return;
  }
  if (project === openHouse) pollAgain(chatStep, CHAT_EVERY_MS);
}

async function sendMessage(text) {
  if (openHouse === null || lastRead?.running || !canSendNow()) return;
  if (text.length > HUB_MESSAGE_LETTERS_AT_MOST) {
    keepSaying(TOO_LONG_WORDS);
    return;
  }
  const project = openHouse;
  const sending = actions.hasPicture() ? actions.sendWithPicture(project, text) : api(houseApi(project, "send"), { message: text });
  const outcome = await sending.catch(() => null);
  if (outcome?.sent === true) {
    sounds.sent();
    nudgeWorkshop("heard");
    mail.showSent(project, outcome.answering, lastRead?.crew);
    actions.sentPicture();
    // Your own message always brings the chat to the newest, so the reply shows as it lands.
    atNewest = true;
    toNewest();
    // Only clear what was sent: anything typed while the send was in flight stays put.
    if (project === openHouse && $("field").value === text) {
      sessionStorage.removeItem(draftKey(project));
      $("field").value = "";
      fitField();
    } else if (project !== openHouse) sessionStorage.removeItem(draftKey(project));
  } else if (outcome?.reason) keepSaying(outcome.reason);
  // Not kept: the next poll that reaches the hub shows it's back.
  else chatSaid(CANT_REACH_WORDS);
  chatStep();
}

function fitField() {
  const field = $("field");
  field.style.height = "auto";
  field.style.height = `${Math.min(field.scrollHeight, 6 * 20)}px`;
}

/** Whether the owner is mid-message: the crew member perks up and listens while they are. */
let ownerTyping = false;
function showOwnerTyping() {
  const field = $("field");
  const now = document.activeElement === field && field.value.trim() !== "";
  if (now === ownerTyping) return;
  ownerTyping = now;
  $("chat").dataset.listening = now ? "yes" : "no";
  listenWorkshop(now);
  if (lastRead !== null) showAnswering(lastRead);
}
for (const kind of ["focus", "blur", "input"]) $("field").addEventListener(kind, showOwnerTyping);

$("field").addEventListener("input", () => {
  fitField();
  if (openHouse !== null) sessionStorage.setItem(draftKey(openHouse), $("field").value);
});
const typingPulse = startTypingPulse({ field: $("field"), panel: $("composer"), palette });
function sendFromField() {
  const text = $("field").value;
  if (text.trim() === "" && !actions.hasPicture()) return;
  typingPulse.sweep();
  sendMessage(text);
}
$("composer").addEventListener("submit", (event) => {
  event.preventDefault();
  sendFromField();
});
// The keyboard's key says "send", so Enter sends; Shift+Enter still starts a new line.
$("field").addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  sendFromField();
});
$("space").addEventListener("click", () => {
  if (lastRead === null || openHouse === null) return;
  makeSpace(localStorage, openHouse, lastRead.turns.length);
  showLog(lastRead);
  atNewest = true;
  toNewest();
});
$("stop").addEventListener("click", async () => {
  await api(houseApi(openHouse, "stop"), {}).catch(() => null);
  chatStep();
});
$("pinned").querySelector("button").addEventListener("click", async () => {
  await api(houseApi(openHouse, "unpin"), {}).catch(() => null);
  chatStep();
});
// Back shows the street at once, then rewinds history. Waiting for popstate first (slow on iPhone Safari)
// left the chat on screen for a beat, and a tap in that beat landed on the chat instead of the street.
let homeShownBeforePop = false;
function backHome() {
  const fromHistory = Boolean(history.state?.house || history.state?.hall);
  showHome();
  if (fromHistory) {
    homeShownBeforePop = true;
    history.back();
  }
}
$("back").addEventListener("click", backHome);
$("gone").addEventListener("click", backHome);

function openChat(project, { push = true } = {}) {
  if (project === CLASSROOM_HASH) return openClassroom();
  if (push) history.pushState({ house: project }, "", `#${encodeURIComponent(project)}`);
  hall.close();
  openHouse = project;
  mail.hideRouted();
  actions.openedHouse(project);
  game.openedHouse(project);
  money.openedHouse(project);
  lastRead = null;
  shownLog = "";
  shownApprovals = "";
  shownStatus = "";
  keptUntil = 0;
  allowedThisReply = false;
  openedWhole.clear();
  shownTurns = 0;
  $("newer").hidden = true;
  sounds.forget();
  knocks.moveTo("chat", project);
  showTitle($("house-name"), project);
  $("answering").hidden = true;
  hideWorkshop();
  $("confirm").hidden = true;
  $("log").replaceChildren();
  showRoom();
  $("approvals").replaceChildren();
  $("status").hidden = true;
  $("details").hidden = true;
  $("status-line").setAttribute("aria-expanded", "false");
  showLastRun(project);
  houseCard.open(project);
  $("elsewhere").hidden = true;
  showSwitcher([]);
  readResting();
  // A house opened by link has no street read yet.
  if (streetHouses.length === 0) {
    api("houses")
      .then((answer) => {
        streetHouses = answer.houses;
        showSwitcher(lastRead?.othersNeedYou ?? []);
      })
      .catch(() => {});
  }
  showAsking();
  delete $("chat").dataset.gone;
  $("gone").hidden = true;
  $("field").value = sessionStorage.getItem(draftKey(project)) ?? "";
  chatSaid("");
  show("chat");
  fitField();
  chatStep();
}

window.addEventListener("popstate", (event) => {
  if (homeShownBeforePop) {
    homeShownBeforePop = false;
    if (!event.state?.hall && !event.state?.house) return;
  }
  if (event.state?.hall) openHall({ push: false });
  else if (event.state?.house) openChat(event.state.house, { push: false });
  else showHome();
});
// A house link opened while the page is open only changes the #hash. Its popstate (no state) came first and showed the houses.
window.addEventListener("hashchange", () => {
  let house = "";
  try {
    house = decodeURIComponent(location.hash.slice(1));
  } catch {
    return;
  }
  if (house === CLASSROOM_HASH) return openClassroom();
  if (house === HALL_HASH) {
    if (hall.isOpen) return;
    history.replaceState({ hall: true }, "", location.hash);
    openHall({ push: false });
    return;
  }
  if (house === "" || house === openHouse) return;
  history.replaceState({ house }, "", location.hash);
  openChat(house, { push: false });
});
// The Home Screen app resumes the page it had in memory, so new hub files would never show without this.
const pageVersionNow = () => fetch("/page-version", { cache: "no-store" }).then((reply) => reply.json()).then((body) => body.version).catch(() => null);
const pageVersionAtLoad = pageVersionNow();
const halfTyped = () => [...document.querySelectorAll("textarea, input[type=text]")].some((field) => field.value.trim() !== "");
async function reloadIfPageChanged() {
  const [then, now] = await Promise.all([pageVersionAtLoad, pageVersionNow()]);
  if (then === null || now === null || then === now || halfTyped()) return false;
  location.reload();
  return true;
}

document.addEventListener("visibilitychange", async () => {
  if (document.hidden) {
    lock.away();
    return;
  }
  if (await reloadIfPageChanged()) return;
  if (await lock.lockedOnReturn()) return;
  if (hall.isOpen) hall.refresh();
  else if (openHouse === null) homeStep();
  else chatStep();
});

// ---- pairing: the link's #token in Safari, or a one-time code in the Home Screen app (its cookies are its own)

const isHomeScreenApp = () => navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;

function showPair(reason = "This phone isn't paired yet.") {
  clearTimeout(timer);
  knocks.show([]);
  $("pair").dataset.app = isHomeScreenApp() ? "yes" : "no";
  if ($("pair-house").childElementCount === 0) $("pair-house").append(houseCanvas(houses.buildNames[0], false, true));
  $("pair-words").textContent = reason;
  show("pair");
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
  const outcome = await api("pair", { code }).catch(() => null);
  if (outcome?.paired !== true) {
    $("pair-words").textContent = outcome?.reason ?? CANT_REACH_WORDS;
    return;
  }
  $("code-field").value = "";
  if (outcome.lock?.canSetUp === true) lock.offerSetup(outcome.lock.on);
  else showHome();
});

// ---- the Face ID lock (step 75): only through the served name, once a passkey is set up

/** A house the open's link asked for, shown once Face ID lets the page in. */
let houseAfterUnlock = null;

const lock = startLock({
  api,
  enter() {
    clearTimeout(timer);
    knocks.show([]);
    show("lock");
  },
  leave() {
    if (houseAfterUnlock === HALL_HASH) {
      houseAfterUnlock = null;
      openHall({ push: false });
    } else if (houseAfterUnlock === CLASSROOM_HASH) {
      houseAfterUnlock = null;
      openClassroom();
    } else if (houseAfterUnlock !== null) {
      openChat(houseAfterUnlock, { push: false });
      houseAfterUnlock = null;
    } else if (hall.isOpen) {
      show("hall");
      hall.refresh();
    } else if (openHouse === null) showHome();
    else {
      show("chat");
      chatStep();
    }
  },
  house: () => houseCanvas(houses.buildNames[0], false),
  showTitle,
  lockIsOn(on) {
    if (on) {
      lockKnownOff = false;
      forgetStreet();
    }
    $("lock-now").hidden = !on;
  },
});

iconButton($("lock-now"), "lock", "Lock the hub");
$("lock-now").addEventListener("click", () => lock.lockNow());

// ---- start: pair once from the link's #token, then the houses

async function start() {
  const { atPair, token } = pairLinkIn(location);
  // The token leaves the address bar before anything else happens, and the tab lands on / so it's the page itself.
  if (atPair) history.replaceState(null, "", "/");
  if (token !== null) {
    const outcome = await api("pair", { token }).catch(() => null);
    if (outcome?.paired !== true) {
      showPair(outcome?.reason ?? CANT_REACH_WORDS);
      return;
    }
    if (outcome.lock?.canSetUp === true) {
      lock.offerSetup(outcome.lock.on);
      return;
    }
  }
  // A pair made from an older page never showed the setup screen; its setup ticket still lasts 10 minutes.
  const lockState = await api("lock/state").catch(() => null);
  lockKnownOff = lockState !== null && lockState.on !== true;
  if (lockState?.canSetUp === true) {
    lock.offerSetup(lockState.on);
    return;
  }
  // Ended before the first app call, so a fresh open never shows the houses before Face ID.
  const lockedNow = await lock.lockOnOpen(lockState?.on === true);
  let house = "";
  try {
    house = decodeURIComponent(location.hash.slice(1));
  } catch {
    // A malformed link (a lone %): the houses, not a blank page.
    history.replaceState(null, "", "/");
  }
  if (house === CLASSROOM_HASH) {
    history.replaceState(null, "", "/");
    if (lockedNow) houseAfterUnlock = CLASSROOM_HASH;
    else openClassroom();
  } else if (house === HALL_HASH) {
    history.replaceState(null, "", "/");
    history.pushState({ hall: true }, "", `#${HALL_HASH}`);
    if (lockedNow) houseAfterUnlock = HALL_HASH;
    else openHall({ push: false });
  } else if (house !== "") {
    history.replaceState(null, "", "/");
    history.pushState({ house }, "", `#${encodeURIComponent(house)}`);
    if (lockedNow) houseAfterUnlock = house;
    else openChat(house, { push: false });
  } else if (!lockedNow) showHome();
}

start();
