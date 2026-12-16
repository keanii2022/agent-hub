// The rest of the widget on the phone (step 73c): a house's decision asks
// ("!" on its sign and in the chat header), the house's Run button in the
// More tray, and the pictures sent with a message. The hub decides what each
// does (scripts/hub/phone-actions.ts); this page only ever names a house, an
// ask, one of its choices, or the picture's own bytes.

import { asks as askWords, decisions } from "/village/index.js";
import { startPictureTray } from "/phone/picture-tray.js";

const ASKS_EVERY_MS = 6000;
const RUN_GLYPH = "terminal";
const SENT_BACK_SHOWN_MS = 2500;

const $ = (id) => document.getElementById(id);

function make(tag, className = "", words = "") {
  const made = document.createElement(tag);
  if (className !== "") made.className = className;
  if (words !== "") made.textContent = words;
  return made;
}

/** "4m", "2h", "3d": how long an ask has waited, short enough for a sign. */
export function waitedWords(waitedMs) {
  const minutes = Math.floor(Math.max(0, waitedMs) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

/**
 * Hooks from phone.js: `api` and `houseApi` talk to the hub, `askFirst` is the
 * chat's own confirm, `say` keeps words in the chat's status line,
 * `hotbarButton` and `glyph` draw buttons the way the hotbar does.
 */
export function startActions({ api, houseApi, askFirst, say, hotbarButton, glyph, answered = () => {} }) {
  let openHouse = null;
  let waiting = [];
  let fetchedAt = Date.now();
  let runs = [];

  const waitedNow = (ask) => ask.waitedMs + (Date.now() - fetchedAt);
  const asksOf = (project) => waiting.filter((ask) => ask.project === project);

  // ---- the "!" on the street's signs and in the chat header

  function markOf(asks) {
    const mark = make("span", "ask-mark");
    mark.dataset.urgent = asks.some((ask) => ask.isUrgent) ? "yes" : "no";
    mark.append(make("b", "", "!"), make("span", "", waitedWords(Math.max(...asks.map(waitedNow)))));
    return mark;
  }

  function markStreet() {
    for (const house of document.querySelectorAll("#houses .house")) {
      const sign = house.querySelector(".sign");
      if (sign === null) continue;
      sign.querySelector(".ask-mark")?.remove();
      const asks = asksOf(house.dataset.project);
      if (asks.length > 0) sign.prepend(markOf(asks));
    }
  }

  const headerButton = make("button", "ask-open");
  headerButton.type = "button";
  headerButton.hidden = true;
  headerButton.setAttribute("aria-label", "Open asks");
  $("elsewhere").after(headerButton);
  headerButton.addEventListener("click", () => openPanel(asksOf(openHouse)[0]));

  function markHeader() {
    const asks = openHouse === null ? [] : asksOf(openHouse);
    headerButton.hidden = asks.length === 0;
    if (asks.length === 0) return;
    const mark = markOf(asks);
    headerButton.replaceChildren(...mark.childNodes);
    headerButton.dataset.urgent = mark.dataset.urgent;
    const count = asks.length === 1 ? "An ask" : `${asks.length} asks`;
    headerButton.setAttribute("aria-label", `${count} waiting for you, ${waitedWords(waitedNow(asks[0]))}: open`);
  }

  async function readAsks() {
    // Unpaired, the hub answers nothing but "pair first".
    if (!document.hidden && $("pair").hidden) {
      try {
        const answer = await api("asks");
        if (Array.isArray(answer.asks)) {
          waiting = answer.asks;
          fetchedAt = Date.now();
        }
      } catch {
        // The chat's own poll says when the hub is out of reach.
      }
      markStreet();
      markHeader();
    }
    setTimeout(readAsks, ASKS_EVERY_MS);
  }

  // ---- the ask panel: the whole draft and every choice's words, then one confirm tap

  const panel = make("div", "popup ask-panel");
  panel.hidden = true;
  const card = make("section", "popup-card");
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-modal", "true");
  card.setAttribute("aria-labelledby", "ask-title");
  const where = make("p", "popup-house");
  const from = make("p", "popup-agent");
  const title = make("p", "popup-line");
  title.id = "ask-title";
  const redraft = make("p", "popup-said ask-redraft");
  const whole = make("pre", "popup-whole ask-whole");
  const choiceList = make("div", "ask-choices");
  choiceList.setAttribute("role", "radiogroup");
  choiceList.setAttribute("aria-label", "Your answer");
  const note = make("textarea", "ask-note");
  note.rows = 2;
  note.maxLength = decisions.NOTE_MAX_LENGTH;
  note.placeholder = "Your note (needed for this answer)";
  note.setAttribute("aria-label", "Your note");
  note.hidden = true;
  const said = make("p", "popup-said");
  said.setAttribute("role", "status");
  const row = make("div", "popup-row");
  const notNow = make("button", "popup-no", "Not now");
  notNow.type = "button";
  const sendIt = make("button", "popup-yes", "Pick one");
  sendIt.type = "button";
  sendIt.disabled = true;
  row.append(notNow, sendIt);
  card.append(where, from, title, redraft, whole, choiceList, note, said, row);
  panel.append(card);
  document.body.append(panel);

  let shown = null;
  let picked = null;
  let sending = false;
  // A note typed and then closed with "Not now" comes back when the same ask opens again.
  const unsentNotes = new Map();

  // On iPhone the first tap outside an open keyboard only closes it, and the
  // card moves as it closes, so the tap never reaches the button under the
  // finger. Keeping the note focused through the tap lets the click land.
  for (const button of [sendIt, notNow]) button.addEventListener("pointerdown", (event) => {
    if (document.activeElement === note) event.preventDefault();
  });

  function pick(choice) {
    picked = choice;
    for (const button of choiceList.children) button.setAttribute("aria-checked", String(button.dataset.choice === choice.id));
    note.hidden = !choice.needsNote;
    sendIt.disabled = false;
    sendIt.textContent = `Send: ${choice.words}`;
    said.textContent = "";
  }

  function openPanel(ask) {
    if (ask === undefined) return;
    shown = ask;
    picked = null;
    sending = false;
    const count = asksOf(ask.project).length;
    where.textContent = `${ask.project} · waiting ${waitedWords(waitedNow(ask))}${count > 1 ? ` · 1 of ${count}` : ""}`;
    from.textContent = ask.from;
    title.textContent = ask.title ?? "Needs your answer";
    redraft.textContent = askWords.redraftWords(ask.redraft);
    redraft.hidden = redraft.textContent === "";
    whole.textContent = ask.fullText;
    choiceList.replaceChildren(
      ...ask.choices.map((choice) => {
        const button = make("button", "ask-choice");
        button.type = "button";
        button.dataset.choice = choice.id;
        button.dataset.role = choice.role ?? "go";
        button.setAttribute("role", "radio");
        button.setAttribute("aria-checked", "false");
        button.append(make("b", "", choice.words), make("span", "", choice.label));
        button.addEventListener("click", () => pick(choice));
        return button;
      }),
    );
    note.value = unsentNotes.get(ask.askId) ?? "";
    note.hidden = true;
    said.textContent = "";
    sendIt.disabled = true;
    sendIt.textContent = "Pick one";
    panel.hidden = false;
    whole.scrollTop = 0;
    notNow.focus();
  }

  function closePanel() {
    if (shown !== null && note.value.trim() !== "") unsentNotes.set(shown.askId, note.value);
    panel.hidden = true;
    shown = null;
    if (openHouse !== null) headerButton.focus();
  }

  notNow.addEventListener("click", closePanel);
  panel.addEventListener("click", (event) => {
    if (event.target === panel) closePanel();
  });

  sendIt.addEventListener("click", async () => {
    if (shown === null || picked === null || sending) return;
    // A choice without a note box sends no note: the hub refuses one it didn't ask for.
    const words = picked.needsNote ? note.value.trim() : "";
    if (picked.needsNote && words === "") {
      said.textContent = askWords.NOTE_NEEDED;
      note.focus();
      return;
    }
    sending = true;
    sendIt.disabled = true;
    const ask = shown;
    const answer = await api("asks/answer", { project: ask.project, askId: ask.askId, choice: picked.id, ...(words !== "" && { note: words }) }).catch(() => null);
    sending = false;
    const outcome = typeof answer?.outcome === "string" ? answer : "unreachable";
    if (outcome === "unreachable" && typeof answer?.reason === "string") {
      said.textContent = answer.reason;
      sendIt.disabled = false;
      return;
    }
    if (askWords.answerIsOnRecord(outcome)) {
      unsentNotes.delete(ask.askId);
      note.value = "";
      waiting = waiting.filter((each) => !(each.project === ask.project && each.askId === ask.askId));
      markStreet();
      markHeader();
      answered(ask.project);
    }
    const after = askWords.wordsAfterAnswer(outcome, ask.project);
    if (!askWords.answerIsOnRecord(outcome)) {
      said.textContent = after.words;
      sendIt.disabled = false;
      return;
    }
    if (answer.sentBack !== undefined) {
      // Stays on the card a moment so the owner sees who it went back to.
      said.textContent = after.words;
      setTimeout(() => {
        if (shown === ask) closePanel();
      }, SENT_BACK_SHOWN_MS);
    } else {
      closePanel();
    }
    say(after.words);
  });

  // ---- Run: the house's own run command, from the hub's config

  const runButton = hotbarButton(RUN_GLYPH, "Run");
  runButton.classList.add("risky");
  runButton.hidden = true;
  runButton.addEventListener("click", () => {
    const project = openHouse;
    if (project === null || runButton.getAttribute("aria-disabled") === "true") return;
    askFirst(`Run ${project}? It starts ${project}'s own run command on the Mac.`, "Run it", async () => {
      const outcome = await api(houseApi(project, "run"), { confirm: true }).catch(() => null);
      say(outcome?.words ?? outcome?.reason ?? "The phone couldn't reach the hub. Nothing was started.");
      readRuns();
    });
  });

  function showRun() {
    const run = runs.find((each) => each.project === openHouse);
    runButton.hidden = run === undefined;
    if (run === undefined) return;
    runButton.setAttribute("aria-disabled", String(run.running));
    runButton.lastElementChild.textContent = run.running ? "Running" : "Run";
    runButton.setAttribute("aria-label", run.running ? `${run.project} is running` : `Run ${run.project}'s run command`);
  }

  async function readRuns() {
    try {
      const answer = await api("runs");
      if (Array.isArray(answer.runs)) runs = answer.runs;
    } catch {
      // Without an answer the button stays as it was.
    }
    showRun();
  }

  // ---- the pictures sent with the next message

  const pictureField = make("input");
  pictureField.type = "file";
  pictureField.accept = "image/*";
  pictureField.multiple = true;
  pictureField.hidden = true;
  const attachButton = make("button", "icon attach");
  attachButton.type = "button";
  attachButton.append(glyph("picture"));
  attachButton.setAttribute("aria-label", "Add a picture");
  attachButton.title = "Add a picture";
  attachButton.addEventListener("click", () => pictureField.click());
  const attachedRow = make("div", "attached");

  // Step 143: like the hall, pictures are picked from the one "⋯"; the composer is just the field and send. Paste and drop need no button.
  $("house-menu").prepend(attachButton);
  $("composer").prepend(pictureField);
  $("composer").before(attachedRow);
  const tray = startPictureTray({ row: attachedRow, field: $("field"), dropOn: $("chat"), picker: pictureField, say, closeGlyph: () => glyph("close") });
  readAsks();

  return {
    runButton,
    markStreet,
    /** The chat opened on `project`, or closed (null). */
    openedHouse(project) {
      openHouse = project;
      panel.hidden = true;
      tray.clear();
      runs = [];
      showRun();
      markHeader();
      if (project !== null) readRuns();
    },
    hasPicture: () => tray.count() > 0,
    /** Sends the message with its pictures through the hub's own screenshot path; resolves to the send's outcome. */
    sendWithPicture(project, message) {
      return api(houseApi(project, "attach"), { message, images: tray.images() });
    },
    sentPicture: () => tray.clear(),
  };
}
