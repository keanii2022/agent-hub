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

const LOOK_ID = "agent-hub-chat-look";
const ASK_EVERY_MS = 500;
const CANT_REACH_WORDS = "The chat couldn't reach the house's crew.";
const FIELD_MOST_LINES = 6;
/** How near the bottom of the history still counts as reading the newest, in pixels. */
const STICK_PX = 24;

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
.agent-hub-chat .agent-hub-chat-plan p { margin: 0 0 2px; overflow-wrap: anywhere; }
.agent-hub-chat .agent-hub-chat-plan p:first-child { color: ${palette.lamp}; }
.agent-hub-chat ol { flex: 1; min-height: 0; overflow-y: auto; list-style: none; margin: 0; padding: 0 2px 0 0; }
.agent-hub-chat li { margin: 0 0 8px; white-space: pre-wrap; overflow-wrap: anywhere; }
.agent-hub-chat li b { display: block; font-weight: 700; color: ${palette.peach}; }
.agent-hub-chat li[data-who="agent"] b { color: ${palette.lamp}; }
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
.agent-hub-chat .agent-hub-chat-approvals { display: flex; flex-direction: column; gap: 6px; }
.agent-hub-chat .agent-hub-chat-approvals:empty { display: none; }
.agent-hub-chat .agent-hub-chat-approval { padding: 6px 8px; border: 2px solid ${palette.lamp}; background: ${palette.night}; }
.agent-hub-chat .agent-hub-chat-approval p { margin: 0 0 6px; overflow-wrap: anywhere; color: ${palette.cream}; }
.agent-hub-chat .agent-hub-chat-approval div { display: flex; gap: 6px; }
.agent-hub-chat button[aria-disabled="true"] { opacity: 0.55; cursor: progress; }
.agent-hub-chat button:focus-visible, .agent-hub-chat textarea:focus-visible { outline: 2px solid ${palette.lamp}; outline-offset: 1px; }
`;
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

/** The whole shell command for one chat call: the widget's chat command, what to do, the house, and a send's message. */
export function chatCommandFor(chatCommand, what, project, message) {
  const words = [chatCommand, what, shellQuoted(project)];
  if (message !== undefined) words.push(shellQuoted(messageAsBase64(message)));
  return words.join(" ");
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
 * and `door.chatCommand` is the widget's chat command from install.ts.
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
  header.append(title, closeButton);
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
  const approvals = page.createElement("div");
  approvals.className = "agent-hub-chat-approvals";
  const fullView = page.createElement("button");
  fullView.type = "button";
  fullView.textContent = "Open the full view";
  box.append(header, plan, log, said, approvals, form, fullView);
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

  function run(what, message) {
    return door.run(chatCommandFor(door.chatCommand, what, house.project, message)).then(answerFrom, () => null);
  }

  /** `agent` is who answers; until the hub has said, nobody is shown walking over. */
  function setRunning(isRunning, agent = null) {
    running = isRunning;
    send.setAttribute("aria-disabled", String(isRunning));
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

  function showTurns(turns) {
    const written = JSON.stringify(turns);
    if (written === shownTurns) return;
    // Someone scrolled up to read an older turn keeps their place; otherwise the newest stays in view.
    const readingNewest = shownTurns === "" || log.scrollHeight - log.scrollTop - log.clientHeight <= STICK_PX;
    shownTurns = written;
    log.replaceChildren(
      ...turns.map((turn) => {
        const item = page.createElement("li");
        item.dataset.who = turn.who;
        const who = page.createElement("b");
        who.textContent = turn.who === "you" ? "You" : turn.label;
        item.append(who, page.createTextNode(turn.text));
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
    showPlan(answer.plan);
    showTurns(answer.turns);
    showApprovals(answer.running === true && Array.isArray(answer.approvals) ? answer.approvals : []);
    said.textContent = answer.running ? onItWords(answer) : (answer.note ?? "");
    setRunning(answer.running === true, answer.answering?.agent ?? null);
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
    shownTurns = "";
    shownApprovals = "";
    const name = `${house.project} crew`;
    title.textContent = name;
    box.setAttribute("aria-label", `Chat with the ${name}`);
    log.setAttribute("aria-label", `Conversation with the ${name}`);
    field.setAttribute("aria-label", `Message to the ${name}`);
    field.value = "";
    field.style.height = "";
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
    box.hidden = true;
    undock();
    if (!running) forget();
    if (giveFocusBack) onClose(closed);
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const message = field.value.trim();
    if (message === "" || running || house === null) return;
    const thisRound = round;
    setRunning(true);
    said.textContent = "Sending...";
    run("send", message).then((outcome) => {
      if (thisRound !== round) return;
      if (outcome?.sent !== true) {
        setRunning(false);
        said.textContent = outcome?.reason ?? CANT_REACH_WORDS;
        return;
      }
      setRunning(true, outcome.answering?.agent ?? null);
      said.textContent = onItWords({ answering: outcome.answering, working: null });
      field.value = "";
      fitField();
      log.scrollTop = log.scrollHeight;
      clearTimeout(asking);
      ask(thisRound);
    });
  });

  field.addEventListener("input", fitField);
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

  function closeOnEscape(event) {
    if (event.key !== "Escape" || !isOpen) return;
    // Heard before the close look's own Esc, so Esc shuts the chat first.
    event.stopImmediatePropagation();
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
