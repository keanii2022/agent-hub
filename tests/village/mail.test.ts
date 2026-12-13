import { describe, expect, it } from "vitest";
import { stepsOfPlan } from "../../lib/village/clipboard";
import { crewWordsFrom, letterOf, openingWordsOf, MAIL_ITEMS_AT_MOST } from "../../lib/village/mail";

const plan = [
  "# Bakery site",
  "",
  "A small site that takes cake orders for the corner bakery.",
  "",
  "## 1. Menu page",
  "**Status:** done",
  "## 2. Order form",
  "**Status:** built, waiting on Keani's tap-through",
  "## 3. Payments",
  "**Status:** current",
  "## 4. Delivery map",
  "**Status:** pending",
].join("\n");

describe("a house's letter", () => {
  it("takes its step facts from the plan", () => {
    const letter = letterOf("bakery", stepsOfPlan(plan), { what: "Cakes.", youCan: [], cantYet: [] }, new Date("2026-12-12T10:00:00Z"));
    expect(letter).toMatchObject({
      project: "bakery",
      writtenAt: "2026-12-12T10:00:00.000Z",
      waitingOnYou: ["2. Order form"],
      now: "3. Payments",
      next: ["4. Delivery map"],
      done: 1,
      total: 4,
      planNotes: [],
    });
  });

  it("reads the plan's opening words, skipping the title", () => {
    expect(openingWordsOf(plan)).toBe("A small site that takes cake orders for the corner bakery.");
    expect(openingWordsOf("# Only a title\n\n## 1. Step\n**Status:** done")).toBeNull();
  });

  it("reads the crew's JSON even with words around it, and keeps each list short", () => {
    const many = Array.from({ length: 9 }, (_, index) => `thing ${index}`);
    const words = crewWordsFrom(`Here you go:\n${JSON.stringify({ what: " Cakes. ", youCan: many, cantYet: ["", 3, "pay online"] })}`);
    expect(words).toEqual({ what: "Cakes.", youCan: many.slice(0, MAIL_ITEMS_AT_MOST), cantYet: ["pay online"] });
  });

  it("gives up on an answer that isn't the JSON asked for", () => {
    expect(crewWordsFrom("Sorry, I can't.")).toBeNull();
    expect(crewWordsFrom("{}")).toBeNull();
    expect(crewWordsFrom(JSON.stringify({ what: "  ", youCan: [], cantYet: [] }))).toBeNull();
    expect(crewWordsFrom("{not json}")).toBeNull();
  });
});

describe("crew words that run long", () => {
  it("are cut at a word, so the card stays a glance", () => {
    const words = crewWordsFrom(JSON.stringify({ what: "word ".repeat(60), youCan: ["thing ".repeat(30)], cantYet: [] }));
    expect(words?.what?.length).toBeLessThanOrEqual(140);
    expect(words?.what?.endsWith("word…")).toBe(true);
    expect(words?.youCan[0]?.length).toBeLessThanOrEqual(60);
  });
});
