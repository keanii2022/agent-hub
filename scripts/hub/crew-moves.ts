// The crew chooses its own moves (step 170). The clock stays the world: each
// tick it works out what every crew member may do right now (their menu), what
// they need (plain code, from how long since their own last move), and what they
// want and worry about (open goals, Keani's notes). Only members whose sheet
// changed since they last chose get asked, all in one Claude run; the rest carry
// on and cost nothing. Picks queue here and the clock runs them as normal jobs,
// after its own fixed duties, or turns them down.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { appendCapped, jsonLinesOf } from "../../lib/hub/capped-log";
import type { LoggedLead } from "../crew/lead-log";
import { askClaude } from "./ask-claude";
import type { ClockJob, ClockOutcome, ClockWorld } from "./crew-clock";
import type { JobEnd, JobOutcomes } from "./job-ends";

export const MOVES_FOLDER = "crew-moves";
export const MOVES_STATE_FILE = "state.json";
export const MOVES_LOG_FILE = "moves.jsonl";
/** A picked move the clock hasn't got to by then is turned down, so stale picks don't run hours later. */
export const MOVE_WAITS_AT_MOST_MS = 6 * 60 * 60 * 1000;
export const MOVES_PICKED_AT_MOST = 3;
const WHY_LETTERS_AT_MOST = 220;
const CHOOSE_MODEL = "haiku";
const WANTS_AT_MOST = 3;
const WORRIES_AT_MOST = 2;

export type MoveKind = "build" | "round" | "study" | "money" | "email" | "outreach" | "carry-on";

/** Scripts behind the moves that are scripts; the clock's own names for them. */
export const MOVE_SCRIPTS = { study: "crew:school", money: "money:run", email: "crew:email", outreach: "crew:outreach" } as const;

/** The moves that are a member's own job, on top of studying and carrying on, which everyone has. */
export const OWN_MOVES: Readonly<Record<string, readonly MoveKind[]>> = {
  hexx: ["build"],
  carmina: ["round"],
  jig: ["round"],
  mello: ["round"],
  sora: ["round"],
  benjamin: ["money"],
  "big-bro": ["email"],
  mars: ["outreach"],
};

/** Each member's main itch, scratched by one kind of move. Everyone else's is studying. */
const NEED_OF: Readonly<Record<string, { label: string; kind: MoveKind }>> = {
  hexx: { label: "restless over steps nobody has built", kind: "build" },
  carmina: { label: "itching to break something new", kind: "round" },
  jig: { label: "holes nobody has poked yet", kind: "round" },
  mello: { label: "work nobody has reviewed", kind: "round" },
  sora: { label: "screens that could look better", kind: "round" },
  benjamin: { label: "money to-dos waiting", kind: "money" },
  "big-bro": { label: "inbox piling up", kind: "email" },
  mars: { label: "itching to get the word out", kind: "outreach" },
  maya: { label: "curious, and nobody has handed her research", kind: "study" },
  neo: { label: "lessons nobody has turned into teaching", kind: "study" },
};
// Worded as a want, not a complaint: "rusty since the last study" came back as "I'm rusty" in 54 of 143 picks on 2026-12-21.
const STUDY_NEED = "learning something new";
/** Hours before a need goes from low to some, and from some to high. */
type Ladder = readonly [number, number];
const MAIN_NEED_LADDER: Ladder = [3, 9];
// Study on the side of a member's real work fills over days, not hours: on the 3/9 ladder it won two thirds of a day's runs.
const SIDE_STUDY_LADDER: Ladder = [24, 48];

export type Move = { id: string; kind: MoveKind; words: string; job: ClockJob | null };
export type NeedLevel = "low" | "some" | "high";
export type Need = { label: string; level: NeedLevel };
export type Sheet = { agent: string; display: string; card: string[]; needs: Need[]; wants: string[]; worries: string[]; menu: Move[] };
export type QueuedMove = { agent: string; move: string; why: string; chosenAt: string };
export type MovesState = {
  /** Each member's sheet when they last chose: the same sheet again means nothing changed, so no Claude run. */
  fingerprints: Record<string, string>;
  queue: QueuedMove[];
  /** When each member last made each kind of move. */
  lastRan: Record<string, Partial<Record<MoveKind, string>>>;
  today: { day: string; quiet: Record<string, number>; asked: Record<string, number>; claudeRuns: number };
};
export type MoveEntry = { at: string; agent: string; kind: "chose" | "ran" | "turned-down"; move: string; words: string; why?: string; reason?: string };
export type PickedJob = { agent: string; move: string; job: ClockJob };

