// The Classroom's panel: everything about how the crew is learning, in one place. It opens on the whole
// crew, a tap on someone shows their progress, and a test is judged on a page of its own.
// A test runs only on a tap here. The hub keeps which answer had the training to itself, so this page
// can't know until the pick comes back with the reveal.

import { button, get, make, post } from "../home/api.js";
import { localDayOf, pieceWordsOf, shortWhyOf } from "../home/classroom.js";
import { CREW, nameOf, roleOf } from "../home/people.js";
import { dayOf } from "../home/training.js";
import { onJobOf, part } from "./crew-panel.js";
import { checkpointWordsOf, clockOf, currentGoalOf, lastClassWordsOf, levelWordsOf, reportCardWordsOf, studyNowWordsOf, testScoreWordsOf } from "./crew-words.js";
import { openTurntable } from "./turntable.js";

const READ_WHILE_RUNNING_MS = 4000;
const READ_WHILE_OPEN_MS = 20_000;
const TESTS_SHOWN_FIRST = 3;
const LONG_ANSWER_LETTERS = 420;
const TREND_WORDS = { better: "Getting better", same: "Holding steady", worse: "Slipped", "not enough yet": "Not enough quizzes yet" };
const HOME = { name: "home" };
/** Open "Add a test" boxes by person, kept outside the panel so a redraw or closing it never loses what Keani typed. */
const addBoxes = new Map();

let shown = null;

export function openClassroom(holder) {
  closeClassroom();
  shown = { holder, timer: 0, note: "", page: HOME, homeTop: 0, tests: null, crew: null, study: null, seen: "", opened: new Set(), changes: 0, judged: null, turntable: null, bigger: null };
  holder.replaceChildren(make("p", "focus-calm", "Opening the classroom…"));
  read();
}

export function closeClassroom() {
  if (shown === null) return;
  clearTimeout(shown.timer);
  putAway(shown);
  shown = null;
}

function putAway(now) {
  now.turntable?.close();
  now.turntable = null;
  now.bigger = null;
}

/** The tests waiting on Keani, newest first. */
const waitingOf = (now) => now.tests?.matches ?? [];

async function read({ polled = false } = {}) {
  const now = shown;
  if (now === null) return;
  clearTimeout(now.timer);
  const { changes } = now;
  const [tests, crew, study] = await Promise.all(["class-tests", "classroom", "crew/study-now"].map((path) => get(path).catch(() => null)));
  if (shown !== now) return;
  // Offline: whatever's showing stays.
  // A read that left before a test was added or removed comes back without that change.
  if (changes === now.changes) now.tests = tests ?? now.tests;
  now.crew = Array.isArray(crew?.crew) ? crew.crew : now.crew;
  now.study = study ?? now.study;
  const seen = seenOf(now);
  if (now.tests === null && now.crew === null) now.holder.replaceChildren(make("p", "focus-calm", "Couldn't reach the hub."));
  // A redraw would drop the phone's keyboard mid-word; the next check draws it.
  else if (seen !== now.seen && !(polled && typingFieldOf(now) !== null)) {
    now.seen = seen;
    draw(now);
  }
  // A run keeps going on the Mac with the phone closed; this only keeps checking while the panel is open.
  clearTimeout(now.timer);
  const soon = tests === null || waitingOf(now).some((match) => match.running);
  now.timer = setTimeout(() => read({ polled: true }), soon ? READ_WHILE_RUNNING_MS : READ_WHILE_OPEN_MS);
}

const seenOf = (now) => JSON.stringify([now.tests, now.crew, now.study]);

function typingFieldOf(now) {
  const field = document.activeElement;
  return now.holder.contains(field) && field.matches(".class-add textarea") ? field : null;
}

function goTo(now, page, byKeyboard = false) {
  if (shown !== now) return;
  const scroller = now.holder;
  if (now.page === HOME) now.homeTop = scroller.scrollTop;
  putAway(now);
  now.page = page;
  now.note = "";
  draw(now, true);
  scroller.scrollTop = page === HOME ? now.homeTop : 0;
  if (byKeyboard) now.holder.querySelector("button")?.focus({ preventScroll: true });
}

