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
  it("turns each part of the line into a glyph and its few letters, keeping the words as a tooltip", () => {
    expect(statusChipsOf("Step 2 · 1 changed · not pushed yet · server :3000 up")).toEqual([
      { glyph: "step", text: "2", words: "Step 2", tone: "plain" },
      { glyph: "changed", text: "1", words: "1 changed", tone: "warn" },
      { glyph: "commit", text: "", words: "not pushed yet", tone: "warn" },
      { glyph: "server", text: ":3000", words: "server :3000 up", tone: "ok" },
    ]);
    expect(statusChipsOf("3 to push · no server").map((chip) => [chip.glyph, chip.text, chip.tone])).toEqual([
      ["commit", "3", "warn"],
      ["server", "", "off"],
    ]);
    expect(statusChipsOf("pushed · no git").map((chip) => [chip.glyph, chip.tone])).toEqual([
      ["allow", "ok"],
      ["branch", "off"],
    ]);
  });

  it("shows a Parallel run as one live crew chip with its count", () => {
    expect(statusChipsOf("parallel · 2 working")).toEqual([{ glyph: "crew", text: "2", words: "parallel · 2 working", tone: "live" }]);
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
