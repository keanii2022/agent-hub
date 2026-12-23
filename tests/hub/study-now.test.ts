import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readClockState, type ClockRunning } from "../../scripts/hub/crew-clock";
import { crewMovesTodayOf, readMovesState, saveMoves, EMPTY_MOVES_STATE } from "../../scripts/hub/crew-moves";
import { STUDY_NOW_PER_DAY, startStudyNow, studyNowOf, type StudyNowDoors } from "../../scripts/hub/study-now";

const NOW = new Date(2026, 11, 21, 14, 0, 0);
const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function doorsOf(overrides: Partial<StudyNowDoors> = {}): StudyNowDoors & { started: string[] } {
  const folder = mkdtempSync(join(tmpdir(), "study-now-"));
  folders.push(folder);
  const started: string[] = [];
  return {
    now: NOW,
    clockFile: join(folder, "crew-clock.json"),
    movesFolder: join(folder, "crew-moves"),
    crew: ["sora", "hexx"],
    paused: () => null,
    stillRunning: () => true,
    start: (member) => {
      started.push(member);
      return 4242;
    },
    started,
    ...overrides,
  };
}

describe("Study now: Keani sends one member to class (step 174)", () => {
  it("starts school for that member and marks the crew busy in the clock's own state", () => {
    const doors = doorsOf();
    const answer = startStudyNow(doors, "sora");
    expect(answer).toEqual({ started: true, left: STUDY_NOW_PER_DAY - 1, words: "Sora is off to class." });
    expect(doors.started).toEqual(["sora"]);
    const clock = readClockState(doors.clockFile);
    expect(clock.running?.job).toEqual({ kind: "script", script: "crew:school", member: "sora" });
    expect(clock.running?.pid).toBe(4242);
    expect(clock.studyNow?.taps).toBe(1);
  });

  it("H1: waits while the clock has something running, and says what", () => {
    const doors = doorsOf();
    const running: ClockRunning = { job: { kind: "round", project: "boxcutter" }, startedAt: NOW.toISOString(), pid: null };
    writeFileSync(doors.clockFile, JSON.stringify({ running }));
    expect(startStudyNow(doors, "sora")).toEqual({ started: false, reason: "The crew is busy: an improvement round in boxcutter is still running." });
    expect(studyNowOf(doors).busy).toBe("The crew is busy: an improvement round in boxcutter is still running.");
    expect(doors.started).toEqual([]);
  });

  it("says who's in class, and no one when it's another job or the class has ended", () => {
    const doors = doorsOf();
    expect(studyNowOf(doors).inClass).toBeNull();
    startStudyNow(doors, "sora");
    expect(studyNowOf(doors)).toMatchObject({ inClass: "sora", busy: "Sora is in class right now." });
    expect(studyNowOf({ ...doors, stillRunning: () => false }).inClass).toBeNull();
    writeFileSync(doors.clockFile, JSON.stringify({ running: { job: { kind: "round", project: "boxcutter" }, startedAt: NOW.toISOString(), pid: null } }));
    expect(studyNowOf(doors).inClass).toBeNull();
  });

  it("goes ahead once the clock's last job has ended", () => {
    const doors = doorsOf({ stillRunning: () => false });
    writeFileSync(doors.clockFile, JSON.stringify({ running: { job: { kind: "script", script: "crew:pulse" }, startedAt: NOW.toISOString(), pid: 1 } }));
    expect(startStudyNow(doors, "hexx").started).toBe(true);
  });

  it("waits while the crew is resting, and refuses someone not on the crew", () => {
    expect(startStudyNow(doorsOf({ paused: () => "The crew is resting until 6pm." }), "sora")).toEqual({ started: false, reason: "The crew is resting until 6pm." });
    expect(startStudyNow(doorsOf(), "nobody")).toEqual({ started: false, reason: "No one on the crew by that name." });
  });

  it(`stops after ${STUDY_NOW_PER_DAY} taps a day and starts fresh tomorrow`, () => {
    const doors = doorsOf();
    writeFileSync(doors.clockFile, JSON.stringify({ studyNow: { day: "2026-12-21", taps: STUDY_NOW_PER_DAY } }));
    expect(startStudyNow(doors, "sora")).toEqual({ started: false, reason: `That's all ${STUDY_NOW_PER_DAY} for today. More tomorrow.` });
    expect(studyNowOf(doors).left).toBe(0);
    expect(startStudyNow({ ...doors, now: new Date(2026, 11, 22, 9) }, "sora").started).toBe(true);
  });

  it("counts as their study: a waiting Study pick is done, and a tap with none shows as its own move", () => {
    const doors = doorsOf();
    saveMoves(doors.movesFolder, { ...EMPTY_MOVES_STATE, queue: [{ agent: "sora", move: "study", why: "I want a sharper eye.", chosenAt: NOW.toISOString() }] }, [{ at: NOW.toISOString(), agent: "sora", kind: "chose", move: "study", words: "Study", why: "I want a sharper eye." }]);
    startStudyNow(doors, "sora");
    const moves = readMovesState(doors.movesFolder);
    expect(moves.queue).toEqual([]);
    expect(moves.lastRan.sora?.study).toBe(NOW.toISOString());
    writeFileSync(doors.clockFile, JSON.stringify({ ...JSON.parse(readFileSync(doors.clockFile, "utf8")), running: null }));
    startStudyNow(doors, "hexx");
    const today = crewMovesTodayOf(doors.movesFolder, NOW).members;
    expect(today.sora?.moves[0]).toMatchObject({ words: "Study", status: "ran", why: "I want a sharper eye." });
    expect(today.hexx?.moves[0]).toMatchObject({ words: "Study", status: "ran", reason: "You sent them to class." });
  });
});
