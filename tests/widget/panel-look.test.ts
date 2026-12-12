import { describe, expect, it } from "vitest";
import { GLYPH_ROWS, GLYPH_SIZE, agentColourOf, glyphPixelsOf, statusChipsOf, sticksToNewest, turnLooksOf } from "../../widget/chat.js";

// Step 62c: the panel says more with glyphs and less with words.
describe("the chat panel's glyphs", () => {
  it("are each a full square grid with something drawn on it", () => {
    for (const [name, rows] of Object.entries(GLYPH_ROWS)) {
      expect(rows, name).toHaveLength(GLYPH_SIZE);
      expect(rows.every((row) => row.length === GLYPH_SIZE && /^[#.]+$/.test(row)), name).toBe(true);
      expect(glyphPixelsOf(name).length, name).toBeGreaterThan(0);
    }
  });

  it("reads a glyph's lit squares as x, y pairs", () => {
    expect(glyphPixelsOf("stop")).toContainEqual([1, 1]);
    expect(glyphPixelsOf("stop")).not.toContainEqual([0, 0]);
  });
});

describe("the status strip as chips", () => {
  it("says each part in plain words, leaving out the step and anything off", () => {
    expect(statusChipsOf("Step 2 · 1 changed · not pushed yet · server :3000 up").map((chip) => [chip.text, chip.tone])).toEqual([
      ["1 file changed, not saved", "warn"],
      ["not on GitHub yet", "warn"],
      ["site running", "ok"],
    ]);
    expect(statusChipsOf("3 to push · no server").map((chip) => chip.text)).toEqual(["3 saves not on GitHub"]);
    expect(statusChipsOf("pushed · no git").map((chip) => chip.text)).toEqual(["all on GitHub"]);
  });

  it("shows a Parallel run as one live chip with its count", () => {
    expect(statusChipsOf("parallel · 2 working")).toEqual([{ glyph: null, text: "2 agents working", words: "parallel · 2 working", tone: "live" }]);
  });

  it("keeps any part it doesn't know as plain words", () => {
    expect(statusChipsOf("something new")).toEqual([{ glyph: null, text: "something new", words: "something new", tone: "plain" }]);
  });
});

describe("each crew member's colour", () => {
  const palette = { sunset: "#f0875a", teal: "#2f8f9d", mist: "#97a0bf" };
  const cottages = [
    { name: "hexx", colour: "sunset" },
    { name: "mello", colour: "teal" },
  ];

  it("is their cottage's colour, and a quiet grey for anyone without a cottage", () => {
    expect(agentColourOf("hexx", cottages, palette)).toBe("#f0875a");
    expect(agentColourOf("mello", cottages, palette)).toBe("#2f8f9d");
    expect(agentColourOf("parallel", cottages, palette)).toBe("#97a0bf");
  });
});

describe("how the turns stand out", () => {
  const you = { who: "you" };
  const agent = { who: "agent" };

  it("dims everything before the owner's last message and marks the reply to it as newest", () => {
    expect(turnLooksOf([you, agent, you, agent], false)).toEqual([
      { age: "older", newest: false, live: false, latestReply: false },
      { age: "older", newest: false, live: false, latestReply: false },
      { age: "current", newest: false, live: false, latestReply: false },
      { age: "current", newest: true, live: false, latestReply: true },
    ]);
  });

  it("marks the reply still coming as live, and no reply as newest while the owner's message waits", () => {
    expect(turnLooksOf([you, agent, you, agent], true)[3]).toMatchObject({ newest: true, live: true });
    expect(turnLooksOf([you, agent, you], false).map((look) => look.newest)).toEqual([false, false, false]);
    expect(turnLooksOf([you, agent, you], false)[1].latestReply).toBe(true);
  });
});

describe("landing on the newest turn", () => {
  it("lands there the first time, for someone already at the bottom, and when a phone link pins", () => {
    expect(sticksToNewest({ firstShow: true, gapBeforePx: 400, pinAppeared: false })).toBe(true);
    expect(sticksToNewest({ firstShow: false, gapBeforePx: 0, pinAppeared: false })).toBe(true);
    expect(sticksToNewest({ firstShow: false, gapBeforePx: 400, pinAppeared: true })).toBe(true);
  });

  it("leaves someone reading an older turn where they are", () => {
    expect(sticksToNewest({ firstShow: false, gapBeforePx: 400, pinAppeared: false })).toBe(false);
  });
});
