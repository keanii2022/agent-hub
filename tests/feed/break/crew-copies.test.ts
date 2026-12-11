import { describe, expect, it } from "vitest";
import { houses } from "../../../config/houses";
import { CrewFileError, translateCrewFile } from "../../../lib/feed/translators/build-board-crew";
import { projectsOf, villageStateAt } from "../../../lib/village/state";

// Step 63, trying to break the crew file translator: copies, odd names, bad
// times. Every run, id and time here is invented.

const NOW = new Date("2026-12-08T12:00:00.000Z");
const nowSeconds = Math.floor(NOW.getTime() / 1000);
const ago = (seconds: number) => nowSeconds - seconds;

type Run = Record<string, unknown>;
const run = (id: string, fields: Run = {}): Run => ({ id, who: "hexx", project: "boxcutter", status: "working", started: ago(600), ...fields });
const fileOf = (open: Run[], history: Record<string, Run[]> = {}) => ({
  updated: ago(5),
  open: Object.fromEntries(open.map((given) => [given.id as string, given])),
  agents: Object.fromEntries(Object.entries(history).map(([who, runs]) => [who, { history: runs }])),
});

const residentsAtWork = (file: object) => {
  const village = villageStateAt({ projects: projectsOf(houses), lines: translateCrewFile(file).lines, now: NOW });
  return village.projects.find((project) => project.project === "boxcutter")!.agents.filter((agent) => agent.isWorking).map((agent) => agent.name);
};

describe("how many copies", () => {
  it("an empty crew file: no lines, nothing refused", () => {
    expect(translateCrewFile(fileOf([]))).toEqual({ lines: [], refused: [], newestRow: null });
  });

  it.each([4, 10])("%i runs at once in one house: three residents, the extras share the third", (count) => {
    const open = Array.from({ length: count }, (_, index) => run(`r${index}`, { started: ago(600 - index) }));
    expect(residentsAtWork(fileOf(open))).toEqual(["hexx", "hexx 2", "hexx 3"]);
  });

  it("the third copy ends while a fourth sharing it works on: hexx 3 stays at work", () => {
    const open = [run("a", { started: ago(500) }), run("b", { started: ago(400) }), run("d", { started: ago(200) })];
    const ended = run("c", { started: ago(300), status: "done", ended: ago(100) });
    expect(residentsAtWork(fileOf(open, { hexx: [ended] }))).toEqual(["hexx", "hexx 2", "hexx 3"]);
  });

  it("a copy that finished frees its name for the next run, which doesn't become hexx 2", () => {
    const done = run("old", { started: ago(900), status: "done", ended: ago(800) });
    expect(residentsAtWork(fileOf([run("new", { started: ago(100) })], { hexx: [done] }))).toEqual(["hexx"]);
  });

  it("two crew members in one house each count their own copies", () => {
    const open = [run("h1"), run("h2"), run("m1", { who: "mello" }), run("m2", { who: "mello" })];
    expect(residentsAtWork(fileOf(open))).toEqual(["hexx", "hexx 2", "mello", "mello 2"]);
  });

  it("two runs starting the same second get different copies, the same way every time", () => {
    const open = [run("zz", { started: ago(100) }), run("aa", { started: ago(100) })];
    const first = translateCrewFile(fileOf(open)).lines.map((line) => [line.request, line.agent]);
    const flipped = translateCrewFile(fileOf([...open].reverse())).lines.map((line) => [line.request, line.agent]);
    expect(new Set(first.map(([, agent]) => agent)).size).toBe(2);
    expect([...flipped].sort()).toEqual([...first].sort());
  });
});