/** Draws the page that's open. `arriving` is a tap that led here: only then do things move in, never on a poll. */
function draw(now, arriving = now.holder.querySelector(".class-page") === null) {
  const scroller = now.holder;
  const top = scroller.scrollTop;
  const typingIn = typingFieldOf(now);
  // The hub lists only tests still to judge; the one just judged stays up here until Keani leaves its page.
  const match = now.page.name !== "test" ? null : now.judged?.id === now.page.match ? now.judged : (waitingOf(now).find((each) => each.id === now.page.match) ?? null);
  if (now.page.name === "test" && match === null) {
    putAway(now);
    now.page = HOME;
  }
  const page = make("div", arriving ? "class-page arriving" : "class-page");
  page.dataset.page = now.page.name;
  page.append(...(now.page.name === "person" ? personOf(now, now.page.agent) : now.page.name === "test" ? testOf(now, match) : homeOf(now)));
  if (now.note !== "") {
    const note = make("p", "class-note", now.note);
    note.setAttribute("role", "status");
    page.append(note);
  }
  now.holder.replaceChildren(page);
  scroller.scrollTop = top;
  if (typingIn?.isConnected) typingIn.focus({ preventScroll: true });
}

const recordOf = (now, agent) => now.crew?.find((each) => each.name === agent);

const backTo = (words, go) => button("class-back", words, (event) => go(event.detail === 0));

function faceOf(agent) {
  const face = make("img", "who-face");
  face.alt = "";
  face.decoding = "async";
  face.src = `/phone/versions/home/crew-${agent}.png`;
  face.addEventListener("error", () => face.replaceWith(make("span", "who-face", nameOf(agent).charAt(0))));
  return face;
}

function barOf(goal) {
  const fill = make("span", "goal-fill");
  fill.style.setProperty("--fill", `${Math.round((Math.min(goal.done, goal.steps) / Math.max(1, goal.steps)) * 100)}%`);
  const bar = make("span", "goal-bar");
  bar.setAttribute("role", "img");
  bar.setAttribute("aria-label", `${goal.done} of ${goal.steps} steps`);
  bar.append(fill);
  return bar;
}

// ---- the whole crew

function homeOf(now) {
  const parts = waitingOf(now).map((match) => waitingTestOf(now, match));
  const inClass = now.study?.inClass ?? null;
  const order = [...CREW].sort((one, other) => Number(other === inClass) - Number(one === inClass));
  const learning = order.filter((agent) => agent === inClass || currentGoalOf(recordOf(now, agent)) !== null);
  const seated = order.filter((agent) => !learning.includes(agent));
  if (learning.length > 0) {
    const list = make("ul", "class-crew");
    for (const agent of learning) list.append(rowOf(now, agent, agent === inClass));
    parts.push(list);
  }
  if (seated.length > 0) parts.push(...seatsOf(now, seated));
  return parts;
}

/** Everyone without a goal to show: a seat each, and one line over them saying why. */
function seatsOf(now, agents) {
  const nobodyYet = agents.every((agent) => recordOf(now, agent) === undefined);
  const title = now.crew === null ? "Can't reach their records right now" : nobodyYet ? "Not in class yet" : "No goals yet";
  const seats = make("ul", "class-crew class-seats");
  for (const agent of agents) seats.append(seatOf(now, agent));
  return [make("h3", "class-seats-title", title), make("p", "class-seats-sub", now.crew === null ? "It tries again on its own." : "Tap someone to send them."), seats];
}

function seatOf(now, agent) {
  const record = recordOf(now, agent);
  const seat = button("class-person", "", (event) => goTo(now, { name: "person", agent }, event.detail === 0));
  seat.dataset.agent = agent;
  const words = make("span", "class-person-words");
  words.append(make("span", "class-who", nameOf(agent)), " ", make("span", "class-role", record === undefined ? roleOf(agent) : levelWordsOf(record)));
  if (now.crew !== null && record === undefined) words.append(" ", make("span", "class-said", levelWordsOf(record)));
  seat.append(faceOf(agent), words);
  const item = make("li");
  item.append(seat);
  return item;
}

function waitingTestOf(now, match) {
  const card = button("class-waiting", "", (event) => goTo(now, { name: "test", match: match.id, from: HOME }, event.detail === 0));
  const words = make("span", "class-waiting-words");
  words.append(
    make("strong", "", match.running ? `${nameOf(match.agent)}'s test is running` : "Which answer is better?"),
    make("span", "", match.running ? "Two answers are on the way." : `${nameOf(match.agent)}'s test is ready for you to judge.`),
  );
  card.classList.toggle("running", match.running);
  card.append(faceOf(match.agent), words, make("span", "class-go", "›"));
  return card;
}

