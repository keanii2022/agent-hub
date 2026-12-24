// A crew member's goals, and the proof behind every step. A step counts only
// while the thing that earned it still exists: a creation on the shelf, a role
// check passed in full, or a real job that left a USED line. goals.json keeps
// `done` for older readers, but it is always recounted from goal-proof.jsonl.
// The classroom adds whether they're growing: the exam trend and blind
// then-vs-now judgings of their own creations.
//
// The office side, the way early grades track each child: every goal is an
// IEP-style goal (baseline, target, how it's measured, due date) and gets
// flagged stuck when it hasn't moved in two checkpoint windows. Growth on the
// role checks compares checkpoint to checkpoint and baseline to now. Extra
// help (RTI tiers): the last 4 points on a goal or question set all under the
// aim line move the member to tier 2 (weekly progress checks plus a drill), 4
// in a row back on it step them down. Keani can set a tier by hand:
//
//   npm run crew:tier -- <member> 1|2|auto [why, plain words]
//   npm run crew:tier -- --migrate        (one-off: fills the office records)

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CREW_FILE_DEFAULT, CREW_FILE_VARIABLE } from "../../config/houses";
import { ROLE_CHECKS } from "../../config/role-checks";
import { changedNothing, fixNotesIn, neededFixOf } from "./after-task.mjs";
import {
  TIERS_FILE,
  calendarIn,
  checksIn,
  dayPlus,
  ensureCalendar,
  localDayOf,
  markedChecksOf,
  nextWindowAfter,
  openWindowOn,
  windowOf,
  type CheckKind,
  type CheckRecord,
  type CheckWindow,
  type SchoolCalendar,
  type Tier,
} from "./role-check";
import { startSchool, stageHistoryIn, stageOf, type StageEvent, type StageNow } from "./stages";
import { appendLinesLocked, updateFileLocked } from "./safe-write.mjs";

const HUB_FOLDER = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCHOOL_FOLDER = join(HUB_FOLDER, "data", "crew-school");
export const GOALS_FILE = "goals.json";
export const PROOF_FILE = "goal-proof.jsonl";
export const THEN_VS_NOW_FILE = "then-vs-now.jsonl";
const CHECKS_FILE = "checks.jsonl";
const USED_FILE = "used.jsonl";
const ID_LETTERS_AT_MOST = 40;
/** The crew hook files USED lines just after it closes the run, so a line can land a little after `ended`. */
const USED_LINE_GRACE_MS = 5 * 60 * 1000;

/**
 * IEP fields (optional, older readers ignore them): `baseline` is `done` when
 * measured on `baselineAt`, `target` the steps it aims for by `due`, `measure`
 * how a step is counted. `stuck` when it hasn't moved in two windows. `stage`
 * is the school stage it was set for.
 */
export type Goal = {
  id: string;
  goal: string;
  kind: string;
  steps: number;
  done: number;
  updated: string;
  baseline?: number | "not measured yet";
  baselineAt?: string;
  target?: number;
  measure?: string;
  due?: string;
  stuck?: boolean;
  stage?: string;
  /** Who set a standing goal, such as "card" for a crew card's "Getting better at" (step 162). A member's own goals have none. */
  from?: string;
};
export type ProofKind = "job" | "creation" | "exam";
/** One step on one goal. `ref` is a crew.json run id, a creations/<slug> path, or a checks.jsonl `at`. */
export type GoalProof = { at: string; goal: string; kind: ProofKind; ref: string; note: string };
/** What a school run can point at: new creations/<slug> paths, passing check `at`s, crew.json run ids. */
export type RunArtifacts = { creations: string[]; exams: string[]; jobs: string[] };
export type ClassroomGoal = Goal & { proof: GoalProof[] };
/** "not enough yet": fewer than two runs on the same question set with the same model. */
export type Verdict = "better" | "same" | "worse" | "not enough yet";
export type ExamRun = { at: string; score: number; passed: number; total: number; kind?: CheckKind; window?: string };
/**
 * One question set (`checks`, the hash of the tasks) on one model: only runs inside a series are compared.
 * `verdict` is the newest checkpoint against the one before it (the baseline is the first); progress checks don't move it.
 * `sinceBaseline` is the newest run of any kind against the baseline.
 */
export type ExamSeries = { checks: string; model: string; runs: ExamRun[]; verdict: Verdict; baseline?: ExamRun; checkpoints?: ExamRun[]; sinceBaseline?: Verdict };
/** `verdict` and `sinceBaseline` are those of `comparedOn`: the series the newest run belongs to. */
export type Growth = { verdict: Verdict; comparedOn: { checks: string; model: string } | null; series: ExamSeries[]; sinceBaseline?: Verdict };
/**
 * One blind then-vs-now judging: `newer`/`older` are creations/<slug> paths; `tooSoon` when the older one is under a week older.
 * `unsure` when the two reads (A/B swapped) disagreed; `why` then holds both reasons.
 */
/** `window`: the check window whose report day ran this compare. */
export type ThenVsNow = { at: string; newer: string; older: string; winner: "newer" | "older" | "tie" | "unsure"; why: string; model: string; judge: string; tooSoon: boolean; window?: string };
/** One office record per member in tiers.json. `override` is Keani's hand-set tier; automatic moves wait while it's set. */
export type TierChange = { at: string; from: Tier | null; to: Tier; reason: string; by: "hub" | "keani" };
export type TierRecord = { tier: Tier; since: string; reason: string; because: string[]; override: { tier: Tier; at: string; why: string } | null; history: TierChange[] };
export type ClassroomCalendar = { startsOn: string; current: CheckWindow | null; next: CheckWindow };
export type Classroom = {
  goals: ClassroomGoal[];
  exams: Growth;
  thenVsNow: ThenVsNow[];
  tier?: TierRecord & { now: Tier; drill: string[] };
  baselines?: (ExamRun & { checks: string; model: string })[];
  calendar?: ClassroomCalendar;
  stage?: StageNow;
  stageHistory?: StageEvent[];
};

