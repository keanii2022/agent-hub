// Break team B: the office (report cards, lifelong folder, conference,
// retention). Each `it.fails` is a real bug (docs/break-log/team-b.md).
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { classroomOf } from "../../../scripts/crew/goals";
import { conferenceOf, conferenceParagraphOf, fileRecords, latestReportCardIn, reportCardOf, saveTranscript, type OfficeWorld, type StageRecord } from "../../../scripts/crew/office";
import { runReportDay } from "../../../scripts/crew/report-day";
import type { CompareWorld } from "../../../scripts/crew/then-vs-now";

const roots: string[] = [];
const savedTz = process.env.TZ;
afterEach(() => {
  process.env.TZ = savedTz;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function school(): string {
  const root = mkdtempSync(join(tmpdir(), "break-b-office-"));
  roots.push(root);
  return root;
}

function put(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

const lines = (items: readonly object[]) => `${items.map((item) => JSON.stringify(item)).join("\n")}\n`;
const officeWorld = (root: string, now: Date): OfficeWorld => ({ schoolFolder: root, crewFile: null, now, roleOf: () => "Builder" });
const compareWorld = (root: string, now: Date): CompareWorld => ({
  schoolFolder: root,
  now,
  agentFileOf: (member) => `---\nname: ${member}\n---\nYou are ${member}.`,
  roleOf: () => "Builder",
  ask: () => ({ said: "Winner: A\nWhy: stub.", costUsd: 0, failure: null }),
  coin: () => true,
});

/** A member with one goal and one creation that backs a step of it. */
function student(root: string, member: string, goal: object, proofAt: string): string {
  const folder = join(root, member);
  put(join(folder, "creations", "chair", "chair.md"), "A chair.");
  put(join(folder, "goals.json"), JSON.stringify([goal]));
  put(join(folder, "goal-proof.jsonl"), lines([{ at: proofAt, goal: "chair", kind: "creation", ref: "creations/chair", note: "Made creations/chair." }]));
  return folder;
}

describe("B4: transcript.jsonl with one damaged line", () => {
  it.fails("keeps that stage's line instead of dropping it from the lifelong record", () => {
    const root = school();
    const folder = join(root, "hexx");
    const record = (stage: string, from: string, to: string | null): StageRecord => ({ stage, band: "Early", from, to, goalsMet: [], bestWork: [], card: "Window 1: 1 meeting", updated: from });
    const kinder = JSON.stringify(record("Kindergarten", "2027-02-01T00:00:00Z", "2027-03-01T00:00:00Z"));
    // Half a line, the way a full disk or a hand edit leaves it.
    put(join(folder, "transcript.jsonl"), `${JSON.stringify(record("Pre-K", "2027-01-01T00:00:00Z", "2027-02-01T00:00:00Z"))}\n${kinder.slice(0, -10)}\n`);
    saveTranscript(folder, record("Grade 1", "2027-03-01T00:00:00Z", null), []);
    expect(readFileSync(join(folder, "transcript.jsonl"), "utf8")).toContain("Kindergarten");
  });
});

describe("B6: report day files the card for the wrong four weeks", () => {
  it.fails("on window 1's report day, the card covers the four weeks that closed with window 1", async () => {
    const root = school();
    put(join(root, "calendar.json"), JSON.stringify({ startsOn: "2026-12-16" }));
    const folder = student(root, "hexx", { id: "chair", goal: "Model a chair", kind: "learning", steps: 4, done: 0, updated: "2026-12-20" }, "2026-12-20T18:00:00Z");
    // Window 1 is Jan 13 to 19, finalize by Jan 21; the clock runs report day on Jan 22.
    const now = new Date("2027-01-22T20:00:00Z");
    const said = await runReportDay({ office: officeWorld(root, now), compare: compareWorld(root, now), push: async () => {} });
    expect(said[0]).toContain("window-1");
    const card = latestReportCardIn(folder);
    expect(card?.window.name).toBe("Window 1");
    expect(card?.goals[0].stepsThisWindow).toBe(1);
  });
});

describe("B7: the conference and the stuck flag disagree", () => {
  it.fails("names a goal the hub flagged stuck (no movement in two windows)", () => {
    const root = school();
    put(join(root, "calendar.json"), JSON.stringify({ startsOn: "2026-10-01" }));
    // 1 of 4 done before its baseline, then nothing through windows 1 and 2.
    student(root, "hexx", { id: "chair", goal: "Model a chair", kind: "learning", steps: 4, done: 1, updated: "2026-10-03", baseline: 1, baselineAt: "2026-10-03", target: 4, due: "2026-12-26" }, "2026-10-02T18:00:00Z");
    const now = new Date("2026-12-16T18:00:00Z");
    expect(classroomOf("hexx", root, null, now).goals[0].stuck).toBe(true);
    const text = conferenceOf(officeWorld(root, now));
    expect(text).not.toContain("Nothing stuck right now");
    expect(text).toContain("Model a chair");
  });
});

describe("B17: a goal past its due date", () => {
  it.fails("is called out on the conference", () => {
    const root = school();
    put(join(root, "calendar.json"), JSON.stringify({ startsOn: "2026-10-01" }));
    student(root, "hexx", { id: "chair", goal: "Model a chair", kind: "learning", steps: 4, done: 1, updated: "2026-10-03", baseline: 0, baselineAt: "2026-10-01", target: 4, due: "2026-11-15" }, "2026-12-10T18:00:00Z");
    const text = conferenceOf(officeWorld(root, new Date("2026-12-16T18:00:00Z")));
    expect(text).toMatch(/past due|overdue|was due|late/i);
  });
});

describe("B8: a member with no goals", () => {
  it.fails("isn't told every goal is done", () => {
    const root = school();
    mkdirSync(join(root, "sora"));
    const text = conferenceOf(officeWorld(root, new Date("2026-12-16T18:00:00Z")));
    expect(text).toContain("Sora");
    expect(text).not.toContain("Every goal is done");
  });
});

describe("B20: the read-aloud conference eats symbols that carry meaning", () => {
  it.fails("keeps '90%' and 'C++' sayable instead of dropping them", () => {
    const root = school();
    const goal = { id: "chair", goal: "Get the C++ check to 90%", kind: "learning", steps: 4, done: 1, updated: "2026-12-10" };
    student(root, "hexx", goal, "2026-12-10T18:00:00Z");
    const world = officeWorld(root, new Date("2026-12-16T18:00:00Z"));
    const room = classroomOf("hexx", root, null, world.now);
    const text = conferenceParagraphOf("hexx", reportCardOf("hexx", world, room), room);
    expect(text).toMatch(/90 ?(%|percent)/);
    expect(text).toMatch(/C\+\+|C plus plus/);
  });
});

describe("B16: folder and handoff dates use the UTC day", () => {
  it.fails("stamps folder.md with the Mac's own day (Los Angeles, 8pm Jan 21)", () => {
    process.env.TZ = "America/Los_Angeles";
    const root = school();
    const folder = student(root, "hexx", { id: "chair", goal: "Model a chair", kind: "learning", steps: 4, done: 1, updated: "2026-12-10" }, "2026-12-10T18:00:00Z");
    fileRecords(officeWorld(root, new Date("2027-01-22T04:00:00Z")));
    expect(readFileSync(join(folder, "folder.md"), "utf8")).toContain("Updated 2027-01-21");
  });
});
