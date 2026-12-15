import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { reportIssue } from "../../lib/hub/call-log";
import { fixedPushOf, markReport, nextNewReportOf, reportIdOf, reportsOf } from "../../lib/hub/issue-status";
import { EMPTY_CLOCK_STATE, nextJob, tickClock, type ClockDoors, type ClockState } from "../../scripts/hub/crew-clock";
import { finishFix, fixPromptOf, fixVerdictOf } from "../../scripts/hub/fix-report";
import { houseNotePath } from "../../scripts/hub/house-notes";
import { crewGroupOf, crewMovesIn } from "../../scripts/hub/pulse";

const folders: string[] = [];
function freshFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "issue-status-"));
  folders.push(folder);
  return folder;
}
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const FIRST = new Date("2026-12-15T08:00:00.000Z");
const SECOND = new Date("2026-12-15T09:00:00.000Z");

function twoReports(data: string): { first: string; second: string } {
  reportIssue(data, { text: "Voice not working", screen: "hall-call" }, FIRST);
  reportIssue(data, { text: "Mail list is empty", screen: "home" }, SECOND);
  return { first: reportIdOf(FIRST.toISOString()), second: reportIdOf(SECOND.toISOString()) };
}

describe("problem report status (step 123)", () => {
  it("starts every report as new, old ones included, newest first", () => {
    const data = freshFolder();
    const { first, second } = twoReports(data);
    expect(reportsOf(data).map(({ id, status, text }) => ({ id, status, text }))).toEqual([
      { id: second, status: "new", text: "Mail list is empty" },
      { id: first, status: "new", text: "Voice not working" },
    ]);
  });

  it("keeps each report's status and plain note beside the log", () => {
    const data = freshFolder();
    const { first } = twoReports(data);
    markReport(data, first, "picked up", "Hexx is\n on it.", SECOND);
    expect(reportsOf(data).find((report) => report.id === first)).toMatchObject({ status: "picked up", note: "Hexx is on it.", markedAt: SECOND.toISOString() });
    markReport(data, first, "fixed", "Mic opens again.", SECOND, "abc1234");
    const fixed = reportsOf(data).find((report) => report.id === first)!;
    expect(fixed).toMatchObject({ status: "fixed", note: "Mic opens again.", commit: "abc1234" });
    expect(fixedPushOf(fixed)).toEqual({ title: "Your report got fixed", body: '"Voice not working": Mic opens again.', house: "" });
  });

  it("picks up the oldest new report first, skipping ones already looked at", () => {
    const data = freshFolder();
    const { first, second } = twoReports(data);
    expect(nextNewReportOf(data)?.id).toBe(first);
    markReport(data, first, "picked up", "Hexx is on it.");
    expect(nextNewReportOf(data)?.id).toBe(second);
    markReport(data, second, "needs you", "Needs a key.");
    expect(nextNewReportOf(data)).toBeUndefined();
  });
});

describe("the clock picks up reports", () => {
  const now = new Date(2026, 11, 15, 10);
  const pulsed: ClockState = { ...EMPTY_CLOCK_STATE, lastPulseAt: now.toISOString() };
  const busyWorld = { buildable: ["approval-desk"], roundable: [], scripts: new Set(["crew:school", "money:run", "crew:pulse"]), crewCount: 3 };

  it("fixes a new report before school, builds and money, but after a due pulse", () => {
    expect(nextJob(pulsed, now, { ...busyWorld, newReport: "r1" })).toEqual({ kind: "fix", report: "r1" });
    expect(nextJob(pulsed, now, busyWorld)).toEqual({ kind: "script", script: "crew:school" });
    expect(nextJob(EMPTY_CLOCK_STATE, now, { ...busyWorld, newReport: "r1" })).toEqual({ kind: "script", script: "crew:pulse" });
  });

  function doorsFor(overrides: Partial<ClockDoors>): { doors: ClockDoors; saved: ClockState[]; fixes: string[]; ended: number } {
    const fake = { saved: [] as ClockState[], fixes: [] as string[], ended: 0, doors: undefined as unknown as ClockDoors };
    fake.doors = {
      now,
      state: pulsed,
      world: () => ({ ...busyWorld, newReport: "r1" }),
      resting: () => null,
      stillRunning: () => false,
      startBuild: () => ({ started: true }),
      startRound: () => ({ started: true }),
      startScript: () => 1,
      startFix: (report) => {
        fake.fixes.push(report);
        return { started: true };
      },
      fixEnded: () => {
        fake.ended += 1;
      },
      save: (state) => fake.saved.push(state),
      ...overrides,
    };
    return fake;
  }

  it("starts Hexx on the report and leaves the other turns alone", () => {
    const fake = doorsFor({});
    expect(tickClock(fake.doors)).toMatchObject({ outcome: "started", job: { kind: "fix", report: "r1" } });
    expect(fake.fixes).toEqual(["r1"]);
    expect(fake.saved.at(-1)).toEqual({ ...pulsed, running: { job: { kind: "fix", report: "r1" }, startedAt: now.toISOString(), pid: null } });
  });

  it("waits while the crew window is paused", () => {
    const fake = doorsFor({ resting: () => "The crew is resting." });
    expect(tickClock(fake.doors).outcome).toBe("resting");
    expect(fake.fixes).toEqual([]);
  });

  it("marks the report once its run ends, and not while it runs", () => {
    const running = { job: { kind: "fix" as const, report: "r1" }, startedAt: now.toISOString(), pid: null };
    const busy = doorsFor({ state: { ...pulsed, running }, stillRunning: () => true });
    expect(tickClock(busy.doors).outcome).toBe("busy");
    expect(busy.ended).toBe(0);
    const done = doorsFor({ state: { ...pulsed, running }, world: () => busyWorld });
    tickClock(done.doors);
    expect(done.ended).toBe(1);
  });
});

