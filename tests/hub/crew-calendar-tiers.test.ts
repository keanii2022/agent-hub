import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { jobTypeOf, saveAfterTask } from "../../scripts/crew/after-task.mjs";
import {
  addProof,
  classroomOf,
  drillOf,
  goalTracksOf,
  migrateSchool,
  proofIn,
  provenUsesOf,
  saveGoalsRecounted,
  setTierByHand,
  stuckOf,
  tierAfter,
  tiersIn,
  updateTiers,
  withIep,
  type Goal,
  type GoalProof,
  type Track,
} from "../../scripts/crew/goals";
import { calendarFrom, calendarIn, checkKindOf, ensureCalendar, isDue, markedChecksOf, tierIn, type CheckRecord } from "../../scripts/crew/role-check";
import { officeRound, rulesEarned, saveCandidates, usedLinesIn } from "../../scripts/crew/school";
import { STAGES, barOf, principalCall, promotionOf, stageHistoryIn, stageNamed, stageOf, startSchool, type Stage } from "../../scripts/crew/stages";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function school(): string {
  const folder = mkdtempSync(join(tmpdir(), "crew-office-"));
  roots.push(folder);
  return folder;
}

function put(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** School starts 2026-12-16; window 1 is 2027-01-13 to 01-19, finalize by 01-21. */
const START = "2026-12-16";
const at = (day: string) => `${day}T18:00:00Z`;
const check = (day: string, score: number, failed: string[] = [], checks = "set-a"): CheckRecord =>
  ({ at: at(day), model: "haiku", checks, lessons: 1, passed: 0, total: 4, score, without: null, costUsd: null, tasks: failed.map((id) => ({ id, pass: false, missed: [], said: "" })) }) as CheckRecord;
const lines = (records: readonly object[]) => `${records.map((record) => JSON.stringify(record)).join("\n")}\n`;

describe("1. school calendar", () => {
  it("lays fixed windows every 4 weeks after the baseline day, each with start, end and finalize-by", () => {
    const calendar = calendarFrom(START);
    expect(calendar.windows.slice(0, 2)).toEqual([
      { id: "window-1", start: "2027-01-13", end: "2027-01-19", finalizeBy: "2027-01-21" },
      { id: "window-2", start: "2027-02-10", end: "2027-02-16", finalizeBy: "2027-02-18" },
    ]);
  });

  it("writes calendar.json once and keeps its start day", () => {
    const root = school();
    ensureCalendar(root, START);
    ensureCalendar(root, "2027-03-01");
    expect(calendarIn(root)?.startsOn).toBe(START);
    expect(JSON.parse(readFileSync(join(root, "calendar.json"), "utf8")).windows.at(-1).start > "2027-03-01").toBe(true);
  });

  it("marks the first check on a set as baseline, in-window ones as checkpoints, a late one only if the window had none, the rest as progress", () => {
    const calendar = calendarFrom(START);
    expect(checkKindOf(calendar, [], at("2026-12-16"))).toEqual({ kind: "baseline" });
    expect(checkKindOf(calendar, [check(START, 50)], at("2027-01-15"))).toEqual({ kind: "checkpoint", window: "window-1" });
    expect(checkKindOf(calendar, [check(START, 50)], at("2027-01-21"))).toEqual({ kind: "checkpoint", window: "window-1" });
    expect(checkKindOf(calendar, [check(START, 50), check("2027-01-15", 60)], at("2027-01-21"))).toEqual({ kind: "progress" });
    expect(checkKindOf(calendar, [check(START, 50)], at("2026-12-28"))).toEqual({ kind: "progress" });
    expect(markedChecksOf(calendar, [check(START, 50), check("2026-12-28", 50, [], "set-b"), check("2027-01-14", 70)]).map((each) => each.kind)).toEqual(["baseline", "baseline", "checkpoint"]);
  });

  it("tier 1 is due at a baseline and once in each window; tier 2 also every week", () => {
    const calendar = calendarFrom(START);
    const checks = [check(START, 50)];
    expect(isDue([], null, new Date(at("2026-12-20")), calendar)).toBe(true);
    expect(isDue(checks, "2026-12-30", new Date(at("2026-12-30")), calendar, 1)).toBe(false);
    expect(isDue(checks, null, new Date(at("2027-01-14")), calendar, 1)).toBe(true);
    expect(isDue([...checks, check("2027-01-14", 60)], null, new Date(at("2027-01-18")), calendar, 1)).toBe(false);
    expect(isDue(checks, null, new Date(at("2026-12-24")), calendar, 2)).toBe(true);
    expect(isDue(checks, null, new Date(at("2026-12-20")), calendar, 2)).toBe(false);
  });
});

describe("2. the has-it rule", () => {
  it("names the job type from the task words, first kind wins", () => {
    expect(jobTypeOf("Mello: review the tests for step 3")).toBe("review");
    expect(jobTypeOf("Hexx: fix the broken build")).toBe("fix");
    expect(jobTypeOf("Hexx: build step 4")).toBe("build");
    expect(jobTypeOf(null)).toBe("general");
  });

  it("files the job type, and a job right after one of Keani's notes on that project needed a fix", () => {
    const root = school();
    const shelf = join(root, "hexx");
    put(join(shelf, "feedback.jsonl"), lines([{ at: "2026-12-16T10:00:00Z", project: "agent-hub", title: "x", stamp: "edit", note: "tighten it" }]));
    saveAfterTask(root, "hexx", "agent-hub", "USED: scope | stayed in scope", new Date("2026-12-16T12:00:00Z"), "run-1", "Hexx: build step 2");
    saveAfterTask(root, "hexx", "approval-desk", "USED: scope | stayed in scope", new Date("2026-12-16T13:00:00Z"), "run-2", "Hexx: build step 5");
    const used = readFileSync(join(shelf, "used.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(used.map((line) => [line.jobType, line.neededFix])).toEqual([["build", true], ["build", false]]);
  });

  it("a note that lands after the job marks it too, and levels count only jobs with no fix", () => {
    const root = school();
    const shelf = join(root, "hexx");
    put(join(shelf, "used.jsonl"), lines([
      { at: "2026-12-10T12:00:00Z", lesson: "scope", rule: "", project: "agent-hub", run: "a", jobType: "build", neededFix: false },
      { at: "2026-12-11T12:00:00Z", lesson: "scope", rule: "", project: "approval-desk", run: "b", jobType: "build", neededFix: false },
    ]));
    put(join(shelf, "feedback.jsonl"), lines([{ at: "2026-12-11T20:00:00Z", project: "approval-desk", title: "x", stamp: "no", note: "wrong file" }]));
    expect(usedLinesIn(shelf).map((line) => line.neededFix)).toEqual([false, true]);
    expect(provenUsesOf(shelf, "hexx", null).map((use) => use.run)).toEqual(["a"]);
  });

  it("moves a lesson to rules only after 2 clean uses on 2 different jobs (from Grade 6 on)", () => {
    const bar = barOf(stageNamed("Grade 6") as Stage);
    const candidates = [{ lesson: "scope", rule: "Stay in scope." }];
    const use = (day: string, jobType: string, project: string, neededFix = false) => ({ at: at(day), lesson: "scope", rule: "", jobType, project, neededFix });
    expect(rulesEarned([], candidates, [use("2026-12-10", "build", "agent-hub"), use("2026-12-11", "build", "agent-hub")], START, bar).rules).toEqual([]);
    expect(rulesEarned([], candidates, [use("2026-12-10", "build", "agent-hub"), use("2026-12-11", "fix", "agent-hub", true)], START, bar).rules).toEqual([]);
    expect(rulesEarned([], candidates, [use("2026-12-10", "build", "agent-hub"), use("2026-12-11", "fix", "agent-hub")], START, bar).rules).toEqual([{ ...candidates[0], promoted: START }]);
    // Pre-K's bar: two uses, a fixed one still counts.
    expect(rulesEarned([], candidates, [use("2026-12-10", "build", "agent-hub"), use("2026-12-11", "build", "agent-hub", true)], START).rules).toHaveLength(1);
  });
});

const tiersTrack = (values: number[], aim: number): Track => ({ id: "set:a:haiku", label: "the role check (set a)", points: values.map((value, index) => ({ at: at(`2027-01-0${index + 1}`), value, aim })) });

describe("3. extra-help tiers", () => {
  it("moves to tier 2 when the last 4 points are all under the aim line, and back when 4 in a row are on it, with plain reasons", () => {
    const start = new Date(at(START));
    const first = tierAfter(undefined, [tiersTrack([80, 40, 40, 40], 70)], start);
    expect(first.tier).toBe(1);
    const second = tierAfter(first, [tiersTrack([80, 40, 40, 40, 40], 70)], new Date(at("2027-01-06")));
    expect(second).toMatchObject({ tier: 2, because: ["set:a:haiku"] });
    expect(second.reason).toContain("the last 4 points on the role check (set a) were all under the aim line (40 vs 70");
    expect(tierAfter(second, [tiersTrack([40, 80, 80, 80], 70)], new Date(at("2027-01-08"))).tier).toBe(2);
    const third = tierAfter(second, [tiersTrack([80, 80, 80, 80], 70)], new Date(at("2027-01-09")));
    expect(third.tier).toBe(1);
    expect(third.reason).toMatch(/^Back to tier 1: /);
    expect(third.history.map((change) => [change.from, change.to, change.by])).toEqual([[null, 1, "hub"], [1, 2, "hub"], [2, 1, "hub"]]);
  });

  it("goal points are weekly, against the line from baseline to target by the due date", () => {
    const goal = withIep({ id: "g", goal: "Ship it", kind: "learning", steps: 4, done: 0, updated: START }, START);
    const points = goalTracksOf([goal], [], new Date(at("2027-01-14")))[0].points;
    expect(points).toHaveLength(4);
    expect(points.every((point) => point.value < point.aim)).toBe(true);
  });

  it("runs automatically from the files, picks a drill from the weakest checks, and Keani's flag wins until auto", () => {
    const root = school();
    ensureCalendar(root, START);
    put(join(root, "hexx", "checks.jsonl"), lines([check(START, 50), ...["2026-12-23", "2026-12-30", "2027-01-06", "2027-01-11"].map((day) => check(day, 25, ["unused-import"]))]));
    expect(updateTiers(root, ["hexx"], null, new Date(at("2026-12-16")))).toEqual([]);
    const moves = updateTiers(root, ["hexx"], null, new Date(at("2027-01-12")));
    expect(moves.map((move) => [move.member, move.from, move.to])).toEqual([["hexx", 1, 2]]);
    expect(tierIn(root, "hexx")).toBe(2);
    expect(drillOf(root, "hexx", ["set:set-a:haiku"])[0]).toMatch(/^Practice "/);
    expect(setTierByHand(root, "hexx", "1", "drills done by hand", new Date(at("2027-01-12")))).toBe("hexx: tier 1 until Keani says auto.");
    expect(tierIn(root, "hexx")).toBe(1);
    expect(updateTiers(root, ["hexx"], null, new Date(at("2027-01-13")))).toEqual([]);
    setTierByHand(root, "hexx", "auto", "", new Date(at("2027-01-13")));
    expect(tierIn(root, "hexx")).toBe(2);
    expect(tiersIn(root).hexx.history.map((change) => change.by)).toEqual(["hub", "hub", "keani", "keani"]);
  });
});

describe("4. IEP goals", () => {
  it("fills baseline, target, measure and due date honestly, and flags a goal stuck after two windows with no move", () => {
    const root = school();
    const folder = join(root, "neo");
    ensureCalendar(root, START);
    put(join(folder, "goals.json"), JSON.stringify([{ goal: "Ship it", kind: "learning", steps: 4, done: 0, updated: START }]));
    const [goal] = saveGoalsRecounted(folder, "neo", null, undefined, new Date(at(START)));
    expect(goal).toMatchObject({ baseline: 0, baselineAt: START, target: 4, due: "2027-03-10", stuck: false });
    expect(goal.measure).toContain("goal-proof.jsonl");
    const calendar = calendarIn(root);
    expect(stuckOf(goal as Goal, [], calendar, "2027-01-25")).toBe(false);
    expect(stuckOf(goal as Goal, [], calendar, "2027-02-19")).toBe(true);
    const moved: GoalProof = { at: at("2027-02-01"), goal: goal.id, kind: "creation", ref: "creations/x", note: "Made creations/x at school." };
    expect(stuckOf(goal as Goal, [moved], calendar, "2027-02-19")).toBe(false);
  });
});

describe("5. proof is a fact with a link", () => {
  it("refuses praise and notes that don't point at the work", () => {
    const folder = join(school(), "neo");
    const proof = (note: string): GoalProof => ({ at: at(START), goal: "g", kind: "creation", ref: "creations/x", note });
    expect(addProof(folder, proof("Did great on this one."))).toBe(false);
    expect(addProof(folder, proof("Made a great creations/x at school."))).toBe(false);
    expect(addProof(folder, proof("Made creations/x at school: a 3-step checklist."))).toBe(true);
    expect(proofIn(folder)).toHaveLength(1);
  });
});

describe("6. the classroom shows the office's side", () => {
  it("adds tier, window dates, stuck flags and stage after the move, and none of them before (the baseline reads from the checks either way)", () => {
    const root = school();
    put(join(root, "neo", "goals.json"), JSON.stringify([{ goal: "Ship it", kind: "learning", steps: 4, done: 0, updated: START }]));
    put(join(root, "neo", "checks.jsonl"), lines([check(START, 50)]));
    const before = classroomOf("neo", root, null, new Date(at(START)));
    expect(["tier", "calendar", "stage", "stageHistory"].filter((key) => key in before)).toEqual([]);
    expect(before.baselines?.map((each) => each.kind)).toEqual(["baseline"]);
    expect(migrateSchool(root, null, new Date(at(START)))[0]).toBe("neo: tier 1, Pre-K, baseline 50 on 2026-12-16; first window 2027-01-13 to 2027-01-19, finalize by 2027-01-21.");
    migrateSchool(root, null, new Date(at(START)));
    const after = classroomOf("neo", root, null, new Date(at(START)));
    expect(after.tier).toMatchObject({ tier: 1, now: 1, drill: [] });
    expect(after.baselines?.map((each) => [each.score, each.kind])).toEqual([[50, "baseline"]]);
    expect(after.calendar).toMatchObject({ startsOn: START, current: null, next: { id: "window-1", start: "2027-01-13" } });
    expect(after.goals[0]).toMatchObject({ stuck: false, baseline: 0, target: 4, stage: "Pre-K" });
    expect(after.stage).toMatchObject({ name: "Pre-K", band: "Early" });
    expect(after.stageHistory).toHaveLength(1);
    expect(readFileSync(join(root, "neo", "checks.jsonl"), "utf8")).toContain('"kind":"baseline"');
  });
});

describe("stages, Pre-K to Mentor", () => {
  it("runs Pre-K, Kindergarten, Grades 1-12, four college years, then the career stages, each in its band", () => {
    expect(STAGES).toHaveLength(3 + 11 + 4 + 4);
    expect([STAGES[0], STAGES[3], STAGES[7], STAGES[10], STAGES[14], STAGES[21]]).toEqual([
      { name: "Pre-K", band: "Early" },
      { name: "Grade 2", band: "Elementary" },
      { name: "Grade 6", band: "Middle" },
      { name: "Grade 9", band: "High" },
      { name: "College Year 1", band: "College" },
      { name: "Mentor", band: "Career" },
    ]);
    expect(barOf(stageNamed("Grade 3") as Stage)).toMatchObject({ uses: 2, jobTypes: 1, fixCounts: false });
    expect(barOf(stageNamed("College Year 2") as Stage)).toMatchObject({ uses: 3, jobTypes: 3 });
    expect(barOf(stageNamed("Mentor") as Stage).sharedRule).toBe(true);
  });

  it("moves up only at a window's end with every goal at target and the bar met, and not while held", () => {
    const stage = { name: "Pre-K", band: "Early" as const, since: at(START) };
    const ready = { windowEnded: "2027-01-19", goalsTotal: 2, goalsAtTarget: 2, barMet: "Stay in scope.", sharedRule: null };
    expect(promotionOf(stage, ready, false)?.to.name).toBe("Kindergarten");
    expect(promotionOf(stage, { ...ready, windowEnded: null }, false)).toBeNull();
    expect(promotionOf(stage, { ...ready, goalsAtTarget: 1 }, false)).toBeNull();
    expect(promotionOf(stage, { ...ready, barMet: null }, false)).toBeNull();
    expect(promotionOf(stage, ready, true)).toBeNull();
    expect(promotionOf({ name: "Senior", band: "Career", since: at(START) }, ready, false)).toBeNull();
    expect(promotionOf({ name: "Senior", band: "Career", since: at(START) }, { ...ready, sharedRule: "Label notes." }, false)?.to.name).toBe("Mentor");
  });

  it("starts once at Pre-K, takes Keani's hold and move-up, and the office round promotes at a window's end", () => {
    const root = school();
    const folder = join(root, "neo");
    ensureCalendar(root, START);
    startSchool(root, "neo", new Date(at(START)), "Started.");
    startSchool(root, "neo", new Date(at("2026-12-17")), "Again.");
    expect(stageHistoryIn(root, "neo")).toHaveLength(1);
    expect(principalCall(root, "neo", "hold", "not yet", new Date(at("2026-12-18")))).toBe("neo stays at Pre-K until released.");
    put(join(folder, "goals.json"), JSON.stringify([{ id: "g", goal: "Make it", kind: "learning", steps: 1, done: 0, updated: START }]));
    put(join(folder, "creations", "x", "a.md"), "x");
    put(join(folder, "goal-proof.jsonl"), lines([{ at: at("2026-12-20"), goal: "g", kind: "creation", ref: "creations/x", note: "Made creations/x at school." }]));
    saveCandidates(folder, [{ lesson: "scope", rule: "Stay in scope." }]);
    put(join(folder, "used.jsonl"), lines([{ at: at("2026-12-21"), lesson: "scope", rule: "", project: "a" }, { at: at("2026-12-22"), lesson: "scope", rule: "", project: "a" }]));
    expect(officeRound(root, ["neo"], null, new Date(at("2027-01-20")))).toEqual([]);
    principalCall(root, "neo", "release", "", new Date(at("2027-01-20")));
    expect(officeRound(root, ["neo"], null, new Date(at("2027-01-20")))[0]).toMatch(/^neo moved up: Pre-K -> Kindergarten\. Window ending 2027-01-19: all 1 goals reached their targets/);
    expect(stageOf(root, "neo")?.name).toBe("Kindergarten");
    expect(officeRound(root, ["neo"], null, new Date(at("2027-01-21")))).toEqual([]);
    expect(principalCall(root, "neo", "up", "earned it", new Date(at("2027-01-22")))).toBe("neo: Kindergarten -> Grade 1.");
    expect(existsSync(join(root, "stage-history.jsonl"))).toBe(true);
  });
});