type CrewRun = { id?: unknown; who?: unknown; started?: unknown; ended?: unknown };

const PROOF_KINDS: readonly ProofKind[] = ["job", "creation", "exam"];
const CREATION_REF = /^creations\/(?!\.\.?$)[\w.-]+$/;
const MEMBER_NAME = /^[a-z][a-z0-9-]*$/;
const THEN_VS_NOW_SHOWN = 3;
const WINNERS: readonly ThenVsNow["winner"][] = ["newer", "older", "tie", "unsure"];

/** The crew file the hook writes: HUB_CREW_FILE, else the hub's data/crew.json; null when the setting is empty. */
export function crewFileOf(environment: Record<string, string | undefined> = process.env): string | null {
  const chosen = environment[CREW_FILE_VARIABLE]?.trim() ?? CREW_FILE_DEFAULT;
  if (chosen === "") return null;
  return isAbsolute(chosen) ? chosen : join(HUB_FOLDER, chosen);
}

/** A short id from the goal's words, kept once written so proof stays attached when the list is reordered or reworded. */
export function goalIdOf(text: string, taken: ReadonlySet<string>): string {
  const base = text.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, ID_LETTERS_AT_MOST).replace(/^-+|-+$/g, "") || "goal";
  let id = base;
  for (let count = 2; taken.has(id); count++) id = `${base}-${count}`;
  return id;
}

/** A count, hand-typed ("3") or not, as a number; null when it isn't one. */
function countOf(value: unknown): number | null {
  const count = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof count === "number" && Number.isFinite(count) ? count : null;
}

/**
 * goals.json read: every entry with goal text and counts (counts typed as text read as
 * numbers, a missing or repeated id given a fresh one), plus the entries it
 * can't read, kept as they were so a rewrite never drops them. Null when the
 * text isn't a JSON array: the caller must leave the file alone.
 */
function goalsFileOf(text: string | null): { goals: Goal[]; unreadable: unknown[] } | null {
  let list: unknown;
  try {
    list = JSON.parse(text ?? "");
  } catch {
    return null;
  }
  if (!Array.isArray(list)) return null;
  const readable = (item: unknown): item is Record<string, unknown> & { goal: string } =>
    typeof item === "object" && item !== null && typeof (item as { goal?: unknown }).goal === "string" && countOf((item as { steps?: unknown }).steps) !== null && countOf((item as { done?: unknown }).done) !== null;
  const entries = list.filter(readable);
  const taken = new Set(entries.flatMap((item) => (typeof item.id === "string" && item.id !== "" ? [item.id] : [])));
  const used = new Set<string>();
  const goals = entries.map((item): Goal => {
    const steps = countOf(item.steps) as number;
    const done = countOf(item.done) as number;
    let id = typeof item.id === "string" && item.id !== "" && !used.has(item.id) ? item.id : "";
    if (id === "") {
      id = goalIdOf(item.goal, taken);
      taken.add(id);
    }
    used.add(id);
    return { ...(item as unknown as Goal), id, steps, done };
  });
  return { goals, unreadable: list.filter((item) => !readable(item)) };
}

function goalsOfText(text: string | null): Goal[] {
  return goalsFileOf(text)?.goals ?? [];
}

function warnDamagedGoals(folder: string): void {
  process.stderr.write(`${join(folder, GOALS_FILE)} is damaged (not a JSON list); left it as it is. Fix the typo by hand.\n`);
}

/** The goals as kept, each with an id (older files without one get it from their words). */
export function goalsIn(folder: string): Goal[] {
  const path = join(folder, GOALS_FILE);
  return goalsOfText(existsSync(path) ? readFileSync(path, "utf8") : null);
}

