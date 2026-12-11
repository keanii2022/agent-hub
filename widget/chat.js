// Talking to a house's crew (steps 50, 54 and 55). In the close look, clicking a house
// opens a chat panel docked beside the island (place.js lays it out; step 53):
// the project's plan at the top, then the conversation, then a text box that
// grows a few lines. Enter sends, Shift+Enter starts a new line, Esc closes,
// and the focus goes back to the house. Each send runs the widget's chat command once
// (scripts/hub/house-chat.ts), which hands the message to the crew agent it is
// for, starts that agent in the project's folder and returns at once, saying who
// is on it; while the reply streams, the box asks for it every half second.
// Closing the box only hides it: the reply keeps going and the house keeps
// being watched until it ends. Stop stops it. Anything the reply needs a yes
// for shows as Allow / Deny, answered only by the owner's click.
// Sends, replies and requests make sounds (sounds.js); the header's speaker opens their volume.
// Step 60: a screenshot pasted or dropped into the box goes with the next send,
// and shows as a thumbnail on the owner's turn. Step 60b: a status strip under the
// header, one-tap buttons above the box, Simplify / Elaborate under each reply,
// and a phone link a reply gives pinned at the top with its QR code. Step 60d: a
// Parallel button that asks once, then runs the owner's /parallel on the house's plan.

import { qrModulesOf } from "./qr.js";
import { afplayPlayer, startSounds } from "./sounds.js";

const LOOK_ID = "agent-hub-chat-look";
const ASK_EVERY_MS = 500;
const CANT_REACH_WORDS = "The chat couldn't reach the house's crew.";
const FIELD_MOST_LINES = 6;
/** How near the bottom of the history still counts as reading the newest, in pixels. */
const STICK_PX = 24;
// A Parallel run's turns come signed by this session key (talk-to-house.ts); its report asks no single agent, so no chips.
const PARALLEL_SESSION = "parallel";
const SCREENSHOT_TYPES = ["image/png", "image/jpeg"];
const SCREENSHOT_BYTES_AT_MOST = 5 * 1024 * 1024;
// A shell command carries about 1 MB in all, so a screenshot goes in pieces well under that,
// each a multiple of 4 letters so it is whole base64 on its own.
const SCREENSHOT_PIECE_LETTERS = 600000;
const QR_MODULE_PX = 2;
/** The light border a QR code needs around it to scan, in modules. */
const QR_QUIET_MODULES = 4;

