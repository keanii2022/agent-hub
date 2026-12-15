import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { headlineOf, madeFileOf, whiteboardOf } from "../../scripts/hub/whiteboard";

const NOW = Date.parse("2026-12-15T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
let school: string;

function put(agent: string, name: string, body: string): void {
  mkdirSync(join(school, agent), { recursive: true });
  writeFileSync(join(school, agent, name), body);
}
const member = (agent: string) => whiteboardOf(school, NOW).crew.find((m) => m.agent === agent)!;
const goodGoal = { goal: "ship tests", kind: "learning", steps: 3, done: 1, updated: "2026-12-14" };

beforeEach(() => { school = mkdtempSync(join(tmpdir(), "whiteboard-")); });
afterEach(() => { rmSync(school, { recursive: true, force: true }); });

describe("whiteboardOf", () => {
  it("lists every crew folder, even empty ones, sorted, skipping dot folders and files", () => {
    mkdirSync(join(school, "zed"));
    mkdirSync(join(school, "amy"));
    mkdirSync(join(school, ".hidden"));
    writeFileSync(join(school, "stray.txt"), "x");
    expect(whiteboardOf(school, NOW).crew).toEqual([
      { agent: "amy", name: "Amy", goals: [], newestLesson: null, usedThisWeek: 0, learnedThisWeek: 0, madeThisWeek: 0, learnedToday: null, latestMade: null, newRule: null, lastActive: null },
      { agent: "zed", name: "Zed", goals: [], newestLesson: null, usedThisWeek: 0, learnedThisWeek: 0, madeThisWeek: 0, learnedToday: null, latestMade: null, newRule: null, lastActive: null },
    ]);
  });

  it("returns no crew when the school folder is missing", () => {
    expect(whiteboardOf(join(school, "nope"), NOW)).toEqual({ crew: [], schoolToday: [] });
  });

  it("missing, broken, or non-array goals.json gives []", () => {
    put("a", "goals.json", "{not json");
    put("b", "goals.json", JSON.stringify({ goal: "x" }));
    put("c", "goals.json", "");
    mkdirSync(join(school, "d"));
    for (const agent of ["a", "b", "c", "d"]) expect(member(agent).goals).toEqual([]);
  });

  it("keeps good goals and drops malformed ones", () => {
    put("a", "goals.json", JSON.stringify([
      goodGoal,
      { ...goodGoal, kind: "fun" },
      { ...goodGoal, kind: "Learning" },
      { goal: "no kind", steps: 1, done: 0, updated: "x" },
      { ...goodGoal, steps: "3" },
      { ...goodGoal, done: null },
      { ...goodGoal, steps: undefined },
      { ...goodGoal, updated: 5 },
      { ...goodGoal, goal: "   " },
      { ...goodGoal, goal: 7 },
      null, "goal", 42, [goodGoal],
      { ...goodGoal, kind: "for Keani", goal: "two" },
      { ...goodGoal, kind: "my own growth", goal: "three", extra: "ignored" },
    ]));
    const goals = member("a").goals;
    expect(goals.map((g) => g.goal)).toEqual(["ship tests", "two", "three"]);
    expect(goals[2]).not.toHaveProperty("extra");
  });

  it("drops goals whose steps are NaN/Infinity (JSON can't carry them, so null)", () => {
    put("a", "goals.json", JSON.stringify([{ ...goodGoal, steps: NaN }, { ...goodGoal, done: Infinity }]));
    expect(member("a").goals).toEqual([]);
  });

  it("newestLesson is the topic of the newest-dated entry, not the last written", () => {
    put("a", "learned.md", "# Log\n\n## 2026-12-01 old thing\nbody\n## 2026-12-12 newest thing\nnotes\n## 2026-12-05 middle\n");
    expect(member("a").newestLesson).toBe("newest thing");
  });

  it("newestLesson looks across learned-older.md too, and on a date tie takes learned.md", () => {
    put("a", "learned-older.md", "## 2026-12-20 from older\n");
    put("b", "learned-older.md", "## 2026-12-10 older tie\n");
    put("b", "learned.md", "## 2026-12-10 newer tie\n");
    expect(member("a").newestLesson).toBe("from older");
    expect(member("b").newestLesson).toBe("newer tie");
  });

  it("newestLesson is null with no log, an empty log, or no dated headings", () => {
    put("a", "learned.md", "");
    put("b", "learned.md", "# notes\nno headings here\n## not-a-date topic\n");
    mkdirSync(join(school, "c"));
    for (const agent of ["a", "b", "c"]) expect(member(agent).newestLesson).toBeNull();
  });

  it("newestLesson with an empty heading topic and no body is null", () => {
    put("a", "learned.md", "## 2026-12-10\n");
    expect(member("a").newestLesson).toBeNull();
  });

  it("usedThisWeek counts only the last 7 days, skipping old, future and bad lines", () => {
    const at = (ms: number) => JSON.stringify({ at: new Date(ms).toISOString(), lesson: "l", how: "h" });
    put("a", "used.jsonl", [
      at(NOW - 1 * DAY),
      at(NOW - 7 * DAY),          // boundary: exactly a week counts
      at(NOW),                    // boundary: now counts
      at(NOW - 7 * DAY - 1000),   // just too old
      at(NOW - 30 * DAY),
      at(NOW + 60 * 1000),        // future
      "not json",
      JSON.stringify({ lesson: "no at" }),
      JSON.stringify({ at: "garbage" }),
      JSON.stringify({ at: NOW }),  // number, not ISO
      "null",
      "",
      at(NOW - 3 * DAY),
    ].join("\n") + "\n");
    expect(member("a").usedThisWeek).toBe(4);
  });

  it("usedThisWeek is 0 for a missing or empty used.jsonl", () => {
    put("a", "used.jsonl", "");
    mkdirSync(join(school, "b"));
    expect(member("a").usedThisWeek).toBe(0);
    expect(member("b").usedThisWeek).toBe(0);
  });

  it("handles a big used.jsonl", () => {
    const line = JSON.stringify({ at: new Date(NOW - DAY).toISOString(), lesson: "l", how: "h" });
    put("a", "used.jsonl", Array(20000).fill(line).join("\n"));
    expect(member("a").usedThisWeek).toBe(20000);
  });
});

describe("school today on the board (step 127)", () => {
  const hourAgo = new Date(NOW - 60 * 60 * 1000).toISOString();
  const twoHoursAgo = new Date(NOW - 2 * 60 * 60 * 1000).toISOString();
  const yesterday = new Date(NOW - DAY).toISOString();

  it("lists who went to school today, newest first, with the clock log's line on what they learned", () => {
    put("hexx", "learned.md", "## 2026-12-15 illegal-states\nLearned small types.\n");
    mkdirSync(join(school, "neo"));
    mkdirSync(join(school, "jig"));
    writeFileSync(join(school, "school.json"), JSON.stringify({ runs: 3, last: { hexx: twoHoursAgo, neo: hourAgo, jig: yesterday } }));
    const log = join(school, "crew-clock.log");
    writeFileSync(log, [
      "crew school: neo learned an old thing, made creations/old.md",
      "crew school: hexx learned Give each case its own small type., made creations/illegal-states/agent-state.md Notion updated.",
      "crew school: neo learned Cold calls open with why you called. (missing: summaries)",
      "crew school: jig learned yesterday's lesson",
    ].join("\n"));
    expect(whiteboardOf(school, NOW, log).schoolToday).toEqual([
      { agent: "neo", name: "Neo", at: hourAgo, line: "learned Cold calls open with why you called.", headline: "Cold calls open with why…" },
      { agent: "hexx", name: "Hexx", at: twoHoursAgo, line: "learned Give each case its own small type.", headline: "Give each case its own…" },
    ]);
  });

  it("falls back to the newest lesson's topic when the log has no line, and skips members with neither", () => {
    put("hexx", "learned.md", "## 2026-12-15 illegal-states\nLearned small types.\n");
    mkdirSync(join(school, "neo"));
    writeFileSync(join(school, "school.json"), JSON.stringify({ last: { hexx: hourAgo, neo: hourAgo } }));
    expect(whiteboardOf(school, NOW).schoolToday).toEqual([{ agent: "hexx", name: "Hexx", at: hourAgo, line: "studied illegal-states", headline: "Illegal states" }]);
  });

  it("keeps a long lesson to one line", () => {
    mkdirSync(join(school, "neo"));
    writeFileSync(join(school, "school.json"), JSON.stringify({ last: { neo: hourAgo } }));
    const log = join(school, "crew-clock.log");
    writeFileSync(log, `crew school: neo learned ${"word ".repeat(120)}`);
    const [run] = whiteboardOf(school, NOW, log).schoolToday;
    expect(run.line.length).toBeLessThanOrEqual(400);
    expect(run.line.endsWith("…")).toBe(true);
  });
});

describe("the board's at-a-glance bits (step 130)", () => {
  it("counts this week's lessons and creations per member, with crew names", () => {
    put("big-bro", "learned.md", "## 2026-12-14 replies\nx\n## 2026-12-15 asks\ny\n## 2026-12-01 old\nz\n");
    mkdirSync(join(school, "big-bro", "creations", "replies"), { recursive: true });
    for (const [file, ageDays] of [["card.md", 1], ["old.md", 10]] as const) {
      const path = join(school, "big-bro", "creations", "replies", file);
      writeFileSync(path, "made");
      utimesSync(path, (NOW - ageDays * DAY) / 1000, (NOW - ageDays * DAY) / 1000);
    }
    const bro = member("big-bro");
    expect(bro.name).toBe("Big Bro");
    expect(bro.learnedThisWeek).toBe(2);
    expect(bro.madeThisWeek).toBe(1);
  });

  it("cuts a lesson to a few words a glance can take", () => {
    expect(headlineOf("learned Property-based testing: write a rule that must hold")).toBe("Property-based testing");
    expect(headlineOf("learned Quizzing beats re-reading. Ask open questions")).toBe("Quizzing beats re-reading");
    expect(headlineOf("learned Reply drafts should open with the answer and the ask")).toBe("Reply drafts should open…");
    expect(headlineOf("learned Maya learned a quick four-step way to check a claim: pause", "Maya")).toBe("Quick four-step way to check…");
    expect(headlineOf("learned Mello now reviews with a labeled checklist (must-fix, nit)", "Mello")).toBe("Reviews with a labeled checklist");
    expect(headlineOf("learned Studied the classic UX rules, like one thing")).toBe("Classic UX rules");
    expect(headlineOf("learned I sort a purchase in a set order (transfer, refund)")).toBe("I sort a purchase…");
  });
});

describe("one glance row per member (step 130b)", () => {
  const at = (ms: number) => new Date(ms).toISOString();
  function made(agent: string, path: string, changedMs: number): void {
    const file = join(school, agent, "creations", path);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, "x");
    utimesSync(file, changedMs / 1000, changedMs / 1000);
  }
  function rules(agent: string, body: string, changedMs: number): void {
    put(agent, "rules.md", body);
    utimesSync(join(school, agent, "rules.md"), changedMs / 1000, changedMs / 1000);
  }

  it("names the newest creation by its path under creations/, any day", () => {
    made("hexx", "old/notes.md", NOW - 9 * DAY);
    made("hexx", "test-pyramid/pyramid.svg", NOW - 2 * DAY);
    made("hexx", "future/later.md", NOW + DAY);
    expect(member("hexx").latestMade).toEqual({ path: "test-pyramid/pyramid.svg", at: at(NOW - 2 * DAY) });
    mkdirSync(join(school, "neo"));
    expect(member("neo").latestMade).toBeNull();
  });

  it("shows a rule only when it was promoted today", () => {
    rules("mello", "- Old rule. (lesson: old; promoted 2026-12-01)\n- Label every note. (lesson: code-review; promoted 2026-12-15)\n", NOW - 60_000);
    rules("jig", "- Old rule. (lesson: outside-view; promoted 2026-12-10)\n", NOW - 60_000);
    rules("neo", "- A rule from before rules were earned.\n", NOW - 60_000);
    expect(member("mello").newRule).toBe("Label every note.");
    expect(member("jig").newRule).toBeNull();
    expect(member("neo").newRule).toBeNull();
  });

  it("gives today's lesson in three words and dates the member by their newest doing", () => {
    writeFileSync(join(school, "school.json"), JSON.stringify({ last: { maya: at(NOW - 3_600_000), mars: at(NOW - 3 * DAY) } }));
    const log = join(school, "crew-clock.log");
    writeFileSync(log, "crew school: maya learned a quick four-step way to check a claim, made creations/card.md\n");
    mkdirSync(join(school, "mars"));
    made("maya", "card.md", NOW - 1_800_000);
    const crew = whiteboardOf(school, NOW, log).crew;
    const maya = crew.find((m) => m.agent === "maya")!;
    expect(maya.learnedToday).toBe("Quick four-step way…");
    expect(maya.lastActive).toBe(at(NOW - 1_800_000));
    const mars = crew.find((m) => m.agent === "mars")!;
    expect(mars.learnedToday).toBeNull();
    expect(mars.lastActive).toBe(at(NOW - 3 * DAY));
  });

  it("opens only files under creations/, never the log or a way out", () => {
    made("hexx", "bridge/bridge.svg", NOW);
    put("hexx", "learned.md", "## 2026-12-15 x");
    expect(madeFileOf(school, "hexx", ["bridge", "bridge.svg"])?.type).toBe("image/svg+xml");
    expect(madeFileOf(school, "hexx", [])).toBeNull();
    expect(madeFileOf(school, "hexx", ["..", "learned.md"])).toBeNull();
    expect(madeFileOf(school, "hexx", ["../learned.md"])).toBeNull();
    expect(madeFileOf(school, "..", ["hexx", "learned.md"])).toBeNull();
  });
});
