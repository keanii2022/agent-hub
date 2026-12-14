import { describe, expect, it } from "vitest";
import { HOTBAR_LABELS, answerNoteOf, cardTitleOf, isLongReply, logItemsOf, newlyWaiting, pairLinkIn, planRowsOf, serverLinkOf, statusLineOf, turnFinished, whatOf, workshopStateOf, voiceOf } from "../../phone/chat-look.js";

// Step 61e: the phone chat's pure helpers.
describe("the approval card's words", () => {
  it("names the crew once: the card drops the name the header already says", () => {
    expect(whatOf("Jig wants to read PLAN.md", "Jig")).toBe("read PLAN.md");
    expect(cardTitleOf("Jig wants to read PLAN.md", "Jig")).toBe("Read PLAN.md");
    expect(whatOf("Jig wants to read PLAN.md", "Hexx")).toBe("Jig wants to read PLAN.md");
    expect(cardTitleOf("Something else entirely", "")).toBe("Something else entirely");
    expect(answerNoteOf("allow", "read PLAN.md")).toBe("Allowed: read PLAN.md");
    expect(answerNoteOf("deny", "run git push")).toBe("Denied: run git push");
  });
});

describe("the status line", () => {
  const plan = { done: 49, total: 60, current: null, next: [{ number: "50", name: "ship it" }] };

  it("says the plan, git only when not zero, and the dev server's port", () => {
    expect(statusLineOf(plan, "Step 50 · 11 to push · 1 changed · server :3000 up")).toEqual({
      progress: { done: 49, total: 60 },
      planWords: "49/60 · Next: 50. ship it",
      gitWords: "11 to push · 1 changed",
      server: ":3000",
      liveWords: "",
      funWords: "",
    });
    expect(statusLineOf(plan, "pushed · no server")).toMatchObject({ gitWords: "", server: null });
    expect(statusLineOf(null, "no git · no server")).toEqual({ progress: null, planWords: "", gitWords: "", server: null, liveWords: "", funWords: "" });
    expect(statusLineOf(null, "pushed · 3 saves today · 5-day streak · 1,204 saves total").funWords).toBe("3 saves today · 5-day streak · 1,204 saves total");
  });

  it("prefers the current step, says when all is done, and shows a Parallel run", () => {
    expect(statusLineOf({ ...plan, current: { number: "49", name: "polish" } }, null).planWords).toBe("49/60 · Next: 49. polish");
    expect(statusLineOf({ done: 3, total: 3, current: null, next: [] }, null).planWords).toBe("3/3 · All done");
    expect(statusLineOf(plan, "parallel · 3 working").liveWords).toBe("Parallel: 3 working");
  });
});

describe("the log's answer lines", () => {
  const turns = [{ who: "you" }, { who: "agent" }, { who: "you" }, { who: "agent" }];

  it("sit after their exchange's last turn, and stay put while the reply grows", () => {
    expect(logItemsOf(turns, [{ afterYou: 1, words: "Allowed: a" }, { afterYou: 2, words: "Denied: b" }])).toEqual([
      { turnAt: 0 },
      { turnAt: 1 },
      { note: "Allowed: a" },
      { turnAt: 2 },
      { turnAt: 3 },
      { note: "Denied: b" },
    ]);
    expect(logItemsOf(turns.slice(0, 3), [{ afterYou: 2, words: "Allowed: c" }])).toEqual([{ turnAt: 0 }, { turnAt: 1 }, { turnAt: 2 }, { note: "Allowed: c" }]);
  });
});

describe("other houses waiting", () => {
  it("chimes once per house that starts waiting", () => {
    expect(newlyWaiting([], ["a"])).toEqual(["a"]);
    expect(newlyWaiting(["a"], ["a", "b"])).toEqual(["b"]);
    expect(newlyWaiting(["a", "b"], ["b"])).toEqual([]);
  });
});

// Step 61k: the house's strip and its "done" beat.
describe("the house at work", () => {
  const read = (running: boolean, agentTurns: number, approvals: string[] = []) => ({ running, approvals, turns: Array.from({ length: agentTurns }, () => ({ who: "agent" })) });

  it("shows needs-you over working, and idle once nothing runs", () => {
    expect(workshopStateOf(read(true, 1, ["a"]))).toBe("needs-you");
    expect(workshopStateOf(read(true, 1))).toBe("working");
    expect(workshopStateOf(read(false, 1))).toBe("idle");
  });

  it("counts a turn done when it stops running or a whole reply lands between polls, never on the first read", () => {
    expect(turnFinished(null, read(false, 3))).toBe(false);
    expect(turnFinished(read(true, 1), read(false, 2))).toBe(true);
    expect(turnFinished(read(true, 1), read(true, 2))).toBe(false);
    expect(turnFinished(read(false, 1), read(false, 2))).toBe(true);
    expect(turnFinished(read(false, 2), read(false, 2))).toBe(false);
  });

  it("never counts a stopped reply as done", () => {
    expect(turnFinished(read(true, 1), { ...read(false, 1), ended: { how: "stopped" } })).toBe(false);
  });
});

