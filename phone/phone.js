// The hub on the phone (step 61): a grid of pixel house cards, and each house's
// crew chat. Served by scripts/hub/phone-server.ts, which answers the /api calls
// with the same functions the widget's chat command uses. The village's drawing
// code and palette come from the built widget package, and the chat's pure
// helpers (glyphs, chips, colours, markdown, sounds) from the widget's own files,
// so the phone and the desktop panel stay one look.

import { chat as village, engine, houses, plaza } from "/village/index.js";
import { GLYPH_SIZE, MESSAGE_LETTERS_AT_MOST, agentColourOf, glyphPixelsOf, replyLinesOf, speakerPixelsAt, statusChipsOf, sticksToNewest, turnLooksOf } from "/widget/chat.js";
import { NOTES, startSounds } from "/widget/sounds.js";

const CHAT_EVERY_MS = 2000;
const HOME_EVERY_MS = 6000;
const GLYPH_PIXEL = 3;
// The widget's speaker glyph is 8 squares wide, one more than the others.
const SPEAKER_WIDTH = 8;
const PARALLEL_SESSION = ":parallel";
const CANT_REACH_WORDS = "The phone couldn't reach the hub.";
const TRY_AGAIN_WORDS = `${CANT_REACH_WORDS} Try again.`;
// How long a refusal or problem stays in the status line before a poll may clear it.
const KEEP_SAID_MS = 6000;
const TOO_LONG_WORDS = `That's too long for the chat box (${MESSAGE_LETTERS_AT_MOST.toLocaleString("en")} letters at most).`;
const LIGHT_WORDS = { "needs-you": "needs you", working: "working", idle: "resting", dark: "dark" };
const LIGHT_ORDER = { "needs-you": 0, working: 1, idle: 2, dark: 3 };
// A Mac asleep over Tailscale can leave a fetch hanging for a minute or more; this lets the page say so sooner.
const API_WAIT_MS = 10000;
const QUICK_GLYPHS = { next: "next", left: "left", commit: "commit", phone: "phone" };
const VOLUME_STEPS = [0, 50, 100];
const SILENT = 0.0001;

const $ = (id) => document.getElementById(id);
const screens = { pair: $("pair"), home: $("home"), chat: $("chat") };
const palette = engine.palette;

for (const [name, colour] of Object.entries(palette)) document.documentElement.style.setProperty(`--${name}`, colour);

// ---- talking to the phone server

class NotPaired extends Error {}

