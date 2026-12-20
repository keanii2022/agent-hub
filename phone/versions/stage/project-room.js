// A project's room on the stage (step 169): one ongoing chat with its crew under the project's panel.
// It is the old hub's house chat (scripts/hub/house-chat.ts, /api/houses/<project>), so it reads the
// same conversation, sends the same way, and answers the same requests.

import { at, button, get, make, post } from "../home/api.js";
import { nameOf } from "../home/people.js";

/** Quick asks per project id. They fill the box and never send on their own. */
export const QUICK_ASKS = {
  boxcutter: ["Work on the site", "Ask about the portal", "Ask about a client"],
  "money-crew": ["What paths can we take?", "How are we earning?"],
  "content-pipeline": ["Pick up where we left off", "What steps are left?"],
};
const GENERAL_ASKS = ["What's next?", "Where are we?"];

export const quickAsksOf = (project) => QUICK_ASKS[project] ?? GENERAL_ASKS;

const READ_MS = 5000;
const READ_WHILE_REPLYING_MS = 1500;
/** Closer to the bottom than this counts as reading the newest, so a new reply scrolls into view. */
const NEAR_BOTTOM_PX = 48;

let room = null;

/** Opens `project`'s room inside `holder`. With `canTalk` false the project has no house chat yet. */
export function openRoom(holder, project, canTalk) {
  closeRoom();
  const lines = make("ul", "lines room-lines");
  lines.setAttribute("role", "log");
  lines.setAttribute("aria-label", `Chat with the ${project.replace(/-/g, " ")} crew`);
  const asks = make("div", "room-asks");
  const waiting = make("div", "room-waiting");
  const form = make("form", "say room-say");
  const field = make("input", "say-field");
  field.type = "text";
  field.maxLength = 2000;
  field.placeholder = "Message the crew";
  field.setAttribute("aria-label", `Message the ${project.replace(/-/g, " ")} crew`);
  field.autocomplete = "off";
  field.enterKeyHint = "send";
  const go = make("button", "say-go", "Send");
  go.type = "submit";
  const stop = button("say-go room-stop", "Stop", () => stopReply());
  stop.hidden = true;
  const note = make("p", "say-note");
  note.setAttribute("role", "status");
  form.append(field, go, stop, note);
  for (const words of quickAsksOf(project)) {
    asks.append(
      button("room-ask", words, () => {
        field.value = words;
        field.focus({ preventScroll: true });
      }),
    );
  }
  holder.replaceChildren(lines, waiting, asks, form);
  room = { project, holder, lines, waiting, field, go, stop, note, timer: 0, drawn: "", running: false };
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    send();
  });
  followKeyboard(true);
  if (!canTalk) {
    lines.replaceWith(make("p", "focus-calm room-empty", "This project has no chat on the street yet."));
    field.disabled = true;
    go.disabled = true;
    return;
  }
  read();
}

export function closeRoom() {
  if (room === null) return;
  clearTimeout(room.timer);
  room = null;
  followKeyboard(false);
}

export const roomOpenFor = (project) => room?.project === project;

async function read() {
  const now = room;
  if (now === null) return;
  clearTimeout(now.timer);
  let answer = null;
  try {
    answer = await get(`houses/${at(now.project)}`);
  } catch {
    // Offline: the room keeps what it last showed.
  }
  if (room !== now) return;
  if (Array.isArray(answer?.turns)) draw(answer);
  else if (answer !== null) now.note.textContent = answer.reason ?? "Couldn't read the chat.";
  now.timer = setTimeout(read, now.running ? READ_WHILE_REPLYING_MS : READ_MS);
}

function draw(answer) {
  const now = room;
  const turns = answer.turns.filter((turn) => typeof turn.text === "string" && turn.text.trim() !== "");
  const approvals = Array.isArray(answer.approvals) ? answer.approvals : [];
  now.running = answer.running === true;
  now.stop.hidden = !now.running;
  now.go.hidden = now.running;
  const key = JSON.stringify([turns.length, turns.at(-1)?.text, now.running, answer.answering?.display, answer.working, answer.note, approvals.map((each) => each.id)]);
  if (key === now.drawn) return;
  now.drawn = key;
  const stuck = now.lines.scrollHeight - now.lines.scrollTop - now.lines.clientHeight < NEAR_BOTTOM_PX || now.lines.childElementCount === 0;
  const items = turns.map(lineOf);
  if (items.length === 0) items.push(make("li", "room-quiet", "No messages yet. Say what you want to work on."));
  if (now.running) {
    const who = answer.answering?.display ?? "The crew";
    const typing = make("li", "line them typing");
    typing.append(make("span", "line-who", who), make("span", "line-words", "typing…"));
    if (typeof answer.working === "string" && answer.working !== "") typing.append(make("span", "line-meta", answer.working));
    items.push(typing);
  }
  if (typeof answer.note === "string" && answer.note !== "") items.push(make("li", "room-quiet", answer.note));
  now.lines.replaceChildren(...items);
  now.waiting.replaceChildren(...approvals.map(approvalOf));
  if (stuck) now.lines.scrollTop = now.lines.scrollHeight;
}

