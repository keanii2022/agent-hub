// Break team A: goals, levels and proof. Each `it.fails` is a real bug that
// flips to a failure (and should become a plain `it`) once it's fixed.
// See docs/break-log/team-a.md for the plain-words write-up.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  GOALS_FILE,
  PROOF_FILE,
  addProof,
  goalsAfterRun,
  goalsIn,
  levelOfUses,
  proofIn,
  provenUsesOf,
  saveGoalsRecounted,
  standingProofOf,
  usesOf,
  type GoalProof,
} from "../../../scripts/crew/goals";
import { saveAfterTask } from "../../../scripts/crew/after-task.mjs";

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const NOW = new Date("2026-12-16T12:00:00Z");

/** A temp crew-school with one member shelf; nothing touches the real data/ or ~/. */
function shelf(member = "hexx"): { school: string; folder: string } {
  const school = mkdtempSync(join(tmpdir(), "break-a-proof-"));
  folders.push(school);
  const folder = join(school, member);
  mkdirSync(folder, { recursive: true });
  return { school, folder };
}

function writeGoals(folder: string, goals: unknown): void {
  writeFileSync(join(folder, GOALS_FILE), typeof goals === "string" ? goals : JSON.stringify(goals, null, 2));
}

function creation(folder: string, slug: string): string {
  mkdirSync(join(folder, "creations", slug), { recursive: true });
  writeFileSync(join(folder, "creations", slug, "notes.md"), "A real piece.\n");
  return `creations/${slug}`;
}

const GOAL = (id: string, steps = 3) => ({ id, goal: `Goal ${id}`, kind: "skill", steps, done: 0, updated: "2026-12-01" });

describe("A1 goals.json with one bad goal", () => {
  it("a recount keeps a goal whose `done` was hand-typed as text instead of dropping it", () => {
    const { folder } = shelf();
    writeGoals(folder, [GOAL("keep-me"), { ...GOAL("typed-by-hand"), done: "1" }]);
    saveGoalsRecounted(folder, "hexx", null, undefined, NOW);
    const ids = (JSON.parse(readFileSync(join(folder, GOALS_FILE), "utf8")) as { id: string }[]).map((goal) => goal.id);
    expect(ids).toContain("typed-by-hand");
  });
});

describe("A2 goals.json that isn't valid JSON", () => {
  it("a recount leaves a broken goals.json alone instead of overwriting it with []", () => {
    const { folder } = shelf();
    const broken = `${JSON.stringify([GOAL("one"), GOAL("two")], null, 2)}\n,`; // one stray comma from a hand edit
    writeGoals(folder, broken);
    saveGoalsRecounted(folder, "hexx", null, undefined, NOW);
    expect(readFileSync(join(folder, GOALS_FILE), "utf8")).toBe(broken);
  });
});

describe("A3 a creation whose name has a praise word in it", () => {
  it("a school run that made creations/solid-cube files its proof", () => {
    const { folder } = shelf();
    writeGoals(folder, [GOAL("model-in-blender")]);
    const ref = creation(folder, "solid-cube");
    const moved = goalsAfterRun(folder, "hexx", "Goal: 1", { creations: [ref], exams: [], jobs: [] }, null, NOW);
    expect(moved).not.toBeNull();
    // goalsAfterRun says the step moved; the proof file has to agree.
    expect(proofIn(folder)).toHaveLength(1);
    expect(goalsIn(folder)[0].done).toBe(1);
  });
});

describe("A4 one piece of evidence on two goals", () => {
  it("the same creation can't move two different goals", () => {
    const { folder } = shelf();
    writeGoals(folder, [GOAL("first"), GOAL("second")]);
    const ref = creation(folder, "chair");
    const proof = (goal: string): GoalProof => ({ at: NOW.toISOString(), goal, kind: "creation", ref, note: `Made ${ref} at school.` });
    expect(addProof(folder, proof("first"))).toBe(true);
    addProof(folder, proof("second"));
    expect(standingProofOf(folder, "hexx", null)).toHaveLength(1);
  });
});