async function api(path, body) {
  const signal = AbortSignal.timeout(API_WAIT_MS);
  let response;
  try {
    response = await fetch(`/api/${path}`, body === undefined ? { credentials: "same-origin", signal } : {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  } catch (problem) {
    macWentQuiet();
    throw problem;
  }
  macAnswered();
  if (response.status === 401) throw new NotPaired();
  return response.json();
}

const houseApi = (project, what = "") => `houses/${encodeURIComponent(project)}${what === "" ? "" : `/${what}`}`;

// ---- small pieces

/** Lit squares as one box-shadow each, in the text's colour; hidden from screen readers, so the button's name speaks. */
function pixelGlyph(pixels, { width = GLYPH_SIZE, pixel = GLYPH_PIXEL } = {}) {
  const box = document.createElement("span");
  box.className = "glyph";
  box.setAttribute("aria-hidden", "true");
  box.style.width = `${width * pixel}px`;
  box.style.height = `${GLYPH_SIZE * pixel}px`;
  const squares = document.createElement("i");
  squares.style.width = `${pixel}px`;
  squares.style.height = `${pixel}px`;
  squares.style.boxShadow = pixels.map(([x, y]) => `${x * pixel}px ${y * pixel}px 0 currentColor`).join(", ");
  box.append(squares);
  return box;
}

const glyph = (name, pixel = GLYPH_PIXEL) => pixelGlyph(glyphPixelsOf(name), { pixel });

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

function webAudioPlayer() {
  let audio = null;
  let gain = 0;
  return {
    setGain(next) {
      gain = next;
    },
    unlock() {
      audio ??= new AudioContext();
      if (audio.state === "suspended") audio.resume();
    },
    play(name) {
      if (audio === null || gain <= 0) return;
      const start = audio.currentTime + 0.01;
      for (const note of NOTES[name]) {
        const tone = audio.createOscillator();
        const level = audio.createGain();
        tone.type = note.type;
        tone.frequency.setValueAtTime(note.from, start + note.at);
        if (note.to !== undefined) tone.frequency.exponentialRampToValueAtTime(note.to, start + note.at + note.length);
        // Exponential ramps can't reach 0, so each note starts and ends just above it, as make-sounds.ts renders them.
        level.gain.setValueAtTime(SILENT, start + note.at);
        level.gain.exponentialRampToValueAtTime(note.peak * gain, start + note.at + note.attack);
        level.gain.exponentialRampToValueAtTime(SILENT, start + note.at + note.length);
        tone.connect(level).connect(audio.destination);
        tone.start(start + note.at);
        tone.stop(start + note.at + note.length + 0.02);
      }
    },
  };
}

const sounds = startSounds({ storage: localStorage, player: webAudioPlayer() });
document.addEventListener("pointerdown", () => sounds.unlock(), { capture: true });
document.addEventListener(
  "keydown",
  (event) => {
    if (event.key === "Enter" || event.key === " ") sounds.unlock();
  },
  { capture: true },
);

function showVolume() {
  const words = sounds.volume === 0 ? "Sounds off" : `Sounds at ${sounds.volume}%`;
  iconButton($("volume"), pixelGlyph(speakerPixelsAt(sounds.volume), { width: SPEAKER_WIDTH }), words);
  $("volume").dataset.volume = String(sounds.volume);
}
$("volume").addEventListener("click", () => {
  sounds.setVolume(VOLUME_STEPS[(VOLUME_STEPS.indexOf(sounds.volume) + 1) % VOLUME_STEPS.length] ?? 0);
  sounds.preview();
  showVolume();
});
showVolume();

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
  if (problem instanceof NotPaired) {
    showPair();
    return true;
  }
  const words = quietSince === null ? CANT_REACH_WORDS : `Mac not answering since ${quietSince.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}, maybe asleep.`;
  if (said.textContent !== words) said.textContent = words;
  return false;
}

// ---- the Mac asleep or out of reach: greyed cards, no sending, back by itself with the next poll that lands

let lastHeard = null;
let quietSince = null;

function macAnswered() {
  lastHeard = new Date();
  if (quietSince === null) return;
  quietSince = null;
  delete document.body.dataset.offline;
}

function macWentQuiet() {
  if (quietSince !== null) return;
  quietSince = lastHeard ?? new Date();
  document.body.dataset.offline = "yes";
  // The next chat read that lands sets these again from the house's state.
  for (const button of document.querySelectorAll("#quick button, #send")) button.disabled = true;
}

// ---- home: the house cards

const windowGlass = new Map();

/** Each window's glass in the house sprite: the house placed on a plaza lot, then moved back to the sprite's corner. */
function windowGlassOf(build) {
  if (!windowGlass.has(build)) {
    const [placed] = houses.placeHouses([{ project: build, lot: plaza.plazaLayout.houseLots[0].name, build, sign: houses.signStyleNames[0], props: [] }]);
    windowGlass.set(
      build,
      placed.windows.map((window) => {
        const glass = houses.glassOfWindow(build, window);
        return { ...glass, x: glass.x - placed.body.x, y: glass.y - placed.body.y + houses.ROWS_ABOVE_ROOF };
      }),
    );
  }
  return windowGlass.get(build);
}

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
  if (house.light === "working") return who === null ? "on it" : `${who.display} · on it`;
  if (house.light === "needs-you") return who === null ? "needs you" : `${who.display} · needs you`;
  return null;
}

let roadHouse = null;

/** The bar along the bottom: the first house that needs you, one tap away, or how quiet the street is. */
function showRoad(sorted) {
  const road = $("road");
  const needy = sorted.find((house) => house.light === "needs-you");
  const busy = sorted.filter((house) => house.light === "working").length;
  roadHouse = needy?.project ?? null;
  road.hidden = sorted.length === 0;
  road.disabled = needy === undefined;
  road.dataset.tone = needy === undefined ? "quiet" : "needs-you";
  road.textContent = needy !== undefined ? `${needy.project} needs you →` : busy === 0 ? "All quiet." : `All quiet. ${busy} ${busy === 1 ? "crew" : "crews"} on it.`;
  if (needy !== undefined) road.setAttribute("aria-label", `${needy.project} needs you: open it`);
  else road.removeAttribute("aria-label");
}
$("road").addEventListener("click", () => {
  if (roadHouse !== null) openChat(roadHouse);
});

let shownCards = "";

