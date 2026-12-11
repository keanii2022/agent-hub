import { describe, expect, it } from "vitest";
import { approvalPartsOf, clockOf, endCardOf, quickGroupsOf, resentMessageFor, stepsLeftShownOf } from "../../widget/chat.js";

// Step 65: the chat panel's approval clock, chip, end card, quick row and "send to…".
const MINUTE = 60_000;
const TIMEOUT = 15 * MINUTE;
const ASKED = "2026-12-11T10:00:00.000Z";
const at = (minutes: number) => Date.parse(ASKED) + minutes * MINUTE;

describe("an approval's clock", () => {
  it("drains from full to empty over the wait, in whole ring steps", () => {
    expect(clockOf(ASKED, at(0), TIMEOUT)).toEqual({ left: 1, late: false });
    expect(clockOf(ASKED, at(0.01), TIMEOUT).left).toBe(1);
    expect(clockOf(ASKED, at(7.5), TIMEOUT).left).toBe(0.5);
    expect(clockOf(ASKED, at(15), TIMEOUT).left).toBe(0);
    expect(clockOf(ASKED, at(20), TIMEOUT).left).toBe(0);
    expect(clockOf(ASKED, at(-1), TIMEOUT).left).toBe(1);
  });

  it("turns late in the last three minutes", () => {
    expect(clockOf(ASKED, at(11.9), TIMEOUT).late).toBe(false);
    expect(clockOf(ASKED, at(12), TIMEOUT).late).toBe(true);
  });

  it("shows a full ring when it can't read the time", () => {
    expect(clockOf("not a time", at(5), TIMEOUT)).toEqual({ left: 1, late: false });
  });
});

describe("an approval card's words", () => {
  it("puts exactly what Allow approves in the chip", () => {
    expect(approvalPartsOf({ words: "Jig wants to run git push", chip: "git push" })).toEqual({ who: "Jig", wants: " wants to run ", chip: "git push" });
  });

  it("keeps a cut request's words whole, with no chip, and words with no who as they are", () => {
    expect(approvalPartsOf({ words: "Jig wants to read deep/dee…", chip: "deep/deep/PLAN.md", truncated: true })).toEqual({ who: "Jig", wants: " wants to read deep/dee…", chip: null });
    expect(approvalPartsOf({ words: "Something odd", chip: "x" })).toEqual({ who: null, wants: "Something odd", chip: null });
  });
});

describe("the end-of-reply card", () => {
  it("shows how a reply that didn't end well ended, and its last step", () => {
    expect(endCardOf({ how: "stopped", lastDone: "Edit src/app.ts", parallel: false }, false)).toEqual({ glyph: "stop", words: "Stopped", lastDone: "Edit src/app.ts", parallel: false });
    expect(endCardOf({ how: "timeout", lastDone: null, parallel: true }, false)).toEqual({ glyph: "timeout", words: "Timed out", lastDone: null, parallel: true });
    expect(endCardOf({ how: "finished", lastDone: "x", parallel: false }, false)).toMatchObject({ glyph: "finished" });
  });

  it("shows nothing while a reply runs, or after a clean one", () => {
    expect(endCardOf({ how: "stopped", lastDone: null, parallel: false }, true)).toBeNull();
    expect(endCardOf(null, false)).toBeNull();
    expect(endCardOf(undefined, false)).toBeNull();
  });
});

describe("the quick row and the Parallel confirm", () => {
  it("puts looks on the left and Commit + push on the right", () => {
    const asks = ["next", "left", "commit", "phone"].map((id) => ({ id }));
    const { safe, costly } = quickGroupsOf(asks);
    expect(safe.map((ask: { id: string }) => ask.id)).toEqual(["next", "left", "phone"]);
    expect(costly.map((ask: { id: string }) => ask.id)).toEqual(["commit"]);
  });

  it("counts the steps left, or says it can't", () => {
    expect(stepsLeftShownOf(2)).toEqual({ text: "2", words: "2 steps left" });
    expect(stepsLeftShownOf(1)).toEqual({ text: "1", words: "1 step left" });
    expect(stepsLeftShownOf(null)).toEqual({ text: "?", words: "Steps left unknown" });
  });

  it("sends the same words to someone else by naming them first", () => {
    expect(resentMessageFor("Mello", "is this plan any good")).toBe("Mello, is this plan any good");
  });
});
