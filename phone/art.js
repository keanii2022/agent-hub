// The crew's art up for review (step 101): pictures any project dropped in its
// .hub/art/ folder, each with Approve, Deny or Edit (a short note). The server
// answers /api/art (scripts/hub/phone-art.ts) and writes each answer back to
// that project. It starts itself on import: a button in the More menu opens
// the sheet, with a dot while something waits.

import { lineIcon } from "./line-icons.js";

const CANT_REACH_WORDS = "The phone couldn't reach the hub. Try again.";
const READS_EVERY_MS = 5 * 60 * 1000;
export const NOTE_LETTERS_AT_MOST = 500;

function element(tag, className = "", text = "") {
  const made = document.createElement(tag);
  if (className !== "") made.className = className;
  if (text !== "") made.textContent = text;
  return made;
}

/** "demo-day · pixel · Dec 15": where it's from, who made it, and when. */
export function artCaptionOf(piece) {
  const day = piece.madeAt === null ? null : new Date(piece.madeAt).toLocaleDateString([], { month: "short", day: "numeric" });
  return [piece.project, piece.madeBy, day].filter((part) => part !== null && part !== "").join(" · ");
}

/** The body to send, or a reason the phone can say instead. */
export function artAnswerOf(answer, note = "") {
  const words = note.trim();
  if (answer === "edit" && words === "") return { reason: "Write a short note for the edit." };
  if (words.length > NOTE_LETTERS_AT_MOST) return { reason: `Keep the note under ${NOTE_LETTERS_AT_MOST} letters.` };
  return { body: { answer, note: words } };
}

/** The art queue, or null when it can't be read; a missing list or count reads as none (mocked or older hubs answer {}). */
async function readArt() {
  const art = await fetch("/api/art", { credentials: "same-origin" })
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => null);
  if (art === null || typeof art !== "object") return null;
  return { pieces: Array.isArray(art.pieces) ? art.pieces : [], more: Number.isFinite(art.more) ? art.more : 0 };
}

async function sendAnswer(piece, body) {
  const response = await fetch(`/api/art/${encodeURIComponent(piece.project)}/${encodeURIComponent(piece.id)}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);
  if (response === null) return CANT_REACH_WORDS;
  if (response.ok) return null;
  const said = await response.json().catch(() => null);
  return typeof said?.reason === "string" ? said.reason : CANT_REACH_WORDS;
}

function choiceButton(words, answer) {
  const button = element("button", "art-choice", words);
  button.type = "button";
  button.dataset.answer = answer;
  return button;
}

function pieceCardOf(piece, answered) {
  const card = element("li", "art-piece");
  const picture = element("img", "art-picture");
  picture.src = piece.picture;
  picture.alt = piece.title;
  picture.loading = "lazy";
  const said = element("p", "art-said");
  said.setAttribute("role", "status");
  const note = element("textarea", "art-note");
  note.rows = 2;
  note.maxLength = NOTE_LETTERS_AT_MOST;
  note.placeholder = "What to change";
  note.setAttribute("aria-label", "Edit note");
  note.hidden = true;
  const approve = choiceButton("Approve", "approve");
  const deny = choiceButton("Deny", "deny");
  const edit = choiceButton("Edit", "edit");
  const row = element("div", "art-choices");
  row.append(approve, deny, edit);
  card.append(picture, element("p", "art-title", piece.title), element("p", "art-caption", artCaptionOf(piece)), note, said, row);

  let sending = false;
  const send = async (answer) => {
    if (sending) return;
    const { body, reason } = artAnswerOf(answer, note.value);
    if (reason !== undefined) {
      said.textContent = reason;
      note.focus();
      return;
    }
    sending = true;
    for (const button of row.children) button.disabled = true;
    said.textContent = "Sending...";
    const problem = await sendAnswer(piece, body);
    sending = false;
    for (const button of row.children) button.disabled = false;
    if (problem !== null) {
      said.textContent = problem;
      return;
    }
    card.remove();
    answered();
  };
  approve.addEventListener("click", () => send("approve"));
  deny.addEventListener("click", () => send("deny"));
  // The first tap opens the note, the second sends it.
  edit.addEventListener("click", () => {
    if (note.hidden) {
      note.hidden = false;
      edit.textContent = "Send edit";
      note.focus();
      return;
    }
    send("edit");
  });
  return card;
}

function makeSheet(onCount) {
  const sheet = element("div", "sheet");
  sheet.hidden = true;
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");
  sheet.setAttribute("aria-labelledby", "art-title");
  const card = element("div", "sheet-card");
  const bar = element("header", "sheet-bar");
  const title = element("h2", "", "Art to review");
  title.id = "art-title";
  const close = element("button", "icon");
  close.type = "button";
  close.setAttribute("aria-label", "Close");
  close.title = "Close";
  close.append(lineIcon("close"));
  const body = element("div", "sheet-body");
  bar.append(title, close);
  card.append(bar, body);
  sheet.append(card);
  document.body.append(sheet);

  let returnFocus = null;
  const hide = () => {
    if (sheet.hidden) return;
    sheet.hidden = true;
    returnFocus?.focus();
  };
  close.addEventListener("click", hide);
  sheet.addEventListener("click", (event) => {
    if (event.target === sheet) hide();
  });
  document.addEventListener("keydown", (event) => {
    if (!sheet.hidden && event.key === "Escape") hide();
  });

  const nothingWaiting = () => element("p", "sheet-said", "No art waiting. When the crew drops some in a project, it shows up here.");
  return async () => {
    returnFocus = document.activeElement;
    body.replaceChildren(element("p", "sheet-said", "Reading the art..."));
    sheet.hidden = false;
    close.focus();
    const art = await readArt();
    if (art !== null) onCount(art.pieces.length + art.more);
    if (sheet.hidden) return;
    if (art === null) {
      body.replaceChildren(element("p", "sheet-said", CANT_REACH_WORDS));
      return;
    }
    if (art.pieces.length === 0) {
      body.replaceChildren(nothingWaiting());
      return;
    }
    let left = art.pieces.length + art.more;
    const list = element("ul", "art-list");
    const answered = () => {
      left -= 1;
      onCount(left);
      if (list.children.length === 0) body.replaceChildren(nothingWaiting());
    };
    list.append(...art.pieces.map((piece) => pieceCardOf(piece, answered)));
    body.replaceChildren(list, ...(art.more > 0 ? [element("p", "sheet-said", `${art.more} more after these.`)] : []));
    body.scrollTop = 0;
  };
}

function startArt() {
  // The sheet's own look; index.html stays as it is.
  const look = element("link");
  look.rel = "stylesheet";
  look.href = "/phone/art.css";
  document.head.append(look);

  const button = element("button", "icon");
  button.id = "art";
  button.type = "button";
  button.setAttribute("aria-label", "Art to review");
  button.title = "Art to review";
  button.append(lineIcon("picture"));
  document.getElementById("more-menu")?.append(button);

  const showCount = (count) => {
    for (const target of [button, document.getElementById("more")]) {
      if (count > 0) target?.setAttribute("data-art", "waiting");
      else target?.removeAttribute("data-art");
    }
  };
  button.addEventListener("click", makeSheet(showCount));
  const refresh = () => {
    if (document.visibilityState === "visible") readArt().then((art) => art !== null && showCount(art.pieces.length + art.more));
  };
  refresh();
  setInterval(refresh, READS_EVERY_MS);
  document.addEventListener("visibilitychange", refresh);
}

if (typeof document !== "undefined") startArt();
