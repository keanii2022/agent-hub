import { describe, expect, it } from "vitest";
import { MAIL_OPENED_KEY, deliveredWords, letterSections, loadMailOpened, mailCommandFor, markMailOpened } from "../../widget/mailbox.js";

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
  waitingOnYou: ["51. Lock the box"],
  now: "52. Ring twice",
  next: ["53. Quiet hours"],
  done: 4,
  total: 9,
  planNotes: ["The plan has more than one Step 52."],
};

describe("the letter card", () => {
  it("shows every part of a full letter, in order", () => {
    expect(letterSections(fullLetter).map((section) => [section.heading, section.lines])).toEqual([
      [null, ["A pager for the crew."]],
      ["You can", ["Page a crew member"]],
      ["Can't yet", ["Page from the phone"]],
      ["Waiting on you to try", ["51. Lock the box"]],
      ["Now", ["52. Ring twice"]],
      ["Next", ["53. Quiet hours"]],
      [null, ["4 of 9 steps done"]],
      ["Heads up", ["The plan has more than one Step 52."]],
    ]);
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
