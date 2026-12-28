// Who's online, away or idle, built only from what the hub reports. Online
// means on a job now or active in the last two hours; away carries a real
// away message (their lesson, money or last job); anyone with an ask for
// Keani is waiting on them.

import { asks as askWords } from "/village/index.js";
import { idOf, nameOf } from "./people.js";

const ONLINE_MS = 2 * 60 * 60 * 1000;

const PERMISSION_CHOICES = [
  { id: "allow", words: "Allow", label: "Let them do it", role: "go", needsNote: false },
  { id: "deny", words: "Deny", label: "Not this time", role: "no", needsNote: false },
];

/** Everything waiting on Keani: the urgent first, then the longest waiting. */
export function callersOf(asks, reads) {
  const fromAsks = asks.map((ask) => ({
    key: `ask:${ask.project}:${ask.askId}`,
    kind: "ask",
    project: ask.project,
    id: ask.askId,
    from: idOf(ask.from),
    title: ask.title ?? "Needs your answer",
    text: ask.fullText,
    waitedMs: ask.waitedMs,
    urgent: ask.isUrgent === true,
    choices: ask.choices,
    redraft: askWords.redraftWords(ask.redraft),
  }));
  const fromPermissions = [...reads].flatMap(([project, read]) =>
    (read.approvals ?? []).map((approval) => ({
      key: `yes:${project}:${approval.id}`,
      kind: "permission",
      project,
      id: approval.id,
      from: read.answering?.agent ?? read.lastAgent?.agent ?? null,
      title: approval.plain ?? approval.words,
      text: approval.words,
      truncated: approval.truncated === true,
      why: approval.why ?? "",
      risk: approval.risk ?? null,
      waitedMs: null,
      urgent: approval.risk === "risky",
      choices: PERMISSION_CHOICES,
      redraft: "",
    })),
  );
  return [...fromAsks, ...fromPermissions].sort((one, other) => Number(other.urgent) - Number(one.urgent) || (other.waitedMs ?? 0) - (one.waitedMs ?? 0));
}

/** The crew's last real words in a house's thread, or null. */
export function lastWordsOf(read) {
  const turns = read?.turns ?? [];
  for (let at = turns.length - 1; at >= 0; at -= 1) {
    const turn = turns[at];
    if (turn.who === "agent" && typeof turn.text === "string" && turn.text.trim() !== "") return { agent: turn.agent, text: turn.text, short: turn.short };
  }
  return null;
}

export const isOnTheJob = (house) => house.answering !== null || (house.working ?? null) !== null || (house.doing ?? null) !== null;

/** What a project's crew is on, in a few words, from the hub's own fields. */
export function onWordsOf(house, card) {
  if (house.working) return house.working;
  if (house.doing) return house.doing;
  if (house.answering) return "Talking";
  if (house.light === "dark") return "No news from this one";
  return card?.where ?? "Resting";
}

/** "$90" from a number of dollars. */
export const dollarsOf = (amount) => `${amount < 0 ? "-" : ""}$${Math.abs(Math.round(amount)).toLocaleString("en")}`;

const lowerFirst = (words) => words.charAt(0).toLowerCase() + words.slice(1);
const timeOf = (when) => (typeof when === "string" ? Date.parse(when) : NaN);