function showCards(list) {
  const written = JSON.stringify(list);
  if (written === shownCards) return;
  shownCards = written;
  const sorted = [...list].sort((one, other) => LIGHT_ORDER[one.light] - LIGHT_ORDER[other.light]);
  showRoad(sorted);
  $("cards").replaceChildren(
    ...sorted.map((house) => {
      const item = document.createElement("li");
      const card = document.createElement("button");
      card.type = "button";
      card.className = "card";
      card.dataset.light = house.light;
      card.dataset.project = house.project;
      const who = house.answering ?? house.lastAgent;
      card.setAttribute("aria-label", `${house.project}: ${LIGHT_WORDS[house.light]}${house.answering ? `, ${house.answering.display} answering` : ""}`);
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = house.project;
      const badge = document.createElement("span");
      badge.className = "badge";
      badge.setAttribute("aria-hidden", "true");
      badge.textContent = house.light === "needs-you" ? "!" : "";
      const crew = document.createElement("span");
      crew.className = "crew";
      const words = crewWords(house, who);
      if (words !== null) {
        const dot = document.createElement("span");
        dot.className = "dot";
        if (who !== null) dot.style.setProperty("--agent-colour", colourOf(who.agent));
        crew.append(dot, words);
      }
      const drawing = document.createElement("span");
      drawing.className = "house";
      drawing.append(houseCanvas(house.build, house.light === "dark", house.light === "working"));
      if (house.light === "working") {
        const smoke = document.createElement("span");
        smoke.className = "smoke";
        smoke.setAttribute("aria-hidden", "true");
        drawing.append(smoke);
      }
      card.append(drawing, badge, name, crew);
      card.addEventListener("click", () => openChat(house.project));
      item.append(card);
      return item;
    }),
  );
}

async function homeStep() {
  try {
    const answer = await api("houses");
    showCards(answer.houses);
    const words = answer.houses.length === 0 ? "No houses on the street yet." : "";
    if ($("home-said").textContent !== words) $("home-said").textContent = words;
  } catch (problem) {
    if (lost(problem, $("home-said"))) return;
  }
  if (openHouse === null) pollAgain(homeStep, HOME_EVERY_MS);
}

function showHome() {
  openHouse = null;
  sounds.forget();
  show("home");
  homeStep();
}

// ---- chat: one house's crew

let lastRead = null;
let shownLog = "";
let shownApprovals = "";
let shownStatus = "";
let keptUntil = 0;
const openedWhole = new Map();
const draftKey = (project) => `draft:${project}`;

iconButton($("back"), "send", "Back to the houses");
iconButton($("send"), "send", "Send");
iconButton($("stop"), "stop", "Stop the reply");
iconButton($("pinned").querySelector("button"), "close", "Unpin the link");

// #said and #answering are live regions: rewriting them with the same words makes VoiceOver say them again.
function chatSaid(words) {
  if ($("said").textContent !== words) $("said").textContent = words;
}

/** Says words that the next polls leave alone for a few seconds, or until the next tap or key. */
function keepSaying(words) {
  chatSaid(words);
  keptUntil = Date.now() + KEEP_SAID_MS;
}
for (const kind of ["pointerdown", "keydown"]) document.addEventListener(kind, () => (keptUntil = 0), { capture: true });

function showAnswering(read) {
  const who = read.answering ?? read.lastAgent;
  const line = $("answering");
  line.hidden = who === null;
  if (who === null) return;
  line.querySelector(".dot").style.setProperty("--agent-colour", colourOf(who.agent));
  const words = read.answering ? `${who.display} is answering` : `${who.display} last`;
  const name = line.querySelector(".name");
  if (name.textContent !== words) name.textContent = words;
  line.dataset.live = read.answering ? "yes" : "no";
}

function showStatus(line) {
  const written = JSON.stringify(line ?? null);
  if (written === shownStatus) return;
  shownStatus = written;
  $("status").replaceChildren(
    ...(line ? statusChipsOf(line) : []).map((chip) => {
      const item = document.createElement("li");
      item.dataset.tone = chip.tone;
      item.title = chip.words;
      item.setAttribute("aria-label", chip.words);
      if (chip.glyph) item.append(glyph(chip.glyph, 2));
      if (chip.text) item.append(chip.text);
      return item;
    }),
  );
}

function showPlan(plan) {
  $("plan").replaceChildren(
    ...village.planHeaderLines(plan ?? null).map((words) => {
      const line = document.createElement("p");
      line.textContent = words;
      return line;
    }),
  );
}

function showPinned(link) {
  const pinned = $("pinned");
  pinned.hidden = link === null || link === undefined;
  if (pinned.hidden) return;
  const anchor = pinned.querySelector("a");
  anchor.href = link;
  anchor.textContent = link;
}

