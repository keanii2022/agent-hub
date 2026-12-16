// Step 140: a tapped house opens on one calm card, where the project is at, with
// the chat right under it. The numbers come from /api/houses/<p>/card (the
// project's own PLAN.md, git and Claude Code sessions); a piece the hub couldn't
// read says it's missing. The header's rare buttons sit behind one "more".

import { lineIcon } from "/phone/line-icons.js";

const MISSING = {
  where: "No plan steps found in PLAN.md.",
  lastBuilt: "No commits yet.",
  left: "No plan steps found.",
  days: "No commits yet",
  sessions: "None found",
  doneMeans: "Not written down yet. Add a Goal: line to PLAN.md.",
};

function element(tag, className = "", words = "") {
  const made = document.createElement(tag);
  if (className !== "") made.className = className;
  if (words !== "") made.textContent = words;
  return made;
}

/** "today", "yesterday", "3 days ago", or the date once it's over a month. */
export function whenOf(iso, now = new Date()) {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const dayOf = (date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
  const days = dayOf(now) - dayOf(at);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 31) return `${days} days ago`;
  return at.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function plural(count, one, many = `${one}s`) {
  return `${count} ${count === 1 ? one : many}`;
}

/** One number with its label under it; a missing number says so in place of the number. */
function stat(value, label, missingWords) {
  const tile = element("div", "hc-stat");
  const number = element("p", value === null ? "hc-number hc-missing" : "hc-number", value === null ? missingWords : value);
  tile.append(number, element("p", "hc-label", label));
  return tile;
}

function section(title, ...content) {
  const part = element("section", "hc-part");
  part.append(element("h2", "hc-title", title), ...content);
  return part;
}

function missingLine(words) {
  return element("p", "hc-missing", words);
}

/** The card's insides for one read; `card` as /card answers it. */
export function cardNodes(card, now = new Date()) {
  const stats = element("div", "hc-stats");
  stats.append(
    stat(card.steps === null ? null : `${card.steps.done}/${card.steps.total}`, "steps done", "–"),
    stat(card.days === null ? null : plural(card.days.building, "day"), card.days === null ? "building" : `${card.days.active} active`, "–"),
    stat(card.sessions === null ? null : String(card.sessions), card.sessions === 1 ? "session" : "sessions", "–"),
  );
  stats.children[1].title = card.days === null ? MISSING.days : `${plural(card.days.building, "day")} since the first commit, ${card.days.active} of them with commits`;
  if (card.sessions === null) stats.children[2].title = MISSING.sessions;

  const last =
    card.lastBuilt === null
      ? missingLine(MISSING.lastBuilt)
      : (() => {
          const line = element("p", "hc-last", card.lastBuilt.words);
          line.append(element("span", "hc-when", ` · ${whenOf(card.lastBuilt.at, now)}`));
          return line;
        })();

  let left;
  if (card.left === null) left = missingLine(MISSING.left);
  else if (card.left.length === 0) left = element("p", "hc-quiet", "Nothing left in the plan.");
  else {
    left = element("ol", "hc-left");
    for (const step of card.left) {
      const row = element("li", step.state === "current" ? "hc-step now" : "hc-step");
      row.append(element("span", "hc-step-number", step.number), element("span", "hc-step-name", step.name));
      if (step.state === "current") row.append(element("span", "hc-tag", "now"));
      else if (step.state === "waiting") row.append(element("span", "hc-tag waiting", "needs you"));
      left.append(row);
    }
  }

  const done = card.doneMeans === null ? missingLine(MISSING.doneMeans) : element("p", "hc-done", card.doneMeans);
  return [stats, section("Last built", last), section("Next up", left), section("Done means", done)];
}

export function startHouseCard({ api, houseApi, box, field, more, menu, details, detailsButton }) {
  let openProject = null;
  let folded = false;

  const head = element("button", "hc-head");
  head.type = "button";
  head.setAttribute("aria-controls", "house-card-body");
  const where = element("span", "hc-where");
  const bar = element("span", "hc-bar");
  bar.setAttribute("aria-hidden", "true");
  const fill = element("i");
  bar.append(fill);
  const chevron = lineIcon("chevron");
  chevron.classList.add("hc-chevron");
  head.append(where, chevron, bar);
  const body = element("div", "hc-body");
  body.id = "house-card-body";
  box.replaceChildren(head, body);

  function fold(shut) {
    folded = shut;
    body.hidden = shut;
    box.dataset.folded = shut ? "yes" : "no";
    head.setAttribute("aria-expanded", String(!shut));
  }
  head.addEventListener("click", () => fold(!folded));
  // The keyboard needs the room: typing folds the card to its one line.
  field.addEventListener("focus", () => {
    if (openProject !== null) fold(true);
  });

  function showWhere(words, isMissing, steps) {
    where.textContent = words;
    where.classList.toggle("hc-missing", isMissing);
    bar.hidden = steps === null;
    fill.style.width = steps === null || steps.total === 0 ? "0" : `${(100 * steps.done) / steps.total}%`;
    head.setAttribute("aria-label", steps === null ? words : `${words} ${steps.done} of ${steps.total} steps done.`);
  }

  async function open(project) {
    openProject = project;
    box.hidden = false;
    setMenu(false);
    fold(false);
    showWhere(`Reading where ${project} is at…`, false, null);
    body.replaceChildren();
    const card = await api(houseApi(project, "card")).catch(() => null);
    if (openProject !== project) return;
    if (card === null || typeof card.project !== "string") {
      showWhere(card?.reason ?? `Couldn't read where ${project} is at.`, true, null);
      return;
    }
    // A folder with no plan and no commits (the money crew's house) has nothing to report: no card beats a card of blanks.
    if (card.steps === null && card.lastBuilt === null && card.days === null) {
      box.hidden = true;
      return;
    }
    showWhere(card.where ?? MISSING.where, card.where === null, card.steps);
    body.replaceChildren(...cardNodes(card));
  }

  // ---- the header's one "more": plan details, make space, and the rare asks phone.js adds (Link, push, Parallel, Run)
  more.replaceChildren(lineIcon("more"));
  more.setAttribute("aria-label", "More");
  more.title = "More";
  detailsButton.replaceChildren(lineIcon("book"));
  detailsButton.setAttribute("aria-label", "Plan details");
  function setMenu(shown) {
    menu.hidden = !shown;
    more.setAttribute("aria-expanded", String(shown));
  }
  more.addEventListener("click", () => setMenu(menu.hidden));
  menu.addEventListener("click", (event) => {
    if (event.target.closest("button") !== null) setMenu(false);
  });
  detailsButton.addEventListener("click", () => {
    details.hidden = !details.hidden;
    if (!details.hidden) details.scrollIntoView({ block: "nearest" });
  });
  document.addEventListener("pointerdown", (event) => {
    if (!menu.hidden && !menu.parentElement.contains(event.target)) setMenu(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !menu.hidden) {
      setMenu(false);
      more.focus();
    }
  });

  return { open, fold };
}