/** "Jig wants to read your plan" on Jig's own row reads "Wants to read your plan". */
function withoutOwnName(agent, words) {
  const name = `${nameOf(agent)} `;
  if (!words.startsWith(name)) return words;
  const rest = words.slice(name.length);
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

/**
 * The crew chat's turns worth showing. A reply that only says Keani's words
 * back ("You said: …") is an echo, not an answer, so it's left out.
 */
export function hallTurnsOf(hall) {
  let lastYou = null;
  const shown = [];
  for (const turn of hall?.turns ?? []) {
    if (typeof turn.text !== "string" || turn.text.trim() === "") continue;
    if (turn.who === "you") lastYou = turn.text.trim();
    else if (lastYou !== null && (turn.text.trim() === lastYou || turn.text.trim() === `You said: ${lastYou}`)) continue;
    shown.push(turn);
  }
  return shown;
}

/** Everything a member did that the hub has a time for, newest first, in a few words. */
function doingsOf(agent, state, member) {
  const doings = [];
  for (const turn of hallTurnsOf(state.hall)) if (turn.who === "agent" && turn.agent === agent) doings.push({ at: timeOf(turn.at), words: "In crew chat" });
  const lastPrivate = (state.privateChats?.[agent]?.turns ?? []).findLast((turn) => turn.who === "agent");
  if (lastPrivate !== undefined) doings.push({ at: timeOf(lastPrivate.at), words: "Talked with you" });
  for (const payoff of member?.payoffs ?? []) doings.push({ at: timeOf(payoff.at), words: payoff.project ? `Worked on ${payoff.project}` : "Worked on a job" });
  for (const piece of state.whiteboard?.gallery ?? []) if (piece.agent === agent) doings.push({ at: timeOf(piece.at), words: `Made ${piece.title}` });
  if (member?.lastActive) doings.push({ at: timeOf(member.lastActive), words: member.newestLesson ? `Studying ${member.newestLesson}` : "At school" });
  return doings.filter((doing) => Number.isFinite(doing.at)).sort((one, other) => other.at - one.at);
}

/** The AIM-style away line, from the newest real thing they're on. */
function awayLineOf(agent, { member, lanes, broken, lastJob }) {
  if (agent === "benjamin" && lanes.length > 0) {
    const profit = lanes.reduce((sum, lane) => sum + (lane.profit ?? 0), 0);
    return `brb, counting ${dollarsOf(profit)} across ${lanes.length} ${lanes.length === 1 ? "lane" : "lanes"}`;
  }
  if (agent === "carmina" && broken.length > 0) return `brb, chasing ${broken.length} broken ${broken.length === 1 ? "thing" : "things"}`;
  if (member?.newestLesson) return `brb, studying ${lowerFirst(member.newestLesson)}`;
  if (member?.latestMade?.title) return `brb, making ${lowerFirst(member.latestMade.title)}`;
  if (lastJob !== null) return `brb, last on ${lastJob.project}`;
  return null;
}

/**
 * Every crew member's place on the list. `answers` holds the callers Keani
 * already answered here, so they stop counting as waiting the moment they're sent.
 */
export function presenceOf(state, crew, answers, now = Date.now()) {
  const callers = callersOf(state.asks, state.reads);
  const board = new Map((state.whiteboard?.crew ?? []).map((member) => [member.agent, member]));
  const broken = (state.workshop?.items ?? []).filter((item) => item.paused !== true);
  const lanes = state.money?.set === true ? (state.money.lanes ?? []) : [];
  const people = new Map();
  for (const agent of crew) {
    const waiting = callers.filter((caller) => caller.from === agent && !answers.has(caller.key));
    const jobs = state.houses.filter((house) => isOnTheJob(house) && (house.answering?.agent ?? house.lastAgent?.agent) === agent);
    const lastJob = state.houses.find((house) => house.lastAgent?.agent === agent) ?? null;
    const member = board.get(agent);
    const latest = doingsOf(agent, state, member)[0] ?? null;
    const away = awayLineOf(agent, { member, lanes, broken, lastJob });
    let presence = "idle";
    let line = "Idle";
    if (jobs.length > 0) {
      presence = "online";
      line = `${onWordsOf(jobs[0], state.cards.get(jobs[0].project))} · ${jobs[0].project}`;
    } else if (latest !== null && now - latest.at < ONLINE_MS) {
      presence = "online";
      line = latest.words;
    } else if (away !== null) {
      presence = "away";
      line = away;
    }
    if (waiting.length > 0) {
      presence = "needs";
      line = waiting.length === 1 ? withoutOwnName(agent, waiting[0].title) : `${waiting.length} things for you`;
    }
    people.set(agent, { agent, presence, line, waiting, jobs, member, activeAt: latest?.at ?? null });
  }
  return { people, callers };
}

