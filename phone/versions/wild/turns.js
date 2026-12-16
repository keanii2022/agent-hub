// One card per turn. A member holds up a card of hub facts; their speech
// bubble only ever holds words they really wrote.

import { tldrOf } from "/phone/chat-look.js";
import { agoOf, button, make } from "./api.js";
import { answerPanelOf } from "./answer.js";
import { lastWordsOf, onWordsOf } from "./deck.js";
import { faceOf, nameOf, ROLES } from "./faces.js";

const TAGS = {
  open: "The rundown",
  ask: "Needs you",
  work: "On the job",
  money: "The money",
  broken: "Broke in the hub",
  learned: "Studied",
  proof: "Proof they learn",
  close: "That's everyone",
};

export function cardTopOf(agent, tag) {
  const top = make("header", "card-top");
  const who = make("div", "who");
  who.append(make("b", "", agent === null ? "The crew" : nameOf(agent)), make("span", "", agent === null ? "all ten of them" : (ROLES[agent] ?? "crew")));
  let face;
  if (agent !== null) face = faceOf(agent, 44);
  else {
    face = make("span", "huddle-faces");
    face.setAttribute("aria-hidden", "true");
    face.append(faceOf("sora", 26), faceOf("big-bro", 26), faceOf("hexx", 26));
  }
  top.append(face, who, make("span", "tag", tag));
  return top;
}

function stepsBarOf(steps) {
  const bar = make("span", "bar");
  if (steps === null || steps === undefined || steps.total === 0) {
    bar.dataset.empty = "yes";
    return bar;
  }
  bar.style.setProperty("--done", String(steps.done / steps.total));
  bar.setAttribute("role", "img");
  bar.setAttribute("aria-label", `${steps.done} of ${steps.total} steps done`);
  bar.title = `${steps.done} of ${steps.total} steps`;
  return bar;
}

/** A real reply as a speech bubble: the short form, the whole thing a tap away. */
export function bubbleOf(agent, turn) {
  const { short, full, hasMore } = tldrOf(turn);
  const bubble = make("div", "bubble");
  const head = make("p", "bubble-who");
  head.append(faceOf(agent, 20), nameOf(agent));
  bubble.append(head);
  if (!hasMore) bubble.append(make("p", "bubble-text", full));
  else {
    const fold = make("details");
    const summary = make("summary", "bubble-text", short);
    fold.append(summary, make("p", "bubble-full", full));
    bubble.append(fold);
  }
  return bubble;
}

function fact(label, value) {
  const row = make("div", "fact");
  row.append(make("dt", "", label), make("dd", "", value));
  return row;
}

function rundownOf(ctx) {
  const { state } = ctx;
  const body = make("div", "rundown");
  const needYou = ctx.callerCount;
  const moving = state.houses.filter((house) => house.answering !== null || house.working || house.doing).length;
  const used = state.whiteboard?.payoffsThisWeek ?? 0;
  const facts = make("p", "headline");
  facts.textContent = [needYou === 0 ? "Nothing needs you" : `${needYou} ${needYou === 1 ? "thing needs" : "things need"} you`, `${moving} on the job`, `${used} ${used === 1 ? "lesson" : "lessons"} used on real work this week`].join(" · ");
  body.append(facts);
  if (state.crewOut) body.append(make("p", "aside", state.crewOut));
  const list = make("ul", "projects");
  for (const house of state.houses) {
    const card = state.cards.get(house.project);
    const item = make("li", "project");
    item.dataset.light = house.light;
    const fold = make("details");
    const summary = make("summary");
    const words = make("span", "project-words");
    words.append(make("b", "", house.project), make("span", "", onWordsOf(house, card)));
    summary.append(make("span", "dot"), words, stepsBarOf(house.steps));
    const more = make("dl", "facts");
    if (card === undefined) more.append(fact("Card", "Still reading it…"));
    else {
      more.append(fact("Last built", card.lastBuilt === null ? "Not in git yet" : `${card.lastBuilt.words} (${agoOf(card.lastBuilt.at)})`));
      more.append(fact("Up next", card.left === null || card.left.length === 0 ? "Nothing listed" : card.left.map((step) => `${step.number}. ${step.name}`).join(" · ")));
      if (card.steps !== null) more.append(fact("Steps", `${card.steps.done} of ${card.steps.total} done`));
      if (card.days !== null) more.append(fact("Building", `${card.days.building} days, ${card.days.active} with work`));
      if (card.doneMeans !== null) more.append(fact("Done means", card.doneMeans));
    }
    fold.append(summary, more);
    item.append(fold);
    list.append(item);
  }
  if (state.houses.length === 0) body.append(make("p", "aside", "No projects on the hub yet."));
  body.append(list);
  return body;
}

