import { describe, expect, it } from "vitest";
import { agentIdOf, CREW_SHOWN_AT_MOST, firstLineOf, needOpensAt, ringDetailOf, type RingDetailInput } from "../../lib/hub/ring-detail";

const quiet: RingDetailInput = { project: "boxcutter", house: null, lastCrewWords: null, plan: null, asks: [], approvals: [], money: null };
const hexx = { agent: "hexx", display: "Hexx" };

describe("a ring project up close", () => {
  it("has nothing to say for a quiet project", () => {
    expect(ringDetailOf(quiet)).toEqual({ project: "boxcutter", plan: null, happening: null, crew: [], needs: [], earnings: null });
  });

  it("says what's happening only where the plan's lines don't", () => {
    const now = { step: "5", name: "Ring", who: "Hexx", words: "Hexx is on it." };
    const plan = { now, next: null, lastDone: { step: "4", name: "Desk", at: null } };
    const busy = { answering: hexx, lastAgent: hexx, doing: "building step 5" };
    expect(ringDetailOf({ ...quiet, plan, house: busy }).happening).toBeNull();
    expect(ringDetailOf({ ...quiet, plan }).plan).toEqual(plan);
    const said = { agent: "hexx", text: "\n**Built** the panel.\nMore below." };
    expect(ringDetailOf({ ...quiet, plan, house: busy, lastCrewWords: said }).happening).toBe("Built the panel.");
  });

  it("still says who's on it when there's no plan to say it", () => {
    const plan = { none: true } as const;
    expect(ringDetailOf({ ...quiet, plan, house: { answering: hexx, lastAgent: hexx, doing: "building step 5" } }).happening).toBe("Building step 5.");
    expect(ringDetailOf({ ...quiet, plan, house: { answering: hexx, lastAgent: hexx } }).happening).toBe("Hexx is on it now.");
  });

  it("lists who's on it once each, working first, never Keani, at most a few", () => {
    const detail = ringDetailOf({
      ...quiet,
      house: { answering: hexx, lastAgent: { agent: "mello", display: "Mello" } },
      asks: [
        { lineId: "1", from: "Big Bro", title: "Send it?", preview: "" },
        { lineId: "2", from: "C", title: null, preview: "Check the copy" },
        { lineId: "3", from: "keani", title: "x", preview: "" },
        { lineId: "4", from: "Hexx", title: "y", preview: "" },
        { lineId: "5", from: "sora", title: "z", preview: "" },
      ],
    });
    expect(detail.crew).toEqual([
      { agent: "hexx", now: true },
      { agent: "mello", now: false },
      { agent: "big-bro", now: false },
      { agent: "carmina", now: false },
    ]);
    expect(detail.crew).toHaveLength(CREW_SHOWN_AT_MOST);
  });

  it("points each need at its project's room on the stage", () => {
    const detail = ringDetailOf({
      ...quiet,
      project: "content pipeline",
      house: { answering: hexx, lastAgent: null },
      approvals: [{ id: "a1", plain: "Hexx wants to run the tests" }],
      asks: [{ lineId: "k1", from: "Mars", title: null, preview: "Post this?\nfull draft" }],
    });
    expect(detail.needs).toEqual([
      { kind: "permission", words: "Hexx wants to run the tests", from: "hexx", open: needOpensAt("content pipeline") },
      { kind: "ask", words: "Post this?", from: "mars", open: needOpensAt("content pipeline") },
    ]);
    expect(needOpensAt("content pipeline")).toBe("/phone/versions/stage/index.html?open=content%20pipeline");
  });

  it("adds up the money crew's real numbers and says its newest move", () => {
    const detail = ringDetailOf({
      ...quiet,
      project: "money-crew",
      money: {
        lanes: [
          { sales: 120.5, profit: 80.25, next: { who: "sora" } },
          { sales: null, profit: null, next: null },
          { sales: 10, profit: -2.1, next: { who: "benjamin" } },
        ],
        moves: [{ who: "sora", moved: "made the cover" }],
      },
    });
    expect(detail.earnings).toEqual({ sales: 130.5, profit: 78.15 });
    expect(detail.happening).toBe("Sora: made the cover");
    expect(detail.crew.map((each) => each.agent)).toEqual(["sora", "benjamin"]);
  });

  it("has no profit to show before any lane has numbers", () => {
    expect(ringDetailOf({ ...quiet, money: { lanes: [{ sales: null, profit: null, next: null }], moves: [] } }).earnings).toEqual({ sales: 0, profit: null });
  });

  it("reads crew names and cuts long words", () => {
    expect(agentIdOf(" Big Bro ")).toBe("big-bro");
    expect(agentIdOf("C")).toBe("carmina");
    expect(firstLineOf("x".repeat(200), 10)).toBe(`${"x".repeat(9)}…`);
  });
});