describe("finishing a fix", () => {
  function startedFix(chats: string, report: string): void {
    mkdirSync(chats, { recursive: true });
    writeFileSync(houseNotePath(chats, "agent-hub", ".fix.started.json"), JSON.stringify({ runId: "run", startedAt: FIRST.toISOString(), pid: 1, report, worktree: "/nowhere", base: "base" }));
    writeFileSync(houseNotePath(chats, "agent-hub", ".fix.done.json"), JSON.stringify({ runId: "run", exitCode: 0 }));
  }
  const streamWith = (chats: string, words: string) =>
    writeFileSync(houseNotePath(chats, "agent-hub", ".fix.stream.jsonl"), `${JSON.stringify({ type: "result", result: words })}\n`);

  it("marks fixed with the commit when the run left one", () => {
    const data = freshFolder();
    const chats = join(data, "chats");
    const { first } = twoReports(data);
    markReport(data, first, "picked up", "Hexx is on it.");
    startedFix(chats, first);
    streamWith(chats, "Done.\n**FIXED:** the mic never reopened after a mute; it does now.");
    const git = (args: readonly string[]) => (args[0] === "rev-list" ? "1\n" : "abc1234\n");
    expect(finishFix(chats, SECOND, git)).toEqual({ fixed: true, words: 'Fixed your report "Voice not working": the mic never reopened after a mute; it does now. (abc1234).' });
    expect(reportsOf(data).find((report) => report.id === first)).toMatchObject({ status: "fixed", commit: "abc1234" });
    // Already marked: the next tick leaves it alone.
    expect(finishFix(chats, SECOND, git)).toBeNull();
  });

  it("marks needs you with the run's why when nothing was committed", () => {
    const data = freshFolder();
    const chats = join(data, "chats");
    const { first } = twoReports(data);
    markReport(data, first, "picked up", "Hexx is on it.");
    startedFix(chats, first);
    streamWith(chats, "NEEDS YOU: the voice key ran out.");
    const git = (args: readonly string[]) => (args[0] === "rev-list" ? "0\n" : "base\n");
    expect(finishFix(chats, SECOND, git)?.fixed).toBe(false);
    expect(reportsOf(data).find((report) => report.id === first)).toMatchObject({ status: "needs you", note: "the voice key ran out." });
  });

  it("reads the run's verdict and builds a prompt with the report's moments", () => {
    expect(fixVerdictOf("blah\nFIXED: one\nNEEDS YOU: two")).toEqual({ fixed: false, note: "two" });
    expect(fixVerdictOf("no verdict")).toBeNull();
    const prompt = fixPromptOf({ at: FIRST.toISOString(), text: "Voice not working", screen: "hall-call", recent: [{ at: "x", kind: "tap", button: "Call" }] }, "fix/r1");
    expect(prompt).toContain('"Voice not working"');
    expect(prompt).toContain('"button":"Call"');
    expect(prompt).toContain("fix/r1");
  });

  it("shows fixed reports in what the crew did", () => {
    const line = `2026-12-15T09:30:00.000Z ${JSON.stringify({ outcome: "fixed", words: 'Fixed your report "Voice not working": mic fixed (abc1234).' })}`;
    expect(crewMovesIn(line, FIRST, new Date("2026-12-15T10:00:00Z"))).toEqual(['Fixed your report "Voice not working": mic fixed (abc1234).']);
    expect(crewGroupOf("Started Hexx on your problem report.")).toBe("Picked up your problem report");
  });
});