function askOf(turn, ctx) {
  const body = make("div", "ask");
  const caller = turn.caller;
  body.append(make("p", "aside", `${caller.project}${caller.waitedMs === null ? "" : ` · waiting ${agoOf(Date.now() - caller.waitedMs).replace(" ago", "")}`}`));
  const done = ctx.answers.get(turn.key);
  if (done !== undefined) {
    body.append(make("h2", "ask-title", caller.title), make("p", "said", done));
    return body;
  }
  if (turn.gone) {
    body.append(make("h2", "ask-title", caller.title), make("p", "said", "Already sorted. Nothing waits here now."));
    return body;
  }
  body.append(answerPanelOf(caller, { answered: (words, choice) => ctx.answered(turn.key, words, choice) }));
  return body;
}

function talkBoxOf(ctx, target, placeholder) {
  const form = make("form", "talk");
  const field = make("input");
  field.type = "text";
  field.placeholder = placeholder;
  field.setAttribute("aria-label", placeholder);
  field.autocomplete = "off";
  field.enterKeyHint = "send";
  field.dataset.keep = `talk:${target.kind}:${target.project ?? ""}`;
  const send = make("button", "send", "Send");
  send.type = "submit";
  const said = make("p", "said");
  said.setAttribute("aria-live", "polite");
  form.append(field, send, said);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const text = field.value.trim();
    if (text === "") return;
    send.disabled = true;
    const outcome = await ctx.talkTo(target, text);
    send.disabled = false;
    if (outcome.ok) field.value = "";
    said.textContent = outcome.words;
  });
  return form;
}

function workOf(turn, ctx) {
  const body = make("div", "work");
  const house = ctx.state.houses.find((each) => each.project === turn.project);
  const read = ctx.state.reads.get(turn.project);
  body.append(make("h2", "big", turn.project));
  body.append(make("p", "on", house === undefined ? "Off the job now." : onWordsOf(house, ctx.state.cards.get(turn.project))));
  const words = lastWordsOf(read);
  if (words !== null) body.append(make("p", "label", "Their last words"), bubbleOf(words.agent, words));
  body.append(talkBoxOf(ctx, { kind: "house", project: turn.project }, `Say something to ${turn.project}'s crew`));
  return body;
}

function money(value) {
  return value === null ? "–" : `€${Number(value).toLocaleString("en", { maximumFractionDigits: 2 })}`;
}

function moneyOf(ctx) {
  const board = ctx.state.money;
  const body = make("div", "money");
  const lanes = make("ul", "lanes");
  for (const lane of board.lanes) {
    const item = make("li", "lane");
    item.dataset.status = lane.status;
    const top = make("p", "lane-top");
    top.append(make("b", "", lane.name), make("span", "chip", lane.status));
    const numbers = make("p", "lane-numbers");
    numbers.append(make("span", "profit", lane.profit === null ? "No numbers yet" : `${money(lane.profit)} profit`), make("span", "", lane.sales === null ? "" : `${money(lane.sales)} in · ${money(lane.costs)} out`));
    item.append(top, numbers);
    if (lane.next !== null) item.append(make("p", "lane-next", `Next: ${nameOf(lane.next.who)} will ${lane.next.what}`));
    if (lane.yours > 0) item.append(make("p", "lane-yours", `${lane.yours} on your list`));
    lanes.append(item);
  }
  body.append(lanes);
  if (board.moves.length > 0) {
    body.append(make("p", "label", "Latest moves"));
    const moves = make("ul", "moves");
    for (const move of board.moves.slice(0, 3)) moves.append(make("li", move.ok === false ? "move failed" : "move", `${nameOf(move.who)} · ${move.lane}: ${move.moved} (${agoOf(move.at)})`));
    body.append(moves);
  }
  return body;
}

