// The line: everything the hub has for Keani, one at a time. Things that
// need an answer come first (allow/deny, asks, hand-offs), then what the crew
// has to show (school, role checks, notes that became rules, money moves, hub
// faults), newest first. Each is built only from a real read; a report Keani
// has read is remembered on this phone.

import { agentKeyOf, THE_HUB } from "./people.js";

const READ_KEY = "afterglow-read";
const READ_KEPT_AT_MOST = 400;
const REPORTS_FROM_DAYS = 7;

export function readVisits() {
  try {
    const kept = JSON.parse(localStorage.getItem(READ_KEY) ?? "[]");
    return new Set(Array.isArray(kept) ? kept : []);
  } catch {
    return new Set();
  }
}

export function markRead(read, key) {
  read.add(key);
  try {
    localStorage.setItem(READ_KEY, JSON.stringify([...read].slice(-READ_KEPT_AT_MOST)));
  } catch {
    // A private tab keeps it for this visit only.
  }
}

function nameIn(roster, agent) {
  return roster.find((member) => member.agent === agentKeyOf(agent))?.name ?? agent;
}

function roleIn(roster, agent) {
  return roster.find((member) => member.agent === agentKeyOf(agent))?.role ?? "";
}

/** The visits that need an answer. */
function answersWanted(picture, roster) {
  const asks = (picture.asks ?? []).map((ask) => ({
    kind: "ask",
    key: `ask:${ask.project}:${ask.askId}`,
    agent: agentKeyOf(ask.from),
    name: nameIn(roster, ask.from),
    role: roleIn(roster, ask.from),
    project: ask.project,
    urgent: ask.isUrgent === true,
    waitedMs: ask.waitedMs,
    ask,
  }));
  asks.sort((one, other) => Number(other.urgent) - Number(one.urgent) || other.waitedMs - one.waitedMs);
  const approvals = [];
  for (const [project, list] of picture.approvals ?? []) {
    const house = (picture.houses ?? []).find((each) => each.project === project);
    const agent = agentKeyOf(house?.answering?.agent ?? house?.lastAgent?.agent ?? "");
    for (const approval of list) {
      approvals.push({ kind: "approval", key: `approval:${project}:${approval.id}`, agent, name: agent === "" ? "The crew" : nameIn(roster, agent), role: roleIn(roster, agent), project, urgent: approval.risk === "risky", approval });
    }
  }
  const handoffs = (picture.hall?.turns ?? [])
    .filter((turn) => turn.who === "handoff" && turn.state === "waiting" && typeof turn.id === "string")
    .map((turn) => ({ kind: "handoff", key: `handoff:${turn.id}`, agent: THE_HUB, name: "The whole crew", role: "from the crew talk", project: turn.project, urgent: false, handoff: turn }));
  // A mid-reply allow holds a crew member up and times out, so it goes first.
  return [...approvals, ...asks, ...handoffs];
}

const isRecent = (at, now) => typeof at === "string" && now - Date.parse(at) <= REPORTS_FROM_DAYS * 86_400_000;

/** The visits that only show something. Each has an `at` so the newest sits down first. */
function reports(picture, roster, now) {
  const found = [];
  for (const run of picture.whiteboard?.schoolToday ?? []) {
    found.push({ kind: "school", key: `school:${run.agent}:${run.at}`, at: run.at, agent: run.agent, name: run.name || nameIn(roster, run.agent), role: roleIn(roster, run.agent), title: run.title || run.headline, words: run.line });
  }
  for (const member of picture.learning?.crew ?? []) {
    const latest = member.proof?.latest;
    if (latest !== null && latest !== undefined && isRecent(`${latest.date}T23:59:59Z`, now)) {
      found.push({
        kind: "check",
        key: `check:${member.agent}:${latest.date}`,
        at: `${latest.date}T12:00:00Z`,
        agent: member.agent,
        name: nameIn(roster, member.agent),
        role: roleIn(roster, member.agent),
        check: latest,
        change: member.proof.change,
        flips: member.proof.flips ?? [],
      });
    }
    for (const note of member.proof?.notes ?? []) {
      if (note.rule === null || note.rule === undefined || !isRecent(`${note.date}T23:59:59Z`, now)) continue;
      found.push({ kind: "rule", key: `rule:${member.agent}:${note.date}:${note.title}`, at: `${note.date}T12:00:00Z`, agent: member.agent, name: nameIn(roster, member.agent), role: roleIn(roster, member.agent), project: note.project, note });
    }
  }
  for (const move of picture.money?.moves ?? []) {
    if (!isRecent(move.at, now)) continue;
    found.push({ kind: "money", key: `money:${move.at}:${move.lane}`, at: move.at, agent: agentKeyOf(move.who), name: nameIn(roster, move.who), role: roleIn(roster, move.who), move });
  }
  for (const item of picture.workshop?.items ?? []) {
    found.push({ kind: "fault", key: `fault:${item.id}:${item.count}`, at: item.lastAt, agent: THE_HUB, name: "The hub", role: "keeps everything running", fault: item });
  }
  return found.sort((one, other) => String(other.at).localeCompare(String(one.at)));
}

