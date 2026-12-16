// Who's online, away or idle, built only from what the hub reports. Online
// means on a job right now; away carries a real away message (their current
// lesson, money or last job); anyone with an ask for Keani is waiting on them.

import { asks as askWords } from "/village/index.js";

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
    from: ask.from,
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

/**
 * Every crew member's place on the list. `answers` holds the callers Keani
 * already answered here, so they stop counting as waiting the moment they're sent.
 */
export function presenceOf(state, crew, answers) {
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
    let presence = "idle";
    let line = "Idle";
    if (jobs.length > 0) {
      presence = "online";
      line = `${onWordsOf(jobs[0], state.cards.get(jobs[0].project))} · ${jobs[0].project}`;
    } else if (agent === "benjamin" && lanes.length > 0) {
      presence = "away";
      const profit = lanes.reduce((sum, lane) => sum + (lane.profit ?? 0), 0);
      line = `${lanes.length} money ${lanes.length === 1 ? "lane" : "lanes"} · ${dollarsOf(profit)} profit`;
    } else if (agent === "carmina" && broken.length > 0) {
      presence = "away";
      line = `Found ${broken.length} broken ${broken.length === 1 ? "thing" : "things"}`;
    } else if (member?.newestLesson) {
      presence = "away";
      line = `Studying “${member.newestLesson}”`;
    } else if (member?.latestMade?.title) {
      presence = "away";
      line = `Made “${member.latestMade.title}”`;
    } else if (lastJob !== null) {
      presence = "away";
      line = `Last on ${lastJob.project}`;
    }
    if (waiting.length > 0) {
      presence = "needs";
      line = waiting.length === 1 ? waiting[0].title : `${waiting.length} things for you`;
    }
    people.set(agent, { agent, presence, line, waiting, jobs, member });
  }
  return { people, callers };
}

