// Answering an ask inside its card: pick one of the ask's own choices, write
// a note when it wants one (it goes back to the asker to learn from), then
// Send. The hub decides nothing; nothing goes until Send.

import { asks as askWords } from "/village/index.js";
import { at, button, make, post } from "./api.js";
import { nameOf } from "./faces.js";

const RISK_WORDS = { read: "Just reading.", change: "Changes files.", risky: "Careful: hard to undo." };

async function fullWordsOf(caller) {
  const answer = await fetch(`/api/houses/${at(caller.project)}/approvals/${encodeURIComponent(caller.id)}`, { credentials: "same-origin" })
    .then((response) => response.json())
    .catch(() => null);
  return typeof answer?.fullWords === "string" ? answer.fullWords : null;
}

/** The ask's words and choices. `answered(words)` runs once the hub has the answer on record. */
export function answerPanelOf(caller, { answered }) {
  const panel = make("div", "answer");
  const title = make("h2", "ask-title", caller.title);
  panel.append(title);
  if (caller.redraft !== "") panel.append(make("p", "redraft", caller.redraft));
  if (caller.kind === "permission") {
    const risk = [RISK_WORDS[caller.risk] ?? "", caller.why].filter(Boolean).join(" ");
    if (risk !== "") panel.append(make("p", "risk", risk));
  }
  if (caller.text !== caller.title) {
    const text = make("div", "ask-text", caller.text);
    text.tabIndex = 0;
    panel.append(text);
    if (caller.truncated) fullWordsOf(caller).then((words) => words !== null && (text.textContent = words));
  }
  const choices = make("div", "choices");
  choices.setAttribute("role", "radiogroup");
  choices.setAttribute("aria-label", "Your answer");
  const noteBox = make("label", "note");
  noteBox.hidden = true;
  const hint = make("span", "note-hint");
  const note = make("textarea");
  note.rows = 3;
  note.maxLength = 2000;
  note.dataset.keep = `note:${caller.key}`;
  noteBox.append(hint, note);
  const said = make("p", "said");
  said.setAttribute("aria-live", "polite");
  const send = button("send", "Pick one", sendIt);
  send.disabled = true;
  panel.append(choices, noteBox, said, send);

  let picked = null;
  let busy = false;
  const name = nameOf(caller.from);

  function pick(choice) {
    picked = choice;
    for (const each of choices.children) each.setAttribute("aria-checked", String(each.dataset.choice === choice.id));
    const wantsNote = choice.needsNote || choice.role === "edit";
    noteBox.hidden = !wantsNote;
    hint.textContent = choice.role === "edit" ? `What should change? It goes back to ${name} to redo and learn from.` : `Why not? ${name} gets your note and learns from it.`;
    send.disabled = false;
    send.textContent = `Send: ${choice.words}`;
    if (wantsNote) note.focus();
  }

  for (const choice of caller.choices) {
    const each = button("choice", "", () => pick(choice));
    each.dataset.choice = choice.id;
    each.dataset.role = choice.role ?? "go";
    each.setAttribute("role", "radio");
    each.setAttribute("aria-checked", "false");
    each.append(make("b", "", choice.words), make("span", "", choice.label));
    choices.append(each);
  }

  async function sendIt() {
    if (picked === null || busy) return;
    const words = note.value.trim();
    if (picked.needsNote && words === "") {
      said.textContent = askWords.NOTE_NEEDED;
      note.focus();
      return;
    }
    busy = true;
    send.disabled = true;
    said.textContent = "Sending…";
    let after;
    let onRecord = false;
    try {
      if (caller.kind === "ask") {
        // A note goes only with a choice that has a note box: the hub refuses one it didn't ask for.
        const withNote = !noteBox.hidden && words !== "";
        const answer = await post("asks/answer", { project: caller.project, askId: caller.id, choice: picked.id, ...(withNote && { note: words }) });
        if (typeof answer?.outcome !== "string") after = answer?.reason ?? "The hub didn't take that. Nothing was sent.";
        else {
          onRecord = askWords.answerIsOnRecord(answer);
          after = askWords.wordsAfterAnswer(answer, caller.project).words;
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
    said.textContent = after;
    if (!onRecord) {
      send.disabled = false;
      return;
    }
    choices.inert = true;
    noteBox.hidden = true;
    send.hidden = true;
    panel.dataset.answered = "yes";
    answered(after, picked);
  }

  return panel;
}
