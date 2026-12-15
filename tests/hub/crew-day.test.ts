import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BUILD_WAIT_AT_MOST_MS, EMPTY_CLOCK_STATE, SCHOOL_SCRIPT, nextJob, stuckWordsOf, type ClockRunning, type ClockWorld } from "../../scripts/hub/crew-clock";
import { hubEventsSince, logHubEvent, logSkipOnce } from "../../scripts/hub/hub-events";
import { hubDiaryOf } from "../../scripts/hub/improve-round";
import { crewMembersIn, learnedLineOf, nextMemberOf, schoolArgsOf, trimmedLog } from "../../scripts/crew/school";
import { pulsePushOf } from "../../scripts/hub/pulse";

const folders: string[] = [];
function freshFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "crew-day-"));
  folders.push(folder);
  return folder;
}
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const NOW = new Date(2026, 11, 14, 3, 0);
const pulsed = { ...EMPTY_CLOCK_STATE, lastPulseAt: NOW.toISOString() };
const SCRIPTS = new Set(["money:run", SCHOOL_SCRIPT, "crew:pulse"]);
const world = (buildable: string[], roundable: string[] = []): ClockWorld => ({ buildable, roundable, scripts: SCRIPTS });

describe("the clock's turns", () => {
  it("builds, then gives the next turn to other work even when more is buildable", () => {
    expect(nextJob(pulsed, NOW, world(["boxcutter"]))).toEqual({ kind: "build", project: "boxcutter" });
    const afterBuild = { ...pulsed, lastWasBuild: true };
    expect(nextJob(afterBuild, NOW, world(["boxcutter"]))).toEqual({ kind: "script", script: "money:run" });
  });

  it("goes to school after money, and rounds take their turn with both", () => {
    const afterMoney = { ...pulsed, lastWasBuild: false, lastMoneyAt: NOW.toISOString() };
    expect(nextJob(afterMoney, NOW, world([]))).toEqual({ kind: "script", script: SCHOOL_SCRIPT });
    const afterSchool = { ...afterMoney, lastSchoolAt: new Date(NOW.getTime() + 1000).toISOString() };
    expect(nextJob(afterSchool, NOW, world([], ["agent-hub"]))).toEqual({ kind: "round", project: "agent-hub" });
  });

  it("still builds when nothing else can run", () => {
    const afterBuild = { ...pulsed, lastWasBuild: true };
    expect(nextJob(afterBuild, NOW, { buildable: ["boxcutter"], roundable: [], scripts: new Set(["crew:pulse"]) })).toEqual({ kind: "build", project: "boxcutter" });
  });
});

describe("a stuck run", () => {
  const build: ClockRunning = { job: { kind: "build", project: "boxcutter" }, startedAt: NOW.toISOString(), pid: null };

  it("says plainly why the clock moved on: an ask nobody answered", () => {
    const words = stuckWordsOf(build, NOW, () => ["Run npm test", "Edit app.ts"]);
    expect(words).toContain("boxcutter");
    expect(words).toContain("waiting on your answer (Run npm test and 1 more)");
  });

  it("or that it ran too long, and keeps waiting before that", () => {
    expect(stuckWordsOf(build, new Date(NOW.getTime() + 10 * 60 * 1000), () => [])).toBeNull();
    expect(stuckWordsOf(build, new Date(NOW.getTime() + BUILD_WAIT_AT_MOST_MS), () => [])).toContain("still going after 90 minutes");
  });

  it("never calls a script stuck", () => {
    expect(stuckWordsOf({ job: { kind: "script", script: "money:run" }, startedAt: NOW.toISOString(), pid: 1 }, new Date(NOW.getTime() + BUILD_WAIT_AT_MOST_MS * 2), () => [])).toBeNull();
  });
});