function rowOf(now, agent, isInClass) {
  const record = recordOf(now, agent);
  const row = button("class-person", "", (event) => goTo(now, { name: "person", agent }, event.detail === 0));
  row.dataset.agent = agent;
  const words = make("span", "class-person-words");
  const top = make("span", "class-person-top");
  top.append(make("span", "class-who", nameOf(agent)), make("span", "class-level", now.crew === null ? "" : levelWordsOf(record)));
  words.append(top);
  const goal = currentGoalOf(record);
  if (isInClass) words.append(make("span", "class-now", "In class now"));
  else {
    const line = make("span", "class-goal-line");
    line.append(make("span", "class-goal", goal.goal), make("span", "goal-count", `${goal.done}/${goal.steps}`));
    words.append(line, barOf(goal));
    if (record.lastClass !== undefined) {
      const last = lastClassWordsOf(record.lastClass);
      const said = make("span", "class-last", `Last class: ${last.title}`);
      said.classList.toggle("bad", last.bad);
      words.append(said);
    }
  }
  row.append(faceOf(agent), words, make("span", "class-go", "›"));
  const item = make("li");
  item.append(row);
  return item;
}

// ---- one person

function personOf(now, agent) {
  const record = recordOf(now, agent);
  const head = make("div", "class-head");
  const words = make("div");
  words.append(make("h3", "class-name", nameOf(agent)), make("p", "focus-sub", [roleOf(agent), now.crew === null ? "" : levelWordsOf(record)].filter(Boolean).join(" · ")));
  head.append(faceOf(agent), words);
  const parts = [backTo("Everyone", (byKeyboard) => goTo(now, HOME, byKeyboard)), head, sendToClassOf(now, agent)];
  if (record === undefined) parts.push(make("p", "focus-calm", now.crew === null ? "Can't reach their record right now." : "No classes on record yet."));
  else {
    if (record.lastClass !== undefined && now.study?.inClass !== agent) parts.push(lastClassPartOf(record.lastClass));
    parts.push(...progressOf(record));
  }
  parts.push(testsOf(now, agent));
  return parts;
}

/** Keani's tap to send them to class now (step 174): greyed out, with the reason, when it can't go. */
function sendToClassOf(now, agent) {
  const words = studyNowWordsOf(nameOf(agent), now.study, onJobOf(agent));
  const go = button("study-now", words.label, async () => {
    go.disabled = true;
    try {
      const answer = await post("crew/study-now", { member: agent });
      if (answer?.started) now.study = { left: answer.left, busy: `${nameOf(agent)} is in class right now.`, inClass: agent };
      now.note = answer?.started ? "" : (answer?.reason ?? "That didn't go through.");
    } catch {
      now.note = "Couldn't reach the hub.";
    }
    if (shown === now) draw(now);
  });
  go.disabled = !words.enabled;
  const holder = make("div", "class-send");
  const line = make("p", "study-now-line", words.line);
  line.setAttribute("role", "status");
  holder.append(go, line);
  return holder;
}

function lastClassPartOf(last) {
  const words = lastClassWordsOf(last);
  const title = make("p", "focus-line", words.title);
  title.classList.toggle("bad", words.bad);
  const day = localDayOf(last.at);
  const when = `${day === localDayOf(new Date()) ? "Today" : day}, ${clockOf(last.at)}`;
  const each = part("Last class", title, ...words.lines.map((line) => make("p", "focus-sub", line)), make("p", "focus-sub class-when", when));
  each.classList.add("last-class");
  return each;
}

