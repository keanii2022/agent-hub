// Step 77b: the community hall on the phone. One group chat with the whole
// crew, not tied to a house: a crew strip to @name someone, bubbles that show
// each member's robot, name and role, the "Landed on" card, and the hall's
// actions (keep, idea, topics, Terminal). The street's hall house opens it.

import { crew, engine, plaza } from "/village/index.js";
import { makeSpace, spacesOf, withSpaceAfter } from "/widget/make-space.js";
import { colourNameFor, foldsOf, ideaStartOf, isHallRead, mentionPartsOf, newRepliersOf, turnLookOf, typingWhoOf, withMention } from "/phone/hall-look.js";
import { shrunkPicture } from "/phone/asks.js";
import { handoffItem } from "/phone/hall-handoff.js";
import { CALL_START, MOST_HEAR_MS, NOT_READY, NOT_SET_UP_WORDS, callGateFor, callRefusalOf, createVoice, nextCallState, turnsToSpeak } from "/phone/voice.js";

const ANSWERING_EVERY_MS = 1000;
const QUIET_EVERY_MS = 5000;
const HOLD_MS = 600;
const HOLD_SLACK_PX = 10;
const TOAST_MS = 1600;
// Two replies landing in one read ding one after the other, not on top of each other.
const DING_GAP_MS = 260;
const NEWEST_SLACK_PX = 24;
// Three lines of 20px plus the 22px of padding, then it scrolls.
const FIELD_MOST_PX = 3 * 20 + 22;
const FACE_SIZE = { width: 32, height: 40, feetX: 16, feetY: 36 };
const CANT_REACH_WORDS = "The phone couldn't reach the hub.";
const NO_HALL_WORDS = "The hall isn't open on this hub yet.";
const NO_TERMINAL_WORDS = "This hub can't open the hall in Terminal yet.";
const OUT_LOUD_KEY = "hall-out-loud";
const MIC_DENIED_WORDS = "The mic is off for this app. Allow it in the iPhone's Settings.";
const NO_MIC_WORDS = "This phone can't use the mic here.";
const SAMPLE_LINE = (name) => `hey, it's ${name}. this is how i sound.`;

const palette = engine.palette;
const $ = (id) => document.getElementById(id);
const faces = new Map();

/** A crew member's robot head and shoulders in their colour, drawn once per colour by the village's own crew drawing. */
function faceUrlOf(colourName) {
  if (faces.has(colourName)) return faces.get(colourName);
  const { width, height, feetX, feetY } = FACE_SIZE;
  const surface = engine.createSurface(width, height);
  crew.drawCrewFigure(surface, {
    name: "hall",
    facing: "down",
    stride: null,
    look: { stripe: colourName, bulb: colourName, isWornOut: false, tiredness: "fresh" },
    task: null,
    msIntoTask: 0,
    at: { x: feetX, y: feetY },
    depthY: 0,
    ladder: null,
  });
  let top = height;
  let bottom = -1;
  let left = width;
  let right = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (surface.pixels[(y * width + x) * 4 + 3] === 0) continue;
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
  }
  const canvas = document.createElement("canvas");
  const across = Math.max(1, right - left + 1);
  const down = Math.max(1, Math.min(bottom - top + 1, Math.ceil((bottom - top + 1) * 0.55)));
  canvas.width = across;
  canvas.height = down;
  canvas.getContext("2d").putImageData(new ImageData(surface.pixels, width, height), -left, -top, left, top, across, down);
  const url = canvas.toDataURL();
  faces.set(colourName, url);
  return url;
}

function face(agent) {
  const picture = document.createElement("img");
  picture.className = "hall-face";
  picture.alt = "";
  picture.src = faceUrlOf(colourNameFor(agent, plaza.plazaLayout.cottages));
  return picture;
}

const colourOf = (agent) => palette[colourNameFor(agent, plaza.plazaLayout.cottages)];

/**
 * Starts the hall screen. `api(path, body, { raw })` talks to the phone
 * server and `voiceApi(path, { body, bytes })` makes its voice calls;
 * `lost(problem, said)` handles an unpaired or locked phone (true when it
 * did); `back()` leaves for the street; `lockNow()` locks the app.
 */
/** As the hub's HALL_PICTURES_AT_MOST. */
const PICTURES_AT_MOST = 4;

