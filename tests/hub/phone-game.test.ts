import { describe, expect, it } from "vitest";
import { HOUSE_ACCENTS, accentOf, comboOf, comboWordsOf, eventsBetween, isTestPass, popWordsOf, pulseOf, statsOf, tickerOf } from "../../phone/game.js";
import { statusLineOf } from "../../phone/chat-look.js";

// Step 76c: the chat as a game. The numbers come from the status line the phone already shows.
const stats = (overrides = {}) => ({ total: 100, today: 3, streak: 2, done: 10, steps: 40, unpushed: false, gitWords: "", ...overrides });

describe("combo from saves today", () => {
  it("steps up at 5, 10 and 20", () => {
    expect([0, 4, 5, 9, 10, 19, 20, 50].map(comboOf)).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
  });

  it("labels the combo with what earns it", () => {
    expect(comboWordsOf(4)).toBe("");
    expect(comboWordsOf(12)).toBe("combo x3: 10+ saves today");
    expect(comboWordsOf(25)).toBe("combo x4: 20+ saves today");
  });
});

describe("stats from the status line", () => {
  it("reads saves, streak, plan and git", () => {
    const line = statusLineOf({ done: 49, total: 71, current: null, next: [] }, "Step 76 · not pushed yet · 12 saves today · 11-day streak · day 92 · 1,273 saves total");
    expect(statsOf(line)).toEqual({ total: 1273, today: 12, streak: 11, done: 49, steps: 71, unpushed: true, gitWords: "not pushed yet" });
  });

  it("gives null for what a house doesn't report", () => {
    expect(statsOf(statusLineOf(null, "pushed"))).toEqual({ total: null, today: null, streak: null, done: null, steps: null, unpushed: false, gitWords: "" });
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

  it("pops a save and a combo", () => {
    expect(eventsBetween(stats({ total: 9, today: 4 }), stats({ total: 10, today: 5 }))).toEqual([
      { kind: "save", count: 1 },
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
    expect([{ kind: "save", count: 1 }, { kind: "save", count: 3 }, { kind: "combo", times: 3 }, { kind: "pushed" }, { kind: "step" }].map(popWordsOf)).toEqual([
      "+1 SAVE",
      "+3 SAVES",
      "COMBO x3",
      "PUSHED!",
      "STEP CLEARED",
    ]);
  });
});

describe("house accents", () => {
  it("gives each house its own colour from the street's brights, the same every time", () => {
    expect(HOUSE_ACCENTS).toContain(accentOf("agent-hub"));
    expect(accentOf("agent-hub")).toBe(accentOf("agent-hub"));
    const houses = ["agent-hub", "approval-desk", "boxcutter", "data-operations", "portfolio"];
    expect(new Set(houses.map(accentOf)).size).toBeGreaterThan(1);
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