function progressOf(record) {
  const parts = [];
  const goals = record.goals ?? [];
  if (goals.length > 0) {
    const list = make("ul", "goal-list");
    for (const goal of goals) {
      const row = make("li", "goal-row");
      row.append(make("span", "goal-words", goal.goal), make("span", "goal-count", `${goal.done}/${goal.steps}`), barOf(goal));
      list.append(row);
    }
    parts.push(part("Learning now", list));
  } else parts.push(make("p", "focus-calm", "No goals yet."));
  if ((record.exams?.series ?? []).length > 0) parts.push(part("Quizzes", make("p", "focus-line", TREND_WORDS[record.exams.verdict] ?? TREND_WORDS["not enough yet"])));
  const latest = (record.thenVsNow ?? [])[0];
  if (latest !== undefined) {
    const unsure = record.judgeTrusted === false || Boolean(latest.judgeNote) || latest.winner === "unsure";
    const verdict = unsure ? "Judge still unsure" : latest.winner === "tie" ? "About the same" : latest.winner === "newer" ? "The new one wins" : "The old one wins";
    const why = unsure ? "" : shortWhyOf(latest.why);
    parts.push(part("Old work vs new", make("p", "focus-line", `${pieceWordsOf(latest.older)} → ${pieceWordsOf(latest.newer)}`), make("p", "focus-sub", why === "" ? verdict : `${verdict}. ${why}`)));
  }
  const calendar = [checkpointWordsOf(record.checkpoint, dayOf), record.stage?.name ? `${record.stage.band === "Career" ? "Career" : "Grade"}: ${record.stage.name}` : null, reportCardWordsOf(record.reportCard?.window?.end, new Date(), localDayOf)].filter(Boolean);
  if (calendar.length > 0) parts.push(part("Calendar", ...calendar.map((words) => make("p", "focus-line", words))));
  return parts;
}

/** Their tests: the same ask answered with and without their training, for Keani to judge. */
function testsOf(now, agent) {
  const name = nameOf(agent);
  const tests = (now.tests?.tests ?? []).filter((test) => test.agent === agent);
  const holder = part("Is the training working?");
  holder.classList.add("class-tests");
  if (now.tests === null) {
    holder.append(make("p", "focus-sub", "Can't reach the tests right now."));
    return holder;
  }
  const score = (now.tests.score ?? []).find((row) => row.agent === agent);
  const judged = score !== undefined && score.trained + score.blank + score.bothBad > 0;
  const about = tests.length === 0 ? `No tests for ${name} right now. They come from what you ask ${name} for in chats, or you can add one.` : `${name} answers twice: once with training, once without. You pick the better one without knowing which is which.`;
  holder.append(make("p", "focus-sub", about));
  if (tests.length > 0 || judged) holder.append(make("p", "class-count", testScoreWordsOf(score)));
  const match = waitingOf(now).find((each) => each.agent === agent);
  if (match !== undefined) {
    const words = match.running ? `${name}'s test is running` : "Judge the last test first";
    holder.append(button("study-now class-first", words, (event) => goTo(now, { name: "test", match: match.id, from: now.page }, event.detail === 0)));
  }
  // The hub sends tests newest first; chats keep adding more, so only the newest few show until asked.
  const all = now.opened.has(agent);
  for (const test of all ? tests : tests.slice(0, TESTS_SHOWN_FIRST)) holder.append(testRowOf(now, test, match));
  const hidden = tests.length - TESTS_SHOWN_FIRST;
  if (hidden > 0 && !all) {
    holder.append(
      button("class-more", `${hidden} more`, () => {
        now.opened.add(agent);
        draw(now);
      }),
    );
  }
  if (tests.length > 0) holder.append(make("p", "study-now-line", "Each test is two Claude runs on your plan."));
  holder.append(addBoxes.get(agent) ?? button("pill glass class-add-open", "Add a test", () => openAddBox(now, agent)));
  return holder;
}

/** `match`: the test of theirs that's still out; until it's judged, no other can run. */
function testRowOf(now, test, match) {
  const row = make("div", "class-test");
  row.dataset.test = test.id;
  const words = make("div", "class-test-words");
  words.append(make("p", "class-ask", `“${test.ask}”`));
  const isRunning = match?.running === true && match.test === test.id;
  if (test.added && !isRunning) words.append(button("class-more class-remove", "Remove", () => removeTest(now, test), `Remove “${test.ask}”`));
  row.append(words);
  if (match === undefined) row.append(button("pill glass class-run", "Run", () => run(now, test.id), `Run ${nameOf(test.agent)}'s test`));
  return row;
}

// ---- adding and removing a test

function openAddBox(now, agent) {
  addBoxes.set(agent, addBoxOf(agent));
  now.note = "";
  draw(now);
  focusOnAdding(now);
}

/** The open box if there is one, else the button that opens it. */
function focusOnAdding(now) {
  now.holder.querySelector(".class-add textarea, .class-add-open")?.focus();
  showWhole(now);
}

/** Scrolls just enough to show the open box down to its buttons, or the note under the list. */
function showWhole(now) {
  (now.holder.querySelector(".class-add") ?? now.holder.querySelector(".class-note"))?.scrollIntoView({ block: "nearest" });
}

