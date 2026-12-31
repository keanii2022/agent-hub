import { describe, expect, it } from "vitest";
import { askWhyOf, checkpointWordsOf, studyNowWordsOf, crewListOf, dayFeedOf, dayRecapOf, debriefChangesOf, debriefMetaOf, noDebriefWordsOf, frameAt, hallRowsOf, moveStatusWordsOf, onceFrameAt, moveLookOf, quietWordsOf, recapSentenceOf, lessonsUsedWordsOf, recentJobsOf, levelWordsOf, reportCardWordsOf, currentGoalOf, testScoreWordsOf, timesWordOf } from "../../phone/versions/stage/crew-words.js";
import { lineKeyOf } from "../../phone/versions/stage/chat-motion.js";

const CREW = ["hexx", "sora"];

describe("the crew ring's plain logic", () => {
  it("stands everyone as a sprite when the hub has no crew bodies yet", () => {
    expect(crewListOf(null, CREW)).toEqual([
      { agent: "hexx", body: null },
      { agent: "sora", body: null },
    ]);
    expect(crewListOf({ error: "not found" }, CREW)).toEqual(crewListOf(null, CREW));
  });

  it("uses a 3D body only where one is made, in either answer shape", () => {
    const list = [
      { agent: "sora", name: "Sora", body: "/bodies/sora.glb", frame: "/f.png" },
      { agent: "hexx", name: "Hexx", body: null, frame: "/f.png" },
    ];
    expect(crewListOf(list, CREW)).toEqual([
      { agent: "hexx", body: null },
      { agent: "sora", body: "/bodies/sora.glb" },
    ]);
    expect(crewListOf({ crew: list }, CREW)).toEqual(crewListOf(list, CREW));
  });

  it("steps through a sheet at its rate and loops, out of step by phase", () => {
    expect(frameAt(0, 8, 12)).toBe(0);
    expect(frameAt(1, 8, 12)).toBe(8);
    expect(frameAt(1.5, 8, 12)).toBe(0);
    expect(frameAt(0, 8, 12, 5)).toBe(5);
    expect(frameAt(-3, 8, 12)).toBe(0);
  });

  it("plays a once-sheet then holds its last frame", () => {
    expect(onceFrameAt(0.5, 14, 12)).toBe(7);
    expect(onceFrameAt(9, 14, 12)).toBe(11);
  });

  it("says where someone is in class, from real classroom data only", () => {
    expect(levelWordsOf({ level: 2, exams: { verdict: "better" } })).toBe("Level 2 · getting better ↑");
    expect(levelWordsOf({ level: 0, exams: { verdict: "not enough yet" } })).toBe("New");
    expect(levelWordsOf({ level: 1 })).toBe("Level 1");
    expect(levelWordsOf(undefined)).toBe("Not in class yet");
  });

  it("shows the unfinished goal that's furthest along", () => {
    const goals = [{ goal: "done one", steps: 5, done: 5 }, { goal: "early", steps: 4, done: 1 }, { goal: "close", steps: 5, done: 4 }];
    expect(currentGoalOf({ goals })?.goal).toBe("close");
    expect(currentGoalOf({ goals: [goals[0]] })).toBeNull();
    expect(currentGoalOf(undefined)).toBeNull();
  });

  it("says how the judged tests came out in plain words", () => {
    expect(testScoreWordsOf({ agent: "hexx", trained: 2, blank: 1, bothBad: 0 })).toBe("Training won 2 · Plain won 1 · Both bad 0");
    expect(testScoreWordsOf({ agent: "hexx", trained: 0, blank: 0, bothBad: 0 })).toBe("None judged yet");
    expect(testScoreWordsOf(undefined)).toBe("None judged yet");
  });

  it("calls a report card next until its day comes, then last", () => {
    const day = (iso: string) => iso.slice(5, 10);
    expect(reportCardWordsOf("2027-01-13T08:00:00.000Z", new Date("2026-12-22T12:00:00Z"), day)).toBe("Next report card 01-13");
    expect(reportCardWordsOf("2027-01-13T08:00:00.000Z", new Date("2027-01-14T12:00:00Z"), day)).toBe("Last report card 01-13");
    expect(reportCardWordsOf(undefined, new Date(), day)).toBeNull();
  });

  it("reads the school calendar as the next or open checkpoint", () => {
    const day = (iso: string) => iso.slice(5);
    expect(checkpointWordsOf({ start: "2026-12-20", end: "2026-12-22", open: true }, day)).toBe("Checkpoint open till 12-22");
    expect(checkpointWordsOf({ start: "2026-12-20", end: "2026-12-22", open: false }, day)).toBe("Next checkpoint 12-20");
    expect(checkpointWordsOf(undefined, day)).toBeNull();
  });

  it("lists recent jobs newest first, one line per project with the lessons used on it", () => {
    const payoffs = [
      { lesson: "a", title: "Test pyramid", project: "boxcutter", at: "2026-12-10T10:00:00Z" },
      { lesson: "b", title: "", project: null, at: "2026-12-12T10:00:00Z" },
      { lesson: "c", title: "Bad", project: "x", at: "not a time" },
      { lesson: "d", title: "Fake clock", project: "boxcutter", at: "2026-12-11T10:00:00Z" },
      { lesson: "a", title: "Test pyramid", project: "boxcutter", at: "2026-12-09T10:00:00Z" },
    ];
    expect(recentJobsOf(payoffs, ["boxcutter", "money-crew", "agent-hub"], ["agent-hub"])).toEqual([
      { words: "Worked on a job", at: "2026-12-12T10:00:00Z", lessons: ["b"] },
      { words: "Worked on boxcutter", at: "2026-12-11T10:00:00Z", lessons: ["Fake clock", "Test pyramid"] },
      { words: "Last on money-crew", at: null, lessons: [] },
    ]);
    expect(lessonsUsedWordsOf(["Fake clock", "Test pyramid"])).toBe("Used from school: Fake clock · Test pyramid");
    expect(lessonsUsedWordsOf([])).toBeNull();
  });

  it("gathers the hall in one row on a wide screen and two on a phone", () => {
    expect(hallRowsOf(3, 10)).toEqual({ rows: 1, spots: [{ x: -1, row: 0 }, { x: 0, row: 0 }, { x: 1, row: 0 }] });
    const phone = hallRowsOf(10, 5);
    expect(phone.rows).toBe(2);
    expect(phone.spots.filter((spot: { row: number }) => spot.row === 0)).toHaveLength(5);
    expect(phone.spots[0]).toEqual({ x: -1, row: 1 });
  });
});