describe("A5 the same USED line filed twice", () => {
  it("a hook that files the same run's reply twice doesn't double the member's level count", () => {
    const { school, folder } = shelf();
    const reply = "Done.\nUSED: boundary testing | tested both sides of 24h";
    saveAfterTask(school, "hexx", "agent-hub", reply, NOW, "run-7", "test the thing");
    saveAfterTask(school, "hexx", "agent-hub", reply, NOW, "run-7", "test the thing");
    expect(provenUsesOf(folder, "hexx", null)).toHaveLength(1);
  });

  it("one reply repeating the same USED line counts once", () => {
    const { school, folder } = shelf();
    const reply = ["USED: boundary testing | a", "USED: boundary testing | a", "USED: boundary testing | a", "USED: boundary testing | a"].join("\n");
    saveAfterTask(school, "hexx", "agent-hub", reply, NOW, "run-8", "test");
    expect(provenUsesOf(folder, "hexx", null)).toHaveLength(1);
  });
});

describe("A6 a USED line pointing at a run that never happened", () => {
  it("a hand-written USED line with a made-up run id isn't proof of a real job", () => {
    const { folder } = shelf();
    const crewFile = join(folder, "..", "crew.json");
    writeFileSync(crewFile, JSON.stringify({ open: {}, agents: { hexx: { history: [] } } }));
    writeFileSync(join(folder, "used.jsonl"), `${JSON.stringify({ lesson: "x", run: "made-up" })}\n`);
    expect(provenUsesOf(folder, "hexx", crewFile)).toEqual([]);
  });
});

describe("A7 a jsonl file whose last line was cut off", () => {
  it("the next USED line still lands after a crash left half a line at the end", () => {
    const { school, folder } = shelf();
    writeFileSync(join(folder, "used.jsonl"), '{"at":"2026-12-15T10:00:00.000Z","lesson":"half'); // no newline: cut off mid-write
    saveAfterTask(school, "hexx", "agent-hub", "USED: boundary testing | it helped", NOW, "run-9", "test");
    expect(provenUsesOf(folder, "hexx", null).map((use) => use.run)).toEqual(["run-9"]);
  });

  it("the next proof record still lands after the proof file was cut off", () => {
    const { folder } = shelf();
    const ref = creation(folder, "lamp");
    writeFileSync(join(folder, PROOF_FILE), '{"at":"2026-12-15T10:00:00.000Z","goal":"g'); // cut off
    addProof(folder, { at: NOW.toISOString(), goal: "g", kind: "creation", ref, note: `Made ${ref} at school.` });
    expect(proofIn(folder)).toHaveLength(1);
  });
});

describe("A8 two goals sharing one id", () => {
  it("two goals with the same id don't both count the same proof", () => {
    const { folder } = shelf();
    writeGoals(folder, [GOAL("same"), { ...GOAL("same"), goal: "A different goal" }]);
    const ref = creation(folder, "mug");
    addProof(folder, { at: NOW.toISOString(), goal: "same", kind: "creation", ref, note: `Made ${ref} at school.` });
    const saved = saveGoalsRecounted(folder, "hexx", null, undefined, NOW);
    expect(saved.reduce((sum, goal) => sum + goal.done, 0)).toBe(1);
  });
});

it("levels stay sane at negative and huge counts", () => {
  expect(levelOfUses(-5).level).toBe(0);
  expect(levelOfUses(1e12).level).toBe(1e6);
});

describe("A6 receipts: once runs are filed, a made-up run id stops counting", () => {
  it("a forged line with a real-looking time doesn't count, and shows as unchecked", () => {
    const { folder } = shelf();
    const crewFile = join(folder, "..", "crew.json");
    writeFileSync(crewFile, JSON.stringify({ open: {}, agents: { hexx: { history: [] } }, filed: { "run-old": "hexx" } }));
    writeFileSync(join(folder, "used.jsonl"), [{ at: NOW.toISOString(), lesson: "x", run: "made-up" }, { at: NOW.toISOString(), lesson: "y", run: "run-old" }].map((line) => JSON.stringify(line)).join("\n") + "\n");
    expect(usesOf(folder, "hexx", crewFile)).toEqual({ proven: [{ at: NOW.toISOString(), run: "run-old" }], unchecked: 1 });
  });

  it("before receipts start (no filed list), old wins still count", () => {
    const { folder } = shelf();
    const crewFile = join(folder, "..", "crew.json");
    writeFileSync(crewFile, JSON.stringify({ open: {}, agents: { hexx: { history: [] } } }));
    writeFileSync(join(folder, "used.jsonl"), `${JSON.stringify({ at: NOW.toISOString(), lesson: "x", run: "trimmed-long-ago" })}\n`);
    expect(usesOf(folder, "hexx", crewFile)).toEqual({ proven: [{ at: NOW.toISOString(), run: "trimmed-long-ago" }], unchecked: 0 });
  });
});