function lookOf(palette) {
  return `
.agent-hub-chat {
  position: fixed;
  z-index: 5;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border: 2px solid ${palette.stone};
  background: ${palette.ink};
  color: ${palette.cream};
  box-shadow: 3px 3px 0 ${palette.night};
  font: 400 12px/1.45 ui-monospace, Menlo, monospace;
  text-align: left;
  animation: agent-hub-chat-in 300ms ease-out;
}
@keyframes agent-hub-chat-in { from { opacity: 0; } }
@media (prefers-reduced-motion: reduce) {
  .agent-hub-chat { animation: none; }
}
.agent-hub-chat[hidden] { display: none; }
.agent-hub-chat header { display: flex; align-items: center; gap: 8px; }
.agent-hub-chat h2 { flex: 1; margin: 0; font: inherit; font-weight: 700; color: ${palette.peach}; letter-spacing: 0.04em; }
.agent-hub-chat .agent-hub-chat-plan { margin: 0; padding: 0 0 8px; border-bottom: 2px solid ${palette.dusk}; color: ${palette.cloud}; }
/* Two lines at most, then clipped with no "…"; the whole line is in its title. */
.agent-hub-chat .agent-hub-chat-plan p { margin: 0 0 2px; max-height: 2.9em; overflow: hidden; overflow-wrap: anywhere; }
.agent-hub-chat .agent-hub-chat-plan p:first-child { color: ${palette.lamp}; }
.agent-hub-chat ol { flex: 1; min-height: 0; overflow-y: auto; list-style: none; margin: 0; padding: 0 2px 0 0; }
.agent-hub-chat li { margin: 0 0 8px; white-space: pre-wrap; overflow-wrap: anywhere; }
.agent-hub-chat li b { display: block; font-weight: 700; color: ${palette.peach}; }
.agent-hub-chat li[data-who="agent"] b { color: ${palette.lamp}; }
.agent-hub-chat li strong { font-weight: 700; color: ${palette.cream}; }
.agent-hub-chat li code { font-family: ui-monospace, Menlo, monospace; font-size: 0.95em; color: ${palette.cream}; }
.agent-hub-chat .agent-hub-chat-bullet { display: block; padding-left: 12px; text-indent: -10px; }
.agent-hub-chat .agent-hub-chat-bullet::before { content: "• "; }
.agent-hub-chat li img { display: block; max-width: 96px; max-height: 72px; margin-top: 4px; border: 1px solid ${palette.stone}; }
.agent-hub-chat .agent-hub-chat-attached { display: flex; align-items: center; gap: 6px; color: ${palette.cloud}; }
.agent-hub-chat .agent-hub-chat-attached[hidden] { display: none; }
.agent-hub-chat .agent-hub-chat-attached img { max-width: 48px; max-height: 36px; border: 1px solid ${palette.stone}; }
.agent-hub-chat .agent-hub-chat-attached span { flex: 1; }
.agent-hub-chat .agent-hub-chat-said { margin: 0; min-height: 1.35em; color: ${palette.cloud}; }
.agent-hub-chat form { display: flex; align-items: flex-end; gap: 6px; }
.agent-hub-chat textarea {
  flex: 1;
  min-width: 0;
  box-sizing: border-box;
  margin: 0;
  padding: 4px 6px;
  resize: none;
  overflow-y: auto;
  appearance: none;
  border: 1px solid ${palette.stone};
  border-radius: 0;
  background: ${palette.night};
  color: ${palette.cream};
  font: inherit;
}
.agent-hub-chat button {
  padding: 3px 8px;
  border: 1px solid ${palette.stone};
  border-radius: 0;
  background: ${palette.dusk};
  color: ${palette.cream};
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}
.agent-hub-chat button:hover { color: ${palette.lamp}; }
.agent-hub-chat button[hidden] { display: none; }
.agent-hub-chat .agent-hub-chat-sounds { padding: 3px 5px; line-height: 0; }
.agent-hub-chat .agent-hub-chat-sounds[data-on="no"] { color: ${palette.cloud}; }
.agent-hub-chat .agent-hub-chat-sounds[aria-expanded="true"] { background: ${palette.night}; }
.agent-hub-chat .agent-hub-speaker { display: inline-block; position: relative; width: ${SPEAKER_WIDTH * SPEAKER_PIXEL}px; height: ${SPEAKER_HEIGHT * SPEAKER_PIXEL}px; }
.agent-hub-chat .agent-hub-speaker i { position: absolute; left: 0; top: 0; width: ${SPEAKER_PIXEL}px; height: ${SPEAKER_PIXEL}px; }
.agent-hub-chat .agent-hub-chat-volume { display: flex; align-items: center; gap: 8px; padding: 4px 8px; border: 2px solid ${palette.stone}; background: ${palette.night}; color: ${palette.cloud}; }
.agent-hub-chat .agent-hub-chat-volume[hidden] { display: none; }
.agent-hub-chat .agent-hub-chat-volume output { min-width: 4ch; text-align: right; color: ${palette.cream}; }
.agent-hub-chat input[type="range"] { flex: 1; min-width: 0; height: 16px; margin: 0; background: transparent; -webkit-appearance: none; appearance: none; cursor: pointer; }
.agent-hub-chat input[type="range"]::-webkit-slider-runnable-track { height: 6px; border: 1px solid ${palette.stone}; background: ${palette.dusk}; }
.agent-hub-chat input[type="range"]::-webkit-slider-thumb { width: 8px; height: 14px; margin-top: -5px; border: 1px solid ${palette.night}; border-radius: 0; background: ${palette.lamp}; -webkit-appearance: none; appearance: none; }
.agent-hub-chat input[type="range"]:focus-visible { outline: 2px solid ${palette.lamp}; outline-offset: 2px; }
.agent-hub-chat .agent-hub-chat-approvals { display: flex; flex-direction: column; gap: 6px; }
.agent-hub-chat .agent-hub-chat-approvals:empty { display: none; }
.agent-hub-chat .agent-hub-chat-approval { padding: 6px 8px; border: 2px solid ${palette.lamp}; background: ${palette.night}; }
.agent-hub-chat .agent-hub-chat-approval p { margin: 0 0 6px; overflow-wrap: anywhere; color: ${palette.cream}; }
.agent-hub-chat .agent-hub-chat-approval div { display: flex; gap: 6px; }
.agent-hub-chat button[aria-disabled="true"] { opacity: 0.55; cursor: progress; }
.agent-hub-chat .agent-hub-chat-status { margin: -4px 0 0; overflow: hidden; white-space: nowrap; color: ${palette.cloud}; font-size: 11px; }
.agent-hub-chat .agent-hub-chat-status[hidden] { display: none; }
.agent-hub-chat .agent-hub-chat-pinned { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border: 2px solid ${palette.lamp}; background: ${palette.night}; }
.agent-hub-chat .agent-hub-chat-pinned[hidden] { display: none; }
.agent-hub-chat .agent-hub-chat-pinned canvas { flex: none; image-rendering: pixelated; }
.agent-hub-chat .agent-hub-chat-pinned span { flex: 1; min-width: 0; overflow-wrap: anywhere; color: ${palette.cream}; -webkit-user-select: all; user-select: all; }
.agent-hub-chat .agent-hub-chat-pinned button { align-self: flex-start; }
.agent-hub-chat .agent-hub-chat-quick { display: flex; flex-wrap: wrap; gap: 4px; }
.agent-hub-chat .agent-hub-chat-quick button, .agent-hub-chat .agent-hub-chat-chips button { padding: 1px 6px; font-size: 11px; font-weight: 400; }
.agent-hub-chat .agent-hub-chat-chips { display: flex; gap: 4px; margin-top: 3px; white-space: normal; }
.agent-hub-chat .agent-hub-chat-chips button { border-color: ${palette.dusk}; background: transparent; color: ${palette.cloud}; }
.agent-hub-chat button:focus-visible, .agent-hub-chat textarea:focus-visible { outline: 2px solid ${palette.lamp}; outline-offset: 1px; }
`;
}