function showLog(read) {
  const written = JSON.stringify([read.turns, read.running]);
  if (written === shownLog) return;
  const log = $("log");
  const gapBeforePx = log.scrollHeight - log.scrollTop - log.clientHeight;
  const firstShow = shownLog === "";
  shownLog = written;
  const looks = turnLooksOf(read.turns, read.running);
  log.replaceChildren(
    ...read.turns.map((turn, at) => {
      const item = document.createElement("li");
      item.className = `turn ${turn.who}`;
      item.dataset.age = looks[at].age;
      if (looks[at].live) item.dataset.live = "yes";
      if (turn.who === "you") {
        item.append(...replyNodes(village.ownerWordsOf(turn.text)));
        return item;
      }
      item.style.setProperty("--agent-colour", colourOf(turn.agent));
      const name = document.createElement("span");
      name.className = "signed";
      name.textContent = signedName(turn.label);
      item.append(name, ...replyNodes(turn.text));
      if (looks[at].latestReply && !read.running && turn.agent !== PARALLEL_SESSION) {
        const display = signedName(turn.label);
        const chips = document.createElement("div");
        chips.className = "chips-row";
        for (const [words, message] of [["Simplify", village.simplerMessageFor(display)], ["Elaborate", village.deeperMessageFor(display)]]) {
          const chip = document.createElement("button");
          chip.type = "button";
          chip.textContent = words;
          chip.setAttribute("aria-label", `${words}: ask ${display} to ${words === "Simplify" ? "say it simpler" : "go deeper"}`);
          chip.addEventListener("click", () => sendMessage(message));
          chips.append(chip);
        }
        item.append(chips);
      }
      return item;
    }),
  );
  if (sticksToNewest({ firstShow, gapBeforePx, pinAppeared: false })) log.scrollTop = log.scrollHeight;
}

function showApprovals(read) {
  const written = JSON.stringify(read.approvals);
  if (written === shownApprovals) return;
  shownApprovals = written;
  const colour = read.answering ? colourOf(read.answering.agent) : palette.lamp;
  $("approvals").replaceChildren(
    ...read.approvals.map((request) => {
      const card = document.createElement("section");
      card.className = "approval";
      card.setAttribute("aria-label", request.words);
      card.style.setProperty("--agent-colour", colour);
      const words = document.createElement("p");
      words.append(glyph("ask"), request.words);
      const allow = glyphButton("allow", "Allow", "yes");
      const deny = glyphButton("close", "Deny", "no");
      const row = document.createElement("div");
      row.className = "row";
      row.append(deny, allow);
      card.append(words);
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
          allow.removeAttribute("title");
        });
        words.append(more);
        card.append(whole);
      }
      for (const [button, choice] of [[allow, "allow"], [deny, "deny"]]) {
        button.addEventListener("click", async () => {
          allow.disabled = true;
          deny.disabled = true;
          const outcome = await api(houseApi(openHouse, "answer"), { id: request.id, choice }).catch(() => null);
          if (outcome?.answered !== true) {
            // The next poll may see the same request and skip the redraw, so the buttons come back here.
            deny.disabled = false;
            allow.disabled = request.truncated === true && !openedWhole.has(request.id);
            keepSaying(outcome?.reason ?? TRY_AGAIN_WORDS);
          }
          chatStep();
        });
      }
      card.append(row);
      return card;
    }),
  );
}

function onItWords(read) {
  const who = read.answering?.display ?? "The crew";
  if (read.approvals.length > 0) return `${who} is waiting for you.`;
  return read.working === null || read.working === "Thinking" ? `${who} is on it...` : `${who} is on it (${read.working})...`;
}

const quickButtons = village.QUICK_ASKS.map((ask) => {
  const button = glyphButton(QUICK_GLYPHS[ask.id] ?? "next", ask.label);
  button.addEventListener("click", () => sendMessage(ask.message));
  return button;
});
const resumeButton = glyphButton("resume", "Resume");
resumeButton.addEventListener("click", () => {
  if (lastRead?.lastAgent) sendMessage(village.resumeMessageFor(lastRead.lastAgent.display));
});
const parallelButton = glyphButton("parallel", village.PARALLEL_LABEL);
parallelButton.addEventListener("click", () => {
  const confirm = $("confirm");
  confirm.querySelector("p").textContent = village.parallelConfirmWords(openHouse);
  confirm.hidden = false;
});
$("quick").append(...quickButtons, parallelButton, resumeButton);

const confirmYes = $("confirm").querySelector(".yes");
const confirmNo = $("confirm").querySelector(".no");
confirmYes.append(glyph("allow"), "Run it");
confirmNo.append(glyph("close"), "Not now");
confirmNo.addEventListener("click", () => {
  $("confirm").hidden = true;
});
confirmYes.addEventListener("click", async () => {
  $("confirm").hidden = true;
  const outcome = await api(houseApi(openHouse, "parallel"), { confirm: true }).catch(() => null);
  if (outcome?.sent !== true) keepSaying(outcome?.reason ?? TRY_AGAIN_WORDS);
  else sounds.sent();
  chatStep();
});