/** The goal number from a `Goal: <n>` line, or null for `Goal: none` or no line. */
export function goalPickOf(said: string): number | null {
  const pick = /^Goal:\s*`?(\d+)/m.exec(said)?.[1];
  return pick === undefined ? null : Number(pick);
}

function jsonLinesOf(path: string): unknown[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").split("\n").flatMap((line) => {
    try {
      return line.trim() === "" ? [] : [JSON.parse(line) as unknown];
    } catch {
      return [];
    }
  });
}

export function proofIn(folder: string): GoalProof[] {
  return jsonLinesOf(join(folder, PROOF_FILE)).filter(
    (item): item is GoalProof => typeof item === "object" && item !== null && ["at", "goal", "ref", "note"].every((key) => typeof (item as Record<string, unknown>)[key] === "string") && PROOF_KINDS.includes((item as GoalProof).kind),
  );
}

/** `at` of every check where the member passed every task. */
export function passingExamsOf(folder: string): string[] {
  return jsonLinesOf(join(folder, CHECKS_FILE)).flatMap((item) => {
    const check = item as { at?: unknown; passed?: unknown; total?: unknown };
    return typeof check?.at === "string" && typeof check.total === "number" && check.total > 0 && check.passed === check.total ? [check.at] : [];
  });
}

/** Every run in crew.json (open ones and each member's history), so a run id can be checked against its real owner. */
/** crew.json's runs, plus `filed`: every run id ever closed and whose it was. No `filed` yet (null) means receipts haven't started on this hub. */
function crewDataOf(crewFile: string | null): { runs: CrewRun[]; filed: Map<string, unknown> | null } {
  if (crewFile === null || !existsSync(crewFile)) return { runs: [], filed: null };
  try {
    const data = JSON.parse(readFileSync(crewFile, "utf8")) as { open?: Record<string, CrewRun>; agents?: Record<string, { history?: CrewRun[] }>; filed?: unknown };
    const histories = Object.values(data.agents ?? {}).flatMap((agent) => (Array.isArray(agent?.history) ? agent.history : []));
    const runs = [...Object.values(data.open ?? {}), ...histories].filter((run) => typeof run?.id === "string");
    const filed = typeof data.filed === "object" && data.filed !== null && !Array.isArray(data.filed) ? new Map(Object.entries(data.filed)) : null;
    return { runs, filed };
  } catch {
    return { runs: [], filed: null };
  }
}

/** One USED line a real job backs: `run` is the run id the line carries, or the finished crew.json run it landed in. */
export type ProvenUse = { at: string; run: string };

/**
 * USED lines a real job backs: lines carrying their run id (survives
 * crew.json trimming its history), plus older lines without one matched to a
 * finished crew.json run by time. A line whose run has vanished doesn't count.
 * A run-id line needs a real `at`, and a run crew.json still has must be this
 * member's. Each (run, lesson) counts once, however often it was filed.
 */
export function provenUsesOf(folder: string, member: string, crewFile: string | null): ProvenUse[] {
  return usesOf(folder, member, crewFile).proven;
}

/**
 * Proven uses, plus how many run-id lines didn't check out: once receipts
 * started (crew.json has `filed`), a run id has to be a run crew.json has or
 * filed, and this member's. Wins logged before receipts were seeded into
 * `filed`, so turning this on drops no one's level.
 */
export function usesOf(folder: string, member: string, crewFile: string | null): { proven: ProvenUse[]; unchecked: number } {
  const { runs: allRuns, filed } = crewDataOf(crewFile);
  const ownerOf = new Map(allRuns.map((run) => [run.id as string, run.who]));
  const runs = allRuns.flatMap((run) => (run.who === member && typeof run.started === "number" && typeof run.ended === "number" ? [{ id: run.id as string, from: run.started * 1000, to: run.ended * 1000 + USED_LINE_GRACE_MS }] : []));
  const notes = fixNotesIn(folder);
  const counted = new Set<string>();
  const unchecked = new Set<string>();
  const proven = (jsonLinesOf(join(folder, USED_FILE)) as { at?: unknown; run?: unknown; lesson?: unknown; how?: unknown; project?: unknown; neededFix?: unknown }[]).flatMap((line) => {
    const at = typeof line?.at === "string" ? line.at : "";
    const atMs = Date.parse(at);
    if (!Number.isFinite(atMs) || changedNothing(line.how)) return [];
    // Levels and job proof count only jobs Keani didn't have to fix.
    if (line.neededFix === true || neededFixOf(at, line.project, notes)) return [];
    const lesson = typeof line.lesson === "string" ? line.lesson.trim().toLowerCase() : "";
    let run: string | undefined;
    if (typeof line.run === "string" && line.run !== "") {
      const owner = ownerOf.has(line.run) ? ownerOf.get(line.run) : filed?.get(line.run);
      if ((owner === undefined && filed !== null) || (owner !== undefined && owner !== member)) {
        unchecked.add(JSON.stringify([line.run, lesson]));
        return [];
      }
      run = line.run;
    } else {
      run = runs.find((each) => atMs >= each.from && atMs <= each.to)?.id;
    }
    const key = JSON.stringify([run, lesson]);
    if (run === undefined || counted.has(key)) return [];
    counted.add(key);
    return [{ at, run }];
  });
  return { proven, unchecked: unchecked.size };
}

/** Runs for the member that left a USED line on the shelf. */
export function jobsWithUsedLinesOf(folder: string, member: string, crewFile: string | null): string[] {
  return [...new Set(provenUsesOf(folder, member, crewFile).map((use) => use.run))];
}

/** Level from proven uses only (uses that needed no fix): floor(sqrt(uses)), so level n needs n² uses (1, 4, 9, ...). Nobody starts above 0. */
export function levelOfUses(provenUses: number): { level: number; levelStartsAt: number; nextLevelAt: number } {
  const level = Math.floor(Math.sqrt(Math.max(0, provenUses)));
  return { level, levelStartsAt: level * level, nextLevelAt: (level + 1) * (level + 1) };
}

/** True while the thing a proof record points at still exists. */
export function proofStands(folder: string, member: string, proof: GoalProof, crewFile: string | null): boolean {
  switch (proof.kind) {
    case "creation":
      return CREATION_REF.test(proof.ref) && existsSync(join(folder, proof.ref));
    case "exam":
      return passingExamsOf(folder).includes(proof.ref);
    case "job":
      return jobsWithUsedLinesOf(folder, member, crewFile).includes(proof.ref);
    default: {
      const unknown: never = proof.kind;
      return unknown;
    }
  }
}

/** Notes that judge instead of telling what happened. A word joined by a hyphen ("solid-color") is a description, not praise. */
const PRAISE = /(?<![\w-])(great|good job|awesome|amazing|excellent|outstanding|brilliant|superb|stellar|wonderful|terrific|incredible|phenomenal|exceptional|flawless|top-notch|nice|well done|did well|crushed|nailed|solid|perfect|impressive|fantastic|proud)(?![\w-])/i;
/** "Made <link>." is a fact; the link alone isn't. */
const NOTE_WORDS_AT_LEAST = 1;

/** Why a proof note isn't a fact with a link to the work, or null when it is. The link itself is left out of the word checks. */
export function proofNoteProblemOf(proof: GoalProof): string | null {
  if (proof.ref === "" || !proof.note.includes(proof.ref)) return `the note doesn't link the work it points at (${proof.ref || "no ref"})`;
  const words = proof.note.split(proof.ref).join(" ");
  if ((words.match(/\p{L}+/gu) ?? []).length < NOTE_WORDS_AT_LEAST) return "the note is only the link; say what was done";
  if (PRAISE.test(words)) return "the note judges the work instead of saying what happened";
  return null;
}

/** Proof that still stands, its note a fact with a link. One thing counts once: the first goal to claim it keeps it. */
export function standingProofOf(folder: string, member: string, crewFile: string | null): GoalProof[] {
  const seen = new Set<string>();
  return proofIn(folder).filter((proof) => {
    const key = JSON.stringify([proof.kind, proof.ref]);
    if (seen.has(key) || proofNoteProblemOf(proof) !== null || !proofStands(folder, member, proof, crewFile)) return false;
    seen.add(key);
    return true;
  });
}