function brokenOf(ctx) {
  const body = make("div", "broken");
  const list = make("ul", "items");
  for (const item of ctx.state.workshop.items.filter((each) => each.paused !== true)) {
    const row = make("li", "item");
    const words = make("div", "item-words");
    words.append(make("b", "", item.title), make("span", "", item.detail), make("span", "when", agoOf(item.lastAt)));
    const said = make("p", "said");
    const fix = button("fix", "Fix this", async () => {
      fix.disabled = true;
      const outcome = await ctx.fixThis({ id: item.id });
      said.textContent = outcome.words;
      fix.disabled = outcome.ok;
    }, `Fix this: ${item.title}`);
    row.append(words, fix, said);
    list.append(row);
  }
  body.append(list);
  return body;
}

function goalsOf(goals) {
  const list = make("ul", "goals");
  for (const goal of goals) {
    const item = make("li", "goal");
    item.append(make("span", "", goal.goal), stepsBarOf({ done: goal.done, total: goal.steps }), make("span", "chip", goal.kind));
    list.append(item);
  }
  return list;
}

export function payoffsOf(payoffs) {
  const list = make("ul", "payoffs");
  for (const payoff of payoffs) {
    const item = make("li", "payoff");
    item.append(make("b", "", payoff.title ?? payoff.lesson), make("span", "", `${payoff.project === null ? "Used on real work" : `Used on ${payoff.project}`}: ${payoff.result}`), make("span", "when", agoOf(payoff.at)));
    list.append(item);
  }
  return list;
}

export function creationsOf(items) {
  const shelf = make("div", "made");
  for (const item of items) {
    const link = make("a", "made-item");
    link.href = item.url;
    link.target = "_blank";
    link.rel = "noopener";
    if (item.kind === "md") link.append(make("span", "made-doc", "Aa"));
    else {
      const picture = make("img");
      picture.src = item.url;
      picture.alt = item.title;
      picture.loading = "lazy";
      link.append(picture);
    }
    link.append(make("span", "", item.title));
    shelf.append(link);
  }
  return shelf;
}

/** One member's week at school: the lesson, where it paid off, what they made, their goals. */
export function studiedOf(member, ctx) {
  const body = make("div", "studied");
  if (member.lessonTitle ?? member.newestLesson) body.append(make("h2", "big", member.lessonTitle ?? member.newestLesson));
  const counts = [`${member.learnedThisWeek} learned`, `${member.usedThisWeek} used on real work`, `${member.madeThisWeek} made`].join(" · ");
  body.append(make("p", "aside", `This week: ${counts}`));
  if (member.payoffs.length > 0) body.append(make("p", "label", "Where it paid off"), payoffsOf(member.payoffs));
  if (member.newRule) body.append(make("p", "rule", `New rule: ${member.newRule}`));
  const made = (ctx.state.whiteboard?.gallery ?? []).filter((item) => item.agent === member.agent).slice(0, 3);
  if (made.length > 0) body.append(make("p", "label", "Made"), creationsOf(made));
  if (member.goals.length > 0) body.append(make("p", "label", "Goals"), goalsOf(member.goals));
  if (member.askAbout !== null) {
    const said = make("p", "said");
    const ask = button("quiet", `Ask ${nameOf(member.agent)} about it`, async () => {
      ask.disabled = true;
      const outcome = await ctx.talkTo({ kind: "hall" }, member.askAbout.text);
      said.textContent = outcome.ok ? `Asked. ${nameOf(member.agent)} answers at the table; you'll see it at the end.` : outcome.words;
    });
    body.append(ask, said);
  }
  return body;
}

function scoreOf(latest) {
  return latest.without === null ? `${latest.passed}/${latest.total}` : `${latest.passed}/${latest.total} with lessons, ${latest.without}/${latest.total} without`;
}

const NEXT_WORDS = {
  followed: "Next draft followed it",
  "sent back again": "Next draft was sent back too",
  waiting: "Next draft still coming",
  "not sent": "It never reached them",
};

/** Your notes and what became of them: the rule written, and whether the next draft kept it. */
export function notesOf(notes) {
  const list = make("ul", "notes");
  for (const note of notes) {
    const item = make("li", "note-row");
    item.dataset.next = note.next;
    item.append(make("p", "quote", `“${note.note}”`));
    item.append(make("p", "", note.rule === null ? "No rule written from it yet." : `Rule: ${note.rule.rule}${note.rule.earned ? "" : " (still proving it)"}`));
    item.append(make("p", "next", `${NEXT_WORDS[note.next] ?? "No record of the redo"} · ${note.title}`));
    list.append(item);
  }
  return list;
}

