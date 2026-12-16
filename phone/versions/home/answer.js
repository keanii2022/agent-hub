// An ask as an IM: the member's words arrive as their bubble, Keani taps one
// of the ask's own choices, adds a note when it wants one (it goes back to
// the asker to learn from), then Send. Nothing goes until Send.

import { asks as askWords } from "/village/index.js";
import { agoOf, at, button, make, post } from "./api.js";
import { faceOf, nameOf } from "./people.js";

const UNDO_MS = 3000;
const RISK_WORDS = { read: "Just reading.", change: "Changes files.", risky: "Careful: hard to undo." };

async function fullWordsOf(caller) {
  const answer = await fetch(`/api/houses/${at(caller.project)}/approvals/${encodeURIComponent(caller.id)}`, { credentials: "same-origin" })
    .then((response) => response.json())
    .catch(() => null);
  return typeof answer?.fullWords === "string" ? answer.fullWords : null;
}

/** Their bubble plus the reply pills. `answered(words, choice)` runs once the hub has the answer on record. */
export function askThreadOf(caller, { answered }) {
  const thread = make("div", "ask");
  thread.dataset.key = caller.key;
  thread.dataset.from = caller.from ?? "";
  const name = nameOf(caller.from);

  const theirs = make("div", "bubble them");
  theirs.append(make("strong", "ask-title", caller.title));
  if (caller.redraft !== "") theirs.append(make("blockquote", "draft", caller.redraft));
  if (caller.kind === "permission") {
    const risk = [RISK_WORDS[caller.risk] ?? "", caller.why].filter(Boolean).join(" ");
    if (risk !== "") theirs.append(make("p", "risk", risk));
  }
  if (caller.text !== caller.title) {
    const text = make(caller.kind === "ask" ? "blockquote" : "p", caller.kind === "ask" ? "ask-text draft" : "ask-text", caller.text);
    theirs.append(text);
    if (caller.truncated) fullWordsOf(caller).then((words) => words !== null && (text.textContent = words));
  }
  const waited = caller.waitedMs === null ? "" : ` · ${agoOf(Date.now() - caller.waitedMs)}`;
  theirs.append(make("span", "meta", `${caller.kind === "permission" ? "Wants a yes · " : ""}${caller.project}${waited}`));
  const row = make("div", "row them");
  row.append(faceOf(caller.from, { size: 30 }), theirs);

  const reply = make("div", "reply");
  const choices = make("div", "choices");
  choices.setAttribute("role", "radiogroup");
  choices.setAttribute("aria-label", "Your answer");
  const noteBox = make("label", "note");
  noteBox.hidden = true;
  const hint = make("span", "note-hint");
  const note = make("textarea");
  note.rows = 2;
  note.maxLength = 2000;
  note.dataset.keep = `note:${caller.key}`;
  noteBox.append(hint, note);
  const said = make("p", "said");
  said.setAttribute("aria-live", "polite");
  const send = button("pill send", "Send", sendIt);
  send.hidden = true;
  reply.append(choices, noteBox, said, send);
  thread.append(row, reply);

  let picked = null;
  let busy = false;
  const wordsOfChoice = (choice) => (caller.kind === "permission" ? choice.words : (choice.label ?? choice.words));

  function pick(choice) {
    picked = choice;
    for (const each of choices.children) each.setAttribute("aria-checked", String(each.dataset.choice === choice.id));
    const wantsNote = choice.needsNote || choice.role === "edit";
    noteBox.hidden = !wantsNote;
    hint.textContent = choice.role === "edit" ? `What should change? ${name} learns from it.` : `Why not? ${name} learns from it.`;
    note.placeholder = choice.role === "edit" ? "Say what to change" : "Say why";
    send.hidden = false;
    send.textContent = `Send “${wordsOfChoice(choice)}”`;
    if (wantsNote) note.focus();
  }

  for (const choice of caller.choices) {
    const each = button("pill choice", wordsOfChoice(choice), () => pick(choice));
    each.dataset.choice = choice.id;
    each.dataset.role = choice.role ?? "go";
    each.setAttribute("role", "radio");
    each.setAttribute("aria-checked", "false");
    choices.append(each);
  }

  /** The answer waits a beat with Undo before anything goes to the hub. */
  function sendIt() {
    if (picked === null || busy) return;
    const words = note.value.trim();
    if (picked.needsNote && words === "") {
      said.textContent = askWords.NOTE_NEEDED;
      note.focus();
      return;
    }
    busy = true;
    reply.dataset.pending = "yes";
    for (const each of reply.querySelectorAll("button, textarea")) each.disabled = true;
    said.textContent = `${wordsOfChoice(picked)}. Sending…`;
    const undo = button("pill undo", "Undo", () => {
      clearTimeout(timer);
      undo.remove();
      delete reply.dataset.pending;
      for (const each of reply.querySelectorAll("button, textarea")) each.disabled = false;
      busy = false;
      said.textContent = "Not sent.";
    });
    said.after(undo);
    undo.focus();
    const timer = setTimeout(() => {
      undo.remove();
      delete reply.dataset.pending;
      deliver(words);
    }, UNDO_MS);
  }

  async function deliver(words) {
    said.textContent = "Sending…";
    let after;
    let onRecord = false;
    let noteWentBack = false;
    // A note goes only with a choice that has a note box: the hub refuses one it didn't ask for.
    const withNote = !noteBox.hidden && words !== "";
    try {
      if (caller.kind === "ask") {
        const answer = await post("asks/answer", { project: caller.project, askId: caller.id, choice: picked.id, ...(withNote && { note: words }) });
        if (typeof answer?.outcome !== "string") after = answer?.reason ?? "The hub didn't take that. Nothing was sent.";
        else {
          onRecord = askWords.answerIsOnRecord(answer);
          after = askWords.wordsAfterAnswer(answer, caller.project).words;
          noteWentBack = withNote && answer.outcome === "accepted" && typeof answer.sentBack?.words === "string";
        }
      } else {
        const answer = await post(`houses/${at(caller.project)}/answer`, { id: caller.id, choice: picked.id });
        onRecord = answer?.answered === true;
        after = onRecord ? (picked.id === "allow" ? `${name} can go ahead.` : `${name} won't do it.`) : (answer?.reason ?? "The hub didn't take that.");
      }
    } catch {
      after = "Can't reach the hub. Nothing was sent.";
    }
    busy = false;
    if (!onRecord) {
      said.textContent = after;
      for (const each of reply.querySelectorAll("button, textarea")) each.disabled = false;
      return;
    }
    const mine = make("div", "bubble me");
    mine.append(make("strong", "", wordsOfChoice(picked)));
    if (withNote) mine.append(make("p", "", words));
    // "Saved your note" only when the hub says the note really went back to them.
    const status = make("p", "system", noteWentBack ? `${name} saved your note.` : after);
    status.setAttribute("role", "status");
    reply.replaceWith(mine, status);
    thread.dataset.answered = "yes";
    answered(after, picked);
  }

  return thread;
}