describe("the hub diary", () => {
  it("keeps events and tells a skip once per quiet spell", () => {
    const chats = join(freshFolder(), "chats");
    logHubEvent(chats, { at: NOW.toISOString(), kind: "asked", project: "boxcutter", words: "Run npm test" });
    expect(logSkipOnce(chats, "boxcutter", "Skipped building boxcutter.", NOW, 60_000)).toBe(true);
    expect(logSkipOnce(chats, "boxcutter", "Skipped building boxcutter.", new Date(NOW.getTime() + 1000), 60_000)).toBe(false);
    expect(logSkipOnce(chats, "boxcutter", "Skipped building boxcutter.", new Date(NOW.getTime() + 120_000), 60_000)).toBe(true);
    expect(hubEventsSince(chats, new Date(NOW.getTime() - 1), ["skipped"])).toHaveLength(2);
    expect(hubEventsSince(chats, new Date(NOW.getTime() - 1))).toHaveLength(3);
  });

  it("sums up what asked and stalled most, for agent-hub's rounds", () => {
    const at = NOW.toISOString();
    const diary = hubDiaryOf([
      { at, kind: "asked", project: "boxcutter", words: "Run npm test" },
      { at, kind: "asked", project: "boxcutter", words: "Run npm test" },
      { at, kind: "timed_out", project: "demo-day", words: "Edit x" },
      { at, kind: "skipped", project: "boxcutter", words: "Skipped while you were away" },
    ]);
    expect(diary).toContain("2× boxcutter: Run npm test");
    expect(diary).toContain("1× demo-day: Edit x");
    expect(diary).toContain("Skipped while you were away");
    expect(hubDiaryOf([])).toBe("");
  });
});

describe("crew school", () => {
  it("finds the crew from the agent files and takes turns", () => {
    const agents = freshFolder();
    writeFileSync(join(agents, "sora.md"), '---\nname: sora\ndescription: Sora, the Designer.\ncrew: "build"\nrole: "Designer"\n---\n');
    writeFileSync(join(agents, "maya.md"), '---\nname: maya\ndescription: Maya, the Researcher.\ncrew: "build"\nrole: "Researcher"\n---\n');
    writeFileSync(join(agents, "helper.md"), "---\nname: helper\ndescription: not crew\n---\n");
    const members = crewMembersIn(agents);
    expect(members.map((member) => member.name)).toEqual(["maya", "sora"]);
    expect(nextMemberOf(members, { runs: 0, last: {} })?.name).toBe("maya");
    expect(nextMemberOf(members, { runs: 1, last: { maya: NOW.toISOString() } })?.name).toBe("sora");
  });

  it("writes only to the member's own shelf and keeps no shell", () => {
    const args = schoolArgsOf({ name: "sora", role: "Designer", job: "x" }, "learn", "/shelf/sora", "/chats");
    expect(args[args.indexOf("--settings") + 1]).toContain("/shelf/sora");
    expect(args.slice(args.indexOf("--disallowedTools"))).toContain("Bash");
    expect(args.slice(args.indexOf("--allowedTools"), args.indexOf("--disallowedTools"))).not.toContain("Bash");
  });

  it("moves the oldest log entries aside instead of losing them", () => {
    const shelf = freshFolder();
    mkdirSync(shelf, { recursive: true });
    const entry = (n: number) => `## 2026-12-${n} topic ${n}\n${"x".repeat(5000)}\n`;
    const whole = Array.from({ length: 20 }, (_, n) => entry(n + 1)).join("");
    writeFileSync(join(shelf, "learned.md"), whole);
    trimmedLog(shelf);
    const kept = readFileSync(join(shelf, "learned.md"), "utf8");
    const older = readFileSync(join(shelf, "learned-older.md"), "utf8");
    expect(kept.length).toBeLessThan(whole.length);
    expect(kept.startsWith("## ")).toBe(true);
    expect(older + kept).toBe(whole);
  });

  it("reads the line for the owner", () => {
    expect(learnedLineOf("done\nLEARNED: how color contrast works")).toBe("how color contrast works");
    expect(learnedLineOf("nothing")).toBeNull();
  });
});

describe("the 2-hour update reaches the phone", () => {
  const pulse = { at: "2026-12-14T22:00:00Z", checks: [], crew: ["Hexx built step 4 in boxcutter"], crewMore: 0, commitsToday: [] };

  it("says what the crew did", () => {
    expect(pulsePushOf(pulse)).toEqual({ title: "Crew update", body: "Hexx built step 4 in boxcutter", house: "" });
  });

  it("leads with skips so you see what waits on you", () => {
    const push = pulsePushOf({ ...pulse, skipped: ["Skipped building demo-day: 2 asks waiting.", "older"] });
    expect(push.title).toBe("Crew update: 2 skipped");
    expect(push.body).toContain("Skipped building demo-day");
    expect(push.body).not.toContain("older");
  });
});