describe("picked moves in plain words (step 170)", () => {
  it("says quiet ticks cost no Claude, and how often Claude was asked", () => {
    expect(quietWordsOf(0, 0)).toBe("0 quiet ticks, no Claude used");
    expect(quietWordsOf(1, 1)).toBe("1 quiet tick, no Claude used · picked with Claude once");
    expect(quietWordsOf(12, 3)).toBe("12 quiet ticks, no Claude used · picked with Claude 3 times");
    expect(moveStatusWordsOf({ status: "waiting" })).toBe("Waiting its turn");
    expect(moveStatusWordsOf({ status: "turned down" })).toBe("Turned down");
    // The clock only knows it started one, so it never says it got done.
    expect(moveStatusWordsOf({ status: "ran" })).toBe("Started");
    expect(moveStatusWordsOf({ status: "ran", running: true })).toBe("Working now");
    expect(moveStatusWordsOf({ status: "ran", end: { how: "finished" } })).toBe("Finished");
    expect(moveStatusWordsOf({ status: "ran", end: { how: "failed" } })).toBe("Didn't finish");
    expect(moveLookOf({ status: "ran", end: { how: "failed" } })).toBe("bad");
    expect(moveLookOf({ status: "ran", end: { how: "nothing" } })).toBe("ran");
  });

});

describe("the Study now button in plain words (step 174)", () => {
  it("says how many taps are left, or why it can't go yet", () => {
    expect(studyNowWordsOf("Sora", { left: 2, busy: null }, null)).toEqual({ label: "Send Sora to class", enabled: true, line: "2 left today · uses your Claude plan" });
    expect(studyNowWordsOf("Sora", { left: 2, busy: null }, "boxcutter")).toMatchObject({ enabled: false, line: "Sora is on boxcutter right now." });
    expect(studyNowWordsOf("Sora", { left: 2, busy: "Hexx is in class right now." }, null)).toMatchObject({ enabled: false, line: "Hexx is in class right now." });
    expect(studyNowWordsOf("Sora", { left: 0, busy: null }, null)).toMatchObject({ enabled: false, line: "That's all for today. More tomorrow." });
    expect(studyNowWordsOf("Sora", null, null)).toMatchObject({ enabled: false });
  });
});

