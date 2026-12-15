import { describe, expect, it } from "vitest";
import { colourNameFor, foldsOf, ideaStartOf, isHallRead, mentionPartsOf, turnLookOf, withMention, newRepliersOf, typingWhoOf } from "../../phone/hall-look.js";

const COTTAGES = [
  { name: "hexx", colour: "orange" },
  { name: "c", colour: "pink" },
  { name: "mello", colour: "teal" },
];

const ROSTER = [
  { agent: "hexx", name: "Hexx", role: "Builder" },
  { agent: "c", name: "C", role: "Tester" },
  { agent: "big-bro", name: "Big Bro", role: "Big picture" },
  { agent: "big", name: "Big", role: "Someone else" },
];

describe("hall colours", () => {
  it("gives a crew member their cottage's colour", () => {
    expect(colourNameFor("hexx", COTTAGES)).toBe("orange");
    expect(colourNameFor("mello", COTTAGES)).toBe("teal");
  });

  it("picks the same colour from a name every time, from the cottages' colours", () => {
    const first = colourNameFor("benjamin", COTTAGES);
    expect(colourNameFor("benjamin", COTTAGES)).toBe(first);
    expect(["orange", "pink", "teal"]).toContain(first);
    const spread = new Set(["sora", "neo", "mars", "jig", "maya", "benjamin", "big-bro"].map((name) => colourNameFor(name, COTTAGES)));
    expect(spread.size).toBeGreaterThan(1);
  });

  it("falls back to cloud with no cottages at all", () => {
    expect(colourNameFor("anyone", [])).toBe("cloud");
  });
});

describe("hall turns", () => {
  it("shows an agent's name from the turn and role from the roster", () => {
    expect(turnLookOf({ who: "agent", agent: "hexx", name: "Hexx", text: "on it", at: "" }, ROSTER)).toEqual({ kind: "agent", name: "Hexx", role: "Builder", text: "on it" });
  });

  it("falls back to the roster's name, then the agent id, and no role for a stranger", () => {
    expect(turnLookOf({ who: "agent", agent: "c", text: "hm", at: "" }, ROSTER).name).toBe("C");
    expect(turnLookOf({ who: "agent", agent: "ghost", text: "boo", at: "" }, ROSTER)).toEqual({ kind: "agent", name: "ghost", role: null, text: "boo" });
  });

  it("reads a landed turn as \"Landed on: …\" and leaves yours as said", () => {
    expect(turnLookOf({ who: "landed", text: "ship it Friday", at: "" }, ROSTER).text).toBe("Landed on: ship it Friday");
    expect(turnLookOf({ who: "you", text: "hi all", at: "" }, ROSTER)).toEqual({ kind: "you", name: null, role: null, text: "hi all" });
  });

  it("starts an idea from the last landed line, else the last thing said", () => {
    const talk = [
      { who: "you", text: "a game?" },
      { who: "landed", text: "a tiny pixel game" },
      { who: "agent", agent: "c", text: "nice" },
    ];
    expect(ideaStartOf(talk)).toBe("a tiny pixel game");
    expect(ideaStartOf(talk.filter((turn) => turn.who !== "landed"))).toBe("nice");
    expect(ideaStartOf([])).toBe("");
  });

  it("folds each reply round under its first crew turn, keeping landed and noted cards out", () => {
    const talk = [
      { who: "agent", agent: "hexx", text: "welcome" },
      { who: "you", text: "what now?" },
      { who: "agent", agent: "hexx", text: "the lead" },
      { who: "agent", agent: "c", text: "a reaction" },
      { who: "landed", text: "ship it" },
      { who: "agent", agent: "big-bro", text: "another" },
      { who: "you", text: "ok" },
      { who: "agent", agent: "c", text: "alone" },
      { who: "noted", text: "a note" },
    ];
    expect(foldsOf(talk)).toEqual([{ lead: 2, folded: [3, 5] }]);
    expect(foldsOf([])).toEqual([]);
  });

  it("knows the hall's answer from anything else", () => {
    expect(isHallRead({ topic: { id: "t1", title: "Chat", startedAt: "" }, turns: [], answering: false, roster: [], topics: [] })).toBe(true);
    expect(isHallRead({ project: "x", turns: [] })).toBe(false);
    expect(isHallRead(null)).toBe(false);
  });
});

describe("hall mentions", () => {
  it("adds @name after a space, or in place of a lone @", () => {
    expect(withMention("", "Hexx")).toBe("@Hexx ");
    expect(withMention("hey", "Hexx")).toBe("hey @Hexx ");
    expect(withMention("hey ", "C")).toBe("hey @C ");
    expect(withMention("hey @", "Big Bro")).toBe("hey @Big Bro ");
  });

  it("finds roster names, longest first, whatever the case", () => {
    expect(mentionPartsOf("@big bro and @Hexx, look", ROSTER)).toEqual([
      { text: "@big bro", agent: "big-bro" },
      { text: " and " },
      { text: "@Hexx", agent: "hexx" },
      { text: ", look" },
    ]);
    expect(mentionPartsOf("@Big, hi", ROSTER)[0]).toEqual({ text: "@Big", agent: "big" });
  });

  it("leaves emails, unknown names and half names plain", () => {
    expect(mentionPartsOf("mail me@example.com", ROSTER)).toEqual([{ text: "mail me@example.com" }]);
    expect(mentionPartsOf("@nobody @Hexxy", ROSTER)).toEqual([{ text: "@nobody @Hexxy" }]);
    expect(mentionPartsOf("", ROSTER)).toEqual([]);
  });
});

describe("who the hall is waiting on", () => {
  const roster = [
    { agent: "maya", name: "Maya", role: "Researcher" },
    { agent: "hexx", name: "Hexx", role: "Builder" },
  ];
  const hall = (turns: unknown[], answering: boolean, topic = "t1") => ({ topic: { id: topic, title: "Chat", startedAt: "" }, turns, answering, roster, topics: [] });

  it("is nobody while the hall is quiet", () => {
    expect(typingWhoOf(hall([{ who: "you", text: "@Maya hi" }], false))).toBeNull();
  });

  it("is the first crew member you @named, else the crew", () => {
    expect(typingWhoOf(hall([{ who: "you", text: "hey @Hexx and @Maya" }], true))).toEqual({ agent: "hexx", name: "Hexx", live: false });
    expect(typingWhoOf(hall([{ who: "you", text: "anyone?" }], true))).toEqual({ agent: null, name: "The crew", live: false });
    expect(typingWhoOf(hall([{ who: "you", text: "@Hexx go" }, { who: "landed", text: "x" }], true))).toEqual({ agent: null, name: "The crew", live: false });
  });

  it("is whoever is mid-reply once their words start", () => {
    expect(typingWhoOf(hall([{ who: "you", text: "@Hexx go" }, { who: "agent", agent: "maya", text: "half" }], true))).toEqual({ agent: "maya", name: "Maya", live: true });
  });

  it("names each new replier once, and nobody on a first read or a new topic", () => {
    const before = hall([{ who: "you", text: "hi" }], true);
    const after = hall([{ who: "you", text: "hi" }, { who: "agent", agent: "maya", text: "a" }, { who: "agent", agent: "hexx", text: "b" }], false);
    expect(newRepliersOf(before, after)).toEqual(["maya", "hexx"]);
    expect(newRepliersOf(null, after)).toEqual([]);
    expect(newRepliersOf(hall([], false, "t0"), after)).toEqual([]);
  });
});