function lineOf(turn) {
  if (turn.who === "clock") return make("li", "room-quiet", turn.text);
  const mine = turn.who === "you";
  const line = make("li", `line ${mine ? "you" : "them"}`);
  const words = make("span", "line-words", mine ? turn.text : (turn.short ?? turn.text));
  line.append(make("span", "line-who", mine ? "You" : (turn.label ?? nameOf(turn.agent))), words);
  if (!mine && typeof turn.short === "string" && turn.short !== turn.text) {
    const more = button("room-more", "Read all", () => {
      words.textContent = turn.text;
      more.remove();
    });
    line.append(more);
  }
  return line;
}

/** A request the running reply waits on, answered right here. A cut one is read in full before Allow. */
function approvalOf(request) {
  const card = make("div", `room-request${request.risk === "risky" ? " risky" : ""}`);
  const words = make("p", "room-request-words", request.plain ?? request.words);
  card.append(words);
  if (typeof request.why === "string") card.append(make("p", "room-request-why", request.why));
  const said = make("p", "say-note");
  const allow = button("room-allow", "Allow", () => answer(request.id, "allow", said));
  const deny = button("room-deny", "Deny", () => answer(request.id, "deny", said));
  const row = make("div", "room-request-row");
  if (request.truncated === true) {
    allow.disabled = true;
    const whole = button("room-more", "Read it all", async () => {
      const full = await get(`houses/${at(room.project)}/approvals/${at(request.id)}`).catch(() => null);
      if (typeof full?.fullWords !== "string") return void (said.textContent = full?.reason ?? "Couldn't open it.");
      words.textContent = full.fullWords;
      allow.disabled = false;
      whole.remove();
    });
    row.append(whole);
  }
  row.append(deny, allow);
  card.append(row, said);
  return card;
}

async function answer(id, choice, said) {
  const now = room;
  try {
    const outcome = await post(`houses/${at(now.project)}/answer`, { id, choice });
    if (outcome?.answered === false) said.textContent = outcome.reason ?? "That didn't go through.";
  } catch {
    said.textContent = "Couldn't reach the hub.";
  }
  if (room === now) read();
}

async function send() {
  const now = room;
  const text = now.field.value.trim();
  if (text === "" || now.running) return;
  now.go.disabled = true;
  now.note.textContent = "";
  try {
    const outcome = await post(`houses/${at(now.project)}/send`, { message: text });
    if (outcome?.sent === false) now.note.textContent = outcome.reason ?? "That didn't go through.";
    else now.field.value = "";
  } catch {
    now.note.textContent = "Couldn't reach the hub.";
  } finally {
    now.go.disabled = false;
  }
  if (room === now) {
    now.lines.scrollTop = now.lines.scrollHeight;
    read();
  }
}

async function stopReply() {
  const now = room;
  now.stop.disabled = true;
  try {
    await post(`houses/${at(now.project)}/stop`);
  } catch {
    now.note.textContent = "Couldn't reach the hub.";
  } finally {
    now.stop.disabled = false;
  }
  if (room === now) read();
}

// iOS keeps a fixed panel under the keyboard: lift it by what the keyboard covers, so the box stays in view.
function fitAboveKeyboard() {
  const view = window.visualViewport;
  const panel = room?.holder.closest(".focus");
  if (view === undefined || view === null || panel == null) return;
  const covered = Math.max(0, window.innerHeight - view.offsetTop - view.height);
  panel.style.setProperty("--keyboard", `${Math.round(covered)}px`);
  panel.style.setProperty("--visible", `${Math.round(view.height)}px`);
}

function followKeyboard(on) {
  const view = window.visualViewport;
  if (view === undefined || view === null) return;
  if (on) {
    view.addEventListener("resize", fitAboveKeyboard);
    view.addEventListener("scroll", fitAboveKeyboard);
    fitAboveKeyboard();
    return;
  }
  view.removeEventListener("resize", fitAboveKeyboard);
  view.removeEventListener("scroll", fitAboveKeyboard);
  for (const panel of document.querySelectorAll(".focus")) {
    panel.style.removeProperty("--keyboard");
    panel.style.removeProperty("--visible");
  }
}