describe("the crew chat's motion logic", () => {
  it("keys your line by its words alone, so the copy shown on send matches the hub's", () => {
    expect(lineKeyOf("you", " hi there ")).toBe(lineKeyOf("you", "hi there", "2026-12-21T10:00:00Z"));
    expect(lineKeyOf("them", "hi", "2026-12-21T10:00:00Z")).not.toBe(lineKeyOf("them", "hi", "2026-12-21T10:01:00Z"));
  });

});

describe("Jobs → Today: the recap and the feed", () => {
  const row = (minute: number, move: string, status: string) => ({ at: new Date(Date.UTC(2026, 11, 21, 9, minute)).toISOString(), move, words: move, why: "", status });
  const lead = (minute: number, name: string, board = "BoxCutter leads") => ({ at: new Date(Date.UTC(2026, 11, 21, 9, minute)).toISOString(), board, name, detail: "" });

  it("says what ran today in the order it first ran, with leads last", () => {
    const rows = [row(0, "build:boxcutter", "ran"), row(10, "study", "ran"), row(20, "build:boxcutter", "ran"), row(30, "build:boxcutter", "ran"), row(40, "study", "waiting"), row(50, "round:agent-hub", "turned down")];
    const recap = dayRecapOf(rows, Array.from({ length: 19 }, (_, index) => lead(index, `Shop ${index}`)));
    expect(recapSentenceOf(recap)).toBe("Started building boxcutter 3 times, studying once and found 19 leads.");
    expect(recap).toMatchObject({ ran: 4, waiting: 1, turnedDown: 1, leads: 19 });
  });

  it("says once and twice in words, and a quiet day plainly", () => {
    expect([timesWordOf(1), timesWordOf(2), timesWordOf(3)]).toEqual(["once", "twice", null]);
    expect(recapSentenceOf(dayRecapOf([row(0, "email", "ran"), row(5, "email", "ran")]))).toBe("Started going through email twice.");
    expect(recapSentenceOf(dayRecapOf([row(0, "study", "waiting")]))).toBe("Nothing started yet today. 1 pick waiting.");
    expect(recapSentenceOf(dayRecapOf([]))).toBe("Quiet so far today.");
  });

  it("lists the day newest first, bunching leads from one run per board", () => {
    const items = dayFeedOf([row(0, "outreach", "ran"), row(90, "study", "waiting")], [lead(5, "Cobbler"), lead(9, "Tailor"), lead(7, "AI evals at Acme", "AI Job Leads"), lead(60, "Baker")]);
    expect(items.map((item: { kind: string; leads?: { name: string }[]; row?: { move: string } }) => (item.kind === "leads" ? item.leads?.map((each) => each.name).join("+") : item.row?.move))).toEqual(["study", "Baker", "Cobbler+Tailor", "AI evals at Acme", "outreach"]);
  });
});

describe("the Debrief part of Jobs", () => {
  const debrief = { outcome: "changed", reason: null, putBackAt: null, better: { was: "Old aim.", now: "New aim." }, rules: [{ was: ["One.", "Two."], now: "Both." }, { was: ["Long."], now: "Short." }, { was: ["Gone."], now: null }] };

  it("names each change and counts them", () => {
    expect(debriefChangesOf(debrief).map((change: { label: string }) => change.label)).toEqual(["Getting better at", "Merged 2 rules into one", "Reworded a rule", "Dropped a rule"]);
    expect(debriefMetaOf(debrief, "2h ago")).toBe("4 changes to their sheet · 2h ago");
    expect(debriefMetaOf({ ...debrief, putBackAt: "2026-12-21T10:00:00Z" }, "2h ago")).toBe("4 changes to their sheet, put back · 2h ago");
  });

  it("says plainly when nothing changed, a rewrite wasn't used, or there's nothing to show", () => {
    expect(debriefMetaOf({ ...debrief, outcome: "kept" }, "2h ago")).toBe("Changed nothing on their sheet · 2h ago");
    expect(debriefMetaOf({ ...debrief, outcome: "thrown-out", reason: "It added a rule." }, "2h ago")).toBe("Not used, their sheet stayed the same. It added a rule. · 2h ago");
    expect(noDebriefWordsOf({ on: false, members: {} })).toBe("Debriefs are off.");
    expect(noDebriefWordsOf({ on: true, members: {} })).toContain("No debrief yet.");
    expect(noDebriefWordsOf(null)).toContain("Couldn't read");
  });
});
