import { describe, expect, it } from "vitest";
import { MAIL_OPENED_KEY, deliveredWords, fittingLetterSize, letterSections, loadMailOpened, mailCommandFor, markMailOpened } from "../../widget/mailbox.js";

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    items,
  };
}

const fullLetter = {
  project: "big-bro-pager",
  writtenAt: "2026-12-12T09:00:00.000Z",
  what: "A pager for the crew.",
  youCan: ["Page a crew member"],
  cantYet: ["Page from the phone"],
  waitingOnYou: ["51. Lock the box — heavy goo", "54. Snooze", "55. Pager sounds"],
  now: "52. Ring twice: the second ring is louder",
  next: ["53. Quiet hours"],
  done: 4,
  total: 9,
  planNotes: ["The plan has more than one Step 52."],
};

describe("the letter card", () => {
  it("shows a short glance of a full letter, in order", () => {
    expect(letterSections(fullLetter).map((section) => [section.heading, section.lines])).toEqual([
      [null, ["A pager for the crew."]],
      ["You can", ["Page a crew member"]],
      ["Can't yet", ["Page from the phone"]],
      ["Your turn", ["51. Lock the box", "54. Snooze", "and 1 more"]],
      ["Now", ["52. Ring twice"]],
    ]);
  });

  it("carries the plan's progress with what's being built now, even with no step named", () => {
    expect(letterSections(fullLetter).at(-1)?.progress).toEqual({ done: 4, total: 9 });
    const between = letterSections({ ...fullLetter, now: null }).at(-1);
    expect([between?.heading, between?.lines, between?.progress]).toEqual(["Now", [], { done: 4, total: 9 }]);
  });

  it("leaves out the parts with nothing in them", () => {
    const bare = { ...fullLetter, what: null, youCan: [], cantYet: [], waitingOnYou: [], now: null, next: [], total: 0, done: 0, planNotes: [] };
    expect(letterSections(bare)).toEqual([]);
  });

  it("says when it was delivered, from the village's own moment", () => {
    const asOf = "2026-12-12T12:00:00.000Z";
    expect(deliveredWords("2026-12-12T11:59:30.000Z", asOf)).toBe("delivered just now");
    expect(deliveredWords("2026-12-12T11:15:00.000Z", asOf)).toBe("delivered 45 min ago");
    expect(deliveredWords("2026-12-12T09:00:00.000Z", asOf)).toBe("delivered 3 h ago");
    expect(deliveredWords("2026-12-10T09:00:00.000Z", asOf)).toBe("delivered 2 d ago");
  });

  it("sends the bots for one house, its name quoted for the shell", () => {
    expect(mailCommandFor("npm run hub:mail --", "it's-mine")).toBe(`npm run hub:mail -- 'it'\\''s-mine'`);
  });
});

describe("the letters opened", () => {
  it("are remembered per house, and survive a reload", () => {
    const storage = memoryStorage();
    expect(loadMailOpened(storage)).toEqual({});
    markMailOpened(storage, "a", "2026-12-12T09:00:00.000Z");
    expect(markMailOpened(storage, "b", "2026-12-11T09:00:00.000Z")).toEqual({ a: "2026-12-12T09:00:00.000Z", b: "2026-12-11T09:00:00.000Z" });
    expect(loadMailOpened(storage)).toEqual({ a: "2026-12-12T09:00:00.000Z", b: "2026-12-11T09:00:00.000Z" });
  });

  it("count as none when the record is broken", () => {
    const storage = memoryStorage();
    storage.setItem(MAIL_OPENED_KEY, "not json");
    expect(loadMailOpened(storage)).toEqual({});
  });
});

describe("the letter's size", () => {
  it("stays at the largest size when the letter fits", () => {
    expect(fittingLetterSize(() => false)).toBe(13);
  });

  it("steps down until the letter fits, and never below the smallest", () => {
    expect(fittingLetterSize((size: number) => size > 11)).toBe(11);
    expect(fittingLetterSize(() => true)).toBe(8.5);
  });
});
