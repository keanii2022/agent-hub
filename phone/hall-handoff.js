// A job the hall hands off to a project (step 99): a card in the talk with the
// project and the job, and Yes / No while it waits. The hub decides what each
// does (scripts/hub/hall-handoff.ts); this page only names the hand-off and the
// owner's choice.

const ANSWERED_WORDS = {
  sent: (project) => `Sent to ${project}'s chat.`,
  dropped: () => "Dropped. Nothing was started.",
};

/** The card for one hand-off turn; `answer(id, choice)` resolves to the hub's outcome, or null when it can't be reached. */
export function handoffItem(turn, look, answer) {
  const item = document.createElement("li");
  item.className = "hall-landed hall-handoff";
  const label = document.createElement("strong");
  label.textContent = look.label;
  const words = document.createElement("p");
  words.append(label, ` ${look.text}`);
  const status = document.createElement("p");
  status.className = "hall-handoff-status";
  item.append(words, status);
  if (turn.state === "refused") status.textContent = turn.reason;
  else if (turn.state in ANSWERED_WORDS) status.textContent = ANSWERED_WORDS[turn.state](turn.project);
  else if (turn.state === "waiting" && typeof turn.id === "string") item.append(choicesFor(turn, status, answer));
  return item;
}

function choicesFor(turn, status, answer) {
  const row = document.createElement("div");
  row.className = "popup-row hall-handoff-choices";
  const choose = async (choice) => {
    for (const button of row.children) button.disabled = true;
    const outcome = await answer(turn.id, choice).catch(() => null);
    if (outcome?.answered) {
      status.textContent = outcome.sent ? ANSWERED_WORDS.sent(turn.project) : ANSWERED_WORDS.dropped();
      row.remove();
      return;
    }
    status.textContent = outcome?.reason ?? "Couldn't reach the hub. Try again.";
    for (const button of row.children) button.disabled = false;
  };
  for (const [choice, words, className] of [["no", "No", "popup-no"], ["yes", "Yes, send it", "popup-yes"]]) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.textContent = words;
    button.addEventListener("click", () => choose(choice));
    row.append(button);
  }
  status.textContent = "Waiting on your yes. Nothing starts until you tap it.";
  return row;
}
