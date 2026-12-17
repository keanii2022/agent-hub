// Break team B: the school calendar, the crew clock and report day, on fake
// dates in a temp school folder. Each `it.fails` is a real bug
// (docs/break-log/team-b.md); it flips to a failure once the bug is fixed.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runReportDay } from "../../../scripts/crew/report-day";
import { CHECK_MODEL, calendarFrom, calendarIn, checksVersionOf, ensureCalendar, openWindowOn, runRoleChecks } from "../../../scripts/crew/role-check";
import { growthOf } from "../../../scripts/crew/goals";
import { ROLE_CHECKS } from "../../../config/role-checks";
import type { OfficeWorld } from "../../../scripts/crew/office";
import type { CompareWorld } from "../../../scripts/crew/then-vs-now";
import { EMPTY_CLOCK_STATE, REPORT_DAY_SCRIPT, nextJob, startedState, type ClockWorld } from "../../../scripts/hub/crew-clock";
import type { PushPayload } from "../../../scripts/hub/push";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function school(): string {
  const root = mkdtempSync(join(tmpdir(), "break-b-calendar-"));
  roots.push(root);
  return root;
}

function put(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

const officeWorld = (root: string, now: Date): OfficeWorld => ({ schoolFolder: root, crewFile: null, now, roleOf: () => "Builder" });
const compareWorld = (root: string, now: Date): CompareWorld => ({
  schoolFolder: root,
  now,
  agentFileOf: (member) => `---\nname: ${member}\n---\nYou are ${member}.`,
  roleOf: () => "Builder",
  ask: () => ({ said: "Winner: A\nWhy: stub.", costUsd: 0, failure: null }),
  coin: () => true,
});

/** A school that started 2026-12-16 with one member: window 1 is Jan 13-19 (finalize by Jan 21), window 2 Feb 10-16 (by Feb 18). */
function startedSchool(): string {
  const root = school();
  put(join(root, "calendar.json"), `${JSON.stringify(calendarFrom("2026-12-16"), null, 2)}\n`);
  mkdirSync(join(root, "hexx"));
  return root;
}

describe("B1: a damaged calendar.json", () => {
  it.fails("keeps the school's real start day instead of quietly restarting school today", () => {
    const root = startedSchool();
    const text = readFileSync(join(root, "calendar.json"), "utf8");
    // Cut off mid-file (a full disk, a crash, a bad hand edit).
    put(join(root, "calendar.json"), text.slice(0, 200));
    const kept = ensureCalendar(root, "2027-02-01");
    expect(kept.startsOn).toBe("2026-12-16");
    expect(calendarIn(root)?.startsOn).toBe("2026-12-16");
  });
});

describe("B14: hand edits to the window dates", () => {
  it.fails("moves a window Keani pushed back a week, or says it can't", () => {
    const root = startedSchool();
    const calendar = JSON.parse(readFileSync(join(root, "calendar.json"), "utf8"));
    // Away Jan 13-19: Keani moves window 1 a week later in the file.
    calendar.windows[0] = { id: "window-1", start: "2027-01-20", end: "2027-01-26", finalizeBy: "2027-01-28" };
    put(join(root, "calendar.json"), JSON.stringify(calendar, null, 2));
    expect(openWindowOn(calendarIn(root)!, "2027-01-14")).toBeNull();
  });
});

describe("B13: report day run twice for the same window", () => {
  it.fails("sends the phone push once", async () => {
    const root = startedSchool();
    const pushed: PushPayload[] = [];
    const push = async (payload: PushPayload) => void pushed.push(payload);
    const first = new Date("2027-01-22T18:00:00Z");
    await runReportDay({ office: officeWorld(root, first), compare: compareWorld(root, first), push });
    const later = new Date("2027-01-22T21:00:00Z");
    await runReportDay({ office: officeWorld(root, later), compare: compareWorld(root, later), push });
    expect(pushed).toHaveLength(1);
  });
});

describe("B11: the clock marks report day done when it starts it", () => {
  it.fails("tries report day again when the run it started didn't finish", () => {
    const world: ClockWorld = { buildable: [], roundable: [], scripts: new Set([REPORT_DAY_SCRIPT]), closedWindow: "window-1" };
    const now = new Date("2027-01-22T18:00:00Z");
    const job = nextJob(EMPTY_CLOCK_STATE, now, world);
    expect(job).toEqual({ kind: "script", script: REPORT_DAY_SCRIPT });
    // The run crashes right away (a damaged shelf, a push error): nothing was filed.
    const afterCrash = { ...startedState(EMPTY_CLOCK_STATE, job!, now, 4242, world), running: null };
    expect(nextJob(afterCrash, new Date("2027-01-22T19:00:00Z"), world)).toEqual({ kind: "script", script: REPORT_DAY_SCRIPT });
  });
});

describe("B12: the Mac off through two windows", () => {
  it.fails("still files window 1's report day when it wakes after window 2 closed", async () => {
    const root = startedSchool();
    const now = new Date("2027-02-20T18:00:00Z");
    const said = await runReportDay({ office: officeWorld(root, now), compare: compareWorld(root, now), push: async () => {} });
    expect(said.join("\n")).toContain("window-1");
  });
});

describe("B5: a long role-check history", () => {
  it.fails("keeps the baseline when checks.jsonl hits its size cap", () => {
    const root = startedSchool();
    const folder = join(root, "hexx");
    const version = checksVersionOf(ROLE_CHECKS.hexx);
    const run = (at: string, score: number, kind: string, window?: string) => ({ at, model: CHECK_MODEL, checks: version, lessons: 0, passed: 1, total: 4, score, without: null, costUsd: null, kind, ...(window && { window }), tasks: [{ id: "t", pass: false, missed: [], said: "x".repeat(2000) }] });
    // Years of weekly tier-2 checks: just under the 4 MB cap, baseline first.
    const history = [run("2026-12-16T18:00:00Z", 10, "baseline"), ...Array.from({ length: 1990 }, (_, at) => run(new Date(Date.parse("2026-12-17T18:00:00Z") + at * 900_000).toISOString(), 50, "progress"))];
    put(join(folder, "checks.jsonl"), `${history.map((line) => JSON.stringify(line)).join("\n")}\n`);
    const now = new Date("2027-01-14T18:00:00Z");
    runRoleChecks({ schoolFolder: root, now, members: ["hexx"], agentFileOf: () => "---\nname: hexx\n---\nYou are hexx.", ask: () => ({ said: "stub answer", costUsd: 0, failure: null }) });
    const baseline = growthOf("hexx", root).series.find((series) => series.checks === version)?.baseline;
    expect(baseline?.at).toBe("2026-12-16T18:00:00Z");
  });
});
