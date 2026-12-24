import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { classroomOf, goalIdOf, goalsAfterRun, goalsIn, jobsWithUsedLinesOf, levelOfUses, passingExamsOf, proofIn, provenUsesOf, type RunArtifacts } from "../../scripts/crew/goals";
import { newCreationsOf } from "../../scripts/crew/school";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function shelf(): { school: string; folder: string; crewFile: string } {
  const school = mkdtempSync(join(tmpdir(), "crew-goals-"));
  roots.push(school);
  const folder = join(school, "neo");
  mkdirSync(folder, { recursive: true });
  return { school, folder, crewFile: join(school, "crew.json") };
}

function put(folder: string, path: string, text: string): void {
  mkdirSync(dirname(join(folder, path)), { recursive: true });
  writeFileSync(join(folder, path), text);
}

const goals = [
  { goal: "Learn spaced repetition", kind: "learning", steps: 4, done: 0, updated: "2026-12-01" },
  { goal: "Write 3 stories", kind: "my own growth", steps: 3, done: 0, updated: "2026-12-01" },
];
const nothing: RunArtifacts = { creations: [], exams: [], jobs: [] };
const now = new Date("2026-12-16T12:00:00Z");
const stored = (folder: string) => JSON.parse(readFileSync(join(folder, "goals.json"), "utf8")) as { id: string; done: number; updated: string }[];