export function checksOf(members) {
  const list = make("ul", "checks");
  for (const member of members) {
    const proof = member.proof;
    if (proof.latest === null) continue;
    const item = make("li", "check");
    const bars = make("span", "runs");
    bars.setAttribute("aria-hidden", "true");
    for (const run of proof.runs) {
      const bar = make("span", "run");
      bar.style.setProperty("--filled", String(run.total === 0 ? 0 : run.passed / run.total));
      bars.append(bar);
    }
    const won = proof.flips.filter((flip) => flip.to === "pass");
    item.append(faceOf(member.agent, 22), make("b", "", nameOf(member.agent)), make("span", "score", scoreOf(proof.latest)), bars);
    if (won.length > 0) item.append(make("p", "flip", `Lessons flipped to pass: ${won.map((flip) => flip.title).join(", ")}`));
    list.append(item);
  }
  return list;
}

function proofOf(ctx) {
  const body = make("div", "proof");
  const crew = (ctx.state.learning?.crew ?? []).filter((member) => member.proof !== undefined);
  const checked = crew.filter((member) => member.proof.latest !== null);
  body.append(make("p", "label", "Role checks: same tasks, with and without what they studied, graded by script"));
  body.append(checked.length === 0 ? make("p", "aside", "No role checks yet.") : checksOf(checked));
  const notes = crew.flatMap((member) => member.proof.notes.map((note) => ({ ...note, agent: member.agent }))).sort((one, other) => other.date.localeCompare(one.date));
  body.append(make("p", "label", "Your notes"));
  body.append(notes.length === 0 ? make("p", "aside", "No drafts sent back yet.") : notesOf(notes.slice(0, 4)));
  return body;
}

/** The end: say one thing to the crew, then watch the answer land. */
export function closeOf(ctx, { done }) {
  const body = make("div", "close");
  body.append(make("h2", "big", done ? "The huddle's done." : "That's everyone."));
  const moving = ctx.state.houses.filter((house) => house.answering !== null || house.working || house.doing).length;
  body.append(make("p", "aside", done ? `${moving} on the job · ${ctx.callerCount === 0 ? "nothing needs you" : `${ctx.callerCount} waiting on you`}` : "Anything for the crew?"));
  const targets = make("div", "targets");
  targets.setAttribute("role", "radiogroup");
  targets.setAttribute("aria-label", "Who hears it");
  const options = [{ kind: "hall", label: "Whole crew" }, ...ctx.state.houses.map((house) => ({ kind: "house", project: house.project, label: house.project }))];
  for (const option of options) {
    const chip = button("chip-button", option.label, () => ctx.setFollow(option));
    chip.setAttribute("role", "radio");
    chip.setAttribute("aria-checked", String(option.kind === ctx.follow.kind && (option.project ?? null) === (ctx.follow.project ?? null)));
    targets.append(chip);
  }
  body.append(targets, talkBoxOf(ctx, ctx.follow, ctx.follow.kind === "hall" ? "Say it to the whole crew" : `Say it to ${ctx.follow.project}'s crew`));
  const talk = ctx.conversation;
  if (talk.you !== null) {
    const thread = make("div", "thread");
    thread.append(make("p", "you", talk.you));
    for (const reply of talk.replies) thread.append(bubbleOf(reply.agent, reply));
    if (talk.answering) thread.append(make("p", "aside typing", "The crew is answering…"));
    body.append(thread);
  }
  return body;
}

export function cardOf(turn, ctx) {
  const card = make("article", "card");
  card.dataset.kind = turn.kind;
  card.append(cardTopOf(turn.kind === "close" ? null : turn.speaker, turn.kind === "ask" && turn.caller.kind === "permission" ? "Wants a yes" : TAGS[turn.kind]));
  const bodies = {
    open: () => rundownOf(ctx),
    ask: () => askOf(turn, ctx),
    work: () => workOf(turn, ctx),
    money: () => moneyOf(ctx),
    broken: () => brokenOf(ctx),
    learned: () => studiedOf(turn.member, ctx),
    proof: () => proofOf(ctx),
    close: () => closeOf(ctx, { done: false }),
  };
  card.append(bodies[turn.kind]());
  return card;
}
