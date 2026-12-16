// The Learning sheet (step 113): each crew member's dated learning log with
// its sources, and the files they kept (opened, downloaded, pictures shown in
// place). Read-only. The server answers /api/learning,
// /api/learning/file/... and /api/hub-report (scripts/hub/phone-learning.ts).
// It starts itself on import: a button in the More menu opens the sheet. The
// sheet opens on the proof (step 142): each member's role check scores, what
// flipped and the lesson logged just before, and the owner's notes turned into
// rules. Below it, a grid of crew tiles; a tile opens that member's lessons.

import { lineIcon } from "./line-icons.js";
import { sizeWordsOf } from "./shelf.js";

const CANT_REACH_WORDS = "The phone couldn't reach the hub. Try again.";
const PICTURE = /\.(png|jpe?g|gif|webp|svg)$/i;
const LINK = /https?:\/\/[^\s<>()\]]+[^\s<>()\].,;:!?'"]/g;
const KIND_HEADINGS = { research: "Research", summary: "Summaries", creation: "Made" };
const LABEL_LETTERS_AT_MOST = 80;

function element(tag, className = "", text = "") {
  const made = document.createElement(tag);
  if (className !== "") made.className = className;
  if (text !== "") made.textContent = text;
  return made;
}

/** What one tap names, for the owner's log: the button's id (or its words) and label, and the screen it was on; null when it wasn't a button. */
export function tapOf(target, screen) {
  const button = typeof target?.closest === "function" ? target.closest("button, [role='button'], a[href]") : null;
  if (button === null) return null;
  const label = (button.getAttribute("aria-label") || button.dataset?.label || button.title || button.textContent || "").replace(/\s+/g, " ").trim().slice(0, LABEL_LETTERS_AT_MOST);
  const id = button.id || label;
  if (id === "") return null;
  const sheet = button.closest("[role='dialog'], [role='alertdialog']");
  const title = sheet?.getAttribute("aria-labelledby") ? document.getElementById(sheet.getAttribute("aria-labelledby"))?.textContent : null;
  return { button: id, label: label || id, screen: title ? `${screen}/${title.trim()}` : screen };
}

/** Where the phone reads a member's file; `download` asks for it saved, not shown. */
export function fileAddressOf(agent, path, download = false) {
  const address = `/api/learning/file/${encodeURIComponent(agent)}/${path.split("/").map(encodeURIComponent).join("/")}`;
  return download ? `${address}?download=1` : address;
}

/** Text with its web links made clickable, built from nodes so nothing in it is read as markup. */
export function linkedTextOf(text) {
  const paragraph = element("p", "learning-text");
  let from = 0;
  for (const found of text.matchAll(LINK)) {
    paragraph.append(text.slice(from, found.index));
    const link = element("a", "", found[0]);
    link.href = found[0];
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    paragraph.append(link);
    from = found.index + found[0].length;
  }
  paragraph.append(text.slice(from));
  return paragraph;
}

export const NOTION_PROGRESS = "https://app.notion.com/p/437a3f3642db810db3e2fb2797d6cc88";

