import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ClockRunning } from "../../scripts/hub/crew-clock";
import { crewMovesTodayOf, saveMoves, EMPTY_MOVES_STATE } from "../../scripts/hub/crew-moves";
import { classLeftOf, claudeRunEndOf, jobEndOf, jobEndsSince, jobOutcomesOf, logJobEnd, scriptEndOf } from "../../scripts/hub/job-ends";

const STARTED = "2026-12-28T17:00:00.000Z";
const ENDED = "2026-12-28T17:09:00.000Z";
const running: ClockRunning = { job: { kind: "script", script: "crew:school", member: "sora" }, startedAt: STARTED, pid: 77 };
const left = (tail: string, exitCode: number | null = 0) => ({ pid: 77, startedAt: STARTED, exitCode, finishedAt: ENDED, tail });
const folders: string[] = [];
const newFolder = () => {
  const folder = mkdtempSync(join(tmpdir(), "job-ends-"));
  folders.push(folder);
  return folder;
};
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("how a script the clock started ended (step 189)", () => {
  it("H12: tells what a class learned and made, without files or Notion words", () => {
    const line = "crew school: sora learned Light needs a cause., made creations/one-lamp/one-lamp.svg, creations/one-lamp/why-it-works.md Notion updated.\n";
    expect(scriptEndOf(left(line), running)).toEqual({ how: "finished", words: "Learned: Light needs a cause. Made: one lamp, why it works.", at: ENDED });
    expect(classLeftOf("crew school: sora studied (missing: no creation)")).toEqual({ member: "sora", learned: null, made: [] });
  });

  it("H10: a class that saved nothing, a crash and a limit never read as finished", () => {
    expect(scriptEndOf(left("crew school: sora made nothing this time, so nothing was saved (exit 1)."), running).how).toBe("failed");
    expect(scriptEndOf(left("TypeError: nope\n    at main (school.ts:1:1)\n", 1), running)).toMatchObject({ how: "failed", words: "It stopped with an error." });
    expect(scriptEndOf(left("You've hit your weekly limit · resets Friday", 1), running)).toMatchObject({ how: "failed", words: "Claude's limit ran out before it finished." });
    expect(scriptEndOf({ pid: 77, startedAt: STARTED }, running)).toMatchObject({ how: "failed", words: "It stopped partway, before it could say why." });
  });

  it("H10: a run that only skipped its work says it had nothing to do", () => {
    const end = scriptEndOf(left('jobs: skipped, 40 already waiting at "Draft ready".\nboxcutter: skipped, 12 already waiting.'), running);
    expect(end.how).toBe("nothing");
    expect(end.words).toContain("40 already waiting");
    expect(scriptEndOf(left("2026-12-28T17:09:00.000Z The Mac is on battery, so the crew sits this one out."), running)).toMatchObject({ how: "nothing", words: "The Mac is on battery, so the crew sits this one out." });
  });

  it("H10: says it doesn't know when what's left belongs to another run, or nothing is left", () => {
    expect(scriptEndOf({ ...left("fine"), pid: 78 }, running).how).toBe("unseen");
    expect(scriptEndOf(null, running).how).toBe("unseen");
  });

  it("the carrier keeps the exit code and the last words, and still passes them on", () => {
    const doneFile = join(newFolder(), "done.json");
    const ran = spawnSync(process.execPath, ["scripts/hub/carry-script.mjs", JSON.stringify({ command: [process.execPath, "-e", "console.log('said it'); process.exit(3)"], doneFile })], { encoding: "utf8" });
    expect(ran.stdout).toBe("said it\n");
    expect(JSON.parse(readFileSync(doneFile, "utf8"))).toMatchObject({ pid: ran.pid, exitCode: 3, tail: "said it\n" });
  });
});

describe("how a Claude run the clock started ended (step 189)", () => {
  const stream = (result: string, isError = false) => JSON.stringify({ type: "result", is_error: isError, result });
  const run = (ended: object | null, words = "", isError = false) => ({ startedAt: STARTED, ended: ended as never, stream: stream(words, isError), log: "" });

  it("keeps its closing words when it finished", () => {
    expect(claudeRunEndOf(run({ runId: "a", exitCode: 0, finishedAt: ENDED }, "Did: the menu works on small screens.\nLeft: nothing."), running)).toEqual({ how: "finished", words: "Did: the menu works on small screens. Left: nothing.", at: ENDED });
  });

  it("H10: says when it ran out of time, was stopped, hit a limit or failed", () => {
    expect(claudeRunEndOf(run({ runId: "a", exitCode: null, stopped: "timeout" }), running).how).toBe("out of time");
    expect(claudeRunEndOf(run({ runId: "a", exitCode: null, stopped: "owner" }), running).how).toBe("stopped");
    expect(claudeRunEndOf(run({ runId: "a", exitCode: 1 }, "You've hit your weekly limit · resets Friday", true), running).words).toBe("Claude's limit ran out before it finished.");
    // Claude can close with an error and still exit fine.
    expect(claudeRunEndOf(run({ runId: "a", exitCode: 0 }, "A payment is past due.", true), running)).toMatchObject({ how: "failed", words: "A payment is past due." });
    expect(claudeRunEndOf(run(null), running).how).toBe("failed");
  });

  it("H10: a newer run's files never speak for an older job", () => {
    expect(claudeRunEndOf({ ...run({ runId: "a", exitCode: 0 }, "Done."), startedAt: "2026-12-28T19:00:00.000Z" }, running).how).toBe("unseen");
  });
});

describe("the Jobs tab's rows (step 189)", () => {
  it("a job shows it's working, then how it ended before the clock has noticed, then the end the clock wrote down", () => {
    const folder = newFolder();
    const places = { chatsFolder: join(folder, "chats"), clockFile: join(folder, "crew-clock.json"), movesFolder: join(folder, "crew-moves") };
    mkdirSync(places.chatsFolder);
    const now = new Date("2026-12-28T17:10:00.000Z");
    const since = new Date(now.getTime() - 3_600_000);
    saveMoves(places.movesFolder, EMPTY_MOVES_STATE, [{ at: STARTED, agent: "sora", kind: "ran", move: "study", words: "Study", reason: "You sent them to class." }]);
    const rowOf = (runs: ClockRunning | null, going: boolean) => crewMovesTodayOf(places.movesFolder, now, [], jobOutcomesOf(places, runs, () => going, since)).members.sora.moves[0];
    expect(rowOf(running, true)).toMatchObject({ status: "ran", running: true });
    writeFileSync(join(folder, "crew-clock.script.json"), JSON.stringify(left("crew school: sora learned Light needs a cause.")));
    expect(rowOf(running, false).end).toMatchObject({ how: "finished", words: "Learned: Light needs a cause." });
    expect(rowOf(null, false).end).toBeUndefined();
    logJobEnd(places.movesFolder, running, jobEndOf(places.chatsFolder, places.clockFile, running));
    expect(rowOf(null, false).end).toMatchObject({ how: "finished", at: ENDED });
    expect(jobEndsSince(places.movesFolder, since)).toHaveLength(1);
  });
});