function showRunning(read) {
  const running = read.running;
  for (const button of [...quickButtons, parallelButton, $("send")]) button.disabled = running;
  resumeButton.hidden = running || !read.resumable;
  $("stop").hidden = !running;
  $("said").dataset.busy = running ? "yes" : "no";
}

function showRead(read) {
  lastRead = read;
  sounds.hear(read);
  showAnswering(read);
  showStatus(read.status);
  showPlan(read.plan);
  showPinned(read.pinned);
  showLog(read);
  showApprovals(read);
  showRunning(read);
  if (read.running) chatSaid(onItWords(read));
  else if (Date.now() < keptUntil) return;
  else chatSaid(read.note ?? "");
}

/** The server turned the house down (not on the street): say why, stop polling, offer the way back. */
function showGone(reason) {
  clearTimeout(timer);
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
  if (openHouse === null || lastRead?.running) return;
  if (text.length > MESSAGE_LETTERS_AT_MOST) {
    keepSaying(TOO_LONG_WORDS);
    return;
  }
  const project = openHouse;
  const outcome = await api(houseApi(project, "send"), { message: text }).catch(() => null);
  if (outcome?.sent === true) {
    sounds.sent();
    sessionStorage.removeItem(draftKey(project));
    if (project === openHouse) {
      $("field").value = "";
      fitField();
    }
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

$("field").addEventListener("input", () => {
  fitField();
  if (openHouse !== null) sessionStorage.setItem(draftKey(openHouse), $("field").value);
});
$("composer").addEventListener("submit", (event) => {
  event.preventDefault();
  const text = $("field").value;
  if (text.trim() !== "") sendMessage(text);
});
$("stop").addEventListener("click", async () => {
  await api(houseApi(openHouse, "stop"), {}).catch(() => null);
  chatStep();
});
$("pinned").querySelector("button").addEventListener("click", async () => {
  await api(houseApi(openHouse, "unpin"), {}).catch(() => null);
  chatStep();
});
function backHome() {
  if (history.state?.house) history.back();
  else showHome();
}
$("back").addEventListener("click", backHome);
$("gone").addEventListener("click", backHome);

function openChat(project, { push = true } = {}) {
  if (push) history.pushState({ house: project }, "", `#${encodeURIComponent(project)}`);
  openHouse = project;
  lastRead = null;
  shownLog = "";
  shownApprovals = "";
  shownStatus = "";
  keptUntil = 0;
  openedWhole.clear();
  sounds.forget();
  $("house-name").textContent = project;
  $("answering").hidden = true;
  $("confirm").hidden = true;
  $("log").replaceChildren();
  $("approvals").replaceChildren();
  $("status").replaceChildren();
  delete $("chat").dataset.gone;
  $("gone").hidden = true;
  $("field").value = sessionStorage.getItem(draftKey(project)) ?? "";
  chatSaid("");
  show("chat");
  fitField();
  chatStep();
}

window.addEventListener("popstate", (event) => {
  if (event.state?.house) openChat(event.state.house, { push: false });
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
  if (house === "" || house === openHouse) return;
  history.replaceState({ house }, "", location.hash);
  openChat(house, { push: false });
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  if (openHouse === null) homeStep();
  else chatStep();
});

// ---- pairing: the link's #token in Safari, or a one-time code in the Home Screen app (its cookies are its own)

const isHomeScreenApp = () => navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;

function showPair(reason = "This phone isn't paired yet.") {
  clearTimeout(timer);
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
  showHome();
});

// ---- start: pair once from the link's #token, then the houses

async function start() {
  if (location.pathname === "/pair" && location.hash.length > 1) {
    const token = location.hash.slice(1);
    // The token leaves the address bar before anything else happens.
    history.replaceState(null, "", "/");
    const outcome = await api("pair", { token }).catch(() => null);
    if (outcome?.paired !== true) {
      showPair(outcome?.reason ?? CANT_REACH_WORDS);
      return;
    }
  }
  let house = "";
  try {
    house = decodeURIComponent(location.hash.slice(1));
  } catch {
    // A malformed link (a lone %): the houses, not a blank page.
    history.replaceState(null, "", "/");
  }
  if (house !== "") {
    history.replaceState(null, "", "/");
    history.pushState({ house }, "", `#${encodeURIComponent(house)}`);
    openChat(house, { push: false });
  } else showHome();
}

start();
