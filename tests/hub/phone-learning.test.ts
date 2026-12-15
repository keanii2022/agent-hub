import { describe, expect, it } from "vitest";
import { lessonOf, phoneLearningOf } from "../../scripts/hub/phone-learning";

const entry = [
  "source-checking",
  "",
  "Learned SIFT, a four-move way to check a claim. The big idea is lateral reading. Two pages blocked my fetch.",
  "",
  "Sources:",
  "- https://hapgood.us/sift/",
  "",
  "Helps the operation: every claim I hand the crew gets a clear trail.",
].join("\n");

describe("learning by crew member", () => {
  it("reads a lesson as topic, a two-sentence summary and why", () => {
    expect(lessonOf(entry)).toEqual({
      topic: "source-checking",
      summary: "Learned SIFT, a four-move way to check a claim. The big idea is lateral reading.",
      why: "every claim I hand the crew gets a clear trail.",
    });
    expect(lessonOf("just a topic")).toEqual({ topic: "just a topic", summary: "", why: "" });
  });

  it("clips a long reason at a word", () => {
    const why = lessonOf(`t\n\nHelps the operation: ${"word ".repeat(80)}`).why;
    expect(why.length).toBeLessThanOrEqual(204);
    expect(why.endsWith("word...")).toBe(true);
  });

  it("gives each member a lesson count and newest date", () => {
    const learning = phoneLearningOf("unused", () => [
      { agent: "maya", entries: [{ date: "2026-12-01", text: "old" }, { date: "2026-12-15", text: entry }], files: [] },
    ]);
    expect(learning.crew[0]).toMatchObject({ agent: "maya", lessons: 2, newest: "2026-12-15" });
    expect(learning.crew[0].entries[0]).toMatchObject({ topic: "source-checking", why: "every claim I hand the crew gets a clear trail." });
  });
});
