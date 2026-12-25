import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { goodEndingsIn, goodMoneyEndingsIn, ringActivityOf, type RingActivityInput } from "../../lib/hub/ring-activity";

const NOW = new Date("2026-12-25T12:00:00.000Z");
const quiet: RingActivityInput = { project: "money-crew", running: null, parallelSince: null, finishedAt: [], ownScript: "money:run" };

describe("a ring project's light", () => {
  it("H10: a quiet project is neither running nor done", () => {
    expect(ringActivityOf(quiet)).toEqual({ runningSince: null, doneAt: null });
  });

  it("runs while the clock's job is this project's, and only then", () => {
    const startedAt = "2026-12-25T11:50:00.000Z";
    expect(ringActivityOf({ ...quiet, running: { startedAt, job: { kind: "script", script: "money:run" } } }).runningSince).toBe(startedAt);
    expect(ringActivityOf({ ...quiet, running: { startedAt, job: { kind: "script", script: "crew:school" } } }).runningSince).toBeNull();
    expect(ringActivityOf({ ...quiet, running: { startedAt, job: { kind: "build", project: "boxcutter" } } }).runningSince).toBeNull();
    expect(ringActivityOf({ ...quiet, project: "boxcutter", ownScript: null, running: { startedAt, job: { kind: "build", project: "boxcutter" } } }).runningSince).toBe(startedAt);
    // With no script of its own, a script job is nobody's here.
    expect(ringActivityOf({ ...quiet, ownScript: null, running: { startedAt, job: { kind: "script" } } }).runningSince).toBeNull();
  });

  it("runs while its own parallel run is going", () => {
    expect(ringActivityOf({ ...quiet, parallelSince: "2026-12-25T11:00:00.000Z" }).runningSince).toBe("2026-12-25T11:00:00.000Z");
  });

  it("is done as of its latest good ending", () => {
    expect(ringActivityOf({ ...quiet, finishedAt: ["2026-12-25T09:00:00.000Z", "2026-12-25T10:00:00.000Z", "2026-12-24T10:00:00.000Z"] }).doneAt).toBe("2026-12-25T10:00:00.000Z");
  });
});

describe("where good endings come from", () => {
  let folder: string;
  beforeEach(() => (folder = mkdtempSync(join(tmpdir(), "ring-activity-"))));
  afterEach(() => rmSync(folder, { recursive: true, force: true }));
  const save = (name: string, lines: object[]) => writeFileSync(join(folder, name), lines.map((line) => `${JSON.stringify(line)}\n`).join(""));

  it("H10: only runs that ended well count, never failed, stopped or timed out ones", () => {
    const run = (project: string, outcome: string, at: string) => ({ at, kind: "run_finished", project, job: "clock parallel", outcome, durationMs: 1000 });
    save("hub-log.jsonl", [
      run("boxcutter", "ok", "2026-12-24T10:00:00.000Z"),
      run("boxcutter", "failed", "2026-12-25T10:00:00.000Z"),
      run("garden", "stopped", "2026-12-25T10:00:00.000Z"),
      run("bakery", "timed_out", "2026-12-25T10:00:00.000Z"),
      run("old-one", "ok", "2026-10-01T10:00:00.000Z"),
    ]);
    expect([...goodEndingsIn(folder, NOW)]).toEqual([["boxcutter", ["2026-12-24T10:00:00.000Z"]]]);
  });

  it("H10: a money run that couldn't finish isn't done", () => {
    const move = { lane: "l", laneName: "L", who: "maya", toDo: "t", moved: "m", costUsd: null };
    save("moves.jsonl", [{ ...move, at: "2026-12-24T10:00:00.000Z", ok: true }, { ...move, at: "2026-12-25T10:00:00.000Z", ok: false }]);
    expect(goodMoneyEndingsIn(folder)).toEqual(["2026-12-24T10:00:00.000Z"]);
    expect(goodMoneyEndingsIn(join(folder, "nowhere"))).toEqual([]);
  });
});
