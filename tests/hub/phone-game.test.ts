import { describe, expect, it } from "vitest";
import { badgesEarned, comboOf, eventsBetween, isTestPass, levelOf, popWordsOf, pulseOf, statsOf, tickerOf } from "../../phone/game.js";
import { statusLineOf } from "../../phone/chat-look.js";

// Step 76c: the chat as a game. The numbers come from the status line the phone already shows.
const stats = (overrides = {}) => ({ total: 100, today: 3, streak: 2, day: 40, done: 10, steps: 40, unpushed: false, gitWords: "", ...overrides });

describe("levels from total saves", () => {
  it("starts at level 1 and each level costs 5 more than the last", () => {
    expect(levelOf(0)).toEqual({ level: 1, into: 0, need: 10 });
    expect(levelOf(9)).toEqual({ level: 1, into: 9, need: 10 });
    expect(levelOf(10)).toEqual({ level: 2, into: 0, need: 15 });
    expect(levelOf(25)).toEqual({ level: 3, into: 0, need: 20 });
    expect(levelOf(273)).toEqual({ level: 10, into: 3, need: 55 });
  });

  it("never goes below level 1", () => {
    expect(levelOf(-5)).toEqual({ level: 1, into: 0, need: 10 });
  });
});

describe("combo from saves today", () => {
  it("steps up at 5, 10 and 20", () => {
    expect([0, 4, 5, 9, 10, 19, 20, 50].map(comboOf)).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
  });
});

describe("stats from the status line", () => {
  it("reads saves, streak, day, plan and git", () => {
    const line = statusLineOf({ done: 49, total: 71, current: null, next: [] }, "Step 76 · not pushed yet · 12 saves today · 11-day streak · day 92 · 1,273 saves total");
    expect(statsOf(line)).toEqual({ total: 1273, today: 12, streak: 11, day: 92, done: 49, steps: 71, unpushed: true, gitWords: "not pushed yet" });
  });

  it("gives null for what a house doesn't report", () => {
    expect(statsOf(statusLineOf(null, "pushed"))).toEqual({ total: null, today: null, streak: null, day: null, done: null, steps: null, unpushed: false, gitWords: "" });
  });

  it("counts commits waiting as not pushed, but changed files alone as pushed", () => {
    expect(statsOf(statusLineOf(null, "2 to push")).unpushed).toBe(true);
    expect(statsOf(statusLineOf(null, "3 changed")).unpushed).toBe(false);
  });
});

describe("events between two reads", () => {
  it("is quiet when nothing moved", () => {
    expect(eventsBetween(stats(), stats())).toEqual([]);
  });

  it("pops a save, a level up and a combo", () => {
    expect(eventsBetween(stats({ total: 9, today: 4 }), stats({ total: 10, today: 5 }))).toEqual([
      { kind: "save", count: 1 },
      { kind: "level", level: 2 },
      { kind: "combo", times: 2 },
    ]);
  });

  it("pops a push when the warning clears and a step when the plan moves", () => {
    expect(eventsBetween(stats({ unpushed: true }), stats({ done: 11 }))).toEqual([{ kind: "pushed" }, { kind: "step" }]);
  });

  it("says nothing when a number is missing on either side", () => {
    expect(eventsBetween(stats({ total: null, done: null }), stats({ total: 120, done: 20 }))).toEqual([]);
  });

  it("words each pop", () => {
    expect([{ kind: "save", count: 1 }, { kind: "save", count: 3 }, { kind: "combo", times: 3 }, { kind: "level", level: 7 }, { kind: "pushed" }, { kind: "step" }].map(popWordsOf)).toEqual([
      "+1 SAVE",
      "+3 SAVES",
      "COMBO x3",
      "LEVEL 7",
      "PUSHED!",
      "STEP CLEARED",
    ]);
  });
});

describe("badges", () => {
  it("unlocks from stats", () => {
    expect(badgesEarned(stats({ today: 10, streak: 30, done: 20, steps: 40 }), [], {})).toEqual(["ten-saves", "streak-7", "streak-30", "plan-half"]);
    expect(badgesEarned(stats({ done: 40, steps: 40 }), [], {})).toEqual(["plan-half", "plan-done"]);
  });

  it("unlocks the push badge only on a push", () => {
    expect(badgesEarned(stats(), [], {})).toEqual([]);
    expect(badgesEarned(stats(), [{ kind: "pushed" }], {})).toEqual(["first-push"]);
  });

  it("never unlocks one twice", () => {
    expect(badgesEarned(stats({ streak: 8 }), [{ kind: "pushed" }], { "first-push": "2026-12-01", "streak-7": "2026-12-02" })).toEqual([]);
  });

  it("ignores a plan with no steps", () => {
    expect(badgesEarned(stats({ done: 0, steps: 0 }), [], {})).toEqual([]);
  });
});

describe("the chat pulse", () => {
  it("is off when idle and typing when busy with no activity events", () => {
    expect(pulseOf({ busy: false, asking: false, kind: null })).toBe("off");
    expect(pulseOf({ busy: true, asking: false, kind: null })).toBe("typing");
  });

  it("follows the crew's activity, and an open ask is always waiting", () => {
    expect(pulseOf({ busy: true, asking: false, kind: "running" })).toBe("running");
    expect(pulseOf({ busy: false, asking: false, kind: "waiting" })).toBe("waiting");
    expect(pulseOf({ busy: false, asking: false, kind: "done" })).toBe("done");
    expect(pulseOf({ busy: true, asking: true, kind: "typing" })).toBe("waiting");
  });

  it("treats an unknown kind as no activity", () => {
    expect(pulseOf({ busy: true, asking: false, kind: "dancing" })).toBe("typing");
  });
});

describe("test passes and the ticker", () => {
  it("spots passing tests in any event shape", () => {
    expect(isTestPass("Tests passed")).toBe(true);
    expect(isTestPass({ tool: "Bash", result: "12 tests pass" })).toBe(true);
    expect(isTestPass({ result: "2 tests failed, 10 passed" })).toBe(false);
    expect(isTestPass(undefined)).toBe(false);
  });

  it("builds the street ticker", () => {
    expect(tickerOf("All quiet.", 3, "02:54")).toBe("SYS 02:54  //  ALL QUIET.  //  3 NODES ONLINE  //  UPLINK STABLE  //  GRID HOLDING");
    expect(tickerOf("agent-hub needs you →", 1, "09:00")).toContain("AGENT-HUB NEEDS YOU  //  1 NODE ONLINE");
    expect(tickerOf("", 0, "09:00")).toContain("NO SIGNAL");
  });
});