// The speaker glyph on an 8 by 7 grid: the speaker, then one or two waves by volume, or a cross at 0.
// Drawn as CSS box-shadow squares: Übersicht's WebKit showed step 58's inline SVG as an empty button.
const SPEAKER_WIDTH = 8;
const SPEAKER_HEIGHT = 7;
const SPEAKER_PIXEL = 2;
const SPEAKER_PIXELS = [[3, 0], [2, 1], [3, 1], [0, 2], [1, 2], [2, 2], [3, 2], [0, 3], [1, 3], [2, 3], [3, 3], [0, 4], [1, 4], [2, 4], [3, 4], [2, 5], [3, 5], [3, 6]];
const NEAR_WAVE_PIXELS = [[5, 2], [5, 3], [5, 4]];
const FAR_WAVE_PIXELS = [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5]];
const CROSS_PIXELS = [[5, 2], [7, 2], [6, 3], [5, 4], [7, 4]];

function speakerPixelsAt(volume) {
  if (volume === 0) return [...SPEAKER_PIXELS, ...CROSS_PIXELS];
  return [...SPEAKER_PIXELS, ...NEAR_WAVE_PIXELS, ...(volume > 50 ? FAR_WAVE_PIXELS : [])];
}

/** One box-shadow square per pixel, in the text's colour, so hover and the dimmed muted look still apply. */
function pixelShadows(pixels) {
  return pixels.map(([x, y]) => `${x * SPEAKER_PIXEL}px ${y * SPEAKER_PIXEL}px 0 currentColor`).join(", ");
}

function shellQuoted(text) {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}

/** The message as base64 of its UTF-8, so neither the shell nor npm ever reads what the owner typed. */
export function messageAsBase64(text) {
  let letters = "";
  for (const byte of new TextEncoder().encode(text)) letters += String.fromCharCode(byte);
  return btoa(letters);
}

/** The shell command for the owner's click on a request: Allow or Deny. */
export function answerCommandFor(chatCommand, project, id, choice) {
  return [chatCommand, "answer", shellQuoted(project), shellQuoted(id), shellQuoted(choice)].join(" ");
}

/** The whole shell command for one chat call: the widget's chat command, what to do, the house, and a send's message and screenshot id. */
export function chatCommandFor(chatCommand, what, project, message, screenshotId) {
  const words = [chatCommand, what, shellQuoted(project)];
  if (message !== undefined) words.push(shellQuoted(messageAsBase64(message)));
  if (screenshotId !== undefined) words.push(shellQuoted(screenshotId));
  return words.join(" ");
}

/** The shell commands that hand a screenshot (base64) to the hub, piece by piece, before the send that uses it. */
export function screenshotCommandsFor(chatCommand, project, id, base64) {
  const commands = [];
  for (let at = 0; at === 0 || at * SCREENSHOT_PIECE_LETTERS < base64.length; at += 1) {
    const piece = base64.slice(at * SCREENSHOT_PIECE_LETTERS, (at + 1) * SCREENSHOT_PIECE_LETTERS);
    commands.push([chatCommand, "screenshot", shellQuoted(project), shellQuoted(id), String(at), shellQuoted(piece)].join(" "));
  }
  return commands;
}

const INLINE_MARKS = /(\*\*[^*\n]+?\*\*|`[^`\n]+`)/;
const BULLET_LINE = /^\s*- +(.*)$/;

/**
 * A reply's lines with the little markdown the chat shows (step 60e): **bold**,
 * `code` and "- " bullets. Every other letter stays plain text; the box only
 * ever sets it as textContent, never as HTML.
 */
export function replyLinesOf(text) {
  return String(text).split("\n").map((line) => {
    const bullet = BULLET_LINE.exec(line);
    const parts = (bullet ? bullet[1] : line).split(INLINE_MARKS).filter((part) => part !== "").map((part) => {
      if (/^\*\*[^*\n]+?\*\*$/.test(part)) return { kind: "bold", text: part.slice(2, -2) };
      if (/^`[^`\n]+`$/.test(part)) return { kind: "code", text: part.slice(1, -1) };
      return { kind: "text", text: part };
    });
    return { bullet: bullet !== null, parts };
  });
}

/** The reply as nodes for its turn: a bullet is a line of its own, and any other line ends with a newline (the turn keeps white space). */
function replyNodesOf(page, text) {
  const lines = replyLinesOf(text);
  return lines.flatMap((line, at) => {
    const pieces = line.parts.map((part) => {
      if (part.kind === "text") return page.createTextNode(part.text);
      const node = page.createElement(part.kind === "bold" ? "strong" : "code");
      node.textContent = part.text;
      return node;
    });
    if (line.bullet) {
      const row = page.createElement("span");
      row.className = "agent-hub-chat-bullet";
      row.append(...pieces);
      return [row];
    }
    const next = lines[at + 1];
    return next === undefined || next.bullet ? pieces : [...pieces, page.createTextNode("\n")];
  });
}

