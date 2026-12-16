// A crew member's goals, and the proof behind every step. A step counts only
// while the thing that earned it still exists: a creation on the shelf, a role
// check passed in full, or a real job that left a USED line. goals.json keeps
// `done` for older readers, but it is always recounted from goal-proof.jsonl.

import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CREW_FILE_DEFAULT, CREW_FILE_VARIABLE } from "../../config/houses";
import { updateFileLocked } from "./safe-write.mjs";

const HUB_FOLDER = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCHOOL_FOLDER = join(HUB_FOLDER, "data", "crew-school");
export const GOALS_FILE = "goals.json";
export const PROOF_FILE = "goal-proof.jsonl";
const CHECKS_FILE = "checks.jsonl";
const USED_FILE = "used.jsonl";
const ID_LETTERS_AT_MOST = 40;
/** The crew hook files USED lines just after it closes the run, so a line can land a little after `ended`. */
const USED_LINE_GRACE_MS = 5 * 60 * 1000;

export type Goal = { id: string; goal: string; kind: string; steps: number; done: number; updated: string };
export type ProofKind = "job" | "creation" | "exam";
/** One step on one goal. `ref` is a crew.json run id, a creations/<slug> path, or a checks.jsonl `at`. */
export type GoalProof = { at: string; goal: string; kind: ProofKind; ref: string; note: string };
/** What a school run can point at: new creations/<slug> paths, passing check `at`s, crew.json run ids. */
export type RunArtifacts = { creations: string[]; exams: string[]; jobs: string[] };
export type ClassroomGoal = Goal & { proof: GoalProof[] };
export type Classroom = { goals: ClassroomGoal[] };

type CrewRun = { id?: unknown; who?: unknown; started?: unknown; ended?: unknown };

const PROOF_KINDS: readonly ProofKind[] = ["job", "creation", "exam"];
const CREATION_REF = /^creations\/(?!\.\.?$)[\w.-]+$/;
const MEMBER_NAME = /^[a-z][a-z0-9-]*$/;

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

function goalsOfText(text: string | null): Goal[] {
  let list: unknown;
  try {
    list = JSON.parse(text ?? "");
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const goals = list.filter((item): item is Omit<Goal, "id"> & { id?: unknown } => typeof item?.goal === "string" && Number.isFinite(item?.steps) && Number.isFinite(item?.done));
  const taken = new Set(goals.flatMap((item) => (typeof item.id === "string" && item.id !== "" ? [item.id] : [])));
  return goals.map((item) => {
    if (typeof item.id === "string" && item.id !== "") return { ...item, id: item.id };
    const id = goalIdOf(item.goal, taken);
    taken.add(id);
    return { ...item, id };
  });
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

function crewRunsOf(crewFile: string | null, member: string): CrewRun[] {
  if (crewFile === null || !existsSync(crewFile)) return [];
  try {
    const data = JSON.parse(readFileSync(crewFile, "utf8")) as { open?: Record<string, CrewRun>; agents?: Record<string, { history?: CrewRun[] }> };
    const history = data.agents?.[member]?.history;
    return [...Object.values(data.open ?? {}), ...(Array.isArray(history) ? history : [])].filter((run) => run?.who === member && typeof run.id === "string");
  } catch {
    return [];
  }
}

/** Finished crew.json runs for the member that left a USED line on the shelf while they ran. */
export function jobsWithUsedLinesOf(folder: string, member: string, crewFile: string | null): string[] {
  const usedAt = jsonLinesOf(join(folder, USED_FILE)).flatMap((item) => {
    const at = Date.parse(String((item as { at?: unknown })?.at));
    return Number.isFinite(at) ? [at] : [];
  });
  return crewRunsOf(crewFile, member).flatMap((run) => {
    if (typeof run.started !== "number" || typeof run.ended !== "number") return [];
    const from = run.started * 1000;
    const to = run.ended * 1000 + USED_LINE_GRACE_MS;
    return usedAt.some((at) => at >= from && at <= to) ? [run.id as string] : [];
  });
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

/** Proof that still stands, one record per goal and thing pointed at. */
export function standingProofOf(folder: string, member: string, crewFile: string | null): GoalProof[] {
  const seen = new Set<string>();
  return proofIn(folder).filter((proof) => {
    const key = JSON.stringify([proof.goal, proof.kind, proof.ref]);
    if (seen.has(key) || !proofStands(folder, member, proof, crewFile)) return false;
    seen.add(key);
    return true;
  });
}

/** Each goal's `done` recounted from standing proof, never past its steps. */
export function goalsWithProof(goals: readonly Goal[], proof: readonly GoalProof[]): Goal[] {
  return goals.map((goal) => ({ ...goal, done: Math.min(goal.steps, proof.filter((each) => each.goal === goal.id).length) }));
}

/** Rewrites goals.json under its lock: ids kept, `done` recounted, `movedId` dated `today`. */
export function saveGoalsRecounted(folder: string, member: string, crewFile: string | null, moved?: { id: string; today: string }): Goal[] {
  const proof = standingProofOf(folder, member, crewFile);
  let saved: Goal[] = [];
  updateFileLocked(join(folder, GOALS_FILE), (current: string | null) => {
    if (current === null) return null;
    saved = goalsWithProof(goalsOfText(current), proof).map((goal) => (moved !== undefined && goal.id === moved.id ? { ...goal, updated: moved.today } : goal));
    return `${JSON.stringify(saved, null, 2)}\n`;
  });
  return saved;
}

export function addProof(folder: string, proof: GoalProof): void {
  updateFileLocked(join(folder, PROOF_FILE), (current: string | null) => `${current ?? ""}${JSON.stringify(proof)}\n`);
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
  addProof(folder, record);
  saveGoalsRecounted(folder, member, crewFile, { id: goal.id, today });
  return record;
}

/** A member's goals for the classroom: done counted live from standing proof, with that proof attached. */
export function classroomOf(name: string, schoolFolder: string = SCHOOL_FOLDER, crewFile: string | null = crewFileOf()): Classroom {
  if (!MEMBER_NAME.test(name)) return { goals: [] };
  const folder = join(schoolFolder, name);
  const proof = standingProofOf(folder, name, crewFile);
  return {
    goals: goalsWithProof(goalsIn(folder), proof).map((goal) => ({ ...goal, proof: proof.filter((each) => each.goal === goal.id) })),
  };
}