export function startHall({ api, voiceApi, lockNow, lost, back, replyNodes, iconButton, showTitle, ding = () => {}, sent = () => {}, moreGlyph, micGlyph, callGlyph, closeGlyph }) {
  const screen = $("hall");
  const log = $("hall-log");
  const field = $("hall-field");
  const said = $("hall-said");
  const menu = $("hall-menu");
  const more = $("hall-more");
  const panel = $("hall-panel");
  const mentions = $("hall-mentions");
  const at = $("hall-at");
  const terminalButton = menu.querySelector('[data-do="terminal"]');
  const callButton = $("hall-call-start");
  const callScreen = $("hall-call");
  const muteButton = $("hall-call-mute");
  const outLoudButton = $("hall-out-loud");
  const voicesBox = $("hall-voices");

  let opened = false;
  let timer = 0;
  let read = null;
  /** The newest read of the hall, kept across opens so the talk shows at once while a fresh read comes. */
  let lastRead = null;
  let shownTurns = "";
  let shownCount = { topic: null, turns: 0 };
  let shownRoster = "";
  /** The reply rounds tapped open, as "topic:lead turn"; they stay open across redraws. */
  const openFolds = new Set();
  let panelYes = null;
  let busy = false;
  /** The pictures waiting to go with the next message, shrunk: { base64, dataUrl } each. */
  let attached = [];
  const pictures = new Map();
  let outLoud = localStorage.getItem(OUT_LOUD_KEY) === "yes";
  let call = null;
  let spoken = null;
  let voiceStatus = null;
  let listening = null;
  let quiet = false;
  let strangers = [];
  const voice = createVoice({ voiceApi, onSpeaking: crewSpeaking });

  iconButton($("hall-back"), "back", "Back to the street");
  $("hall-back").addEventListener("click", back);
  iconButton($("hall-send"), "send", "Send to the hall");
  $("hall-stop").setAttribute("aria-label", "Stop the crew");
  iconButton(callButton, micGlyph(), "Call the crew");
  iconButton($("hall-call-end"), callGlyph(), "Hang up");
  iconButton(muteButton, micGlyph(), "Mute");
  iconButton(more, moreGlyph(), "More");
  // Each topic keeps its own spaces, apart from the project chats' ones.
  const spaceKeyOf = (topicId) => `hall:${topicId}`;
  function makeHallSpace() {
    if (read === null) return;
    makeSpace(localStorage, spaceKeyOf(read.topic.id), read.turns.length);
    shownTurns = "";
    showTurns(read);
    log.scrollTop = log.scrollHeight;
  }

  function spacer() {
    const item = document.createElement("li");
    item.className = "space";
    item.setAttribute("aria-label", "Space made here; earlier talk is above");
    const words = document.createElement("span");
    words.textContent = "earlier talk is above";
    item.append(words);
    return item;
  }
  showTitle($("hall-name"), "Community hall");

  const pops = document.createElement("div");
  pops.className = "game-pops";
  pops.setAttribute("aria-live", "polite");
  document.body.append(pops);
  function toast(words) {
    const each = document.createElement("p");
    each.className = "game-pop";
    each.dataset.tone = "save";
    each.textContent = words;
    pops.append(each);
    // Timed, not animationend: with reduced motion there is no animation to end.
    setTimeout(() => each.remove(), TOAST_MS);
  }

  function say(words) {
    if (said.textContent !== words) said.textContent = words;
  }

  // ---- reading the hall: every second while the crew talks, now and then otherwise

  function pollAgain() {
    clearTimeout(timer);
    if (!opened) return;
    const every = read?.answering || call?.state.phase === "crew" ? ANSWERING_EVERY_MS : QUIET_EVERY_MS;
    timer = setTimeout(step, document.hidden ? every * 3 : every);
  }

  async function step() {
    clearTimeout(timer);
    try {
      const answer = await api("hall");
      if (!opened) return;
      if (isHallRead(answer)) {
        showRead(answer);
        if (said.textContent === CANT_REACH_WORDS || said.textContent === NO_HALL_WORDS) say("");
      } else say(NO_HALL_WORDS);
    } catch (problem) {
      if (lost(problem, said)) return;
    }
    pollAgain();
  }

  function showRead(answer) {
    newRepliersOf(read, answer).forEach((agent, at) => setTimeout(() => ding(agent), at * DING_GAP_MS));
    read = answer;
    lastRead = answer;
    $("hall-topic").textContent = answer.topic.title;
    showRoster(answer.roster);
    showTurns(answer);
    const talking = answer.answering === true;
    const waitingOn = typingWhoOf(answer);
    const talkingWords = waitingOn === null || waitingOn.agent === null ? "the crew is talking…" : `${waitingOn.name} is talking…`;
    const talkingLine = $("hall-talking");
    const wordsShown = talkingLine.querySelector(".hall-talking-words");
    if (wordsShown.textContent !== talkingWords) wordsShown.textContent = talkingWords;
    talkingLine.style.setProperty("--agent-colour", waitingOn?.agent ? colourOf(waitingOn.agent) : "");
    showStop();
    screen.dataset.answering = talking ? "yes" : "no";
    speakNewTurns(answer);
  }

  // Stop sits on the "talking" line, away from Send, and also hushes the crew's voices, which can still be playing after the crew is done.
  function showStop() {
    $("hall-talking").hidden = read?.answering !== true && !voice.speaking;
  }

  // ---- the crew strip and the @ list

  function holdToShowRole(button, member) {
    let hold = null;
    let held = false;
    const cancel = () => {
      if (hold !== null) clearTimeout(hold.timer);
      hold = null;
    };
    button.addEventListener("pointerdown", (event) => {
      cancel();
      held = false;
      hold = {
        x: event.clientX,
        y: event.clientY,
        timer: setTimeout(() => {
          hold = null;
          held = true;
          say(`${member.name}: ${member.role}`);
        }, HOLD_MS),
      };
    });
    button.addEventListener("pointermove", (event) => {
      if (hold !== null && Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > HOLD_SLACK_PX) cancel();
    });
    for (const name of ["pointerup", "pointercancel", "pointerleave"]) button.addEventListener(name, cancel);
    button.addEventListener("contextmenu", (event) => event.preventDefault());
    button.addEventListener("click", (event) => {
      if (!held) return;
      held = false;
      event.stopImmediatePropagation();
    });
  }

  function mention(name) {
    field.value = withMention(field.value, name);
    fitField();
    showMentions(false);
    field.focus();
  }

  function memberButton(member, className) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.title = member.role;
    button.style.setProperty("--agent-colour", colourOf(member.agent));
    const name = document.createElement("span");
    name.className = "hall-member-name";
    name.textContent = member.name;
    button.append(face(member.agent), name);
    if (className === "hall-pick") {
      const role = document.createElement("span");
      role.className = "hall-role";
      role.textContent = member.role;
      button.append(role);
    }
    button.addEventListener("click", () => mention(member.name));
    return button;
  }

  function showRoster(roster) {
    const written = JSON.stringify(roster);
    if (written === shownRoster) return;
    shownRoster = written;
    $("hall-crew").replaceChildren(
      ...roster.map((member) => {
        const item = document.createElement("li");
        const button = memberButton(member, "hall-member");
        holdToShowRole(button, member);
        item.append(button);
        return item;
      }),
    );
    mentions.replaceChildren(...roster.map((member) => memberButton(member, "hall-pick")));
  }

  function showMentions(open) {
    mentions.hidden = !open || (read?.roster.length ?? 0) === 0;
    at.setAttribute("aria-expanded", String(!mentions.hidden));
  }

  // ---- the talk

  function youNodes(text, roster) {
    return text.split("\n").map((line) => {
      const row = document.createElement("p");
      for (const part of mentionPartsOf(line, roster)) {
        if (part.agent === undefined) row.append(part.text);
        else {
          const tag = document.createElement("span");
          tag.className = "mention";
          tag.textContent = part.text;
          row.append(tag);
        }
      }
      return row;
    });
  }

  function turnItem(turn, roster) {
    const look = turnLookOf(turn, roster);
    if (look.kind === "handoff") return handoffItem(turn, look, (id, choice) => api("hall/handoff", { id, choice }).finally(step));
    const item = document.createElement("li");
    if (look.kind === "landed") {
      item.className = "hall-landed";
      const label = document.createElement("strong");
      label.textContent = look.label;
      const words = document.createElement("p");
      words.append(label, look.text.slice(label.textContent.length));
      item.append(words);
      return item;
    }
    if (look.kind === "you") {
      item.className = "turn you";
      const sent = Array.isArray(turn.pictures) ? turn.pictures : typeof turn.picture === "string" ? [turn.picture] : [];
      if (sent.length > 0) {
        const row = document.createElement("div");
        row.className = "hall-pictures";
        row.dataset.count = String(sent.length);
        row.append(...sent.map(pictureOf));
        item.append(row);
      }
      if (look.text !== "") item.append(...youNodes(look.text, roster));
      return item;
    }
    item.className = "turn agent hall-turn";
    item.style.setProperty("--agent-colour", colourOf(turn.agent));
    const who = document.createElement("div");
    who.className = "hall-who";
    const name = document.createElement("strong");
    name.className = "hall-name";
    name.textContent = look.name;
    who.append(face(turn.agent), name);
    if (look.role !== null) {
      const role = document.createElement("span");
      role.className = "hall-role";
      role.textContent = look.role;
      who.append(role);
    }
    const body = document.createElement("div");
    body.className = "reply";
    body.append(...replyNodes(look.text));
    item.append(who, body);
    return item;
  }

  /** A crew line said to a stranger: shown like a bubble, kept on this phone only. */
  function strangerItem(line, roster) {
    const item = turnItem({ who: "agent", agent: line.agent, name: line.name, text: line.line }, roster);
    item.classList.add("hall-unsaved");
    const tag = document.createElement("span");
    tag.className = "hall-unsaved-tag";
    tag.textContent = "not saved";
    item.querySelector(".hall-who").append(tag);
    return item;
  }

  /** Three dots bouncing in the crew member's colour, the way a friend's "typing..." shows. */
  function typingDots() {
    const dots = document.createElement("span");
    dots.className = "typing-dots";
    dots.setAttribute("aria-hidden", "true");
    dots.append(...[0, 1, 2].map(() => document.createElement("i")));
    return dots;
  }

  /** The bubble of whoever the hall is waiting on, before their first words: their face and name, then the dots. */
  function typingBubble(who) {
    const item = document.createElement("li");
    item.className = "turn agent hall-turn typing";
    item.setAttribute("aria-label", `${who.name} ${who.agent === null ? "are" : "is"} typing`);
    const head = document.createElement("div");
    head.className = "hall-who";
    const name = document.createElement("strong");
    name.className = "hall-name";
    name.textContent = who.name;
    if (who.agent !== null) {
      item.style.setProperty("--agent-colour", colourOf(who.agent));
      head.append(face(who.agent));
    }
    head.append(name);
    item.append(head, typingDots());
    return item;
  }

  /** The chip under a round's lead answer: "+2 · Sora, Jig" with their faces; a tap shows or hides their turns in place. */
  function foldChip(key, folded, roster) {
    const item = document.createElement("li");
    item.className = "hall-fold";
    const button = document.createElement("button");
    button.type = "button";
    const agents = [...new Set(folded.map(({ turn }) => turn.agent))];
    const names = agents.map((agent) => turnLookOf({ who: "agent", agent, text: "" }, roster).name);
    const count = document.createElement("span");
    count.textContent = `+${folded.length} · ${names.join(", ")}`;
    button.append(...agents.map(face), count);
    const setOpen = (open) => {
      button.setAttribute("aria-expanded", String(open));
      for (const { item: turnItem } of folded) turnItem.hidden = !open;
    };
    setOpen(openFolds.has(key));
    button.addEventListener("click", () => {
      const open = !openFolds.has(key);
      if (open) openFolds.add(key);
      else openFolds.delete(key);
      setOpen(open);
    });
    item.append(button);
    return item;
  }

  function showTurns(answer) {
    const ours = strangers.filter((each) => each.topic === answer.topic.id);
    const waitingOn = typingWhoOf(answer);
    const onCall = call !== null;
    const written = JSON.stringify([answer.topic.id, answer.turns, answer.roster, ours.length, waitingOn, onCall]);
    if (written === shownTurns) return;
    const firstShow = shownTurns === "";
    shownTurns = written;
    // Only turns new since the last draw of this topic spring in; the rest sit still.
    const freshFrom = firstShow || shownCount.topic !== answer.topic.id ? Infinity : shownCount.turns;
    shownCount = { topic: answer.topic.id, turns: answer.turns.length };
    const atNewest = log.scrollHeight - log.scrollTop - log.clientHeight <= NEWEST_SLACK_PX;
    const answers = answer.turns.map((turn, at) => {
      const item = Object.assign(turnItem(turn, answer.roster), { turnsUpTo: at + 1 });
      if (at >= freshFrom) item.dataset.fresh = "yes";
      if (waitingOn?.live && at === answer.turns.length - 1) item.append(typingDots());
      return item;
    });
    const items = [...answers];
    if (items.length === 0) {
      const empty = document.createElement("li");
      empty.className = "note";
      empty.textContent = "Nobody's said anything yet. Ask the crew something.";
      items.push(empty);
    }
    for (const each of ours.toReversed()) items.splice(Math.min(each.after, items.length), 0, strangerItem(each.line, answer.roster));
    // On a call every line stays out, the way it's heard.
    for (const fold of onCall ? [] : foldsOf(answer.turns)) {
      const key = `${answer.topic.id}:${fold.lead}`;
      const folded = fold.folded.map((at) => ({ turn: answer.turns[at], item: answers[at] }));
      const chip = foldChip(key, folded, answer.roster);
      if (waitingOn?.live && fold.folded.includes(answer.turns.length - 1) && !openFolds.has(key)) chip.append(typingDots());
      items.splice(items.indexOf(answers[fold.lead]) + 1, 0, chip);
    }
    const spaces = spacesOf(localStorage, spaceKeyOf(answer.topic.id), answer.turns.length);
    const shown = withSpaceAfter(items, spaces, spacer, (item) => item.turnsUpTo ?? null);
    if (waitingOn !== null && !waitingOn.live) shown.push(typingBubble(waitingOn));
    log.replaceChildren(...shown);
    if (firstShow) stickToNewestUntil = Date.now() + STICK_TO_NEWEST_MS;
    if (firstShow || atNewest) toNewest();
  }

  // Pictures and faces load after the first draw and push the talk down; until the owner scrolls, the hall stays on the newest line.
  const STICK_TO_NEWEST_MS = 2500;
  let stickToNewestUntil = 0;
  function toNewest() {
    log.scrollTop = log.scrollHeight;
    requestAnimationFrame(() => {
      if (Date.now() < stickToNewestUntil) log.scrollTop = log.scrollHeight;
    });
  }
  log.addEventListener("load", () => {
    if (Date.now() < stickToNewestUntil) log.scrollTop = log.scrollHeight;
  }, true);
  for (const name of ["wheel", "touchstart"]) log.addEventListener(name, () => (stickToNewestUntil = 0), { passive: true });

  /** What shows the moment the hall opens: the last read (or one fetched ahead), else a quiet loading line. */
  function showStraightAway() {
    if (lastRead === null) {
      const waiting = document.createElement("li");
      waiting.className = "note";
      waiting.textContent = "Loading the hall…";
      log.replaceChildren(waiting);
      return;
    }
    $("hall-topic").textContent = lastRead.topic.title;
    showRoster(lastRead.roster);
    showTurns(lastRead);
  }

  // ---- sending

  function fitField() {
    field.style.height = "auto";
    field.style.height = `${Math.min(field.scrollHeight, FIELD_MOST_PX)}px`;
  }

  // ---- a picture sent with the next message

  /** The thumbnail on the owner's turn, fetched once per file; the page's CSP lets images load from data: only. */
  function pictureOf(file) {
    const image = document.createElement("img");
    image.className = "hall-picture";
    image.alt = "The picture you sent";
    const known = pictures.get(file);
    if (known !== undefined) image.src = known;
    else
      api("hall/picture", { file })
        .then((answer) => {
          if (typeof answer?.picture !== "string") return;
          pictures.set(file, answer.picture);
          image.src = answer.picture;
        })
        .catch(() => {});
    return image;
  }

  function setPictures(next) {
    attached = next;
    $("hall-attached").hidden = next.length === 0;
    $("hall-attached-thumbs").replaceChildren(
      ...next.map(({ dataUrl }) => {
        const thumb = document.createElement("img");
        thumb.src = dataUrl;
        thumb.alt = "";
        return thumb;
      }),
    );
    $("hall-attached-words").textContent = next.length === 1 ? "1 picture attached" : `${next.length} pictures attached`;
  }

  iconButton($("hall-unattach"), closeGlyph(), "Remove the pictures");
  $("hall-unattach").addEventListener("click", () => setPictures([]));
  $("hall-picture-field").addEventListener("change", async () => {
    const pictureField = $("hall-picture-field");
    const files = [...(pictureField.files ?? [])];
    pictureField.value = "";
    if (files.length === 0) return;
    const room = PICTURES_AT_MOST - attached.length;
    const shrunk = await Promise.all(files.slice(0, room).map((file) => shrunkPicture(file).catch(() => null)));
    const read = shrunk.filter((each) => each !== null);
    if (read.length < shrunk.length) say("A picture couldn't be read. Try a screenshot or a JPG.");
    else if (files.length > room) say(`${PICTURES_AT_MOST} pictures at most in one message.`);
    setPictures([...attached, ...read]);
  });

  // Stop used to show up where Send was, so a double tap on Send stopped the crew a second after sending (12-15). It lives on the talking line now; this stays as a second guard.
  const STOP_IGNORED_AFTER_SEND_MS = 2500;
  let sentAt = 0;

  async function send() {
    const text = field.value;
    if ((text.trim() === "" && attached.length === 0) || busy) return;
    busy = true;
    const outcome = await (attached.length === 0 ? api("hall/send", { text }) : api("hall/attach", { text, images: attached.map(({ base64 }) => base64) })).catch(() => null);
    busy = false;
    if (outcome?.sent === true) {
      sentAt = Date.now();
      sent();
      setPictures([]);
      field.value = "";
      fitField();
      say("");
      log.scrollTop = log.scrollHeight;
    } else say(outcome?.reason ?? CANT_REACH_WORDS);
    step();
  }

  $("hall-composer").addEventListener("submit", (event) => {
    event.preventDefault();
    send();
  });
  // The keyboard's key says "send", so Enter sends; Shift+Enter still starts a new line.
  field.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    send();
  });
  field.addEventListener("input", fitField);
  $("hall-stop").addEventListener("click", async () => {
    if (Date.now() - sentAt < STOP_IGNORED_AFTER_SEND_MS) return;
    voice.hush();
    if (read?.answering !== true) return;
    await api("hall/stop", {}).catch(() => null);
    step();
  });

  // ---- voice: the crew out loud, and a stranger on the line

  const talksOutLoud = () => outLoud || call !== null;

  function showOutLoud() {
    outLoudButton.setAttribute("aria-pressed", String(talksOutLoud()));
  }

  async function voiceStatusNow() {
    try {
      voiceStatus = await voice.status();
    } catch (problem) {
      if (lost(problem, said)) return null;
      voiceStatus = NOT_READY;
    }
    return voiceStatus;
  }

  /** From now on, finished crew turns are said out loud; the ones already here stay quiet. */
  function speakFromNow() {
    spoken = read === null ? null : { topic: read.topic.id, upTo: read.turns.length, said: 0 };
  }

  function speakNewTurns(answer) {
    if (call !== null) callHears({ type: "read", answering: answer.answering === true, speaking: voice.speaking, at: Date.now() });
    if (!talksOutLoud() || quiet) return;
    if (spoken === null || spoken.topic !== answer.topic.id) {
      spoken = { topic: answer.topic.id, upTo: answer.turns.length, said: 0 };
      return;
    }
    const next = turnsToSpeak(answer.turns, answer.answering === true, spoken.upTo, spoken.said);
    spoken.upTo = next.upTo;
    spoken.said = next.said;
    if (voiceStatus?.ready !== true) return;
    for (const turn of next.speak) voice.speak(turn.agent, turn.text);
  }

  function setOutLoud(on) {
    outLoud = on;
    localStorage.setItem(OUT_LOUD_KEY, on ? "yes" : "no");
    showOutLoud();
    if (!on && call === null) return voice.hush();
    if (!on) return;
    voice.wake();
    speakFromNow();
    voiceStatusNow().then((status) => {
      if (status !== null && !status.ready) say(status.missing ?? NOT_SET_UP_WORDS);
    });
  }

  /**
   * Listens once, then sends what was heard for the round. Answers the Mac's
   * answer, { reason } when the Mac can't hear it, { nothing, why } when no
   * speech came, or null when the phone lost the hub.
   */
  async function hearOnce(round, { quietly = false, ...limits } = {}) {
    voice.hush();
    if (!quietly) say("Listening…");
    listening = voice.listen(limits);
    const { why, pcm } = await listening.done;
    listening = null;
    if (pcm === null) {
      if (why === "denied") say(MIC_DENIED_WORDS);
      else if (why === "no-mic") say(NO_MIC_WORDS);
      else if (!quietly) say("");
      return { nothing: true, why };
    }
    if (!quietly) say("Got it…");
    try {
      return await voice.hear(round, pcm);
    } catch (problem) {
      lost(problem, said);
      return null;
    }
  }

  function setQuiet(on) {
    quiet = on;
    screen.dataset.quiet = on ? "yes" : "no";
    for (const control of [field, at, callButton, $("hall-send")]) control.disabled = on;
  }

  // ---- a call: the crew on the line, hands-free

  function callTile(agent, name, colour) {
    const tile = document.createElement("li");
    tile.className = "hall-call-tile";
    tile.dataset.agent = agent;
    if (colour !== null) tile.style.setProperty("--agent-colour", colour);
    const label = document.createElement("span");
    label.className = "hall-member-name";
    label.textContent = name;
    if (agent === "") {
      const you = document.createElement("span");
      you.className = "hall-call-you";
      you.setAttribute("aria-hidden", "true");
      tile.append(you, label);
    } else tile.append(face(agent), label);
    return tile;
  }

  function showCallCrew() {
    $("hall-call-crew").replaceChildren(callTile("", "you", null), ...(read?.roster ?? []).map((member) => callTile(member.agent, member.name, colourOf(member.agent))));
  }

  function lightTile(agent) {
    for (const tile of $("hall-call-crew").children) tile.dataset.talking = tile.dataset.agent === agent ? "yes" : "no";
  }

  function callSays(words) {
    const line = $("hall-call-said");
    if (line.textContent !== words) line.textContent = words;
  }

  function showCallState() {
    if (call === null) return;
    const { phase, muted } = call.state;
    callScreen.dataset.phase = phase;
    muteButton.setAttribute("aria-pressed", String(muted));
    iconButton(muteButton, micGlyph(), muted ? "Unmute" : "Mute");
    if (call.micProblem !== null) return callSays(call.micProblem);
    if (call.ears === null) return callSays("calling…");
    if (call.speaker !== null) {
      const member = read?.roster.find((each) => each.agent === call.speaker);
      return callSays(`${member?.name ?? call.speaker} is talking`);
    }
    if (phase === "sending" || phase === "crew") return callSays("crew's thinking…");
    if (muted) return callSays("you're muted");
    callSays(call.you ? "you're talking…" : "listening…");
  }

  function showCallTime() {
    const seconds = Math.floor((Date.now() - call.startedAt) / 1000);
    $("hall-call-time").textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  }

  /** Moves the call on by one event; a phase change also changes what the mic listens for. */
  function callHears(event) {
    if (call === null) return;
    const was = call.state.phase;
    call.state = nextCallState(call.state, event);
    if (call.state.phase !== was) callNote("phase", { from: was, to: call.state.phase, because: event.type });
    if (call.state.phase !== was) {
      if (call.state.phase === "listening") {
        call.you = false;
        lightTile(null);
      }
      call.ears?.regate();
    }
    showCallState();
  }

  function crewSpeaking(agent) {
    showStop();
    if (call === null) return;
    if (call.speaker !== agent) callNote(agent === null ? "crew-quiet" : "crew-speaking", agent === null ? {} : { agent });
    call.speaker = agent;
    lightTile(agent);
    if (agent === null) callHears({ type: "read", answering: read?.answering === true, speaking: false, at: Date.now() });
    else showCallState();
  }

  function youSpeak() {
    if (call === null || call.state.muted) return;
    if (call.state.phase === "crew") {
      // Keani cut in: the crew stops out loud here; the Mac stops any still writing when the turn lands.
      voice.hush();
      callNote("barge");
      callHears({ type: "barge" });
    }
    if (call.state.phase !== "listening") return;
    callNote("you-start");
    call.you = true;
    lightTile("");
    showCallState();
  }

  async function yourTurn(pcm, why = "pause") {
    if (call === null) return;
    const seconds = pcm.length / 2 / 16000;
    if (call.state.phase !== "listening") return callNote("turn-dropped", { why, seconds });
    const thisCall = call;
    callNote("turn-sent", { why, seconds });
    callHears({ type: "speech-end" });
    lightTile(null);
    const askedAt = Date.now();
    let heard;
    try {
      heard = await voice.hear("call", pcm);
    } catch (problem) {
      lost(problem, said);
      heard = {};
    }
    if (call !== thisCall) return;
    callNote("heard", { text: typeof heard.heard === "string" ? heard.heard : null, owner: heard.owner ?? null, sent: heard.sent ?? null, nothing: heard.nothing ?? null, reason: heard.reason ?? null, ms: Date.now() - askedAt });
    callHears({ type: "answer", heard, at: Date.now() });
    if (call.state.phase === "crew") {
      speakFromNow();
      step();
    } else if (call.state.phase === "stranger") {
      hangUp("stranger");
      stranger(Array.isArray(heard.roast) ? heard.roast : []);
    } else {
      const refusal = callRefusalOf(heard, CANT_REACH_WORDS);
      if (refusal !== null) sayOnCall(refusal);
    }
  }

  /** Written on the call screen and said out loud in the first crew voice, so a "no" isn't dead air. */
  function sayOnCall(words) {
    callSays(words);
    const agent = read?.roster[0]?.agent;
    if (voiceStatus?.ready === true && typeof agent === "string") voice.speak(agent, words);
  }

  // The call log (step 114): every step of a call goes to the Mac's data/call-log.jsonl, a few seconds at a time.
  const CALL_NOTES_EVERY_MS = 3000;
  let callNotes = [];
  let callNotesFor = "";
  let callNotesTimer = 0;

  function callNote(kind, details = {}) {
    if (call === null) return;
    callNotesFor = call.id;
    callNotes.push({ kind, atMs: Date.now(), phase: call.state.phase, muted: call.state.muted, ...details });
    clearTimeout(callNotesTimer);
    callNotesTimer = setTimeout(sendCallNotes, CALL_NOTES_EVERY_MS);
  }

  function sendCallNotes() {
    clearTimeout(callNotesTimer);
    if (callNotes.length === 0) return Promise.resolve();
    const events = callNotes;
    callNotes = [];
    return fetch("/api/call-log", { method: "POST", credentials: "same-origin", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify({ call: callNotesFor, events }) }).catch(() => {});
  }

  /** "Something's wrong": the owner's words go to the Mac with the last few minutes of the call log. */
  async function reportProblem() {
    const words = window.prompt("What went wrong? It's saved with the last few minutes of what happened.");
    if (words === null || words.trim() === "") return;
    callNote("report", { words });
    await sendCallNotes();
    const answer = await api("report", { text: words, screen: call === null ? "hall" : "hall-call" }).catch(() => null);
    const thanks = answer?.saved === true ? "Sent. The crew will look at it — see Pulse › Your reports." : CANT_REACH_WORDS;
    if (call !== null) callSays(thanks);
    else say(thanks);
  }

  async function startCall() {
    if (call !== null || quiet) return;
    // Made inside the tap: iOS only starts sound and the mic from one.
    voice.wake();
    voice.hush();
    const status = voiceStatus?.ready === true ? voiceStatus : await voiceStatusNow();
    if (status === null) return;
    if (!status.ready) return say(status.missing ?? NOT_SET_UP_WORDS);
    call = { id: Date.now().toString(36), state: CALL_START, startedAt: Date.now(), clock: 0, ears: null, micProblem: null, speaker: null, you: false };
    const thisCall = call;
    callNote("call-start", { voices: Object.keys(status.voices ?? {}).length });
    setMenu(false);
    closePanel();
    showMentions(false);
    showCallCrew();
    screen.dataset.call = "yes";
    callScreen.hidden = false;
    showCallTime();
    call.clock = setInterval(showCallTime, 1000);
    callSays("calling…");
    if (read !== null) showTurns(read);
    $("hall-call-end").focus();
    try {
      const ears = await voice.openCall({ gateFor: () => callGateFor(thisCall.state.phase), onSpeech: youSpeak, onTurn: yourTurn });
      if (call !== thisCall) return ears.close();
      call.ears = ears;
      callNote("mic-open");
      showCallState();
    } catch (problem) {
      if (call !== thisCall) return;
      call.micProblem = problem.message === "denied" ? MIC_DENIED_WORDS : NO_MIC_WORDS;
      callNote("mic-problem", { why: problem.message });
      showCallState();
    }
  }

  function hangUp(why = "hang-up") {
    if (call === null) return;
    callNote("call-end", { why, seconds: Math.round((Date.now() - call.startedAt) / 1000) });
    sendCallNotes();
    clearInterval(call.clock);
    call.ears?.close();
    call = null;
    voice.hush();
    lightTile(null);
    delete screen.dataset.call;
    callScreen.hidden = true;
    showOutLoud();
    if (read !== null) {
      // The call showed every reply out; keep them out so the talk doesn't fold shut under Keani.
      for (const fold of foldsOf(read.turns)) openFolds.add(`${read.topic.id}:${fold.lead}`);
      shownTurns = "";
      showTurns(read);
      log.scrollTop = log.scrollHeight;
    }
    // On a phone, focusing would pop the keyboard over the talk Keani just heard.
    if (opened && matchMedia("(pointer: fine)").matches) field.focus();
  }

  callButton.addEventListener("click", startCall);
  $("hall-call-end").addEventListener("click", () => hangUp());
  $("hall-call-report").addEventListener("click", reportProblem);
  muteButton.addEventListener("click", () => {
    if (call === null) return;
    callHears({ type: "mute" });
    callNote(call.state.muted ? "mute" : "unmute");
    call.ears?.mute(call.state.muted);
    if (!call.state.muted) call.you = false;
    showCallState();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) hangUp("app-hidden");
  });

  /** Someone else spoke: the crew roasts them out loud (not saved), goes quiet, and only Keani's voice in 30 s keeps the app open. */
  async function stranger(lines) {
    setQuiet(true);
    say("");
    if (read !== null) {
      for (const line of lines) strangers.push({ topic: read.topic.id, after: read.turns.length, line });
      shownTurns = "";
      showRead(read);
      log.scrollTop = log.scrollHeight;
    }
    await Promise.all(lines.map((line) => voice.speak(line.agent, line.line)));
    if (!opened || !quiet) return;
    say("The crew went quiet.");
    const until = Date.now() + MOST_HEAR_MS;
    while (opened && quiet && Date.now() < until) {
      const left = until - Date.now();
      const heard = await hearOnce("watch", { quietly: true, nothingAfterMs: left, mostMs: left });
      if (!opened || !quiet) return;
      if (heard?.owner === true) {
        setQuiet(false);
        say("");
        if (heard.sent === true) log.scrollTop = log.scrollHeight;
        step();
        return;
      }
      if (heard?.owner === false || heard?.lock === true || heard?.why === "denied" || heard?.why === "no-mic") break;
    }
    if (opened && quiet) lockUp();
  }

  function lockUp() {
    setQuiet(false);
    say("");
    lockNow();
  }

  // Sound for the crew's voices has to be let in by a tap; any tap in the hall will do.
  screen.addEventListener("pointerdown", () => {
    if (talksOutLoud()) voice.wake();
  });

  // ---- the actions menu and its panel

  const setMenu = (open) => {
    menu.hidden = !open;
    more.setAttribute("aria-expanded", String(open));
  };
  more.addEventListener("click", () => setMenu(menu.hidden));
  document.addEventListener("pointerdown", (event) => {
    if (!menu.hidden && !event.target.closest("#hall .more")) setMenu(false);
    if (!mentions.hidden && !event.target.closest("#hall-mentions, #hall-at")) showMentions(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !opened) return;
    if (!menu.hidden) {
      setMenu(false);
      more.focus();
    } else if (!panel.hidden) closePanel();
    else if (!mentions.hidden) showMentions(false);
  });

  function openPanel(title, { idea = null, topics = null, voices = null, yes = null, yesWords = "" }) {
    panel.querySelector(".hall-panel-title").textContent = title;
    panel.setAttribute("aria-label", title);
    const ideaField = $("hall-idea");
    ideaField.hidden = idea === null;
    if (idea !== null) ideaField.value = idea;
    const list = panel.querySelector(".hall-topics");
    list.hidden = topics === null;
    list.replaceChildren(...(topics ?? []));
    voicesBox.hidden = voices === null;
    voicesBox.replaceChildren(...(voices ?? []));
    const yesButton = panel.querySelector(".yes");
    yesButton.hidden = yes === null;
    yesButton.textContent = yesWords;
    panelYes = yes;
    panel.hidden = false;
    (idea !== null ? ideaField : (list.querySelector("button") ?? panel.querySelector(".no"))).focus();
  }

  function closePanel() {
    if (!voicesBox.hidden) listening?.stop();
    panel.hidden = true;
    voicesBox.hidden = true;
    panelYes = null;
  }
  panel.querySelector(".no").addEventListener("click", closePanel);
  panel.querySelector(".yes").addEventListener("click", () => panelYes?.());

  async function keep() {
    const outcome = await api("hall/keep", {}).catch(() => null);
    if (outcome?.kept !== true) return say(outcome?.reason ?? CANT_REACH_WORDS);
    toast("KEPT");
    say("Kept. It stays in Past topics.");
  }

  function offerIdea() {
    openPanel("That's a project", {
      idea: ideaStartOf(read?.turns ?? []),
      yesWords: "Add idea",
      yes: async () => {
        const text = $("hall-idea").value.trim();
        if (text === "") return;
        const outcome = await api("hall/idea", { text }).catch(() => null);
        if (outcome?.added !== true) return say(outcome?.reason ?? CANT_REACH_WORDS);
        closePanel();
        toast("IDEA ADDED");
        say("Added to the ideas list.");
      },
    });
  }

  async function switchTo(path, body, words) {
    const answer = await api(path, body).catch(() => null);
    if (!isHallRead(answer)) return say(answer?.reason ?? CANT_REACH_WORDS);
    closePanel();
    say("");
    shownTurns = "";
    showRead(answer);
    toast(words);
    pollAgain();
  }

  /** The hall's notes: what the crew saved when asked to remember something. */
  async function showNotes() {
    const answer = await api("hall/notes").catch(() => null);
    if (!Array.isArray(answer?.notes)) return say(CANT_REACH_WORDS);
    if (answer.notes.length === 0) {
      openPanel("No notes yet. Ask the crew to save something and it lands here.", {});
      return;
    }
    openPanel("Hall notes", {
      topics: answer.notes.toReversed().map((note) => {
        const item = document.createElement("li");
        item.className = "hall-note";
        const words = document.createElement("p");
        words.textContent = note.text;
        const when = document.createElement("span");
        when.className = "hall-topic-when";
        const day = new Date(`${note.day}T12:00:00`);
        when.textContent = Number.isNaN(day.getTime()) ? note.day : day.toLocaleDateString([], { month: "short", day: "numeric" });
        item.append(words, when);
        return item;
      }),
    });
  }

  function offerTopics() {
    const topics = [...(read?.topics ?? [])].sort((one, other) => String(other.startedAt).localeCompare(String(one.startedAt)));
    if (topics.length === 0) {
      openPanel("No past topics yet.", {});
      return;
    }
    openPanel("Past topics", {
      topics: topics.map((topic) => {
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        const title = document.createElement("span");
        title.className = "hall-topic-title";
        title.textContent = topic.title;
        const when = document.createElement("span");
        when.className = "hall-topic-when";
        const started = new Date(topic.startedAt);
        when.textContent = [Number.isNaN(started.getTime()) ? "" : started.toLocaleDateString([], { month: "short", day: "numeric" }), topic.kept ? "kept" : "", topic.id === read?.topic.id ? "now" : ""].filter(Boolean).join(" · ");
        button.append(title, when);
        if (topic.id === read?.topic.id) button.setAttribute("aria-current", "true");
        button.addEventListener("click", () => switchTo("hall/open", { id: topic.id }, "TOPIC OPENED"));
        item.append(button);
        return item;
      }),
    });
  }

  async function openTerminal() {
    const outcome = await api("hall/full-view", {}, { raw: true }).catch(() => null);
    if (outcome?.status === 404) {
      terminalButton.hidden = true;
      return say(NO_TERMINAL_WORDS);
    }
    if (outcome === null || outcome.status >= 400) return say(outcome?.data?.reason ?? CANT_REACH_WORDS);
    toast("ON THE MAC");
  }

  // ---- the Voices panel: each crew member's voice, and teaching it Keani's

  function note(words, className = "note") {
    const line = document.createElement("p");
    line.className = className;
    line.textContent = words;
    return line;
  }

  function voiceRow(member, status) {
    const row = document.createElement("li");
    row.className = "hall-voice";
    row.style.setProperty("--agent-colour", colourOf(member.agent));
    const name = document.createElement("span");
    name.className = "hall-member-name";
    name.textContent = member.name;
    const choice = document.createElement("select");
    choice.setAttribute("aria-label", `${member.name}'s voice`);
    choice.append(
      ...status.choices.map((each) => {
        const option = document.createElement("option");
        option.value = each.id;
        option.textContent = each.label;
        return option;
      }),
    );
    choice.value = status.voices[member.agent] ?? "";
    choice.addEventListener("change", async () => {
      try {
        const answer = await voice.pick(member.agent, choice.value);
        if (answer === null) return say(CANT_REACH_WORDS);
        voiceStatus = answer;
      } catch (problem) {
        lost(problem, said);
      }
    });
    const play = document.createElement("button");
    play.type = "button";
    play.className = "icon";
    iconButton(play, "play", `Hear ${member.name}`);
    play.addEventListener("click", () => {
      voice.wake();
      voice.hush();
      voice.speak(member.agent, SAMPLE_LINE(member.name));
    });
    row.append(face(member.agent), name, choice, play);
    return row;
  }

  function teachNodes(status) {
    const box = document.createElement("div");
    box.className = "hall-teach";
    const done = status.enrolled >= status.needed;
    box.append(note("Teach it your voice", "hall-teach-title"));
    if (done) box.append(note("It knows your voice now."));
    else box.append(note("Read this out loud:"), note(`“${status.phrases[status.enrolled] ?? ""}”`, "hall-phrase"));
    box.append(note(`${Math.min(status.enrolled, status.needed)} of ${status.needed}`, "hall-teach-count"));
    const buttons = document.createElement("div");
    buttons.className = "row";
    if (!done) {
      const record = document.createElement("button");
      record.type = "button";
      record.className = "hall-record";
      record.textContent = "Record";
      record.addEventListener("click", () => teach(record));
      buttons.append(record);
    }
    const again = document.createElement("button");
    again.type = "button";
    again.textContent = "Start over";
    again.hidden = status.enrolled === 0;
    again.addEventListener("click", forgetMe);
    buttons.append(again);
    box.append(buttons);
    return box;
  }

  function voicesNodes(status) {
    if (!status.ready) return [note(status.missing ?? NOT_SET_UP_WORDS)];
    const list = document.createElement("ul");
    list.className = "hall-voice-list";
    list.append(...(read?.roster ?? []).map((member) => voiceRow(member, status)));
    return [list, teachNodes(status)];
  }

  function showVoices(status) {
    if (panel.hidden || voicesBox.hidden) return;
    voicesBox.replaceChildren(...voicesNodes(status));
  }

  async function offerVoices() {
    voice.wake();
    openPanel("Voices", { voices: [note("Asking the Mac…")] });
    const status = await voiceStatusNow();
    if (status !== null) showVoices(status);
  }

  async function teach(record) {
    if (listening !== null) return listening.stop();
    voice.wake();
    record.textContent = "Stop";
    record.dataset.listening = "yes";
    say("Listening…");
    const heard = await hearOnce("enroll", { quietly: true });
    if (heard === null) return;
    if (typeof heard.enrolled === "number" && voiceStatus !== null) {
      voiceStatus = { ...voiceStatus, enrolled: heard.enrolled, needed: Number(heard.needed) || voiceStatus.needed };
      say(voiceStatus.enrolled >= voiceStatus.needed ? "Got it. It knows your voice now." : "Got it. Next one.");
    } else if (heard.reason !== undefined) say(heard.reason);
    else if (heard.why === undefined || heard.why === "nothing" || heard.why === "stopped") say("Didn't catch that. Try again.");
    if (voiceStatus !== null) showVoices(voiceStatus);
  }

  async function forgetMe() {
    try {
      const answer = await voice.forget();
      if (answer === null || voiceStatus === null) return say(CANT_REACH_WORDS);
      voiceStatus = { ...voiceStatus, enrolled: 0 };
      say("Starting over.");
      showVoices(voiceStatus);
    } catch (problem) {
      lost(problem, said);
    }
  }

  const actions = {
    keep,
    idea: offerIdea,
    new: () => switchTo("hall/new", {}, "NEW TOPIC"),
    past: offerTopics,
    picture: () => $("hall-picture-field").click(),
    mention: () => showMentions(true),
    notes: showNotes,
    space: makeHallSpace,
    terminal: openTerminal,
    voices: offerVoices,
    report: reportProblem,
    "out-loud": () => setOutLoud(!talksOutLoud()),
  };
  menu.addEventListener("click", (event) => {
    const chosen = event.target.closest("button[data-do]");
    if (chosen === null) return;
    setMenu(false);
    actions[chosen.dataset.do]();
  });

  // The hall's first read can take a couple of seconds on a long topic, so it's fetched once ahead, quietly, after the street is up.
  const PREFETCH_AFTER_MS = 1500;
  setTimeout(() => {
    if (lastRead !== null || opened) return;
    fetch("/api/hall", { credentials: "same-origin" })
      .then((response) => (response.ok ? response.json() : null))
      .then((answer) => {
        if (lastRead === null && isHallRead(answer)) lastRead = answer;
      })
      .catch(() => {});
  }, PREFETCH_AFTER_MS);

  return {
    get isOpen() {
      return opened;
    },
    /** `draft` lands in the box ready to edit, never sent on its own (the whiteboard's "ask about it"). */
    open({ draft = null } = {}) {
      opened = true;
      read = null;
      shownTurns = "";
      say("");
      setMenu(false);
      closePanel();
      showMentions(false);
      if (typeof draft === "string" && draft !== "") {
        field.value = draft;
        field.focus();
        field.setSelectionRange(draft.length, draft.length);
      }
      fitField();
      showStraightAway();
      spoken = null;
      showOutLoud();
      if (talksOutLoud()) voiceStatusNow();
      step();
    },
    refresh() {
      if (opened) step();
    },
    close() {
      opened = false;
      clearTimeout(timer);
      hangUp();
      voice.hush();
      listening?.stop();
      strangers = [];
      // Walking out of a quiet room doesn't get a stranger past it.
      if (quiet) lockUp();
    },
  };
}