/** The whole line, answers first. Reports already read stay off it. */
export function lineOf(picture, read, now = Date.now()) {
  const roster = picture.hall?.roster ?? [];
  return [...answersWanted(picture, roster), ...reports(picture, roster, now).filter((visit) => !read.has(visit.key))];
}

export const needsAnswer = (visit) => visit.kind === "ask" || visit.kind === "approval" || visit.kind === "handoff";

/** "4m", "2h", "3d". */
export function waitedWords(waitedMs) {
  const minutes = Math.floor(Math.max(0, waitedMs) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

/**
 * One place per project, lit by the hub's light for that house. A house with
 * an answer waiting is lit as waiting on Keani; `worker` is who is on it now.
 */
export function placesOf(picture, line) {
  return (picture.houses ?? []).map((house) => {
    const waiting = line.filter((visit) => visit.project === house.project && needsAnswer(visit));
    const light = waiting.length > 0 && house.light !== "dark" ? "needs-you" : house.light;
    const worker = light === "working" ? agentKeyOf(house.answering?.agent ?? house.lastAgent?.agent ?? "") || null : null;
    return { project: house.project, light, line: placeLineOf(house, light, waiting), worker, steps: house.steps ?? null };
  });
}

function placeLineOf(house, light, waiting) {
  const who = house.answering?.display ?? (waiting[0]?.name || null);
  if (light === "dark") return "No news from here";
  if (light === "needs-you") return waiting.length <= 1 ? `${who ?? "The crew"} needs you` : `${waiting.length} things need you`;
  if (light === "working") {
    if (who !== null && typeof house.working === "string" && house.working !== "") return `${who} is ${house.working.replace(/^Using /, "using ")}`;
    if (typeof house.doing === "string" && house.doing !== "") return house.doing[0].toUpperCase() + house.doing.slice(1);
    return `${who ?? "The crew"} is on it`;
  }
  if (house.steps) return house.steps.done === house.steps.total ? "Every step done" : `${house.steps.done} of ${house.steps.total} steps done`;
  return "Quiet";
}

/** The short words on a floating chip for a report, or null when it isn't one. */
export function chipWordsOf(visit) {
  switch (visit.kind) {
    case "school":
      return `${visit.name} studied ${visit.title || "something new"}`;
    case "check":
      return `${visit.name} passed ${visit.check.passed}/${visit.check.total} checks`;
    case "rule":
      return `${visit.name} made your note a rule`;
    case "money":
      return `${visit.move.lane} · ${visit.move.moved}`;
    case "fault":
      return `Hub hiccup · ${visit.fault.title}`;
    default:
      return null;
  }
}

/** Steps done on a project, as a win: real progress from its plan. */
export function progressChipsOf(places) {
  return places
    .filter((place) => place.steps !== null && place.steps.done > 0)
    .map((place) => ({ key: `steps:${place.project}:${place.steps.done}`, project: place.project, words: place.steps.done === place.steps.total ? `${place.project} · every step done` : `${place.project} · ${place.steps.done} of ${place.steps.total} steps` }));
}