// The phone's keyboard shrinks the panel after the box is focused, which would leave the box below the edge.
// A frame later, once keyboard-lift.js has set the panel's new height.
window.visualViewport?.addEventListener("resize", () =>
  requestAnimationFrame(() => {
    if (shown !== null && typingFieldOf(shown) !== null) showWhole(shown);
  }),
);

function addBoxOf(agent) {
  const box = make("div", "class-add");
  const label = make("label", "", `What would you ask ${nameOf(agent)}?`);
  const field = make("textarea");
  field.id = `class-add-${agent}`;
  field.rows = 3;
  label.htmlFor = field.id;
  const why = make("p", "class-add-why");
  why.id = `${field.id}-why`;
  why.setAttribute("role", "alert");
  field.setAttribute("aria-describedby", why.id);
  const save = button("pill glass", "Save", () => saveTest(agent, { field, why, buttons: [save, cancel] }));
  const cancel = button("pill glass", "Cancel", () => {
    addBoxes.delete(agent);
    draw(shown);
    focusOnAdding(shown);
  });
  const buttons = make("div", "class-add-buttons");
  buttons.append(save, cancel);
  box.append(label, field, why, buttons);
  return box;
}

const isShowing = (agent) => shown !== null && shown.page.name === "person" && shown.page.agent === agent;

async function saveTest(agent, { field, why, buttons }) {
  const hold = (held) => {
    for (const each of buttons) each.disabled = held;
    field.readOnly = held;
  };
  hold(true);
  why.textContent = "";
  field.removeAttribute("aria-invalid");
  let answer = null;
  let reason = "That didn't save. Try again.";
  try {
    answer = await post("class-tests/add", { member: agent, ask: field.value });
    reason = answer?.reason ?? reason;
  } catch {
    reason = "Couldn't reach the hub. Try again.";
  }
  hold(false);
  if (!Array.isArray(answer?.tests)) {
    why.textContent = reason;
    field.setAttribute("aria-invalid", "true");
    if (isShowing(agent)) focusOnAdding(shown);
    return;
  }
  addBoxes.delete(agent);
  if (shown === null) return;
  const waits = answer.matches.some((match) => match.agent === agent);
  showChanged(shown, answer, agent, waits ? "Saved. You can run it once the last test is judged." : "Saved. It runs only when you tap Run.");
}

async function removeTest(now, test) {
  if (shown !== now) return;
  for (const each of now.holder.querySelectorAll(".class-remove, .class-run")) each.disabled = true;
  let answer = null;
  let reason = "That didn't go through. Try again.";
  try {
    answer = await post("class-tests/remove", { test: test.id });
    reason = answer?.reason ?? reason;
  } catch {
    reason = "Couldn't reach the hub. Try again.";
  }
  if (shown !== now) return;
  if (Array.isArray(answer?.tests)) return showChanged(now, answer, test.agent, "Removed.");
  if (isShowing(test.agent)) now.note = reason;
  now.seen = "";
  await read();
  if (shown !== now || !isShowing(test.agent)) return;
  const again = now.holder.querySelector(`[data-test="${test.id}"] .class-remove`);
  if (again === null) focusOnAdding(now);
  else again.focus();
}

/** The hub's answer to an added or removed test already holds the new list, so it shows without another read. */
function showChanged(now, tests, agent, note) {
  now.tests = tests;
  now.changes += 1;
  if (!isShowing(agent)) {
    now.seen = "";
    return;
  }
  now.note = note;
  now.seen = seenOf(now);
  draw(now);
  focusOnAdding(now);
}

// ---- one test, judged blind