/** A fresh uuid for a screenshot. crypto.randomUUID needs a secure page, which the widget's may not be; getRandomValues doesn't. */
export function screenshotIdFrom(crypto) {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Draws `text`'s QR code on `canvas`, crisp on a Retina screen; false when it is too long for one. */
export function drawQr(canvas, text, { dark, light }) {
  const modules = qrModulesOf(text);
  if (modules === null) return false;
  const side = modules.length + QR_QUIET_MODULES * 2;
  const scale = canvas.ownerDocument.defaultView.devicePixelRatio || 1;
  canvas.width = side * QR_MODULE_PX * scale;
  canvas.height = side * QR_MODULE_PX * scale;
  canvas.style.width = `${side * QR_MODULE_PX}px`;
  canvas.style.height = `${side * QR_MODULE_PX}px`;
  const pen = canvas.getContext("2d");
  const unit = QR_MODULE_PX * scale;
  pen.fillStyle = light;
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.fillStyle = dark;
  modules.forEach((row, y) => row.forEach((isDark, x) => {
    if (isDark) pen.fillRect((x + QR_QUIET_MODULES) * unit, (y + QR_QUIET_MODULES) * unit, unit, unit);
  }));
  return true;
}

/** The crew member's name a reply is signed with: "Hexx" from "Hexx · builder". */
function signedName(label) {
  return label.split(" · ")[0];
}

function answerFrom(output) {
  const last = String(output ?? "").trim().split("\n").pop() ?? "";
  try {
    const answer = JSON.parse(last);
    return typeof answer === "object" && answer !== null ? answer : null;
  } catch {
    return null;
  }
}

/**
 * Builds the chat panel inside `host` and returns `open(house, door)` and
 * `close()`. `door.run(command)` runs a shell command (Übersicht's own `run`)
 * and `door.chatCommand` is the widget's chat command from install.ts;
 * `door.soundsFolder` is where the installed widget keeps its WAV files.
 * `onWorking(project or null, agent)` says which house's reply runs right now
 * and which crew member ("hexx") answers it, and
 * `onClose(house)` hands the focus back.
 * `dock(panel, house)` lays the open panel out beside the island and
 * `undock()` is told when it closes.
 */
export function startChat(host, village, { onWorking, onClose, dock, undock }) {
  const page = host.ownerDocument;
  if (!page.getElementById(LOOK_ID)) {
    const look = page.createElement("style");
    look.id = LOOK_ID;
    look.textContent = lookOf(village.engine.palette);
    page.head.append(look);
  }

  const box = page.createElement("section");
  box.className = "agent-hub-chat";
  box.hidden = true;
  box.setAttribute("role", "dialog");
  const header = page.createElement("header");
  const title = page.createElement("h2");
  const closeButton = page.createElement("button");
  closeButton.type = "button";
  closeButton.textContent = "x";
  closeButton.setAttribute("aria-label", "Close the chat");
  const soundsButton = page.createElement("button");
  soundsButton.type = "button";
  soundsButton.className = "agent-hub-chat-sounds";
  soundsButton.setAttribute("aria-label", "Sound volume");
  soundsButton.setAttribute("aria-expanded", "false");
  const speaker = page.createElement("span");
  speaker.className = "agent-hub-speaker";
  speaker.setAttribute("aria-hidden", "true");
  const speakerPixels = page.createElement("i");
  speaker.append(speakerPixels);
  soundsButton.append(speaker);
  header.append(title, soundsButton, closeButton);
  const volumePanel = page.createElement("div");
  volumePanel.className = "agent-hub-chat-volume";
  volumePanel.id = "agent-hub-chat-volume";
  volumePanel.hidden = true;
  soundsButton.setAttribute("aria-controls", volumePanel.id);
  const volumeWords = page.createElement("span");
  volumeWords.textContent = "Volume";
  volumeWords.setAttribute("aria-hidden", "true");
  const volumeSlider = page.createElement("input");
  volumeSlider.type = "range";
  volumeSlider.min = "0";
  volumeSlider.max = "100";
  volumeSlider.step = "10";
  volumeSlider.setAttribute("aria-label", "Sound volume");
  const volumeShown = page.createElement("output");
  volumeShown.setAttribute("aria-hidden", "true");
  volumePanel.append(volumeWords, volumeSlider, volumeShown);
  const plan = page.createElement("div");
  plan.className = "agent-hub-chat-plan";
  const log = page.createElement("ol");
  log.setAttribute("role", "log");
  log.setAttribute("aria-live", "polite");
  const said = page.createElement("p");
  said.className = "agent-hub-chat-said";
  said.setAttribute("role", "status");
  const form = page.createElement("form");
  // A textarea, never a password input: macOS Secure Event Input would mute every key sound while it has focus.
  const field = page.createElement("textarea");
  field.rows = 2;
  field.autocomplete = "off";
  const send = page.createElement("button");
  send.type = "submit";
  send.textContent = "Send";
  const stopButton = page.createElement("button");
  stopButton.type = "button";
  stopButton.textContent = "Stop";
  stopButton.setAttribute("aria-label", "Stop the reply");
  stopButton.hidden = true;
  form.append(field, send, stopButton);
  const attachedRow = page.createElement("div");
  attachedRow.className = "agent-hub-chat-attached";
  attachedRow.hidden = true;
  const attachedThumb = page.createElement("img");
  attachedThumb.alt = "";
  const attachedWords = page.createElement("span");
  attachedWords.textContent = "Screenshot attached";
  const unattach = page.createElement("button");
  unattach.type = "button";
  unattach.textContent = "x";
  unattach.setAttribute("aria-label", "Remove the screenshot");
  attachedRow.append(attachedThumb, attachedWords, unattach);
  const approvals = page.createElement("div");
  approvals.className = "agent-hub-chat-approvals";
  const fullView = page.createElement("button");
  fullView.type = "button";
  fullView.textContent = "Open the full view";
  const status = page.createElement("p");
  status.className = "agent-hub-chat-status";
  status.hidden = true;
  const pinned = page.createElement("div");
  pinned.className = "agent-hub-chat-pinned";
  pinned.setAttribute("role", "group");
  pinned.setAttribute("aria-label", "Phone link");
  pinned.hidden = true;
  const pinnedQr = page.createElement("canvas");
  pinnedQr.setAttribute("role", "img");
  pinnedQr.setAttribute("aria-label", "QR code of the phone link");
  const pinnedLink = page.createElement("span");
  const unpin = page.createElement("button");
  unpin.type = "button";
  unpin.textContent = "x";
  unpin.setAttribute("aria-label", "Unpin the phone link");
  pinned.append(pinnedQr, pinnedLink, unpin);
  const quickRow = page.createElement("div");
  quickRow.className = "agent-hub-chat-quick";
  const quickButtons = village.chat.QUICK_ASKS.map((ask) => {
    const button = page.createElement("button");
    button.type = "button";
    button.textContent = ask.label;
    button.dataset.ask = ask.id;
    button.addEventListener("click", () => sendMessage(ask.message));
    return button;
  });
  const resumeButton = page.createElement("button");
  resumeButton.type = "button";
  resumeButton.textContent = "Resume";
  resumeButton.hidden = true;
  resumeButton.addEventListener("click", () => {
    if (lastAgent !== null) sendMessage(village.chat.resumeMessageFor(lastAgent.display));
  });
  const parallelButton = page.createElement("button");
  parallelButton.type = "button";
  parallelButton.textContent = village.chat.PARALLEL_LABEL;
  parallelButton.dataset.ask = "parallel";
  // Asked once in the panel, in the approvals' look: the click on Run is the owner's go-ahead for the whole run.
  const parallelConfirm = page.createElement("div");
  parallelConfirm.className = "agent-hub-chat-approval";
  parallelConfirm.setAttribute("role", "alertdialog");
  parallelConfirm.hidden = true;
  const parallelWords = page.createElement("p");
  const parallelRow = page.createElement("div");
  const parallelRun = page.createElement("button");
  parallelRun.type = "button";
  parallelRun.textContent = "Run";
  const parallelCancel = page.createElement("button");
  parallelCancel.type = "button";
  parallelCancel.textContent = "Cancel";
  parallelRow.append(parallelRun, parallelCancel);
  parallelConfirm.append(parallelWords, parallelRow);
  quickRow.append(...quickButtons, parallelButton, resumeButton);
  box.append(header, status, volumePanel, plan, pinned, log, said, approvals, attachedRow, parallelConfirm, quickRow, form, fullView);
  host.append(box);

  // The house the panel is for: open, or hidden while its reply still runs.
  let house = null;
  let isOpen = false;
  let door = null;
  let running = false;
  let asking = null;
  let shownTurns = "";
  let shownApprovals = "";
  // A box opened again starts its own round of asking; answers to an older round are dropped.
  let round = 0;
  /** The screenshot waiting for the next send: { id, extension, dataUrl }, or null. */
  let attached = null;
  /** Thumbnails already fetched, by file name, so each is asked for once. */
  const screenshots = new Map();
  /** Who gave the last reply ({ agent, display }), for Resume; null before the first. */
  let lastAgent = null;
  let shownPin = null;
  const sounds = startSounds({ storage: page.defaultView.localStorage, player: afplayPlayer(() => door) });

  function showVolume() {
    const volume = sounds.volume;
    soundsButton.dataset.on = volume > 0 ? "yes" : "no";
    speakerPixels.style.boxShadow = pixelShadows(speakerPixelsAt(volume));
    volumeSlider.value = String(volume);
    volumeSlider.setAttribute("aria-valuetext", volume === 0 ? "Muted" : `${volume}%`);
    volumeShown.textContent = volume === 0 ? "Off" : `${volume}%`;
  }
  showVolume();

  function showVolumePanel(shown) {
    volumePanel.hidden = !shown;
    soundsButton.setAttribute("aria-expanded", String(shown));
  }

  function run(what, message, screenshotId) {
    return door.run(chatCommandFor(door.chatCommand, what, house.project, message, screenshotId)).then(answerFrom, () => null);
  }

  /** `agent` is who answers; until the hub has said, nobody is shown walking over. */
  function setRunning(isRunning, agent = null) {
    running = isRunning;
    for (const button of [send, ...quickButtons, parallelButton, ...log.querySelectorAll(".agent-hub-chat-chips button")]) button.setAttribute("aria-disabled", String(isRunning));
    if (isRunning) resumeButton.hidden = true;
    stopButton.hidden = !isRunning;
    onWorking(isRunning && agent !== null ? house.project : null, agent);
  }

  function onItWords(answer) {
    const who = answer.answering?.display ?? "The crew";
    if (answer.approvals?.length > 0) return `${who} is waiting for you.`;
    return answer.working === null || answer.working === "Thinking" ? `${who} is on it...` : `${who} is on it (${answer.working})...`;
  }

  function answerRequest(id, choice, buttons) {
    for (const button of buttons) button.setAttribute("aria-disabled", "true");
    const thisRound = round;
    door.run(answerCommandFor(door.chatCommand, house.project, id, choice)).then(answerFrom, () => null).then((outcome) => {
      if (thisRound !== round) return;
      if (outcome?.answered !== true) said.textContent = outcome?.reason ?? CANT_REACH_WORDS;
      clearTimeout(asking);
      ask(thisRound);
    });
  }

  function showApprovals(pending) {
    const written = JSON.stringify(pending);
    if (written === shownApprovals) return;
    shownApprovals = written;
    approvals.replaceChildren(
      ...pending.map((request) => {
        const item = page.createElement("div");
        item.className = "agent-hub-chat-approval";
        item.setAttribute("role", "group");
        item.setAttribute("aria-label", request.words);
        const words = page.createElement("p");
        words.textContent = request.words;
        const row = page.createElement("div");
        const buttons = ["Allow", "Deny"].map((name) => {
          const button = page.createElement("button");
          button.type = "button";
          button.textContent = name;
          return button;
        });
        buttons.forEach((button, at) => button.addEventListener("click", () => {
          if (button.getAttribute("aria-disabled") === "true") return;
          answerRequest(request.id, at === 0 ? "allow" : "deny", buttons);
        }));
        row.append(...buttons);
        item.append(words, row);
        return item;
      }),
    );
  }

  function showPlan(chatPlan) {
    plan.replaceChildren(
      ...village.chat.planHeaderLines(chatPlan ?? null).map((words) => {
        const line = page.createElement("p");
        line.textContent = words;
        line.title = words;
        return line;
      }),
    );
  }

  function fitField() {
    const lineHeight = parseFloat(page.defaultView.getComputedStyle(field).lineHeight);
    const borders = field.offsetHeight - field.clientHeight;
    field.style.height = "auto";
    field.style.height = `${Math.min(field.scrollHeight + borders, lineHeight * FIELD_MOST_LINES + borders + 8)}px`;
  }

  function attach(file) {
    if (!SCREENSHOT_TYPES.includes(file.type)) {
      said.textContent = "Only a PNG or JPG screenshot can be sent.";
      return;
    }
    if (file.size > SCREENSHOT_BYTES_AT_MOST) {
      said.textContent = "That screenshot is too big: 5 MB at most.";
      return;
    }
    const reader = new page.defaultView.FileReader();
    reader.addEventListener("load", () => {
      attached = { id: screenshotIdFrom(page.defaultView.crypto), extension: file.type === "image/png" ? "png" : "jpg", dataUrl: String(reader.result) };
      attachedThumb.src = attached.dataUrl;
      attachedRow.hidden = false;
      said.textContent = "";
      field.focus({ preventScroll: true });
    });
    reader.readAsDataURL(file);
  }

  function unattachScreenshot() {
    attached = null;
    attachedThumb.removeAttribute("src");
    attachedRow.hidden = true;
  }

  function showScreenshot(image, file) {
    if (screenshots.has(file)) {
      image.src = screenshots.get(file);
      return;
    }
    const command = [door.chatCommand, "show-screenshot", shellQuoted(house.project), shellQuoted(file)].join(" ");
    door.run(command).then(answerFrom, () => null).then((answer) => {
      if (typeof answer?.screenshot !== "string") return;
      screenshots.set(file, answer.screenshot);
      image.src = answer.screenshot;
    });
  }

  /** Hands the screenshot to the hub piece by piece; the reason it couldn't, or null once all of it is there. */
  async function sendScreenshot(shot) {
    const base64 = shot.dataUrl.slice(shot.dataUrl.indexOf(",") + 1);
    for (const command of screenshotCommandsFor(door.chatCommand, house.project, shot.id, base64)) {
      const outcome = await door.run(command).then(answerFrom, () => null);
      if (outcome?.added !== true) return outcome?.reason ?? CANT_REACH_WORDS;
    }
    return null;
  }

  /** Simplify / Elaborate under a reply: each asks the crew member who gave it, by name. */
  function chipsFor(name) {
    const chips = page.createElement("div");
    chips.className = "agent-hub-chat-chips";
    const asks = [
      ["Simplify", village.chat.simplerMessageFor(name)],
      ["Elaborate", village.chat.deeperMessageFor(name)],
    ];
    chips.append(...asks.map(([words, message]) => {
      const chip = page.createElement("button");
      chip.type = "button";
      chip.textContent = words;
      chip.setAttribute("aria-label", `${words}: ask ${name} to ${words === "Simplify" ? "say it simpler" : "go deeper"}`);
      chip.setAttribute("aria-disabled", String(running));
      chip.addEventListener("click", () => sendMessage(message));
      return chip;
    }));
    return chips;
  }

  function showPin(link) {
    if (link === shownPin) return;
    shownPin = link;
    pinned.hidden = link === null;
    if (link === null) return;
    pinnedLink.textContent = link;
    const palette = village.engine.palette;
    pinnedQr.hidden = !drawQr(pinnedQr, link, { dark: palette.night, light: palette.cream });
  }

  function showStatus(line) {
    status.hidden = typeof line !== "string";
    status.textContent = line ?? "";
    status.title = line ?? "";
  }

  /** Only the latest finished agent reply gets chips, and none while a reply runs or under a Parallel run's report. */
  function showTurns(turns, isRunning) {
    const written = JSON.stringify([turns, isRunning]);
    if (written === shownTurns) return;
    // Someone scrolled up to read an older turn keeps their place; otherwise the newest stays in view.
    const readingNewest = shownTurns === "" || log.scrollHeight - log.scrollTop - log.clientHeight <= STICK_PX;
    shownTurns = written;
    const latestAgentAt = turns.map((turn) => turn.who).lastIndexOf("agent");
    log.replaceChildren(
      ...turns.map((turn, at) => {
        const item = page.createElement("li");
        item.dataset.who = turn.who;
        const who = page.createElement("b");
        who.textContent = turn.who === "you" ? "You" : turn.label;
        item.append(who, ...(turn.who === "you" ? [page.createTextNode(village.chat.ownerWordsOf(turn.text))] : replyNodesOf(page, turn.text)));
        if (at === latestAgentAt && !isRunning && turn.agent !== PARALLEL_SESSION) item.append(chipsFor(signedName(turn.label)));
        if (turn.who === "you" && typeof turn.screenshot === "string") {
          const image = page.createElement("img");
          image.alt = "Screenshot";
          item.append(image);
          showScreenshot(image, turn.screenshot);
        }
        return item;
      }),
    );
    if (readingNewest) log.scrollTop = log.scrollHeight;
  }

  function show(answer) {
    if (answer === null || !Array.isArray(answer.turns)) {
      said.textContent = CANT_REACH_WORDS;
      setRunning(false);
      return;
    }
    sounds.hear(answer);
    showPlan(answer.plan);
    showStatus(answer.status);
    showPin(answer.pinned ?? null);
    lastAgent = answer.lastAgent ?? null;
    showTurns(answer.turns, answer.running === true);
    showApprovals(answer.running === true && Array.isArray(answer.approvals) ? answer.approvals : []);
    said.textContent = answer.running ? onItWords(answer) : (answer.note ?? "");
    setRunning(answer.running === true, answer.answering?.agent ?? null);
    resumeButton.hidden = answer.running === true || answer.resumable !== true || lastAgent === null;
  }

  function ask(thisRound) {
    asking = null;
    run("read").then((answer) => {
      if (thisRound !== round) return;
      show(answer);
      if (running) asking = setTimeout(() => ask(thisRound), ASK_EVERY_MS);
      // A hidden box follows its house only until the reply ends.
      else if (!isOpen) forget();
    });
  }

  /** Stops following the house: no more asking, and nobody walks over for it. */
  function forget() {
    clearTimeout(asking);
    asking = null;
    round += 1;
    sounds.forget();
    if (running) setRunning(false);
    house = null;
  }

  function open(nextHouse, nextDoor) {
    if (isOpen) close({ giveFocusBack: false });
    if (nextDoor === null || nextDoor === undefined || nextHouse.project === null) return;
    // Back to the house whose reply runs hidden: keep following it, so its crew member doesn't turn for home.
    if (house !== null && house.project === nextHouse.project) clearTimeout(asking);
    else if (house !== null) forget();
    house = nextHouse;
    isOpen = true;
    door = nextDoor;
    round += 1;
    sounds.forget();
    shownTurns = "";
    shownApprovals = "";
    lastAgent = null;
    resumeButton.hidden = true;
    parallelConfirm.hidden = true;
    showStatus(null);
    showPin(null);
    const name = `${house.project} crew`;
    title.textContent = name;
    box.setAttribute("aria-label", `Chat with the ${name}`);
    log.setAttribute("aria-label", `Conversation with the ${name}`);
    field.setAttribute("aria-label", `Message to the ${name}`);
    field.value = "";
    field.style.height = "";
    unattachScreenshot();
    plan.replaceChildren();
    log.replaceChildren();
    approvals.replaceChildren();
    said.textContent = "Loading...";
    box.hidden = false;
    dock(box, house);
    field.focus({ preventScroll: true });
    ask(round);
  }

  /** Hides the box. A reply still coming keeps going, and is still asked after. */
  function close({ giveFocusBack = true } = {}) {
    if (!isOpen) return;
    const closed = house;
    isOpen = false;
    showVolumePanel(false);
    box.hidden = true;
    undock();
    if (!running) forget();
    if (giveFocusBack) onClose(closed);
  }

  /**
   * Sends one message the normal way: the typed one with any screenshot, or a
   * button's fixed one (`fromField` false), which leaves the box as it was.
   * `parallel` sends nothing of its own: the hub's parallel command knows the message.
   */
  async function sendMessage(message, { shot = null, fromField = false, parallel = false } = {}) {
    if ((message === "" && shot === null) || running || house === null) return;
    const thisRound = round;
    sounds.sent();
    setRunning(true);
    said.textContent = shot === null ? "Sending..." : "Sending the screenshot...";
    const shotProblem = shot === null ? null : await sendScreenshot(shot);
    if (thisRound !== round) return;
    if (shotProblem !== null) {
      setRunning(false);
      said.textContent = shotProblem;
      return;
    }
    (parallel ? run("parallel") : run("send", message, shot?.id)).then((outcome) => {
      if (thisRound !== round) return;
      if (outcome?.sent !== true) {
        setRunning(false);
        said.textContent = outcome?.reason ?? CANT_REACH_WORDS;
        return;
      }
      if (shot !== null) {
        screenshots.set(`${shot.id}.${shot.extension}`, shot.dataUrl);
        unattachScreenshot();
      }
      setRunning(true, outcome.answering?.agent ?? null);
      said.textContent = onItWords({ answering: outcome.answering, working: null });
      if (fromField) {
        field.value = "";
        fitField();
      }
      log.scrollTop = log.scrollHeight;
      clearTimeout(asking);
      ask(thisRound);
    });
  }

  parallelButton.addEventListener("click", () => {
    if (running || house === null) return;
    parallelWords.textContent = village.chat.parallelConfirmWords(house.project);
    parallelConfirm.setAttribute("aria-label", parallelWords.textContent);
    parallelConfirm.hidden = false;
    parallelCancel.focus({ preventScroll: true });
  });
  parallelCancel.addEventListener("click", () => {
    parallelConfirm.hidden = true;
    parallelButton.focus({ preventScroll: true });
  });
  parallelRun.addEventListener("click", () => {
    parallelConfirm.hidden = true;
    sendMessage(village.chat.PARALLEL_MESSAGE, { parallel: true });
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    sendMessage(field.value.trim(), { shot: attached, fromField: true });
  });

  unpin.addEventListener("click", () => {
    if (house === null) return;
    const thisRound = round;
    door.run([door.chatCommand, "unpin", shellQuoted(house.project)].join(" ")).then(answerFrom, () => null).then((outcome) => {
      if (thisRound !== round) return;
      if (outcome === null) said.textContent = CANT_REACH_WORDS;
      else showPin(null);
    });
  });

  field.addEventListener("input", fitField);
  field.addEventListener("paste", (event) => {
    const item = [...(event.clipboardData?.items ?? [])].find((each) => each.kind === "file" && each.type.startsWith("image/"));
    const file = item?.getAsFile();
    if (!file) return;
    event.preventDefault();
    attach(file);
  });
  box.addEventListener("dragover", (event) => {
    if ([...(event.dataTransfer?.types ?? [])].includes("Files")) event.preventDefault();
  });
  box.addEventListener("drop", (event) => {
    const file = event.dataTransfer?.files?.[0];
    if (!file) return;
    event.preventDefault();
    attach(file);
  });
  unattach.addEventListener("click", () => {
    unattachScreenshot();
    field.focus({ preventScroll: true });
  });
  field.addEventListener("keydown", (event) => {
    // isComposing: Enter that picks a word in an input method isn't a send.
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    form.requestSubmit();
  });

  fullView.addEventListener("click", () => {
    if (house === null) return;
    const thisRound = round;
    run("open").then((outcome) => {
      if (thisRound !== round) return;
      said.textContent = outcome?.sent === true ? "Opened in Terminal." : (outcome?.reason ?? CANT_REACH_WORDS);
    });
  });

  stopButton.addEventListener("click", () => {
    if (!running || house === null) return;
    const thisRound = round;
    run("stop").then(() => {
      if (thisRound !== round) return;
      clearTimeout(asking);
      ask(thisRound);
    });
  });

  closeButton.addEventListener("click", () => close());
  soundsButton.addEventListener("click", () => {
    showVolumePanel(volumePanel.hidden);
    if (!volumePanel.hidden) volumeSlider.focus({ preventScroll: true });
  });
  volumeSlider.addEventListener("input", () => {
    sounds.setVolume(Number(volumeSlider.value));
    showVolume();
  });
  // "change" comes once a drag lets go (and once per arrow key), so a drag previews once, not at every step.
  volumeSlider.addEventListener("change", () => sounds.preview());
  // Web Audio needed a gesture first; afplay doesn't, but a player may. Heard first, so Enter's own send can already blip.
  box.addEventListener("pointerdown", () => sounds.unlock(), true);
  box.addEventListener("keydown", () => sounds.unlock(), true);

  function closeOnEscape(event) {
    if (event.key !== "Escape" || !isOpen) return;
    // Heard before the close look's own Esc, so Esc shuts the volume, then the chat, first.
    event.stopImmediatePropagation();
    if (!volumePanel.hidden) {
      showVolumePanel(false);
      soundsButton.focus({ preventScroll: true });
      return;
    }
    close();
  }
  page.addEventListener("keydown", closeOnEscape, true);

  return {
    open,
    close,
    /** The house whose chat is open; null while none is. */
    get house() {
      return isOpen ? house : null;
    },
    stop() {
      close({ giveFocusBack: false });
      forget();
      page.removeEventListener("keydown", closeOnEscape, true);
      box.remove();
    },
  };
}