/** Each goal's `done` recounted from standing proof, never past its steps. */
export function goalsWithProof(goals: readonly Goal[], proof: readonly GoalProof[]): Goal[] {
  return goals.map((goal) => ({ ...goal, done: Math.min(goal.steps, proof.filter((each) => each.goal === goal.id).length) }));
}

export const GOAL_MEASURE = "Steps backed by standing proof in goal-proof.jsonl: a creation still on the shelf, a role check passed in full, or a real job with a USED line.";
/** A new goal is due three checkpoint windows after its baseline. */
export const GOAL_DUE_DAYS = 84;

/** The goal with its IEP fields: missing ones measured now (baseline = steps proven today, target = its steps). */
export function withIep(goal: Goal, today: string): Goal {
  return { ...goal, baseline: goal.baseline ?? goal.done, baselineAt: goal.baselineAt ?? today, target: goal.target ?? goal.steps, measure: goal.measure ?? GOAL_MEASURE, due: goal.due ?? dayPlus(today, GOAL_DUE_DAYS) };
}

/** Windows finalized before `today`, oldest first. */
export function finalizedWindowsOf(calendar: SchoolCalendar, today: string): CheckWindow[] {
  const windows: CheckWindow[] = [];
  for (let number = 1; windowOf(calendar, number).finalizeBy < today; number++) windows.push(windowOf(calendar, number));
  return windows;
}

function doneByDay(goal: Goal, proof: readonly GoalProof[], day: string): number {
  return Math.min(goal.target ?? goal.steps, proof.filter((each) => each.goal === goal.id && localDayOf(each.at) <= day).length);
}

/** Stuck, needs a new plan: short of its target, and the same at its baseline and the end of the last two finalized windows. */
export function stuckOf(goal: Goal, proof: readonly GoalProof[], calendar: SchoolCalendar | null, today: string): boolean {
  if (calendar === null || goal.baselineAt === undefined || goal.done >= (goal.target ?? goal.steps)) return false;
  const baselineAt = goal.baselineAt;
  const points = [doneByDay(goal, proof, baselineAt), ...finalizedWindowsOf(calendar, today).filter((window) => window.end > baselineAt).map((window) => doneByDay(goal, proof, window.end))];
  const lastThree = points.slice(-3);
  return lastThree.length === 3 && lastThree.every((point) => point === lastThree[0]);
}

/** Rewrites goals.json under its lock: ids kept, `done` recounted, IEP fields filled, stuck flags set, `movedId` dated `today`. */
export function saveGoalsRecounted(folder: string, member: string, crewFile: string | null, moved?: { id: string; today: string }, now: Date = new Date()): Goal[] {
  const proof = standingProofOf(folder, member, crewFile);
  const today = localDayOf(now.toISOString());
  const calendar = calendarIn(dirname(folder));
  let saved: Goal[] = [];
  updateFileLocked(join(folder, GOALS_FILE), (current: string | null) => {
    if (current === null) return null;
    const file = goalsFileOf(current);
    if (file === null) {
      warnDamagedGoals(folder);
      return null;
    }
    if (file.unreadable.length > 0) process.stderr.write(`${join(folder, GOALS_FILE)}: ${file.unreadable.length} entr${file.unreadable.length === 1 ? "y" : "ies"} without goal text or step counts; kept as they are but not counted.\n`);
    saved = goalsWithProof(file.goals, proof).map((goal) => {
      const kept = withIep(moved !== undefined && goal.id === moved.id ? { ...goal, updated: moved.today } : goal, today);
      return { ...kept, stuck: stuckOf(kept, proof, calendar, today) };
    });
    return `${JSON.stringify([...saved, ...file.unreadable], null, 2)}\n`;
  });
  return saved;
}

/** Files one proof record; a note that isn't a fact with a link to the work is refused (returns false). */
export function addProof(folder: string, proof: GoalProof): boolean {
  if (proofNoteProblemOf(proof) !== null) return false;
  appendLinesLocked(join(folder, PROOF_FILE), [JSON.stringify(proof)]);
  return true;
}