describe("crew goals move only with proof", () => {
  it("doesn't move a goal when the study log grows but nothing real was made", () => {
    const { folder, crewFile } = shelf();
    put(folder, "goals.json", JSON.stringify(goals));
    put(folder, "learned.md", "## 2026-12-16 spacing\nLearned spacing.\n");
    expect(goalsAfterRun(folder, "neo", "Goal: 1", nothing, crewFile, now)).toBeNull();
    expect(stored(folder)[0].done).toBe(0);
    expect(proofIn(folder)).toEqual([]);
  });

  it("moves the picked goal on a new creation and writes the proof", () => {
    const { folder, crewFile } = shelf();
    put(folder, "goals.json", JSON.stringify(goals));
    put(folder, "creations/leitner/box.svg", "<svg/>");
    const proof = goalsAfterRun(folder, "neo", "Goal: 1", { ...nothing, creations: ["creations/leitner"] }, crewFile, now);
    expect(proof).toMatchObject({ goal: "learn-spaced-repetition", kind: "creation", ref: "creations/leitner" });
    expect(proofIn(folder)).toEqual([proof]);
    expect(stored(folder)[0]).toMatchObject({ id: "learn-spaced-repetition", done: 1, updated: "2026-12-16" });
    expect(stored(folder)[1]).toMatchObject({ id: "write-3-stories", done: 0 });
  });

  it("won't claim the same thing twice, and no pick means no move", () => {
    const { folder, crewFile } = shelf();
    put(folder, "goals.json", JSON.stringify(goals));
    put(folder, "creations/leitner/box.svg", "<svg/>");
    const made = { ...nothing, creations: ["creations/leitner"] };
    goalsAfterRun(folder, "neo", "Goal: 1", made, crewFile, now);
    expect(goalsAfterRun(folder, "neo", "Goal: 2", made, crewFile, now)).toBeNull();
    expect(goalsAfterRun(folder, "neo", "Goal: none", made, crewFile, now)).toBeNull();
    expect(stored(folder).map((goal) => goal.done)).toEqual([1, 0]);
  });

  it("stops counting a step once its evidence is deleted", () => {
    const { school, folder, crewFile } = shelf();
    put(folder, "goals.json", JSON.stringify(goals));
    put(folder, "creations/leitner/box.svg", "<svg/>");
    goalsAfterRun(folder, "neo", "Goal: 1", { ...nothing, creations: ["creations/leitner"] }, crewFile, now);
    rmSync(join(folder, "creations", "leitner"), { recursive: true });
    expect(classroomOf("neo", school, crewFile).goals[0]).toMatchObject({ done: 0, proof: [] });
    goalsAfterRun(folder, "neo", "Goal: none", nothing, crewFile, now);
    expect(stored(folder)[0].done).toBe(0);
  });

  it("keeps proof on its goal when the list is reordered", () => {
    const { school, folder, crewFile } = shelf();
    put(folder, "goals.json", JSON.stringify(goals));
    put(folder, "creations/leitner/box.svg", "<svg/>");
    goalsAfterRun(folder, "neo", "Goal: 1", { ...nothing, creations: ["creations/leitner"] }, crewFile, now);
    put(folder, "goals.json", JSON.stringify([...stored(folder)].reverse()));
    const room = classroomOf("neo", school, crewFile).goals;
    expect(room.map((goal) => [goal.id, goal.done])).toEqual([["write-3-stories", 0], ["learn-spaced-repetition", 1]]);
    expect(room[1].proof).toHaveLength(1);
  });

  it("counts a fully passed check and a real job with a USED line, nothing less", () => {
    const { folder, crewFile } = shelf();
    put(folder, "checks.jsonl", [{ at: "2026-12-16T08:00:00Z", passed: 4, total: 4 }, { at: "2026-12-16T09:00:00Z", passed: 3, total: 4 }].map((line) => JSON.stringify(line)).join("\n"));
    expect(passingExamsOf(folder)).toEqual(["2026-12-16T08:00:00Z"]);
    const started = Date.parse("2026-12-16T10:00:00Z") / 1000;
    const run = (id: string, offset: number) => ({ id, who: "neo", started: started + offset, ended: started + offset + 600 });
    writeFileSync(crewFile, JSON.stringify({ open: {}, agents: { neo: { history: [run("used", 0), run("quiet", 7200)] } } }));
    put(folder, "used.jsonl", `${JSON.stringify({ at: "2026-12-16T10:10:30Z", lesson: "spacing", how: "spaced it" })}\n`);
    expect(jobsWithUsedLinesOf(folder, "neo", crewFile)).toEqual(["used"]);
    expect(jobsWithUsedLinesOf(folder, "neo", null)).toEqual([]);
  });

  it("levels only from proven uses: 0 uses is level 0, then 1, 4, 9 uses", () => {
    expect([0, 1, 3, 4, 8, 9, 16].map((uses) => levelOfUses(uses).level)).toEqual([0, 1, 1, 2, 2, 3, 4]);
    expect(levelOfUses(0)).toEqual({ level: 0, levelStartsAt: 0, nextLevelAt: 1 });
    expect(levelOfUses(5)).toEqual({ level: 2, levelStartsAt: 4, nextLevelAt: 9 });
    const { folder, crewFile } = shelf();
    expect(provenUsesOf(folder, "neo", crewFile)).toEqual([]);
  });

  it("counts a USED line only while its run is real: a carried run id, or a finished crew.json run it landed in", () => {
    const { folder, crewFile } = shelf();
    const started = Date.parse("2026-12-16T10:00:00Z") / 1000;
    const finished = { id: "kept", who: "neo", started, ended: started + 600 };
    writeFileSync(crewFile, JSON.stringify({ open: { live: { id: "live", who: "neo", started: started + 3600 } }, agents: { neo: { history: [finished] } } }));
    const line = (at: string, run?: string) => JSON.stringify({ at, lesson: "spacing", how: "spaced it", ...(run === undefined ? {} : { run }) });
    put(folder, "used.jsonl", [line("2026-12-16T10:05:00Z"), line("2026-12-16T09:00:00Z", "run-9"), line("2026-12-15T10:05:00Z"), line("2026-12-16T11:05:00Z"), JSON.stringify({ at: "2026-12-16T09:30:00Z", lesson: "other", how: "none; it was blocked", run: "run-10" }), "not json"].join("\n"));
    expect(provenUsesOf(folder, "neo", crewFile)).toEqual([
      { at: "2026-12-16T10:05:00Z", run: "kept" },
      { at: "2026-12-16T09:00:00Z", run: "run-9" },
    ]);
    writeFileSync(crewFile, JSON.stringify({ open: {}, agents: { neo: { history: [] } } }));
    expect(provenUsesOf(folder, "neo", crewFile)).toEqual([{ at: "2026-12-16T09:00:00Z", run: "run-9" }]);
  });

  it("gives older goals an id from their words, and a different one for a twin", () => {
    const { folder } = shelf();
    put(folder, "goals.json", JSON.stringify([goals[0], goals[0], { ...goals[1], id: "kept" }]));
    expect(goalsIn(folder).map((goal) => goal.id)).toEqual(["learn-spaced-repetition", "learn-spaced-repetition-2", "kept"]);
    expect(goalIdOf("!!!", new Set())).toBe("goal");
  });

  it("finds only creation folders the run started", () => {
    const before = new Map([["creations/old/a.md", "1"], ["learned.md", "1"]]);
    expect(newCreationsOf(before, ["creations/old/b.md", "creations/new/x.md", "creations/new/y.png"])).toEqual(["creations/new"]);
  });

  it("refuses a name that could leave the school folder", () => {
    const { school, crewFile } = shelf();
    expect(classroomOf("../neo", school, crewFile)).toEqual({ goals: [], exams: { verdict: "not enough yet", comparedOn: null, series: [] }, thenVsNow: [] });
  });
});