export const EMPTY_MOVES_STATE: MovesState = { fingerprints: {}, queue: [], lastRan: {}, today: { day: "", quiet: {}, asked: {}, claudeRuns: 0 } };

function dayOf(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function kindOf(move: string): MoveKind {
  return move.split(":")[0] as MoveKind;
}

export function moveWordsOf(move: string): string {
  const [kind, project] = [kindOf(move), move.slice(move.indexOf(":") + 1)];
  if (kind === "build") return `Build the next step in ${project}`;
  if (kind === "round") return `Improvement round in ${project}`;
  if (kind === "study") return "Study";
  if (kind === "money") return "Run the money crew";
  if (kind === "email") return "Go through email";
  if (kind === "outreach") return "Outreach";
  return "Carry on";
}

function moveOf(id: string, job: ClockJob | null): Move {
  return { id, kind: kindOf(id), words: moveWordsOf(id), job };
}

/** What `agent` may do right now: only moves the clock could start this tick, plus carrying on. */
export function menuOf(agent: string, world: Pick<ClockWorld, "buildable" | "roundable" | "scripts">): Move[] {
  const menu: Move[] = [];
  for (const kind of OWN_MOVES[agent] ?? []) {
    if (kind === "build") for (const project of world.buildable) menu.push(moveOf(`build:${project}`, { kind: "build", project }));
    else if (kind === "round") for (const project of world.roundable) menu.push(moveOf(`round:${project}`, { kind: "round", project }));
    else if (kind === "money" || kind === "email" || kind === "outreach") {
      const script = MOVE_SCRIPTS[kind];
      if (world.scripts.has(script)) menu.push(moveOf(kind, { kind: "script", script }));
    }
  }
  if (world.scripts.has(MOVE_SCRIPTS.study)) menu.push(moveOf("study", { kind: "script", script: MOVE_SCRIPTS.study, member: agent }));
  menu.push(moveOf("carry-on", null));
  return menu;
}

/** Hours since the move, bucketed so a need only "changes" a few times a day; never done is high. */
function levelOf(lastAt: string | undefined, now: Date, [some, high]: Ladder): NeedLevel {
  if (lastAt === undefined) return "high";
  const hours = (now.getTime() - Date.parse(lastAt)) / (60 * 60 * 1000);
  return hours < some ? "low" : hours < high ? "some" : "high";
}

/** Needs in plain code. An itch with nothing on the menu to scratch it stays low, so it can't keep waking the member. */
export function needsOf(agent: string, menu: readonly Move[], lastRan: MovesState["lastRan"], now: Date): Need[] {
  const ran = lastRan[agent] ?? {};
  const levelFor = (kind: MoveKind, ladder: Ladder = MAIN_NEED_LADDER): NeedLevel => (menu.some((move) => move.kind === kind) ? levelOf(ran[kind], now, ladder) : "low");
  const main = NEED_OF[agent];
  const needs: Need[] = [];
  if (main !== undefined) needs.push({ label: main.label, level: levelFor(main.kind) });
  if (main?.kind !== "study") needs.push({ label: STUDY_NEED, level: levelFor("study", SIDE_STUDY_LADDER) });
  return needs;
}

export type GoalLine = { goal: string; done: number; steps: number; from?: string };

/** Open goals, the card's own growth goal first. */
export function wantsOf(goals: readonly GoalLine[]): string[] {
  return goals
    .filter((goal) => goal.done < goal.steps)
    .sort((one, other) => Number(other.from === "card") - Number(one.from === "card"))
    .slice(0, WANTS_AT_MOST)
    .map((goal) => `${goal.goal} (${goal.done} of ${goal.steps})`);
}

export function sheetOf(agent: string, display: string, card: readonly string[], goals: readonly GoalLine[], notes: readonly string[], world: Pick<ClockWorld, "buildable" | "roundable" | "scripts">, state: MovesState, now: Date): Sheet {
  const menu = menuOf(agent, world);
  return { agent, display, card: [...card], needs: needsOf(agent, menu, state.lastRan, now), wants: wantsOf(goals), worries: notes.slice(-WORRIES_AT_MOST), menu };
}

export function fingerprintOf(sheet: Sheet): string {
  const seen = { card: sheet.card, needs: sheet.needs, wants: sheet.wants, worries: sheet.worries, menu: sheet.menu.map((move) => move.id).sort() };
  return createHash("sha1").update(JSON.stringify(seen)).digest("hex").slice(0, 16);
}

export function choosePromptOf(sheets: readonly Sheet[]): string {
  const members = sheets.map((sheet) =>
    [
      `## ${sheet.agent} (${sheet.display})`,
      "Who they are:",
      ...(sheet.card.length > 0 ? sheet.card.map((line) => `- ${line}`) : ["- (no card yet)"]),
      "Needs right now:",
      ...sheet.needs.map((need) => `- ${need.label}: ${need.level}`),
      "Wants:",
      ...(sheet.wants.length > 0 ? sheet.wants.map((want) => `- ${want}`) : ["- nothing open"]),
      "Worries (Keani's notes about them):",
      ...(sheet.worries.length > 0 ? sheet.worries.map((worry) => `- ${worry}`) : ["- none"]),
      "Menu (pick only from these ids):",
      ...sheet.menu.map((move) => `- ${move.id}: ${move.words}`),
    ].join("\n"),
  );
  return [
    "You choose what each member of Keani's AI crew does next. Stay in character: the sheet says who they are, not what to do.",
    `For every member below, pick 1 to ${MOVES_PICKED_AT_MOST} moves from that member's own menu, the one they want most first.`,
    "Give each pick one short sentence of why, in the member's own voice (first person, plain words, no jargon).",
    "Needs are how they feel, not lines to quote: say why in their own words, never by copying a need's wording.",
    'Pick "carry-on" when nothing on the menu is worth it right now.',
    'Reply with JSON only, no other words: {"members":[{"agent":"<agent id>","moves":[{"move":"<menu id>","why":"<one sentence>"}]}]}',
    "",
    ...members,
  ].join("\n\n");
}

export type Picks = { chosen: Map<string, { move: string; why: string }[]>; refused: { agent: string; move: string; why: string }[] };

/** The picks in `claude -p --output-format json`'s reply, or null when it isn't one. A move off its member's menu is refused, not run. */
export function picksOf(stdout: string, menus: ReadonlyMap<string, ReadonlySet<string>>): Picks | null {
  let words: unknown;
  try {
    const envelope = JSON.parse(stdout) as { is_error?: unknown; result?: unknown };
    if (envelope.is_error === true) return null;
    words = envelope.result;
  } catch {
    return null;
  }
  if (typeof words !== "string") return null;
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.exec(words.trim());
  let reply: unknown;
  try {
    reply = JSON.parse(fenced === null ? words.trim() : fenced[1]);
  } catch {
    return null;
  }
  const members = (reply as { members?: unknown } | null)?.members;
  if (!Array.isArray(members)) return null;
  const chosen = new Map<string, { move: string; why: string }[]>();
  const refused: Picks["refused"] = [];
  for (const member of members) {
    const agent = (member as { agent?: unknown })?.agent;
    const moves = (member as { moves?: unknown })?.moves;
    if (typeof agent !== "string" || !menus.has(agent) || chosen.has(agent) || !Array.isArray(moves)) continue;
    const menu = menus.get(agent) as ReadonlySet<string>;
    const picks: { move: string; why: string }[] = [];
    for (const each of moves) {
      const move = (each as { move?: unknown })?.move;
      const why = (each as { why?: unknown })?.why;
      if (typeof move !== "string" || picks.length >= MOVES_PICKED_AT_MOST || picks.some((pick) => pick.move === move)) continue;
      const reason = typeof why === "string" ? why.trim().slice(0, WHY_LETTERS_AT_MOST) : "";
      if (menu.has(move)) picks.push({ move, why: reason });
      else refused.push({ agent, move, why: reason });
    }
    if (picks.length > 0) chosen.set(agent, picks);
  }
  return { chosen, refused };
}

function withToday(state: MovesState, now: Date): MovesState {
  return state.today.day === dayOf(now) ? state : { ...state, today: { day: dayOf(now), quiet: {}, asked: {}, claudeRuns: 0 } };
}

export type Chosen = { state: MovesState; entries: MoveEntry[]; asked: string[]; quiet: string[]; failed: boolean };

/**
 * One round of choosing. Members whose sheet is unchanged carry on: a quiet tick, no Claude run.
 * The rest are asked together; their new picks replace whatever they had queued.
 * A run that fails saves no fingerprints, so the same members are asked again next tick.
 */
export function chooseMoves(sheets: readonly Sheet[], before: MovesState, now: Date, ask: (prompt: string) => string | null): Chosen {
  let state = withToday(before, now);
  const changed = sheets.filter((sheet) => state.fingerprints[sheet.agent] !== fingerprintOf(sheet));
  const quiet = sheets.filter((sheet) => !changed.includes(sheet)).map((sheet) => sheet.agent);
  const quietCounts = { ...state.today.quiet };
  for (const agent of quiet) quietCounts[agent] = (quietCounts[agent] ?? 0) + 1;
  state = { ...state, today: { ...state.today, quiet: quietCounts } };
  if (changed.length === 0) return { state, entries: [], asked: [], quiet, failed: false };
  const reply = ask(choosePromptOf(changed));
  state = { ...state, today: { ...state.today, claudeRuns: state.today.claudeRuns + 1 } };
  const menus = new Map(changed.map((sheet) => [sheet.agent, new Set(sheet.menu.map((move) => move.id))]));
  const picks = reply === null ? null : picksOf(reply, menus);
  if (picks === null) return { state, entries: [], asked: changed.map((sheet) => sheet.agent), quiet, failed: true };
  const at = now.toISOString();
  const entries: MoveEntry[] = [];
  const fingerprints = { ...state.fingerprints };
  const asked = { ...state.today.asked };
  let queue = state.queue;
  const placeInLine = new Map<string, string>();
  const answered = changed.filter((sheet) => picks.chosen.has(sheet.agent));
  for (const sheet of answered) {
    fingerprints[sheet.agent] = fingerprintOf(sheet);
    asked[sheet.agent] = (asked[sheet.agent] ?? 0) + 1;
    // A pick made again keeps its place in line: re-picking used to send it to the back, so Sora and Mello waited all day.
    for (const queued of queue) if (queued.agent === sheet.agent) placeInLine.set(`${queued.agent}\n${queued.move}`, queued.chosenAt);
    queue = queue.filter((queued) => queued.agent !== sheet.agent);
    for (const pick of picks.chosen.get(sheet.agent) ?? []) entries.push({ at, agent: sheet.agent, kind: "chose", move: pick.move, words: moveWordsOf(pick.move), why: pick.why });
  }
  // Everyone's first pick queues before anyone's second, so one member's extras never hold up another's top choice.
  for (let rank = 0; rank < MOVES_PICKED_AT_MOST; rank += 1) {
    for (const sheet of answered) {
      const pick = picks.chosen.get(sheet.agent)?.[rank];
      if (pick !== undefined && kindOf(pick.move) !== "carry-on") queue = [...queue, { agent: sheet.agent, move: pick.move, why: pick.why, chosenAt: placeInLine.get(`${sheet.agent}\n${pick.move}`) ?? at }];
    }
  }
  for (const refused of picks.refused) entries.push({ at, agent: refused.agent, kind: "turned-down", move: refused.move, words: moveWordsOf(refused.move), why: refused.why, reason: "It wasn't on their menu." });
  return { state: { ...state, fingerprints, queue, today: { ...state.today, asked } }, entries, asked: changed.map((sheet) => sheet.agent), quiet, failed: false };
}

/**
 * The queued move the clock should run now, oldest pick first. A move no longer on its member's menu,
 * or one that waited too long, is turned down and dropped.
 */
export function nextPickOf(before: MovesState, menus: ReadonlyMap<string, readonly Move[]>, now: Date): { state: MovesState; next: PickedJob | null; entries: MoveEntry[] } {
  const entries: MoveEntry[] = [];
  const kept: QueuedMove[] = [];
  const at = now.toISOString();
  for (const queued of before.queue) {
    const onMenu = menus.get(queued.agent)?.find((move) => move.id === queued.move);
    const reason = now.getTime() - Date.parse(queued.chosenAt) > MOVE_WAITS_AT_MOST_MS ? "It waited too long for its turn." : onMenu?.job == null ? "It wasn't possible any more." : null;
    if (reason === null) kept.push(queued);
    else entries.push({ at, agent: queued.agent, kind: "turned-down", move: queued.move, words: moveWordsOf(queued.move), why: queued.why, reason });
  }
  const sorted = [...kept].sort((one, other) => Date.parse(one.chosenAt) - Date.parse(other.chosenAt));
  const first = sorted[0];
  const job = first === undefined ? null : (menus.get(first.agent)?.find((move) => move.id === first.move)?.job ?? null);
  return { state: { ...before, queue: kept }, next: first === undefined || job === null ? null : { agent: first.agent, move: first.move, job }, entries };
}

export function jobKeyOf(job: ClockJob): string {
  if (job.kind === "build" || job.kind === "round") return `${job.kind}:${job.project}`;
  if (job.kind === "fix") return `fix:${job.report}`;
  return `script:${job.script}${job.member === undefined ? "" : `:${job.member}`}`;
}

/** Who a started job counts for, so needs ease even when the clock picked the job on its own. */
function ownersOf(job: ClockJob, crew: readonly string[]): { agent: string; kind: MoveKind }[] {
  const owning = (kind: MoveKind) => crew.filter((agent) => (OWN_MOVES[agent] ?? []).includes(kind)).map((agent) => ({ agent, kind }));
  if (job.kind === "build") return owning("build");
  if (job.kind === "round") return owning("round");
  if (job.kind !== "script") return [];
  if (job.script === MOVE_SCRIPTS.study) return job.member === undefined ? [] : [{ agent: job.member, kind: "study" }];
  const kind = (Object.keys(MOVE_SCRIPTS) as (keyof typeof MOVE_SCRIPTS)[]).find((each) => MOVE_SCRIPTS[each] === job.script);
  return kind === undefined ? [] : owning(kind);
}

/** After the tick: the picked move ran or was turned down, and whatever started eases its owners' needs. */
export function afterTick(before: MovesState, outcome: ClockOutcome, picked: PickedJob | null, crew: readonly string[], now: Date): { state: MovesState; entries: MoveEntry[] } {
  const at = now.toISOString();
  const job = "job" in outcome ? outcome.job : undefined;
  const entries: MoveEntry[] = [];
  let state = before;
  const pickedThis = picked !== null && job !== undefined && jobKeyOf(job) === jobKeyOf(picked.job);
  if (pickedThis) {
    const why = state.queue.find((queued) => queued.agent === picked.agent && queued.move === picked.move)?.why;
    state = { ...state, queue: state.queue.filter((queued) => !(queued.agent === picked.agent && queued.move === picked.move)) };
    if (outcome.outcome === "started") entries.push({ at, agent: picked.agent, kind: "ran", move: picked.move, words: moveWordsOf(picked.move), why });
    else entries.push({ at, agent: picked.agent, kind: "turned-down", move: picked.move, words: moveWordsOf(picked.move), why, reason: outcome.words });
  }
  if (outcome.outcome === "started" && job !== undefined) {
    const lastRan = { ...state.lastRan };
    for (const owner of ownersOf(job, crew)) lastRan[owner.agent] = { ...lastRan[owner.agent], [owner.kind]: at };
    state = { ...state, lastRan };
  }
  return { state, entries };
}

export function movesFolderOf(dataFolder: string): string {
  return join(dataFolder, MOVES_FOLDER);
}

export function readMovesState(folder: string): MovesState {
  const file = join(folder, MOVES_STATE_FILE);
  if (!existsSync(file)) return EMPTY_MOVES_STATE;
  try {
    return { ...EMPTY_MOVES_STATE, ...(JSON.parse(readFileSync(file, "utf8")) as Partial<MovesState>) };
  } catch {
    return EMPTY_MOVES_STATE;
  }
}

export function saveMoves(folder: string, state: MovesState, entries: readonly MoveEntry[]): void {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, MOVES_STATE_FILE), `${JSON.stringify(state, null, 2)}\n`);
  for (const entry of entries) appendCapped(join(folder, MOVES_LOG_FILE), entry);
}