function testOf(now, match) {
  const from = now.page.from ?? HOME;
  const parts = [backTo(from.name === "person" ? nameOf(from.agent) : "Everyone", (byKeyboard) => goTo(now, from, byKeyboard))];
  const said = make("div");
  said.setAttribute("role", "status");
  said.append(make("h3", "class-name", match.running ? "Two answers on the way…" : match.pick === undefined ? "Which answer is better?" : revealOf(match)));
  parts.push(said);
  const asked = make("p", "class-ask", `You asked ${nameOf(match.agent)}: “${match.ask}”`);
  const question = make("p", "class-question", match.question);
  const objects = Object.values(match.sides).some((each) => each.object);
  // Objects are judged by eye, so they go above the words, where a small phone shows them without scrolling.
  parts.push(...(objects ? [question] : [asked, question]));
  const pair = make("div", "class-pair");
  pair.append(sideOf(now, match, "a"), sideOf(now, match, "b"));
  parts.push(pair);
  if (objects) {
    pair.classList.add("objects");
    parts.push(make("p", "class-hint", "Swipe to turn both. Tap one to see it bigger."), asked);
  }
  if (match.pick === undefined && !match.running) {
    const picks = make("div", "class-picks");
    for (const [pick, words, label] of [["a", "A", "Pick A"], ["b", "B", "Pick B"], ["both-bad", "Both bad", "Both bad"]]) picks.append(button("pill glass class-pick", words, () => choose(now, match.id, pick), label));
    parts.push(picks);
  }
  return parts;
}

function revealOf(match) {
  if (match.pick === "both-bad") return "You said both were bad.";
  return match.pick === match.trained ? `You picked ${match.pick.toUpperCase()}. The training won.` : `You picked ${match.pick.toUpperCase()}. Plain won, no training.`;
}

function sideOf(now, match, side) {
  const answer = match.sides[side];
  const box = make("article", "class-side");
  box.dataset.side = side;
  const head = make("h4", "class-letter", side.toUpperCase());
  if (match.trained !== undefined) head.append(make("span", "class-was", match.trained === side ? "with training" : "plain"));
  box.classList.toggle("picked", match.pick === side);
  box.append(head);
  if (!answer.done) box.append(make("p", "class-thinking", "Working on it…"));
  else if (answer.object && turntableFor(now) !== null) {
    box.classList.toggle("bigger", now.bigger === side);
    const object = now.turntable.viewOf(answer.object, answer.image, `Answer ${side.toUpperCase()}`, () => {
      now.bigger = now.bigger === side ? null : side;
      for (const each of now.holder.querySelectorAll(".class-side")) each.classList.toggle("bigger", each.dataset.side === now.bigger);
      const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches;
      object.closest(".class-side").scrollIntoView({ block: now.bigger === null ? "center" : "start", behavior: smooth ? "smooth" : "instant" });
    });
    box.append(object);
  } else if (answer.image !== null) {
    const picture = make("img", "class-picture");
    picture.src = answer.image;
    picture.alt = `Answer ${side.toUpperCase()}'s picture`;
    box.append(picture);
  } else {
    const text = answer.text ?? "";
    const key = `${match.id}-${side}`;
    const words = make("p", "class-words", text);
    box.append(words);
    if (text.length > LONG_ANSWER_LETTERS && !now.opened.has(key)) {
      words.classList.add("clipped");
      const more = button("class-more", "Read all of it", () => {
        now.opened.add(key);
        words.classList.remove("clipped");
        more.remove();
      }, `Read all of answer ${side.toUpperCase()}`);
      box.append(more);
    }
  }
  return box;
}

function turntableFor(now) {
  now.turntable ??= openTurntable();
  return now.turntable;
}

async function run(now, test) {
  if (shown !== now) return;
  for (const each of now.holder.querySelectorAll(".class-run")) each.disabled = true;
  const from = now.page;
  let note = "";
  let match = null;
  try {
    const started = await post("class-tests/run", { test });
    if (started?.started !== true) note = started?.reason ?? "That didn't start.";
    else match = started.match;
  } catch {
    note = "Couldn't reach the hub.";
  }
  if (shown !== now) return;
  now.note = note;
  now.seen = "";
  await read();
  if (note === "" && shown === now && now.page === from) goTo(now, { name: "test", match, from });
}

async function choose(now, match, pick) {
  if (shown !== now) return;
  for (const each of now.holder.querySelectorAll(".class-pick")) each.disabled = true;
  now.note = "";
  try {
    const answer = await post("class-tests/pick", { match, pick });
    if (shown !== now) return;
    const judged = answer?.matches?.find((each) => each.id === match);
    if (judged !== undefined) {
      now.judged = judged;
      // Back to both next to each other, so the reveal shows which was which at a glance.
      now.bigger = null;
      now.tests = { ...answer, matches: answer.matches.filter((each) => each !== judged) };
      draw(now);
      now.holder.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      return;
    }
    now.note = answer?.reason ?? "That pick didn't save.";
  } catch {
    now.note = "Couldn't reach the hub.";
  }
  now.seen = "";
  read();
}
