// Talking to a house's Claude (step 50). In the close look, clicking a house
// opens a small chat box beside it: the project's plan at the top, then the
// conversation, then a plain text field. Enter sends, Esc closes, and the
// focus goes back to the house. Each send runs the widget's chat command once
// (scripts/hub/house-chat.ts), which starts claude in the project's folder and
// returns at once; while the reply streams, the box asks for it every half
// second. Closing the box stops a reply that is still coming.

const LOOK_ID = "agent-hub-chat-look";
const ASK_EVERY_MS = 500;
const CANT_REACH_WORDS = "The chat couldn't reach the house's Claude.";

function lookOf(palette) {
  return `
.agent-hub-chat {
  position: absolute;
  z-index: 3;
  top: 4%;
  bottom: 4%;
  width: 42%;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px;
  border: 2px solid ${palette.stone};
  background: ${palette.ink};
  color: ${palette.cream};
  box-shadow: 2px 2px 0 ${palette.night};
  font: 400 10px/1.35 ui-monospace, Menlo, monospace;
  text-align: left;
}
.agent-hub-chat[hidden] { display: none; }
.agent-hub-chat header { display: flex; align-items: center; gap: 6px; }
.agent-hub-chat h2 { flex: 1; margin: 0; font: inherit; font-weight: 700; color: ${palette.peach}; letter-spacing: 0.04em; }
.agent-hub-chat .agent-hub-chat-plan { margin: 0; padding: 0 0 4px; border-bottom: 1px solid ${palette.dusk}; color: ${palette.cloud}; }
.agent-hub-chat .agent-hub-chat-plan p { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.agent-hub-chat .agent-hub-chat-plan p:first-child { color: ${palette.lamp}; }
.agent-hub-chat ol { flex: 1; min-height: 0; overflow-y: auto; list-style: none; margin: 0; padding: 0 2px 0 0; }
.agent-hub-chat li { margin: 0 0 5px; white-space: pre-wrap; overflow-wrap: anywhere; }
.agent-hub-chat li b { display: block; font-weight: 700; color: ${palette.peach}; }
.agent-hub-chat li[data-who="claude"] b { color: ${palette.lamp}; }
.agent-hub-chat .agent-hub-chat-said { margin: 0; min-height: 1.35em; color: ${palette.cloud}; }
.agent-hub-chat form { display: flex; gap: 4px; }
.agent-hub-chat input {
  flex: 1;
  min-width: 0;
  padding: 2px 4px;
  border: 1px solid ${palette.stone};
  border-radius: 0;
  background: ${palette.night};
  color: ${palette.cream};
  font: inherit;
}
.agent-hub-chat button {
  padding: 1px 6px;
  border: 1px solid ${palette.stone};
  border-radius: 0;
  background: ${palette.dusk};
  color: ${palette.cream};
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}
.agent-hub-chat button:hover { color: ${palette.lamp}; }
.agent-hub-chat button[aria-disabled="true"] { opacity: 0.55; cursor: progress; }
.agent-hub-chat button:focus-visible, .agent-hub-chat input:focus-visible { outline: 2px solid ${palette.lamp}; outline-offset: 1px; }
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
 * Builds the chat box inside `stage` and returns `open(house, door)` and
 * `close()`. `door.run(command)` runs a shell command (Übersicht's own `run`)
 * and `door.chatCommand` is the widget's chat command from install.ts.
 * `onWorking(project or null)` says whose Claude is answering right now, and
 * `onClose(house)` hands the focus back.
 */
export function startChat(stage, village, { onWorking, onClose }) {
  const page = stage.ownerDocument;
  if (!page.getElementById(LOOK_ID)) {
    const look = page.createElement("style");
    look.id = LOOK_ID;
    look.textContent = lookOf(village.engine.palette);
    page.head.append(look);
  }
  const { SCREEN_WIDTH } = village.engine;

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
  const field = page.createElement("input");
  // Never a password field: macOS Secure Event Input would mute every key sound while it has focus.
  field.type = "text";
  field.autocomplete = "off";
  const send = page.createElement("button");
  send.type = "submit";
  send.textContent = "Send";
  form.append(field, send);
  const fullView = page.createElement("button");
  fullView.type = "button";
  fullView.textContent = "Open the full view";
  box.append(header, plan, log, said, form, fullView);
  stage.append(box);

  let house = null;
  let door = null;
  let running = false;
  let asking = null;
  let shownTurns = "";
  // A box closed and opened again starts its own round of asking; answers to an older round are dropped.
  let round = 0;

  function run(what, message) {
    return door.run(chatCommandFor(door.chatCommand, what, house.project, message)).then(answerFrom, () => null);
  }

  function setRunning(isRunning) {
    running = isRunning;
    send.setAttribute("aria-disabled", String(isRunning));
    onWorking(isRunning ? house.project : null);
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

  function showTurns(turns) {
    const written = JSON.stringify(turns);
    if (written === shownTurns) return;
    shownTurns = written;
    log.replaceChildren(
      ...turns.map((turn) => {
        const item = page.createElement("li");
        item.dataset.who = turn.who;
        const who = page.createElement("b");
        who.textContent = turn.who === "you" ? "You" : "Claude";
        item.append(who, page.createTextNode(turn.text));
        return item;
      }),
    );
    log.scrollTop = log.scrollHeight;
  }

  function show(answer) {
    if (answer === null || !Array.isArray(answer.turns)) {
      said.textContent = CANT_REACH_WORDS;
      setRunning(false);
      return;
    }
    showPlan(answer.plan);
    showTurns(answer.turns);
    said.textContent = answer.running ? `${answer.working ?? "Writing"}...` : (answer.note ?? "");
    setRunning(answer.running === true);
  }

  function ask(thisRound) {
    asking = null;
    run("read").then((answer) => {
      if (thisRound !== round) return;
      show(answer);
      if (running) asking = setTimeout(() => ask(thisRound), ASK_EVERY_MS);
    });
  }

  function open(nextHouse, nextDoor) {
    if (house !== null) close({ giveFocusBack: false });
    if (nextDoor === null || nextDoor === undefined || nextHouse.project === null) return;
    house = nextHouse;
    door = nextDoor;
    round += 1;
    shownTurns = "";
    const name = `${house.project}'s Claude`;
    title.textContent = name;
    box.setAttribute("aria-label", `Chat with ${name}`);
    log.setAttribute("aria-label", `Conversation with ${name}`);
    field.setAttribute("aria-label", `Message to ${name}`);
    field.value = "";
    plan.replaceChildren();
    log.replaceChildren();
    said.textContent = "Loading...";
    // Beside the house, on the side away from it, so the owner can watch it work.
    const middle = house.clickBounds.x + house.clickBounds.width / 2;
    box.style.left = middle < SCREEN_WIDTH / 2 ? "" : "3%";
    box.style.right = middle < SCREEN_WIDTH / 2 ? "3%" : "";
    box.hidden = false;
    field.focus({ preventScroll: true });
    ask(round);
  }

  function close({ giveFocusBack = true } = {}) {
    if (house === null) return;
    const closed = house;
    if (running) run("stop");
    clearTimeout(asking);
    asking = null;
    round += 1;
    setRunning(false);
    box.hidden = true;
    house = null;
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
      field.value = "";
      clearTimeout(asking);
      ask(thisRound);
    });
  });

  fullView.addEventListener("click", () => {
    if (house === null) return;
    const thisRound = round;
    run("open").then((outcome) => {
      if (thisRound !== round) return;
      said.textContent = outcome?.sent === true ? "Opened in Terminal." : (outcome?.reason ?? CANT_REACH_WORDS);
    });
  });

  closeButton.addEventListener("click", () => close());

  function closeOnEscape(event) {
    if (event.key !== "Escape" || house === null) return;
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
      return house;
    },
    stop() {
      close({ giveFocusBack: false });
      page.removeEventListener("keydown", closeOnEscape, true);
    },
  };
}