export function askClaudeToChoose(prompt: string, chatsFolder: string): string | null {
  return askClaude(prompt, CHOOSE_MODEL, chatsFolder);
}

export type MoveRow = { at: string; move: string; words: string; why: string; status: "waiting" | "ran" | "turned down" | "carried on"; reason?: string; running?: true; end?: JobEnd };
export type MemberMoves = { moves: MoveRow[]; quiet: number; asked: number; leads?: LoggedLead[] };
export type CrewMovesToday = { day: string; claudeRuns: number; members: Record<string, MemberMoves> };

/** Today's picks for the phone, newest first, each with what came of it. */
export function crewMovesTodayOf(folder: string, now: Date, leads: readonly LoggedLead[] = [], outcomes: JobOutcomes = new Map()): CrewMovesToday {
  const outcomeOf = (startedAt: string): Pick<MoveRow, "running" | "end"> => {
    const outcome = outcomes.get(startedAt);
    return outcome === undefined ? {} : outcome === "running" ? { running: true } : { end: outcome };
  };
  const state = withToday(readMovesState(folder), now);
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const entries = jsonLinesOf<MoveEntry>(join(folder, MOVES_LOG_FILE), new Date(midnight.getTime() - 1));
  const members: Record<string, MemberMoves> = {};
  const memberOf = (agent: string) => (members[agent] ??= { moves: [], quiet: state.today.quiet[agent] ?? 0, asked: state.today.asked[agent] ?? 0 });
  for (const agent of new Set([...Object.keys(state.today.quiet), ...Object.keys(state.today.asked)])) memberOf(agent);
  entries.forEach((entry, index) => {
    // A ran line with a reason and no pick before it is Keani's own tap (step 174): its own row.
    if (entry.kind === "ran") {
      if (entry.reason !== undefined) memberOf(entry.agent).moves.unshift({ at: entry.at, move: entry.move, words: entry.words, why: "", status: "ran", reason: entry.reason, ...outcomeOf(entry.at) });
      return;
    }
    if (entry.kind === "turned-down" && entries.slice(0, index).some((earlier) => earlier.kind === "chose" && earlier.agent === entry.agent && earlier.move === entry.move)) return;
    const later = entries.slice(index + 1).find((each) => each.agent === entry.agent && each.move === entry.move && each.kind !== "chose");
    const replaced = entries.slice(index + 1).some((each) => each.agent === entry.agent && each.kind === "chose" && Date.parse(each.at) > Date.parse(entry.at));
    const row: MoveRow = { at: entry.at, move: entry.move, words: entry.words, why: entry.why ?? "", status: "waiting" };
    if (entry.kind === "turned-down") Object.assign(row, { status: "turned down", reason: entry.reason });
    else if (kindOf(entry.move) === "carry-on") row.status = "carried on";
    else if (later?.kind === "ran") Object.assign(row, { status: "ran", ...outcomeOf(later.at) });
    else if (later?.kind === "turned-down") Object.assign(row, { status: "turned down", reason: later.reason });
    else if (replaced) Object.assign(row, { status: "turned down", reason: "They picked again before it ran." });
    memberOf(entry.agent).moves.unshift(row);
  });
  // Leads land through the outreach move, so they show under whoever owns it.
  const outreachOwner = Object.keys(OWN_MOVES).find((agent) => OWN_MOVES[agent]?.includes("outreach"));
  if (outreachOwner !== undefined && leads.length > 0) memberOf(outreachOwner).leads = [...leads];
  return { day: state.today.day, claudeRuns: state.today.claudeRuns, members };
}
