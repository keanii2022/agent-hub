// The classroom's panel (step 168): blind A/B tests Keani judges. A test runs only on a tap here. The hub
// keeps which side was trained to itself, so this page can't know until the pick comes back with the reveal.

import { button, get, make, post } from "../home/api.js";
import { nameOf } from "../home/people.js";

const READ_WHILE_RUNNING_MS = 4000;
const TESTS_SHOWN_PER_AGENT = 3;

let shown = null;

export function openClassroom(holder) {
  closeClassroom();
  shown = { holder, timer: 0, note: "" };
  holder.replaceChildren(make("p", "focus-calm", "Opening the classroom…"));
  read();
}

export function closeClassroom() {
  if (shown === null) return;
  clearTimeout(shown.timer);
  shown = null;
}

async function read() {
  const now = shown;
  if (now === null) return;
  clearTimeout(now.timer);
  let answer = null;
  try {
    answer = await get("class-tests");
  } catch {
    // Offline: whatever's showing stays.
  }
  if (shown !== now) return;
  if (answer === null) {
    if (now.holder.querySelector(".class-board") === null) now.holder.replaceChildren(make("p", "focus-calm", "Couldn't reach the hub."));
    now.timer = setTimeout(read, READ_WHILE_RUNNING_MS);
    return;
  }
  draw(now, answer);
  // A run keeps going on the Mac with the phone closed; this only keeps checking while the panel is open.
  if (answer.match?.running) now.timer = setTimeout(read, READ_WHILE_RUNNING_MS);
}

function boardOf(score) {
  const board = make("section", "class-board");
  board.setAttribute("aria-label", "Score");
  board.append(make("h3", "class-head", "Score"));
  const rows = make("ul", "class-rows");
  for (const row of score) {
    const line = make("li", "class-row");
    line.dataset.agent = row.agent;
    line.append(make("span", "class-who", nameOf(row.agent)), make("span", "class-count", `trained ${row.trained} · blank ${row.blank} · both bad ${row.bothBad}`));
    rows.append(line);
  }
  board.append(rows);
  return board;
}

function sideOf(match, side) {
  const shownSide = match.sides[side];
  const box = make("article", "class-side");
  box.dataset.side = side;
  const head = make("h3", "class-head", side.toUpperCase());
  if (match.trained !== undefined) head.append(make("span", "class-was", match.trained === side ? "trained" : "blank"));
  box.append(head);
  if (!shownSide.done) box.append(make("p", "focus-calm", "Running…"));
  else if (shownSide.image !== null) {
    const picture = make("img", "class-picture");
    picture.src = shownSide.image;
    picture.alt = `Run ${side.toUpperCase()}'s object`;
    box.append(picture);
  } else box.append(make("p", "class-words", shownSide.text ?? ""));
  return box;
}

function matchOf(now, match) {
  const holder = make("section", "class-match");
  holder.append(make("p", "class-ask", `${nameOf(match.agent)} got: “${match.ask}”`), make("p", "class-question", match.question));
  if (match.running) {
    const running = make("p", "class-running", "Running…");
    running.setAttribute("role", "status");
    holder.append(running);
  }
  const pair = make("div", "class-pair");
  pair.append(sideOf(match, "a"), sideOf(match, "b"));
  holder.append(pair);
  if (match.pick !== undefined) {
    const said = match.pick === "both-bad" ? "You said both were bad." : match.pick === match.trained ? `You picked ${match.pick.toUpperCase()}: the trained run won.` : `You picked ${match.pick.toUpperCase()}: the blank copy won.`;
    const reveal = make("p", "class-reveal", said);
    reveal.setAttribute("role", "status");
    holder.append(reveal);
  } else if (!match.running) {
    const picks = make("div", "class-picks");
    for (const [pick, words] of [["a", "A"], ["b", "B"], ["both-bad", "Both bad"]]) picks.append(button("pill glass class-pick", words, () => choose(now, match.id, pick), pick === "both-bad" ? "Both bad" : `Pick ${words}`));
    holder.append(picks);
  }
  return holder;
}

function testsOf(now, tests) {
  const list = make("section", "class-tests");
  list.append(make("h3", "class-head", "Tests"));
  // The hub sends each agent's tests newest first; chats keep adding more, so only the newest few show.
  const byAgent = new Map();
  for (const test of tests) byAgent.set(test.agent, [...(byAgent.get(test.agent) ?? []), test]);
  for (const [agent, theirs] of byAgent) {
    for (const test of theirs.slice(0, TESTS_SHOWN_PER_AGENT)) {
      const row = make("div", "class-test");
      row.dataset.agent = agent;
      row.append(make("p", "class-ask", `${nameOf(agent)}: “${test.ask}”`));
      row.append(button("pill glass class-run", "Run a test", () => run(now, test.id), `Run ${nameOf(agent)}'s test`));
      list.append(row);
    }
    const hidden = theirs.length - TESTS_SHOWN_PER_AGENT;
    if (hidden > 0) {
      const more = make("p", "class-more", `${hidden} more`);
      more.dataset.agent = agent;
      list.append(more);
    }
  }
  return list;
}

function draw(now, answer) {
  const parts = [boardOf(answer.score)];
  if (answer.match !== null) parts.push(matchOf(now, answer.match));
  if (answer.match === null || answer.match.pick !== undefined) parts.push(testsOf(now, answer.tests));
  if (now.note !== "") parts.push(make("p", "class-note", now.note));
  now.holder.replaceChildren(...parts);
}

async function run(now, test) {
  if (shown !== now) return;
  for (const each of now.holder.querySelectorAll(".class-run")) each.disabled = true;
  now.note = "";
  try {
    const started = await post("class-tests/run", { test });
    if (started?.started !== true) now.note = started?.reason ?? "That didn't start.";
  } catch {
    now.note = "Couldn't reach the hub.";
  }
  read();
}

async function choose(now, match, pick) {
  if (shown !== now) return;
  for (const each of now.holder.querySelectorAll(".class-pick")) each.disabled = true;
  now.note = "";
  try {
    const answer = await post("class-tests/pick", { match, pick });
    if (shown !== now) return;
    if (answer?.match === undefined) {
      now.note = answer?.reason ?? "That pick didn't save.";
      read();
      return;
    }
    draw(now, answer);
  } catch {
    now.note = "Couldn't reach the hub.";
    read();
  }
}