/** `New goal: <goal> | <steps>` lines from a school reply, at most three. */
export function newGoalsOf(said: string): { goal: string; steps: number }[] {
  return [...said.matchAll(/^New goal:\s*(.+?)\s*\|\s*(\d+)\s*$/gm)]
    .map((match) => ({ goal: match[1].replace(/`/g, "").trim().slice(0, 120), steps: Math.min(12, Math.max(1, Number(match[2]))) }))
    .filter((each) => each.goal !== "")
    .slice(0, 3);
}

/** Adds goals set for `stage`, each with its IEP fields from today. */
export function addStageGoals(folder: string, added: readonly { goal: string; steps: number }[], stage: string, now: Date): Goal[] {
  const today = localDayOf(now.toISOString());
  let made: Goal[] = [];
  updateFileLocked(join(folder, GOALS_FILE), (current: string | null) => {
    const file = goalsFileOf(current ?? "[]");
    if (file === null) {
      warnDamagedGoals(folder);
      return null;
    }
    const goals = file.goals;
    const taken = new Set(goals.map((goal) => goal.id));
    made = added.map((each) => {
      const id = goalIdOf(each.goal, taken);
      taken.add(id);
      return withIep({ id, goal: each.goal, kind: "stage goal", steps: each.steps, done: 0, updated: today, stage }, today);
    });
    return made.length === 0 ? null : `${JSON.stringify([...goals, ...file.unreadable, ...made], null, 2)}\n`;
  });
  return made;
}

/**
 * The one standing goal set `from` somewhere outside the member (step 162: "card",
 * a crew card's "Getting better at"): added once, its words updated in place when
 * the card changes, its progress kept. The member's own goals are never touched.
 */
export function setStandingGoal(folder: string, text: string, kind: string, steps: number, from: string, now: Date): Goal | null {
  const today = localDayOf(now.toISOString());
  let kept: Goal | null = null;
  updateFileLocked(join(folder, GOALS_FILE), (current: string | null) => {
    const file = goalsFileOf(current ?? "[]");
    if (file === null) {
      warnDamagedGoals(folder);
      return null;
    }
    const goals = file.goals;
    const standing = goals.find((goal) => goal.from === from);
    if (standing !== undefined) {
      kept = standing;
      if (standing.goal === text) return null;
      const renamed: Goal = { ...standing, goal: text, kind, updated: today };
      kept = renamed;
      return `${JSON.stringify([...goals.map((goal) => (goal === standing ? renamed : goal)), ...file.unreadable], null, 2)}\n`;
    }
    const added = withIep({ id: goalIdOf(text, new Set(goals.map((goal) => goal.id))), goal: text, kind, steps, done: 0, updated: today, from }, today);
    kept = added;
    return `${JSON.stringify([...goals, ...file.unreadable, added], null, 2)}\n`;
  });
  return kept;
}

/**
 * After a school run: the picked goal moves one step only when the run can
 * point at something real nothing has claimed yet (a creation first, then a
 * passed check, then a real job). Writes the proof and returns it, or null.
 * goals.json is recounted either way, so deleted evidence stops counting.
 */
export function goalsAfterRun(folder: string, member: string, said: string, artifacts: RunArtifacts, crewFile: string | null, now: Date): GoalProof | null {
  const today = now.toISOString().slice(0, 10);
  const proof = standingProofOf(folder, member, crewFile);
  const goals = goalsWithProof(goalsIn(folder), proof);
  const pick = goalPickOf(said);
  const goal = pick === null ? undefined : goals[pick - 1];
  const claimed = new Set(proof.map((each) => `${each.kind}:${each.ref}`));
  const unclaimed = (kind: ProofKind, refs: readonly string[]) => refs.filter((ref) => !claimed.has(`${kind}:${ref}`)).map((ref) => ({ kind, ref }));
  const evidence = [...unclaimed("creation", artifacts.creations), ...unclaimed("exam", artifacts.exams), ...unclaimed("job", artifacts.jobs)][0];
  if (goal === undefined || goal.done >= goal.steps || evidence === undefined) {
    saveGoalsRecounted(folder, member, crewFile);
    return null;
  }
  const notes: Record<ProofKind, string> = {
    creation: `Made ${evidence.ref} at school.`,
    exam: `Passed every task on the role check from ${evidence.ref}.`,
    job: `Used a lesson on a real job (run ${evidence.ref}).`,
  };
  const record: GoalProof = { at: now.toISOString(), goal: goal.id, kind: evidence.kind, ref: evidence.ref, note: notes[evidence.kind] };
  if (!addProof(folder, record)) {
    saveGoalsRecounted(folder, member, crewFile);
    return null;
  }
  saveGoalsRecounted(folder, member, crewFile, { id: goal.id, today });
  return record;
}

function verdictOf(runs: readonly Pick<ExamRun, "score">[]): Verdict {
  if (runs.length < 2) return "not enough yet";
  const [before, newest] = runs.slice(-2);
  return newest.score > before.score ? "better" : newest.score < before.score ? "worse" : "same";
}

/** A series' growth at steady points: the newest checkpoint against the one before (the baseline first), and the newest run against the baseline. */
function seriesGrowthOf(series: ExamSeries): ExamSeries {
  const baseline = series.runs.find((run) => run.kind === "baseline") ?? series.runs[0];
  const byWindow = new Map<string, ExamRun>();
  for (const run of series.runs) if (run.kind === "checkpoint" && run.window !== undefined) byWindow.set(run.window, run);
  const checkpoints = [...byWindow.values()];
  const newest = series.runs.at(-1) as ExamRun;
  return { ...series, verdict: verdictOf([baseline, ...checkpoints]), baseline, checkpoints, sinceBaseline: newest === baseline ? "not enough yet" : verdictOf([baseline, newest]) };
}

/** The member's role-check scores, one series per question set and model, oldest run first, each run marked baseline, checkpoint or progress. */
export function growthOf(name: string, schoolFolder: string = SCHOOL_FOLDER): Growth {
  const none: Growth = { verdict: "not enough yet", comparedOn: null, series: [] };
  if (!MEMBER_NAME.test(name)) return none;
  const checks = markedChecksOf(
    calendarIn(schoolFolder),
    checksIn(join(schoolFolder, name)).filter((check) => typeof check.checks === "string" && typeof check.model === "string" && Number.isFinite(check.score) && Number.isFinite(Date.parse(check.at))),
  );
  const bySet = new Map<string, ExamSeries>();
  for (const check of checks) {
    const key = JSON.stringify([check.checks, check.model]);
    const series = bySet.get(key) ?? { checks: check.checks, model: check.model, runs: [], verdict: "not enough yet" };
    series.runs.push({ at: check.at, score: check.score, passed: check.passed, total: check.total, ...(check.kind !== undefined && { kind: check.kind }), ...(check.window !== undefined && { window: check.window }) });
    bySet.set(key, series);
  }
  const series = [...bySet.values()].map(seriesGrowthOf);
  const newest = checks.at(-1);
  if (newest === undefined) return none;
  const current = series.find((each) => each.checks === newest.checks && each.model === newest.model);
  return { verdict: current?.verdict ?? "not enough yet", comparedOn: { checks: newest.checks, model: newest.model }, series, sinceBaseline: current?.sinceBaseline ?? "not enough yet" };
}

/** One data point against the aim line (from the baseline to the target by the due date). */
export type TrackPoint = { at: string; value: number; aim: number };
/** A goal or a question set followed for the tier rule. `id` is `goal:<id>` or `set:<checks>:<model>`. */
export type Track = { id: string; label: string; points: TrackPoint[] };
export const DECISION_POINTS = 4;
export const QUESTION_SET_TARGET = 100;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function aimAt(atMs: number, from: { ms: number; value: number }, to: { ms: number; value: number }): number {
  if (to.ms <= from.ms || atMs >= to.ms) return to.value;
  return from.value + ((to.value - from.value) * (atMs - from.ms)) / (to.ms - from.ms);
}

/** Every role check after the baseline up to `now`, against a line from the baseline score to 100 three windows later. */
export function questionSetTracksOf(growth: Growth, now: Date): Track[] {
  return growth.series.flatMap((series) => {
    const baseline = series.baseline;
    if (baseline === undefined) return [];
    const from = { ms: Date.parse(baseline.at), value: baseline.score };
    const to = { ms: from.ms + GOAL_DUE_DAYS * DAY_MS, value: QUESTION_SET_TARGET };
    const points = series.runs.filter((run) => Date.parse(run.at) > from.ms && Date.parse(run.at) <= now.getTime()).map((run) => ({ at: run.at, value: run.score, aim: aimAt(Date.parse(run.at), from, to) }));
    return [{ id: `set:${series.checks}:${series.model}`, label: `the role check (set ${series.checks})`, points }];
  });
}

/** Each measured goal, sampled weekly from its baseline day, against a line from its baseline to its target by its due date. */
export function goalTracksOf(goals: readonly Goal[], proof: readonly GoalProof[], now: Date): Track[] {
  return goals.flatMap((goal) => {
    if (typeof goal.baseline !== "number" || goal.baselineAt === undefined || goal.due === undefined) return [];
    const target = goal.target ?? goal.steps;
    const from = { ms: Date.parse(goal.baselineAt), value: goal.baseline };
    const to = { ms: Date.parse(goal.due), value: target };
    const points: TrackPoint[] = [];
    for (let atMs = from.ms + WEEK_MS; atMs <= now.getTime(); atMs += WEEK_MS) {
      const value = Math.min(target, proof.filter((each) => each.goal === goal.id && Date.parse(each.at) <= atMs).length);
      points.push({ at: new Date(atMs).toISOString(), value, aim: aimAt(atMs, from, to) });
    }
    return [{ id: `goal:${goal.id}`, label: `goal "${goal.goal}"`, points }];
  });
}

/** The 4-point rule: all of the last 4 under the line, all on or above it, or neither. */
export function trackStatusOf(track: Track): "below" | "on" | "mixed" | "not enough yet" {
  const last = track.points.slice(-DECISION_POINTS);
  if (last.length < DECISION_POINTS) return "not enough yet";
  if (last.every((point) => point.value < point.aim)) return "below";
  return last.every((point) => point.value >= point.aim) ? "on" : "mixed";
}

const rounded = (value: number) => Math.round(value * 10) / 10;
const pointsInWords = (track: Track) => track.points.slice(-DECISION_POINTS).map((point) => `${rounded(point.value)} vs ${rounded(point.aim)}`).join(", ");

function firstTierOf(at: Date): TierRecord {
  const reason = `Started on tier 1 on ${localDayOf(at.toISOString())}: normal school, no extra help.`;
  return { tier: 1, since: at.toISOString(), reason, because: [], override: null, history: [{ at: at.toISOString(), from: null, to: 1, reason, by: "hub" }] };
}

/** The tier record after looking at the member's tracks. Keani's override pauses automatic moves. */
export function tierAfter(record: TierRecord | undefined, tracks: readonly Track[], at: Date): TierRecord {
  const now = record ?? firstTierOf(at);
  if (now.override !== null) return now;
  const below = tracks.filter((track) => trackStatusOf(track) === "below");
  const move = (to: Tier, reason: string, because: string[]): TierRecord => ({
    ...now,
    tier: to,
    since: at.toISOString(),
    reason,
    because,
    history: [...now.history, { at: at.toISOString(), from: now.tier, to, reason, by: "hub" }],
  });
  if (now.tier === 1) {
    if (below.length === 0) return now;
    return move(2, `Moved to tier 2 (extra help): the last ${DECISION_POINTS} points on ${below.map((track) => track.label).join(" and ")} were all under the aim line (${pointsInWords(below[0])}).`, below.map((track) => track.id));
  }
  const because = [...new Set([...now.because, ...below.map((track) => track.id)])];
  const watched = tracks.filter((track) => because.includes(track.id));
  if (below.length > 0 || !watched.every((track) => trackStatusOf(track) === "on")) return because.length === now.because.length ? now : { ...now, because };
  const why =
    watched.length === 0
      ? "what put them on tier 2 isn't tracked any more (its question set or goal changed), and nothing is under its aim line"
      : `the last ${DECISION_POINTS} points on ${watched.map((track) => track.label).join(" and ")} are back on or above the aim line (${pointsInWords(watched[0])})`;
  return move(1, `Back to tier 1: ${why}.`, []);
}

export function tiersIn(schoolFolder: string): Record<string, TierRecord> {
  try {
    return JSON.parse(readFileSync(join(schoolFolder, TIERS_FILE), "utf8")) as Record<string, TierRecord>;
  } catch {
    return {};
  }
}

/** The member's goal and question-set tracks, from their files. */
export function tracksOf(schoolFolder: string, member: string, crewFile: string | null, now: Date): Track[] {
  const folder = join(schoolFolder, member);
  const proof = standingProofOf(folder, member, crewFile);
  return [...goalTracksOf(goalsWithProof(goalsIn(folder), proof), proof, now), ...questionSetTracksOf(growthOf(member, schoolFolder), now)];
}

export type TierMove = TierChange & { member: string };

/** tiers.json as written, or null when it's damaged (not a JSON object): then nothing may write over it. */
function tiersOfText(current: string | null): Record<string, TierRecord> | null {
  try {
    const tiers = JSON.parse(current ?? "{}") as unknown;
    return typeof tiers === "object" && tiers !== null && !Array.isArray(tiers) ? (tiers as Record<string, TierRecord>) : null;
  } catch {
    return null;
  }
}

const TIERS_DAMAGED = `${TIERS_FILE} is damaged (one typo makes it unreadable); left it as it is so nobody's tier history is lost. Fix it by hand, then try again.`;

/** Fewest single-letter edits from one name to the other. */
function editsBetween(one: string, other: string): number {
  let row = Array.from({ length: other.length + 1 }, (_, index) => index);
  for (let i = 1; i <= one.length; i++) {
    const next = [i];
    for (let j = 1; j <= other.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (one[i - 1] === other[j - 1] ? 0 : 1));
    row = next;
  }
  return row[other.length];
}

const CLOSE_NAME_EDITS_AT_MOST = 2;

/** "No crew member named X. Did you mean Y? Nothing saved." for a name with no shelf, or null when the shelf exists. */
export function unknownMemberLine(schoolFolder: string, member: string): string | null {
  const shelves = shelvesIn(schoolFolder);
  if (shelves.includes(member)) return null;
  const close = shelves.filter((shelf) => editsBetween(shelf, member) <= CLOSE_NAME_EDITS_AT_MOST);
  return `No crew member named ${member}.${close.length === 0 ? "" : ` Did you mean ${close.join(" or ")}?`} Nothing saved.`;
}

/** Runs the tier rule for each member and saves tiers.json; returns the moves made, for Keani's log. */
export function updateTiers(schoolFolder: string, members: readonly string[], crewFile: string | null, now: Date): TierMove[] {
  const tracks = new Map(members.filter((member) => MEMBER_NAME.test(member)).map((member) => [member, tracksOf(schoolFolder, member, crewFile, now)]));
  const moves: TierMove[] = [];
  updateFileLocked(join(schoolFolder, TIERS_FILE), (current: string | null) => {
    const tiers = tiersOfText(current);
    if (tiers === null) {
      process.stderr.write(`${TIERS_DAMAGED}\n`);
      return null;
    }
    for (const [member, memberTracks] of tracks) {
      const before = tiers[member];
      const after = tierAfter(before, memberTracks, now);
      if ((before?.tier ?? 1) !== after.tier) moves.push({ member, ...(after.history.at(-1) as TierChange) });
      tiers[member] = after;
    }
    return `${JSON.stringify(tiers, null, 2)}\n`;
  });
  return moves;
}

/**
 * Keani's call on a member's tier: 1 or 2 holds until "auto" hands it back to
 * the hub, which works the tier out from today's tracks right away. Only names
 * with a shelf (or a tier record) are taken. Returns the line to print.
 */
export function setTierByHand(schoolFolder: string, member: string, call: string, why: string, now: Date, crewFile: string | null = null): string {
  if (!MEMBER_NAME.test(member) || !["1", "2", "auto"].includes(call)) return "Use: npm run crew:tier -- <member> 1|2|auto [why]";
  const unknown = tiersIn(schoolFolder)[member] === undefined ? unknownMemberLine(schoolFolder, member) : null;
  if (unknown !== null) return unknown;
  const tracks = call === "auto" ? tracksOf(schoolFolder, member, crewFile, now) : [];
  let line = "";
  updateFileLocked(join(schoolFolder, TIERS_FILE), (current: string | null) => {
    const tiers = tiersOfText(current);
    if (tiers === null) {
      line = TIERS_DAMAGED;
      return null;
    }
    const record = tiers[member] ?? firstTierOf(now);
    const at = now.toISOString();
    const before = record.override?.tier ?? record.tier;
    if (call === "auto") {
      const reason = `Keani handed the tier back to the hub${why === "" ? "" : `: ${why}`}.`;
      const handedBack = tierAfter({ ...record, override: null, history: [...record.history, { at, from: before, to: record.tier, reason, by: "keani" }] }, tracks, now);
      tiers[member] = handedBack;
      line = `${member}: tier ${handedBack.tier}, set by the hub again.`;
    } else {
      const tier: Tier = call === "2" ? 2 : 1;
      const reason = `Keani set tier ${tier}${why === "" ? "" : `: ${why}`}.`;
      tiers[member] = { ...record, override: { tier, at, why }, history: [...record.history, { at, from: before, to: tier, reason, by: "keani" }] };
      line = `${member}: tier ${tier} until Keani says auto.`;
    }
    return `${JSON.stringify(tiers, null, 2)}\n`;
  });
  return line;
}

const DRILL_LINES_AT_MOST = 3;
const DRILL_CHECKS_LOOKED_AT = 4;

/** Tier 2's short drill: the role-check tasks missed most in the last few checks, then the goals under their line. */
export function drillOf(schoolFolder: string, member: string, because: readonly string[]): string[] {
  const misses = new Map<string, number>();
  for (const check of checksIn(join(schoolFolder, member)).slice(-DRILL_CHECKS_LOOKED_AT)) {
    for (const task of check.tasks) if (!task.pass) misses.set(task.id, (misses.get(task.id) ?? 0) + 1);
  }
  const tasks = ROLE_CHECKS[member] ?? [];
  const practice = [...misses.entries()]
    .sort((one, other) => other[1] - one[1])
    .flatMap(([id]) => {
      const task = tasks.find((each) => each.id === id);
      return task === undefined ? [] : [`Practice "${task.title}": ${task.bar}`];
    });
  const goals = goalsIn(join(schoolFolder, member));
  const goalLines = because.flatMap((id) => {
    const goal = id.startsWith("goal:") ? goals.find((each) => `goal:${each.id}` === id) : undefined;
    return goal === undefined ? [] : [`Move "${goal.goal}" one step this week, with proof you can link.`];
  });
  return [...practice, ...goalLines].slice(0, DRILL_LINES_AT_MOST);
}

/** The last window whose open days ended before `today`, or null before the first. */
export function lastEndedWindowOf(calendar: SchoolCalendar, today: string): CheckWindow | null {
  let ended: CheckWindow | null = null;
  for (let number = 1; windowOf(calendar, number).end < today; number++) ended = windowOf(calendar, number);
  return ended;
}

export function thenVsNowIn(folder: string): ThenVsNow[] {
  return jsonLinesOf(join(folder, THEN_VS_NOW_FILE)).filter(
    (item): item is ThenVsNow => typeof item === "object" && item !== null && ["at", "newer", "older", "why", "model"].every((key) => typeof (item as Record<string, unknown>)[key] === "string") && WINNERS.includes((item as ThenVsNow).winner),
  );
}

/**
 * A member's classroom: goals counted live from standing proof (with it
 * attached and the stuck flag), the exam trend, the latest then-vs-now
 * judgings newest first, and the office's side when it has one: tier (with
 * the drill on tier 2), baselines, window dates and school stage.
 */
export function classroomOf(name: string, schoolFolder: string = SCHOOL_FOLDER, crewFile: string | null = crewFileOf(), now: Date = new Date()): Classroom {
  if (!MEMBER_NAME.test(name)) return { goals: [], exams: growthOf(name, schoolFolder), thenVsNow: [] };
  const folder = join(schoolFolder, name);
  const proof = standingProofOf(folder, name, crewFile);
  const calendar = calendarIn(schoolFolder);
  const today = localDayOf(now.toISOString());
  const exams = growthOf(name, schoolFolder);
  const tier = tiersIn(schoolFolder)[name];
  const tierNow = tier === undefined ? undefined : (tier.override?.tier ?? tier.tier);
  const baselines = exams.series.flatMap((series) => (series.baseline === undefined ? [] : [{ ...series.baseline, checks: series.checks, model: series.model }]));
  const stage = stageOf(schoolFolder, name);
  const stageHistory = stageHistoryIn(schoolFolder, name);
  return {
    goals: goalsWithProof(goalsIn(folder), proof).map((goal) => ({ ...goal, stuck: stuckOf(goal, proof, calendar, today), proof: proof.filter((each) => each.goal === goal.id) })),
    exams,
    thenVsNow: thenVsNowIn(folder).slice(-THEN_VS_NOW_SHOWN).reverse(),
    ...(tier !== undefined && tierNow !== undefined && { tier: { ...tier, now: tierNow, drill: tierNow === 2 ? drillOf(schoolFolder, name, tier.because) : [] } }),
    ...(baselines.length > 0 && { baselines }),
    ...(calendar !== null && { calendar: { startsOn: calendar.startsOn, current: openWindowOn(calendar, today), next: nextWindowAfter(calendar, today) } }),
    ...(stage !== null && { stage }),
    ...(stageHistory.length > 0 && { stageHistory }),
  };
}

/** Crew shelves in the school folder. */
export function shelvesIn(schoolFolder: string): string[] {
  if (!existsSync(schoolFolder)) return [];
  return readdirSync(schoolFolder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() && MEMBER_NAME.test(entry.name) ? [entry.name] : [])).sort();
}

/**
 * One-off move to the office records: the calendar starts today, each
 * member's existing checks get their kind (the first on a set is its
 * baseline), goals get IEP fields measured from standing proof today and the
 * stage they were set in, everyone starts school at Pre-K with what came
 * before written down, and tiers are worked out. Safe to run twice.
 */
export function migrateSchool(schoolFolder: string, crewFile: string | null, now: Date): string[] {
  const today = localDayOf(now.toISOString());
  const calendar = ensureCalendar(schoolFolder, today);
  const members = shelvesIn(schoolFolder);
  for (const member of members) {
    const folder = join(schoolFolder, member);
    const marked = new Map(markedChecksOf(calendar, checksIn(folder)).map((check) => [JSON.stringify([check.at, check.checks, check.model]), check]));
    updateFileLocked(join(folder, "checks.jsonl"), (current: string | null) => {
      if (current === null) return null;
      return current
        .split("\n")
        .map((line) => {
          try {
            const check = JSON.parse(line) as CheckRecord;
            const kind = marked.get(JSON.stringify([check.at, check.checks, check.model]));
            return check.kind !== undefined || kind?.kind === undefined ? line : JSON.stringify({ ...check, kind: kind.kind, ...(kind.window !== undefined && { window: kind.window }) });
          } catch {
            return line;
          }
        })
        .join("\n");
    });
    const checks = checksIn(folder);
    const rules = existsSync(join(folder, "rules.md")) ? readFileSync(join(folder, "rules.md"), "utf8").split("\n").filter((line) => line.startsWith("- ")).length : 0;
    const goals = goalsIn(folder);
    const before =
      checks.length === 0
        ? "no role check yet"
        : `${checks.length} role check${checks.length === 1 ? "" : "s"} (first on ${localDayOf(checks[0].at)}, kept as the baseline)`;
    const stage = startSchool(schoolFolder, member, now, `Started at Pre-K on ${today}, the day the school calendar began. Before this: ${before}, ${rules} rule${rules === 1 ? "" : "s"} in rules.md, ${goals.length} goal${goals.length === 1 ? "" : "s"}. There were no stages before today.`);
    updateFileLocked(join(folder, GOALS_FILE), (current: string | null) => {
      if (current === null) return null;
      return `${JSON.stringify(goalsOfText(current).map((goal) => ({ ...goal, stage: goal.stage ?? stage.name })), null, 2)}\n`;
    });
    saveGoalsRecounted(folder, member, crewFile, undefined, now);
  }
  updateTiers(schoolFolder, members, crewFile, now);
  const tiers = tiersIn(schoolFolder);
  const first = windowOf(calendar, 1);
  return members.map((member) => {
    const growth = growthOf(member, schoolFolder);
    const baselines = growth.series.filter((series) => series.baseline !== undefined).map((series) => `${series.baseline?.score} on ${localDayOf(series.baseline?.at ?? "")}`);
    return `${member}: tier ${tiers[member]?.tier ?? 1}, ${stageOf(schoolFolder, member)?.name}, baseline ${baselines.length === 0 ? "not measured yet" : baselines.join(", ")}; first window ${first.start} to ${first.end}, finalize by ${first.finalizeBy}.`;
  });
}

function main(): void {
  const [first = "", call = "", ...why] = process.argv.slice(2);
  const lines = first === "--migrate" ? migrateSchool(SCHOOL_FOLDER, crewFileOf(), new Date()) : [setTierByHand(SCHOOL_FOLDER, first, call, why.join(" "), new Date(), crewFileOf())];
  for (const line of lines) console.log(line);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