// Step 70: the chat gets its screen back.
describe("the opened plan's rows", () => {
  const step = (number: string, name: string) => ({ number, name });
  it("shows the last done, the step now and the next two, each on its own row", () => {
    const plan = { done: 3, total: 9, current: step("4", "Kites"), next: [step("5", "Wind"), step("6", "String"), step("7", "Tails")], lastDone: step("3", "Paper") };
    expect(planRowsOf(plan)).toEqual([
      { kind: "progress", words: "3 of 9 done" },
      { kind: "done", words: "Done: 3. Paper" },
      { kind: "now", words: "Now: 4. Kites" },
      { kind: "next", words: "Next: 5. Wind" },
      { kind: "next", words: "Next: 6. String" },
    ]);
  });
  it("skips what the plan doesn't have, and stops at the last done once every step is", () => {
    expect(planRowsOf(null)).toEqual([]);
    expect(planRowsOf({ done: 0, total: 2, current: null, next: [step("1", "Start")] })).toEqual([
      { kind: "progress", words: "0 of 2 done" },
      { kind: "next", words: "Next: 1. Start" },
    ]);
    expect(planRowsOf({ done: 2, total: 2, current: null, next: [], lastDone: step("2", "End") })).toEqual([
      { kind: "progress", words: "2 of 2 done" },
      { kind: "done", words: "Done: 2. End" },
    ]);
  });
});

describe("folding older replies", () => {
  it("folds a reply past eight lines on a small phone, counting long lines as they wrap", () => {
    expect(isLongReply("one line")).toBe(false);
    expect(isLongReply(Array(8).fill("short").join("\n"))).toBe(false);
    expect(isLongReply(Array(9).fill("short").join("\n"))).toBe(true);
    expect(isLongReply("x".repeat(36 * 8))).toBe(false);
    expect(isLongReply("x".repeat(36 * 8 + 1))).toBe(true);
  });
  it("names the push button for what it does", () => {
    expect(HOTBAR_LABELS.commit).toBe("Commit + push");
  });
});

describe("the server link and the pair link (step 74)", () => {
  it("goes through the hub's preview on the served name, and to the port elsewhere", () => {
    expect(serverLinkOf({ protocol: "https:", hostname: "mac.tailnet.ts.net" }, ":5173")).toEqual({ href: "https://mac.tailnet.ts.net:8443/", throughPreview: true });
    expect(serverLinkOf({ protocol: "http:", hostname: "100.101.102.103" }, ":5173")).toEqual({ href: "http://100.101.102.103:5173", throughPreview: false });
    expect(serverLinkOf({ protocol: "http:", hostname: "127.0.0.1" }, ":3000").throughPreview).toBe(false);
  });

  it("lands /pair on / with or without a token", () => {
    expect(pairLinkIn({ pathname: "/pair", hash: "#abc" })).toEqual({ atPair: true, token: "abc" });
    expect(pairLinkIn({ pathname: "/pair", hash: "" })).toEqual({ atPair: true, token: null });
    expect(pairLinkIn({ pathname: "/", hash: "#kite-shop" })).toEqual({ atPair: false, token: null });
  });
});

describe("each crew member's reply voice", () => {
  it("gives different crew members different notes, the same one every time", () => {
    expect(voiceOf("hexx")).toBeLessThan(1);
    expect(voiceOf("maya")).toBeGreaterThan(1);
    expect(voiceOf("hexx")).not.toBe(voiceOf("maya"));
    expect(voiceOf("someone-new")).toBe(voiceOf("someone-new"));
    expect(voiceOf("claude")).toBe(1);
  });

  it("stays within an octave either way, even with no name", () => {
    for (const agent of ["hexx", "neo", "big-bro", "x", "", undefined]) {
      expect(voiceOf(agent)).toBeGreaterThan(0.5);
      expect(voiceOf(agent)).toBeLessThan(2);
    }
  });
});
