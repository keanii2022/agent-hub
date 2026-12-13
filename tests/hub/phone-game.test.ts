import { describe, expect, it } from "vitest";
import { momentBetween, pulseOf, statsOf, tickerOf } from "../../phone/game.js";
import { statusLineOf } from "../../phone/chat-look.js";

// Step 76c: the chat's status strip and moments. The numbers come from the status line the phone already shows.
const stats = (overrides = {}) => ({ total: 100, today: 3, streak: 2, unpushed: false, gitWords: "", ...overrides });

describe("stats from the status line", () => {
  it("reads saves, streak and git", () => {
    const line = statusLineOf({ done: 49, total: 71, current: null, next: [] }, "Step 76 · not pushed yet · 12 saves today · 11-day streak · day 92 · 1,273 saves total");
    expect(statsOf(line)).toEqual({ total: 1273, today: 12, streak: 11, unpushed: true, gitWords: "not pushed yet" });
  });

  it("gives null for what a house doesn't report", () => {
    expect(statsOf(statusLineOf(null, "pushed"))).toEqual({ total: null, today: null, streak: null, unpushed: false, gitWords: "" });
  });

  it("counts commits waiting as not pushed, but changed files alone as pushed", () => {
    expect(statsOf(statusLineOf(null, "2 to push")).unpushed).toBe(true);
    expect(statsOf(statusLineOf(null, "3 changed")).unpushed).toBe(false);
  });
});

describe("moments between two reads", () => {
  it("is quiet when nothing moved", () => {
    expect(momentBetween(stats(), stats())).toBeNull();
  });

  it("flashes on a save and pushes win over saves", () => {
    expect(momentBetween(stats({ total: 9 }), stats({ total: 10 }))).toBe("saved");
    expect(momentBetween(stats({ unpushed: true }), stats({ total: 101 }))).toBe("pushed");
  });

  it("says nothing when the total is missing on either side", () => {
    expect(momentBetween(stats({ total: null }), stats({ total: 120 }))).toBeNull();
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

describe("the street ticker", () => {
  it("builds the line from the road words", () => {
    expect(tickerOf("All quiet.", 3, "02:54")).toBe("SYS 02:54  //  ALL QUIET.  //  3 NODES ONLINE  //  UPLINK STABLE  //  GRID HOLDING");
    expect(tickerOf("agent-hub needs you →", 1, "09:00")).toContain("AGENT-HUB NEEDS YOU  //  1 NODE ONLINE");
    expect(tickerOf("", 0, "09:00")).toContain("NO SIGNAL");
  });
});
