// A conversation, slid up over the car: one project's crew, or the whole
// train (the hub's hall). One field and Send; Stop only while someone answers.

import { faceCanvas } from "./crew.js";
import { api, houseApi } from "./hub.js";

const READ_EVERY_MS = { busy: 2000, calm: 6000 };

function make(tag, className = "", words = "") {
  const made = document.createElement(tag);
  if (className !== "") made.className = className;
  if (words !== "") made.textContent = words;
  return made;
}

/** One turn of either kind of chat as a bubble, or null for what the table handles. */
function bubbleOf(turn) {
  if (turn.who === "you") return make("p", "bubble bubble-you", turn.text);
  if (turn.who === "agent") {
    const bubble = make("div", "bubble bubble-crew");
    const who = make("p", "bubble-who");
    who.append(faceCanvas(turn.agent, 2), make("b", "", turn.name ?? turn.label ?? turn.agent));
    bubble.append(who, make("p", "bubble-words", turn.text));
    return bubble;
  }
  if (turn.who === "handoff") return make("p", "bubble bubble-note", turn.state === "waiting" ? `Hand-off to ${turn.project} is at your table.` : `Hand-off to ${turn.project}: ${turn.state ?? "sent"}.`);
  return make("p", "bubble bubble-note", turn.text);
}

/**
 * `where` is { project } or { train: true }. `changed()` is called after a
 * send, so the car can re-read the houses.
 */
export function startTalk(sheet, { changed, closed }) {
  let where = null;
  let timer = 0;
  let shownTurns = 0;
  let busy = false;

  const title = make("h2", "talk-title");
  title.id = "talk-title";
  const sub = make("p", "talk-sub");
  const close = make("button", "talk-close", "Done");
  close.type = "button";
  const top = make("header", "talk-top");
  const heading = make("div", "");
  heading.append(title, sub);
  top.append(heading, close);
  const log = make("div", "talk-log");
  log.setAttribute("role", "log");
  log.setAttribute("aria-live", "polite");
  const status = make("p", "talk-status");
  const stop = make("button", "link", "Stop");
  stop.type = "button";
  stop.hidden = true;
  const statusRow = make("div", "talk-status-row");
  statusRow.append(status, stop);
  const form = make("form", "talk-form");
  const field = make("input", "talk-field");
  field.type = "text";
  field.autocomplete = "off";
  field.enterKeyHint = "send";
  field.setAttribute("aria-label", "Message");
  const send = make("button", "talk-send", "Send");
  send.type = "submit";
  form.append(field, send);
  const panel = make("div", "talk-panel");
  panel.append(top, log, statusRow, form);
  sheet.replaceChildren(panel);
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");
  sheet.setAttribute("aria-labelledby", "talk-title");

  const pathOf = () => (where.train ? "hall" : houseApi(where.project));

  async function read() {
    if (where === null) return;
    const asked = where;
    const answer = await api(pathOf()).catch(() => null);
    if (asked !== where || answer === null || answer.reason !== undefined) {
      if (asked === where && answer?.reason) status.textContent = answer.reason;
      return schedule();
    }
    const turns = answer.turns ?? [];
    if (turns.length < shownTurns) {
      log.replaceChildren();
      shownTurns = 0;
    }
    const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
    for (const turn of turns.slice(shownTurns)) {
      const bubble = bubbleOf(turn);
      if (bubble !== null) log.append(bubble);
    }
    shownTurns = turns.length;
    if (turns.length === 0 && log.children.length === 0) log.append(make("p", "talk-empty", where.train ? "Say something to the whole crew. Whoever it's for answers." : `Nothing said here yet. Ask ${where.project}'s crew anything.`));
    else log.querySelector(".talk-empty")?.remove();
    if (nearBottom) log.scrollTop = log.scrollHeight;
    busy = where.train ? answer.answering === true : answer.running === true;
    stop.hidden = !busy;
    if (busy) {
      const who = where.train ? "The crew" : answer.answering?.display ?? "The crew";
      status.textContent = answer.working ? `${who} is answering · ${String(answer.working).toLowerCase()}` : `${who} is answering…`;
    } else status.textContent = answer.note ?? "";
    schedule();
  }

  function schedule() {
    clearTimeout(timer);
    if (where !== null) timer = setTimeout(read, busy ? READ_EVERY_MS.busy : READ_EVERY_MS.calm);
  }

  async function readCard() {
    if (where.train) {
      sub.textContent = "Everyone on the crew, in one talk";
      return;
    }
    sub.textContent = "";
    const asked = where;
    const card = await api(houseApi(where.project, "card")).catch(() => null);
    if (asked !== where || card === null) return;
    const steps = card.steps ? `${card.steps.done} of ${card.steps.total} steps` : null;
    sub.textContent = [card.where, steps].filter(Boolean).join(" · ") || "No plan to read yet";
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const words = field.value.trim();
    if (words === "" || where === null) return;
    send.disabled = true;
    const answer = await api(where.train ? "hall/send" : houseApi(where.project, "send"), where.train ? { text: words } : { message: words }).catch(() => null);
    send.disabled = false;
    if (answer?.sent !== true) {
      status.textContent = answer?.reason ?? "Can't reach the hub. Nothing was sent.";
      return;
    }
    field.value = "";
    busy = true;
    changed();
    read();
  });

  stop.addEventListener("click", async () => {
    await api(where.train ? "hall/stop" : houseApi(where.project, "stop"), {}).catch(() => null);
    read();
  });

  function hide() {
    if (where === null) return;
    where = null;
    clearTimeout(timer);
    sheet.hidden = true;
    closed();
  }
  close.addEventListener("click", hide);
  sheet.addEventListener("keydown", (event) => {
    if (event.key === "Escape") hide();
  });

  return {
    open(next) {
      where = next.project === undefined ? { train: true } : { project: next.project };
      title.textContent = where.train ? "The whole train" : next.project;
      log.replaceChildren();
      shownTurns = 0;
      busy = false;
      status.textContent = "";
      stop.hidden = true;
      field.placeholder = where.train ? "Talk to everyone" : `Talk to ${next.project}'s crew`;
      sheet.hidden = false;
      readCard();
      read();
      // On a phone the keyboard waits for a tap, so the talk can be read first.
      if (!window.matchMedia("(pointer: coarse)").matches) field.focus({ preventScroll: true });
    },
    hide,
    isOpen: () => where !== null,
  };
}
