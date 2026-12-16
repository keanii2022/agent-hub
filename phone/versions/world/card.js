// The glass sheet: the one thing in front of Keani and the one place to act.
// An answer is marked first and only sent after a short beat with Undo, so
// a slipped thumb never sends anything (the hub takes one answer per ask).

import { asks as askWords } from "/village/index.js";
import { api, houseApi } from "./hub.js";
import { avatar, THE_HUB } from "./people.js";
import { needsAnswer, waitedWords } from "./visits.js";

const UNDO_MS = 3000;
const NEXT_FACES_AT_MOST = 4;
const ANSWERED_SHOWN_MS = 1800;

function make(tag, className = "", words = "") {
  const made = document.createElement(tag);
  if (className !== "") made.className = className;
  if (words !== "") made.textContent = words;
  return made;
}

function button(words, kind, onPress) {
  const made = make("button", `answer answer-${kind}`, words);
  made.type = "button";
  made.addEventListener("click", onPress);
  return made;
}

function dateWords(at) {
  const when = new Date(at);
  if (Number.isNaN(when.getTime())) return "";
  const today = new Date();
  if (when.toDateString() === today.toDateString()) return `today ${when.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
  return when.toLocaleDateString([], { month: "short", day: "numeric" });
}

/** The words on the card for each kind of visit: a title, the body, and a small line under the name. */
function wordsOf(visit) {
  switch (visit.kind) {
    case "ask":
      return { title: visit.ask.title ?? "Needs your yes", body: visit.ask.fullText, where: `${visit.project} · ${visit.waitedMs < 60_000 ? "just now" : `waiting ${waitedWords(visit.waitedMs)}`}` };
    case "approval":
      return { title: visit.approval.plain, body: visit.approval.words, where: `${visit.project} · mid-reply, waiting on you`, code: true };
    case "handoff":
      return { title: `Start this in ${visit.project}?`, body: visit.handoff.job ?? visit.handoff.text, where: "from the crew talk" };
    case "school":
      return { title: visit.title || "Back from school", body: visit.words, where: `studied ${dateWords(visit.at)}` };
    case "check": {
      const { check } = visit;
      const lines = [`With lessons: ${check.passed} of ${check.total}.`];
      if (check.without !== null) lines.push(`Without them: ${check.without} of ${check.total}.`);
      if (visit.change !== null && visit.change !== 0) lines.push(`${visit.change > 0 ? "Up" : "Down"} ${Math.abs(visit.change)} since the check before.`);
      for (const flip of visit.flips) lines.push(`${flip.to === "pass" ? "Now passes" : "Now fails"}: ${flip.title}${flip.lesson ? ` (lesson: ${flip.lesson.topic})` : ""}`);
      return { title: `Role check: ${check.passed}/${check.total}`, body: lines.join("\n"), where: `checked ${dateWords(`${check.date}T12:00:00`)}` };
    }
    case "rule": {
      const { note } = visit;
      const next = { followed: "The next draft followed it.", "sent back again": "The next draft got sent back again.", waiting: "The next draft is waiting on you.", "not sent": "No next draft yet.", unknown: "" }[note.next] ?? "";
      const body = [`You wrote: “${note.note}”`, `On: ${note.title} (${note.project})`, "", `${note.rule.earned ? "Rule" : "Rule, still being proven"}: ${note.rule.rule}`, next].filter((line, index, all) => line !== "" || all[index + 1] !== "").join("\n");
      return { title: "Your note became a rule", body, where: dateWords(`${note.date}T12:00:00`) };
    }
    case "money": {
      const { move } = visit;
      return { title: `${move.lane}: ${move.moved}`, body: move.ok === false ? "This move didn't go through." : "", where: `money crew · ${dateWords(move.at)}` };
    }
    case "fault": {
      const { fault } = visit;
      const times = fault.count === 1 ? "once" : `${fault.count} times`;
      return { title: fault.title, body: [fault.detail, `Seen ${times}, last ${dateWords(fault.lastAt)}.`].filter(Boolean).join("\n"), where: "something's off in the hub" };
    }
    default:
      return { title: "", body: "", where: "" };
  }
}

/**
 * `talk(where)` opens a conversation; `refresh(kind)` re-reads one part of
 * the hub after an answer; `shown(visit|null)` says who is up now; `won(words)`
 * floats a chip for what Keani just did.
 */
export function startTable(root, { talk, refresh, shown, markRead, won }) {
  let line = [];
  let current = null;
  let later = new Set();
  let busy = false;
  const fullWords = new Map();
  let drawnKey = null;
  // Answered here, so a read from before the answer can't sit the visitor back down.
  const answered = new Set();

  const head = make("div", "visit-head");
  const who = make("div", "visit-who");
  const name = make("p", "visit-name");
  const where = make("p", "visit-where");
  who.append(name, where);
  const next = make("div", "visit-next");
  head.append(who, next);
  const title = make("h2", "visit-title");
  const body = make("p", "visit-body");
  const redraft = make("p", "visit-redraft");
  const answers = make("div", "visit-answers");
  const ticket = make("div", "ticket");
  ticket.hidden = true;
  const ticketLabel = make("label", "ticket-label");
  ticketLabel.htmlFor = "ticket-note";
  const note = make("textarea", "ticket-note");
  note.id = "ticket-note";
  note.rows = 3;
  note.maxLength = 1000;
  const ticketRow = make("div", "ticket-row");
  note.addEventListener("input", () => {
    if (said.textContent === askWords.NOTE_NEEDED) said.textContent = "";
  });
  ticket.append(ticketLabel, note, ticketRow);
  const said = make("p", "visit-said");
  said.setAttribute("role", "status");
  const foot = make("div", "visit-foot");
  const card = make("article", "visit");
  card.append(head, title, body, redraft, answers, ticket, said, foot);
  const empty = make("div", "table-empty");
  root.replaceChildren(card, empty);

  const visible = () => line.filter((visit) => !later.has(visit.key));
  const ordered = () => [...visible(), ...line.filter((visit) => later.has(visit.key))];

  function show(nextLine, picture) {
    line = nextLine.filter((visit) => !answered.has(visit.key));
    later = new Set([...later].filter((key) => line.some((visit) => visit.key === key)));
    // Never swap the visit while Keani is writing on its ticket or an answer is on its way.
    const holding = busy || (current !== null && !ticket.hidden && note.value.trim() !== "");
    if (!holding) {
      const still = current === null ? undefined : line.find((visit) => visit.key === current.key && !later.has(visit.key));
      const first = ordered()[0] ?? null;
      // A live allow/deny cuts in: someone is stopped mid-reply until it's answered.
      current = first?.kind === "approval" && still?.kind !== "approval" ? first : still ?? first;
      if ((current?.key ?? null) !== drawnKey) draw();
      else if (current !== null) {
        drawWho(current);
        if (!busy) drawFoot(current);
      }
    }
    drawNext();
    drawEmpty(picture);
  }

  function drawEmpty(picture) {
    card.hidden = current === null;
    empty.hidden = current !== null;
    if (current !== null) return;
    empty.replaceChildren(make("p", "empty-big", picture?.offline ? "Can't reach the hub." : "That's everyone."));
  }

  function drawNext() {
    const rest = ordered().filter((visit) => visit.key !== current?.key);
    next.replaceChildren();
    if (rest.length === 0) return;
    for (const visit of rest.slice(0, NEXT_FACES_AT_MOST)) next.append(avatar(visit.agent, visit.name, { size: 26 }));
    if (rest.length > NEXT_FACES_AT_MOST) next.append(make("span", "next-more", `+${rest.length - NEXT_FACES_AT_MOST}`));
    next.setAttribute("aria-label", `${rest.length} more after this`);
  }

  function draw() {
    drawnKey = current?.key ?? null;
    shown(current);
    said.textContent = "";
    ticket.hidden = true;
    note.value = "";
    answers.replaceChildren();
    foot.replaceChildren();
    delete foot.dataset.key;
    if (current === null) return;
    const visit = current;
    const words = wordsOf(visit);
    card.dataset.kind = visit.kind;
    card.dataset.urgent = visit.urgent ? "yes" : "no";
    drawWho(visit);
    title.textContent = words.title;
    body.textContent = fullWords.get(visit.key) ?? words.body;
    body.classList.toggle("visit-code", words.code === true);
    body.hidden = body.textContent === "";
    redraft.textContent = visit.kind === "ask" ? askWords.redraftWords(visit.ask.redraft) : "";
    redraft.hidden = redraft.textContent === "";

    if (visit.kind === "ask") {
      for (const choice of visit.ask.choices) answers.append(button(choice.label, choice.role ?? "go", () => pick(visit, choice)));
    } else if (visit.kind === "approval") {
      if (visit.approval.why) redraft.textContent = visit.approval.why;
      redraft.hidden = redraft.textContent === "";
      answers.append(button("Allow", "go", () => stamp(visit, "Allowed", () => answerApproval(visit, "allow"))), button("Deny", "no", () => stamp(visit, "Denied", () => answerApproval(visit, "deny"))));
      if (visit.approval.truncated === true && !fullWords.has(visit.key)) openWhole(visit);
    } else if (visit.kind === "handoff") {
      answers.append(button("Yes, start it", "go", () => stamp(visit, "Yes", () => answerHandoff(visit, "yes"))), button("No", "no", () => stamp(visit, "No", () => answerHandoff(visit, "no"))));
    } else if (visit.kind === "fault") {
      answers.append(button("Fix this", "go", () => fixFault(visit)), button("Not now", "quiet", () => done(visit)));
    } else {
      answers.append(button("Got it", "go", () => done(visit)));
    }

    drawFoot(visit);
  }

  /** Later only once someone else is in line, which can change while the visit sits. */
  function drawFoot(visit) {
    const canWait = needsAnswer(visit) && line.length > 1;
    if (foot.dataset.canWait === String(canWait) && foot.dataset.key === visit.key) return;
    foot.dataset.canWait = String(canWait);
    foot.dataset.key = visit.key;
    foot.replaceChildren();
    if (canWait) foot.append(linkButton("Later", () => putOff(visit)));
    const project = visit.project ?? null;
    if (project !== null && visit.kind !== "handoff") foot.append(linkButton(`Talk to ${project}`, () => talk({ project })));
  }

  /** Who sat down: names come with the crew list, which may land after the visit. */
  function drawWho(visit) {
    const role = visit.agent === THE_HUB ? visit.role : visit.role.toLowerCase();
    if (name.dataset.said !== `${visit.key}|${visit.name}|${role}`) {
      name.dataset.said = `${visit.key}|${visit.name}|${role}`;
      name.replaceChildren(avatar(visit.agent, visit.name, { size: 44 }), make("b", "", visit.name), make("span", "visit-role", role));
    }
    where.textContent = wordsOf(visit).where;
  }

  function linkButton(words, onPress) {
    const made = make("button", "link", words);
    made.type = "button";
    made.addEventListener("click", onPress);
    return made;
  }

  /** The allow card must show all it allows: the hub hands the whole words over once it is opened. */
  async function openWhole(visit) {
    const answer = await api(houseApi(visit.project, `approvals/${encodeURIComponent(visit.approval.id)}`)).catch(() => null);
    if (typeof answer?.fullWords !== "string") return;
    fullWords.set(visit.key, answer.fullWords);
    if (current?.key === visit.key) body.textContent = answer.fullWords;
  }

  function pick(visit, choice) {
    if (!choice.needsNote) {
      stamp(visit, choice.label, () => answerAsk(visit, choice, ""));
      return;
    }
    ticket.hidden = false;
    const who = current?.key === visit.key ? current.name : visit.name;
    ticketLabel.textContent = `A note for ${who}. They learn from it.`;
    note.placeholder = choice.role === "edit" ? "What should change?" : "Why not?";
    ticketRow.replaceChildren(
      button(`${choice.label} with this note`, choice.role ?? "no", () => {
        const words = note.value.trim();
        if (words === "") {
          said.textContent = askWords.NOTE_NEEDED;
          note.focus();
          return;
        }
        stamp(visit, choice.label, () => answerAsk(visit, choice, words), `Note sent · ${visit.name} learns from it`);
      }),
      linkButton("Cancel", () => {
        ticket.hidden = true;
        note.value = "";
        said.textContent = "";
      }),
    );
    note.focus();
  }

  /** Stamps the card, waits a beat for Undo, then sends. */
  function stamp(visit, words, send, win = `${visit.name} got your answer`) {
    if (busy) return;
    busy = true;
    card.dataset.stamped = "yes";
    const mark = make("span", "stamp-mark", "✓");
    mark.setAttribute("aria-hidden", "true");
    card.append(mark);
    for (const each of card.querySelectorAll(".answer")) each.disabled = true;
    said.textContent = `${words}. Sending in a moment.`;
    const undo = linkButton("Undo", () => {
      clearTimeout(timer);
      mark.remove();
      undo.remove();
      delete card.dataset.stamped;
      busy = false;
      for (const each of card.querySelectorAll(".answer")) each.disabled = false;
      said.textContent = "Not sent.";
    });
    undo.classList.add("undo");
    said.after(undo);
    const timer = setTimeout(async () => {
      undo.remove();
      said.textContent = "Sending…";
      const outcome = await send().catch(() => ({ ok: false, words: "Can't reach the hub. Nothing was sent." }));
      mark.remove();
      delete card.dataset.stamped;
      said.textContent = outcome.words;
      if (!outcome.ok) {
        busy = false;
        for (const each of card.querySelectorAll(".answer")) each.disabled = false;
        return;
      }
      answered.add(visit.key);
      won(win);
      setTimeout(() => {
        busy = false;
        line = line.filter((each) => each.key !== visit.key);
        if (current?.key === visit.key) current = null;
        show(line, null);
      }, ANSWERED_SHOWN_MS);
    }, UNDO_MS);
  }

  async function answerAsk(visit, choice, words) {
    const answer = await api("asks/answer", { project: visit.project, askId: visit.ask.askId, choice: choice.id, ...(words !== "" && { note: words }) });
    const outcome = typeof answer?.outcome === "string" ? answer : "unreachable";
    if (outcome === "unreachable") return { ok: false, words: answer?.reason ?? "Can't reach the hub. Nothing was sent." };
    const after = askWords.wordsAfterAnswer(outcome, visit.project);
    const onRecord = askWords.answerIsOnRecord(outcome);
    if (onRecord) refresh("asks");
    return { ok: onRecord, words: after.words };
  }

  async function answerApproval(visit, choice) {
    const answer = await api(houseApi(visit.project, "answer"), { id: visit.approval.id, choice });
    refresh("houses");
    return answer?.answered === true ? { ok: true, words: choice === "allow" ? `Allowed. ${visit.name} carries on.` : `Denied. ${visit.name} won't do it.` } : { ok: false, words: answer?.reason ?? "That didn't go through." };
  }

  async function answerHandoff(visit, choice) {
    const answer = await api("hall/handoff", { id: visit.handoff.id, choice });
    refresh("hall");
    if (answer?.answered !== true) return { ok: false, words: answer?.reason ?? "That didn't go through." };
    return { ok: true, words: choice === "yes" ? (answer.sent ? `Sent to ${visit.project}'s crew.` : `Saved, but ${visit.project}'s crew couldn't start yet.`) : "Dropped." };
  }

  async function fixFault(visit) {
    if (busy) return;
    busy = true;
    said.textContent = "Sending it to the hub's own crew…";
    const answer = await api("workshop/fix", { id: visit.fault.id }).catch(() => null);
    busy = false;
    if (answer?.sent !== true) {
      said.textContent = answer?.reason ?? "Can't reach the hub. Nothing was sent.";
      return;
    }
    markRead(visit.key);
    talk({ project: answer.house });
    done(visit);
  }

  function done(visit) {
    markRead(visit.key);
    line = line.filter((each) => each.key !== visit.key);
    if (current?.key === visit.key) current = null;
    show(line, null);
  }

  function putOff(visit) {
    later.add(visit.key);
    current = null;
    show(line, null);
  }

  /** Brings one visit up front, from a tapped chip or the glow. */
  function focus(key) {
    if (busy) return;
    const found = line.find((visit) => visit.key === key);
    if (found === undefined) return;
    later.delete(key);
    current = found;
    draw();
    drawNext();
    drawEmpty(null);
  }

  return { show, focus, current: () => current };
}