/** A small link out to the crew's Notion page, in a new tab. */
export function notionLinkOf(words) {
  const link = element("a", "notion-link", words);
  link.href = NOTION_PROGRESS;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

const dayOf = (date) => (date ? new Date(`${date}T12:00:00`).toLocaleDateString([], { month: "short", day: "numeric" }) : "");

function fileRowOf(agent, file) {
  const row = element("li", "learning-file");
  if (PICTURE.test(file.path)) {
    const picture = element("img", "learning-thumb");
    picture.src = fileAddressOf(agent, file.path);
    picture.alt = "";
    picture.loading = "lazy";
    row.append(picture);
  }
  const name = element("span", "learning-file-name", file.path.slice(file.path.indexOf("/") + 1));
  name.title = `${KIND_HEADINGS[file.kind] ?? ""} · ${sizeWordsOf(file.bytes)}`;
  const open = element("a", "", "Open");
  open.href = fileAddressOf(agent, file.path);
  open.target = "_blank";
  open.rel = "noopener";
  const save = element("a", "", "Download");
  save.href = fileAddressOf(agent, file.path, true);
  save.download = "";
  const links = element("span", "learning-links");
  links.append(open, save);
  row.append(name, links);
  return row;
}

function lessonCardOf(agent, entry) {
  const card = element("li", "lesson");
  const top = element("p", "shelf-top");
  top.append(element("span", "shelf-name", entry.topic ?? "Lesson"), element("span", "shelf-when", dayOf(entry.date)));
  card.append(top);
  if (entry.summary) card.append(element("p", "lesson-summary", entry.summary));
  if (entry.why) {
    const why = element("p", "lesson-why");
    why.append(element("b", "", "Why: "), entry.why);
    card.append(why);
  }
  if ((entry.files ?? []).length > 0) {
    const files = element("ul", "learning-files");
    files.append(...entry.files.map((file) => fileRowOf(agent, file)));
    card.append(files);
  }
  const more = element("details", "lesson-more");
  more.append(element("summary", "", "more"), linkedTextOf(entry.text.split("\n").slice(1).join("\n").trim()));
  card.append(more);
  return card;
}

/** One crew member's page: their lessons as cards with the files each made, then any files no lesson claims. */
export function memberViewOf(member, onBack) {
  const back = element("button", "learning-back");
  back.type = "button";
  back.append(lineIcon("back"), element("span", "", "Crew"));
  back.addEventListener("click", onBack);
  const head = element("div", "learning-head");
  head.append(back, element("h3", "learning-who", member.agent));
  const rows = [head];
  if (member.entries.length === 0 && member.files.length === 0) return [...rows, element("p", "sheet-said", "Nothing learned yet.")];
  if (member.entries.length > 0) {
    const list = element("ul", "lesson-list");
    list.append(...member.entries.map((entry) => lessonCardOf(member.agent, entry)));
    rows.push(list);
    if (member.moreEntries > 0) rows.push(element("p", "sheet-said", `${member.moreEntries} older lessons not shown.`));
  }
  if (member.files.length > 0) {
    const list = element("ul", "learning-files");
    list.append(...member.files.map((file) => fileRowOf(member.agent, file)));
    rows.push(element("p", "learning-kind", `Other files (${member.files.length + (member.moreFiles ?? 0)})`), list);
  }
  return rows;
}

const SAY_NEXT = {
  followed: (version) => `Yes: v${version} came back and wasn't sent back`,
  "sent back again": (version) => `No: v${version} was sent back too`,
  waiting: (version) => `Waiting on v${version}`,
  "not sent": () => "It never reached them",
  kept: () => "Nothing to redo, kept for training",
  unknown: () => "No record of the rework",
};

/** How the latest check compares with the one before, in plain words. */
export function changeWordsOf(proof) {
  const runs = proof.runs ?? [];
  if (proof.latest === null || runs.length === 0) return "No check yet";
  if (proof.change === null) return `First check, ${dayOf(proof.latest.date)}`;
  const since = dayOf(runs[runs.length - 2].date);
  if (proof.change === 0) return `Same as ${since}`;
  return `${proof.change > 0 ? "Up" : "Down"} ${Math.abs(proof.change)} since ${since}`;
}

function scoreBarsOf(runs) {
  const bars = element("span", "proof-bars");
  bars.setAttribute("aria-hidden", "true");
  for (const run of runs) {
    const bar = element("span", "proof-bar");
    bar.style.setProperty("--filled", String(run.total === 0 ? 0 : run.passed / run.total));
    bar.title = `${dayOf(run.date)}: ${run.passed} of ${run.total}`;
    bars.append(bar);
  }
  return bars;
}

/** The same-day A/B as the card's headline: "With lessons 4/5 vs without 2/5". */
export function abWordsOf(latest) {
  if (latest.without === null) return `${latest.passed}/${latest.total}, no lessons yet to compare`;
  return `With lessons ${latest.passed}/${latest.total} vs without ${latest.without}/${latest.total}`;
}

/** What the lessons did, said plainly, including when they did nothing. */
export function verdictWordsOf(proof) {
  if (proof.latest.without === null) return "Nothing studied yet, so nothing to compare.";
  const won = proof.flips.filter((flip) => flip.to === "pass").length;
  const lost = proof.flips.length - won;
  if (won === 0 && lost === 0) return "The lessons made no difference this time.";
  const parts = [];
  if (won > 0) parts.push(`turned ${won} ${won === 1 ? "task" : "tasks"} from fail to pass`);
  if (lost > 0) parts.push(`turned ${lost}${won > 0 ? "" : lost === 1 ? " task" : " tasks"} from pass to fail`);
  return `The lessons ${parts.join(" and ")}.`;
}

function flipRowOf(flip) {
  const row = element("li", `proof-flip proof-${flip.to}`);
  row.append(element("p", "proof-flip-what", `${flip.to === "pass" ? "Passes only with lessons" : "Fails only with lessons"}: ${flip.title}`));
  const lesson = element("p", "proof-flip-lesson");
  if (flip.lesson === null) lesson.textContent = "Not tied to one lesson.";
  else lesson.append(element("b", "", `Lesson ${dayOf(flip.lesson.date)}, ${flip.lesson.topic}: `), flip.lesson.summary);
  row.append(lesson);
  return row;
}

const markOf = (pass) => (pass === null ? "" : pass ? "Pass" : "Fail");

function taskRowOf(task) {
  const row = element("li", "proof-task");
  const marks = element("div", "proof-marks");
  marks.append(element("span", `proof-mark proof-${task.pass ? "pass" : "fail"}`, task.passWithout === null ? markOf(task.pass) : `${markOf(task.pass)} with`));
  if (task.passWithout !== null) marks.append(element("span", `proof-mark proof-without proof-${task.passWithout ? "pass" : "fail"}`, `${markOf(task.passWithout)} without`));
  const words = element("div", "proof-task-words");
  words.append(element("p", "proof-task-title", task.title));
  if (task.bar) words.append(element("p", "proof-task-bar", `Bar: ${task.bar}`));
  if (task.lesson) words.append(element("p", "proof-task-bar", `Tests: ${task.lesson.topic}`));
  if (task.said) words.append(element("p", "proof-task-said", task.said));
  row.append(marks, words);
  return row;
}

/** One member's check card: with lessons vs without, then a bar per run; a tap opens what flipped and the answers. */
export function proofCardOf(member) {
  const proof = member.proof;
  const card = element("li", "proof-card");
  const top = element("div", "proof-top");
  top.append(element("span", "proof-name", member.agent));
  if (proof.latest === null) {
    card.dataset.empty = "yes";
    card.append(top, element("p", "proof-change", changeWordsOf(proof)));
    return card;
  }
  top.append(element("span", "proof-ab", abWordsOf(proof.latest)), lineIcon("chevron"));
  const verdict = element("p", "proof-verdict", verdictWordsOf(proof));
  const trend = element("div", "proof-trend");
  trend.append(scoreBarsOf(proof.runs), element("span", "proof-change", changeWordsOf(proof)));
  const answers = element("details", "proof-answers");
  const summary = element("summary");
  summary.append(top, verdict, trend);
  const inside = [];
  if (proof.flips.length > 0) {
    const flips = element("ul", "proof-flips");
    flips.append(...proof.flips.map(flipRowOf));
    inside.push(flips);
  }
  const tasks = element("ul", "proof-tasks");
  tasks.append(...proof.latest.tasks.map(taskRowOf));
  answers.append(summary, ...inside, tasks);
  card.append(answers);
  return card;
}

function noteRowOf(note) {
  const row = element("li", "proof-note");
  const top = element("p", "shelf-top");
  const who = element("span", "shelf-name");
  who.append(element("span", "proof-note-who", note.agent), ` · ${note.title}`);
  top.append(who, element("span", "shelf-when", dayOf(note.date)));
  const said = element("p", "proof-note-said", `“${note.note}”`);
  const rule = element("p", "proof-note-step");
  rule.append(element("b", "", "Rule: "), note.rule === null ? "none written since" : `${note.rule.rule}${note.rule.earned ? "" : " (still being proven)"}`);
  const next = element("p", `proof-note-step proof-next-${note.next.replace(/\s+/g, "-")}`);
  next.append(element("b", "", "Next draft: "), SAY_NEXT[note.next]?.(note.version) ?? SAY_NEXT.unknown());
  row.append(top, said, rule, next);
  return row;
}

/** The proof the sheet leads with: role checks for the whole crew, then the owner's notes and what came of them. */
export function proofViewOf(learning) {
  const crew = [...learning.crew].filter((member) => member.proof !== undefined).sort((one, other) => Number(other.proof.latest !== null) - Number(one.proof.latest !== null) || one.agent.localeCompare(other.agent));
  const rows = [element("p", "learning-kind", "Role checks"), element("p", "proof-lead", "The same tasks, model and day, once with what each member studied and once without. Graded by script, not by the crew.")];
  if (crew.every((member) => member.proof.latest === null)) rows.push(element("p", "sheet-said", "No role checks yet."));
  else {
    const list = element("ul", "proof-list");
    list.append(...crew.map(proofCardOf));
    rows.push(list);
  }
  const notes = crew.flatMap((member) => member.proof.notes.map((note) => ({ ...note, agent: member.agent }))).sort((one, other) => other.date.localeCompare(one.date));
  rows.push(element("p", "learning-kind", "Your notes"));
  if (notes.length === 0) rows.push(element("p", "sheet-said", "No drafts sent back yet."));
  else {
    const list = element("ul", "proof-notes");
    list.append(...notes.map(noteRowOf));
    rows.push(list);
  }
  rows.push(element("p", "learning-kind", "What they studied"));
  return rows;
}

/** The first view: one tile per crew member, newest learner first. */
export function crewGridOf(learning, onPick) {
  if (learning.crew.length === 0) return [element("p", "sheet-said", "Nothing learned yet."), notionLinkOf("See it in Notion")];
  const crew = [...learning.crew].sort((one, other) => (other.newest ?? "").localeCompare(one.newest ?? "") || one.agent.localeCompare(other.agent));
  const grid = element("ul", "learning-grid");
  grid.append(
    ...crew.map((member) => {
      const tile = element("button", "learning-tile");
      tile.type = "button";
      const lessons = member.lessons ?? member.entries.length;
      tile.append(
        element("span", "learning-tile-name", member.agent),
        element("span", "learning-tile-count", lessons === 0 ? "No lessons yet" : `${lessons} lesson${lessons === 1 ? "" : "s"}`),
        element("span", "learning-tile-when", member.newest ? dayOf(member.newest) : " "),
      );
      if (lessons === 0) tile.dataset.empty = "yes";
      tile.addEventListener("click", () => onPick(member));
      const item = element("li");
      item.append(tile);
      return item;
    }),
  );
  return [grid, notionLinkOf("See it in Notion")];
}

function makeSheet() {
  const sheet = element("div", "sheet");
  sheet.hidden = true;
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");
  sheet.setAttribute("aria-labelledby", "learning-title");
  const card = element("div", "sheet-card");
  const bar = element("header", "sheet-bar");
  const title = element("h2", "", "Learning");
  title.id = "learning-title";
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

  const read = (path) =>
    fetch(path, { credentials: "same-origin" })
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null);

  return async () => {
    returnFocus = document.activeElement;
    body.replaceChildren(element("p", "sheet-said", "Reading what the crew learned..."));
    sheet.hidden = false;
    close.focus();
    // The hub report (/api/hub-report) is for the crew's improve rounds, not this page.
    const learning = await read("/api/learning");
    if (sheet.hidden) return;
    if (learning === null) return body.replaceChildren(element("p", "sheet-said", CANT_REACH_WORDS));
    const showGrid = () => {
      body.replaceChildren(...proofViewOf(learning), ...crewGridOf(learning, (member) => {
        body.replaceChildren(...memberViewOf(member, showGrid));
        body.scrollTop = 0;
        body.querySelector(".learning-back")?.focus();
      }));
      body.scrollTop = 0;
    };
    showGrid();
  };
}

function startLearning() {
  const look = element("link");
  look.rel = "stylesheet";
  look.href = "/phone/learning.css";
  document.head.append(look);

  const show = makeSheet();
  const button = element("button", "icon");
  button.id = "learning";
  button.type = "button";
  button.setAttribute("aria-label", "Learning");
  button.title = "Learning";
  button.append(lineIcon("book"));
  document.getElementById("more-menu")?.append(button);
  button.addEventListener("click", show);
}

if (typeof document !== "undefined") startLearning();