describe("bad and odd input", () => {
  it.each([
    ["missing", undefined],
    ["a string", "yesterday"],
    ["zero", 0],
    ["negative", -5],
    ["a fraction", 1.5],
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["null", null],
  ])("a working since that is %s is refused, never guessed, and the other runs still come through", (_, started) => {
    const feed = translateCrewFile(fileOf([run("bad", { started }), run("good")]));
    expect(feed.refused).toHaveLength(1);
    expect(feed.lines.map((line) => line.request)).toEqual(["crew-good"]);
  });

  // BUG (low): isSeconds() only checks "safe integer above 0". A start past
  // year 275760 (more than 8.64e12 seconds) makes `new Date(seconds * 1000)`
  // invalid and timeOf()'s toISOString() throws a RangeError, not a
  // CrewFileError: one bad run takes the whole crew feed down instead of
  // being refused (H8). Fix in build-board-crew.ts (bound isSeconds).
  it.fails("a start time too big for a date is refused, and the good run still comes through", () => {
    const feed = translateCrewFile(fileOf([run("huge", { started: 9_000_000_000_000 }), run("good")]));
    expect(feed.refused).toHaveLength(1);
    expect(feed.lines.map((line) => line.request)).toEqual(["crew-good"]);
  });

  it("a start time in milliseconds (a common slip) is refused by the feed checker, not shown ~55,000 years out", () => {
    const feed = translateCrewFile(fileOf([run("ms", { started: NOW.getTime() })]));
    expect(feed.refused).toHaveLength(1);
    expect(residentsAtWork(fileOf([run("ms", { started: NOW.getTime() })]))).toEqual([]);
  });

  it("a crew file with the wrong shape throws CrewFileError, not something else", () => {
    for (const bad of [null, [], "text", 42, { open: {} }, { agents: {} }, { open: [], agents: {} }]) {
      expect(() => translateCrewFile(bad)).toThrow(CrewFileError);
    }
  });

  it("garbage entries in open and history are refused one by one", () => {
    const file = { updated: ago(5), open: { a: null, b: 7, c: "x", d: [], e: run("ok") }, agents: { hexx: { history: [null, 1, {}] }, mello: "nope", jig: null } };
    const feed = translateCrewFile(file);
    expect(feed.lines.map((line) => line.request)).toEqual(["crew-ok"]);
    expect(feed.refused).toHaveLength(7);
  });

  it("a stuck run when the file has no updated time is refused, and the run's working line stays", () => {
    const feed = translateCrewFile({ ...fileOf([run("s", { status: "stuck" })]), updated: "soon" });
    expect(feed.refused).toHaveLength(1);
    expect(feed.lines.map((line) => line.step)).toEqual(["crew_at_work"]);
  });

  it("a done run with no end time is refused whole", () => {
    const feed = translateCrewFile(fileOf([], { hexx: [run("x", { status: "done" })] }));
    expect(feed.lines).toEqual([]);
    expect(feed.refused).toHaveLength(1);
  });

  it("a name with emoji keeps every character, copies included", () => {
    const open = [run("e1", { who: "🦊fox" }), run("e2", { who: "🦊fox", started: ago(500) })];
    const feed = translateCrewFile(fileOf(open));
    expect(feed.lines.map((line) => line.agent).sort()).toEqual(["🦊fox", "🦊fox 2"]);
    expect(feed.lines[0].what.startsWith("🦊fox")).toBe(true);
  });

  it("a very long name (500 letters) neither throws nor is cut, or else it is refused plainly", () => {
    const who = "h".repeat(500);
    const feed = translateCrewFile(fileOf([run("long", { who })]));
    expect(feed.lines.length + feed.refused.length).toBe(1);
    for (const line of feed.lines) expect(line.agent).toBe(who);
  });

  it("a name that is only spaces is refused", () => {
    expect(translateCrewFile(fileOf([run("blank", { who: "   " })])).refused).toHaveLength(1);
  });

  it("a cwd that isn't text falls back to the run's project", () => {
    const feed = translateCrewFile(fileOf([run("c", { cwd: 42 })]));
    expect(feed.lines.map((line) => line.project)).toEqual(["boxcutter"]);
  });
});

describe("a big crew file", () => {
  it("2000 finished runs and 30 open ones translate in well under a second", () => {
    const history = Array.from({ length: 2000 }, (_, index) => run(`h${index}`, { started: ago(80_000 - index * 30), status: "done", ended: ago(80_000 - index * 30 - 10) }));
    const open = Array.from({ length: 30 }, (_, index) => run(`o${index}`, { started: ago(300 - index) }));
    const started = performance.now();
    const feed = translateCrewFile(fileOf(open, { hexx: history }));
    expect(performance.now() - started).toBeLessThan(1000);
    expect(feed.refused).toEqual([]);
    expect(new Set(feed.lines.filter((line) => line.status === "working" && line.request.startsWith("crew-o")).map((line) => line.agent))).toEqual(
      new Set(["hexx", "hexx 2", "hexx 3"]),
    );
  });
});
