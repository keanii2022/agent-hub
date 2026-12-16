// Who steps up in the huddle, in what order, built only from what the hub
// reports. Each turn has a key (who/what it's about) and a sig (what it says
// now), so a later huddle brings back only what changed since it was seen.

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

const sigOf = (value) => JSON.stringify(value);

/**
 * Every turn the hub's data supports right now, in huddle order. Turns with
 * nothing real to show aren't made: an empty money board doesn't step up.
 */
export function turnsOf(state) {
  const turns = [];
  const callers = callersOf(state.asks, state.reads);
  const moving = state.houses.filter(isOnTheJob);
  const projects = state.houses.map((house) => ({ project: house.project, on: onWordsOf(house, state.cards.get(house.project)), steps: house.steps }));
  turns.push({ key: "open", kind: "open", speaker: "big-bro", sig: sigOf(projects) });
  for (const caller of callers) turns.push({ key: caller.key, kind: "ask", speaker: caller.from, caller, sig: caller.key });
  for (const house of moving) {
    const read = state.reads.get(house.project);
    const words = lastWordsOf(read);
    turns.push({ key: `work:${house.project}`, kind: "work", speaker: house.answering?.agent ?? house.lastAgent?.agent ?? null, project: house.project, sig: sigOf([house.working, house.doing, words?.text ?? null]) });
  }
  const money = state.money;
  if (money?.set === true && money.lanes.length > 0) turns.push({ key: "money", kind: "money", speaker: "benjamin", sig: sigOf([money.lanes, money.moves]) });
  const broken = (state.workshop?.items ?? []).filter((item) => item.paused !== true);
  if (broken.length > 0) turns.push({ key: "broken", kind: "broken", speaker: "carmina", sig: sigOf(broken.map((item) => [item.id, item.lastAt])) });
  for (const member of state.whiteboard?.crew ?? []) {
    const studied = member.learnedThisWeek > 0 || member.madeThisWeek > 0 || member.payoffs.length > 0;
    if (studied) turns.push({ key: `learned:${member.agent}`, kind: "learned", speaker: member.agent, member, sig: sigOf([member.newestLesson, member.payoffs.map((payoff) => payoff.at), member.madeThisWeek]) });
  }
  const proofs = (state.learning?.crew ?? []).filter((member) => member.proof !== undefined && (member.proof.latest !== null || member.proof.notes.length > 0));
  if (proofs.length > 0) turns.push({ key: "proof", kind: "proof", speaker: "neo", sig: sigOf(proofs.map((member) => [member.agent, member.proof.latest?.date ?? null, member.proof.notes.length])) });
  turns.push({ key: "close", kind: "close", speaker: null, sig: "close" });
  return turns;
}

/** The turns not seen as they are now. Asks always count: they're waiting. */
export function newTurnsOf(turns, seen) {
  return turns.filter((turn) => turn.kind !== "open" && turn.kind !== "close" && (turn.kind === "ask" || seen[turn.key] !== turn.sig));
}
