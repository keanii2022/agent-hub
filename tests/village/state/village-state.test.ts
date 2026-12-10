import { describe, expect, it } from "vitest";
import { houses } from "../../../config/houses";
import { SYSTEM_AGENT, type FeedLine } from "../../../lib/feed";
import { houseStateAt, villageHouses } from "../../../lib/village/houses";
import {
  FeedMakesNoSenseError,
  QUIET_AFTER_MS,
  houseStatusFrom,
  projectStateAt,
  projectStateOf,
  projectsOf,
  villageStateAt,
  type ProjectState,
  type VillageProject,
  type VillageState,
} from "../../../lib/village/state";
import { feedLine, momentAt } from "../../feed/lines";

// Every line here is invented for the test; only the house list is real.
const boxcutterHouse = villageHouses.find((house) => house.project === "boxcutter")!;
const villageProjects = [{ project: "boxcutter" }];
const garden: VillageProject = { project: "garden" };

function gardenAt(at: string, lines: readonly FeedLine[]): ProjectState {
  return projectStateAt(garden, lines, momentAt(at));
}

const inBoxcutter = (line: Parameters<typeof feedLine>[0]) => feedLine({ project: "boxcutter", ...line });

/** An invented morning in boxcutter: three agents arrive, work, ask and hand over. */
const boxcutterMorning: FeedLine[] = [
  inBoxcutter({ at: "00:10", agent: "planner", step: "arrive", what: "Came in" }),
  inBoxcutter({ at: "01:30", agent: "builder", step: "arrive", what: "Came in" }),
  inBoxcutter({ at: "04:00", agent: "checker", step: "arrive", what: "Came in" }),
  inBoxcutter({ at: "05:00", agent: "planner", step: "plan", what: "Writing a to-do list", request: "TASK-2" }),
  inBoxcutter({ at: "06:00", agent: "checker", step: "ask", what: "OK to send it?", status: "needs_human", id: "ask-1" }),
  inBoxcutter({ at: "07:00", agent: "builder", step: "fix", what: "Fixed the date" }),
  inBoxcutter({ at: "08:00", agent: "builder", step: "handover", status: "result_ready", request: "TASK-3", id: "ready-1" }),
];

describe("the village's state, from feed lines and one moment", () => {
  it("has one entry per project of the house list, in list order, and says which moment it is for", () => {
    const village = villageStateAt({ projects: villageProjects, lines: [], now: momentAt("01:00") });
    expect(village.asOf).toBe("2026-10-05T09:01:00Z");
    expect(village.projects.map((project) => project.project)).toEqual(["boxcutter"]);
    expect(projectsOf(houses).map(({ project }) => project)).toEqual(["agent-hub", "boxcutter", "big-bro-pager", "demo-day", "year-2029"]);
  });

  it("is the same state for the same lines and the same moment, in whatever order the lines come", () => {
    const now = momentAt("09:00");
    const state = villageStateAt({ projects: villageProjects, lines: boxcutterMorning, now });
    expect(villageStateAt({ projects: villageProjects, lines: boxcutterMorning, now })).toEqual(state);
    expect(villageStateAt({ projects: villageProjects, lines: [...boxcutterMorning].reverse(), now }).projects[0]).toMatchObject({
      agents: state.projects[0].agents.map(({ name, isWorking }) => ({ name, isWorking })),
      lastNewsAt: state.projects[0].lastNewsAt,
      waiting: state.projects[0].waiting,
    });
  });

  it("survives a trip through JSON unchanged, so a page gets what the hub worked out", () => {
    const state = villageStateAt({ projects: villageProjects, lines: boxcutterMorning, now: momentAt("09:00") });
    expect(JSON.parse(JSON.stringify(state))).toEqual(state);
  });

  it("counts a line dated after the moment as not happened yet", () => {
    const lines = [feedLine({ at: "01:00" }), feedLine({ at: "05:00", status: "needs_human" })];
    const early = gardenAt("03:00", lines);
    expect(early.lastNewsAt).toBe("2026-10-05T09:01:00Z");
    expect(early.waiting).toEqual([]);
    expect(gardenAt("05:00", lines).waiting).toHaveLength(1);
  });

  it("leaves out lines of a project that has no house, but counts what it has on the desk", () => {
    const village = villageStateAt({
      projects: [garden],
      lines: [feedLine({ at: "01:00" }), feedLine({ at: "01:30", project: "nowhere", status: "needs_human" })],
      now: momentAt("02:00"),
    });
    expect(village.projects.map((project) => project.project)).toEqual(["garden"]);
    // The desk shows Main Street's waiting too, so the count agrees with it.
    expect(village.withoutHouse?.map((project) => project.waiting.length)).toEqual([1]);
    expect(village.waitingCount).toBe(1);
  });
});

describe("windows that follow the feed", () => {
  it("an agent is working exactly when its newest line says working", () => {
    const lines = [
      feedLine({ at: "01:00", status: "working" }),
      feedLine({ at: "02:00", status: "result_ready" }),
      feedLine({ at: "03:00", status: "working", request: "TASK-2" }),
      feedLine({ at: "04:00", status: "failed", request: "TASK-2" }),
    ];
    const workingAt = (at: string): boolean => gardenAt(at, lines).agents[0].isWorking;
    expect([workingAt("01:30"), workingAt("02:30"), workingAt("03:30"), workingAt("04:30")]).toEqual([true, false, true, false]);
  });

  it("says what each agent at home is doing: its newest step, in its own words", () => {
    const village = villageStateAt({ projects: villageProjects, lines: boxcutterMorning.slice(0, 6), now: momentAt("07:30") });
    const state = projectStateOf(village, "boxcutter")!;

    expect(state.agents.map((agent) => [agent.name, agent.isWorking, agent.latest.step, agent.latest.what])).toEqual([
      ["builder", true, "fix", "Fixed the date"],
      ["checker", false, "ask", "OK to send it?"],
      ["planner", true, "plan", "Writing a to-do list"],
    ]);
    expect(state.agents.map((agent) => agent.homeSince)).toEqual([
      "2026-10-05T09:01:30Z",
      "2026-10-05T09:04:00Z",
      "2026-10-05T09:00:10Z",
    ]);
  });

  it("lights one window per agent at home, bright for the ones working", () => {
    const village = villageStateAt({ projects: villageProjects, lines: boxcutterMorning.slice(0, 6), now: momentAt("07:30") });
    expect(houseStatusFrom(boxcutterHouse, village)).toMatchObject({ isDark: false, litWindows: 2, softWindows: 1, note: null });
  });
});

describe("residents that follow the feed", () => {
  function boxcutterAt(lines: FeedLine[], at: string): { names: string[]; windows: number } {
    const village = villageStateAt({ projects: villageProjects, lines, now: momentAt(at) });
    const status = houseStateAt(boxcutterHouse, 0, houseStatusFrom(boxcutterHouse, village));
    return {
      names: projectStateOf(village, "boxcutter")!.agents.map((agent) => agent.name),
      windows: status.litWindows + status.softWindows,
    };
  }

  it("the residents change as agents arrive and leave", () => {
    const withAPainter = [
      ...boxcutterMorning,
      inBoxcutter({ at: "09:00", agent: "painter", step: "arrive", what: "Came in with brushes" }),
      inBoxcutter({ at: "12:00", agent: "painter", step: "leave", what: "Left", status: "done" }),
    ];
    expect(boxcutterAt(withAPainter, "08:59").names).toEqual(["builder", "checker", "planner"]);
    expect(boxcutterAt(withAPainter, "09:00").names).toEqual(["builder", "checker", "painter", "planner"]);
    expect(boxcutterAt(withAPainter, "12:00").names).toEqual(["builder", "checker", "planner"]);
  });

  it("a house shows no more residents than it has windows, while the state keeps the true count", () => {
    const crowd = ["a", "b", "c", "d", "e", "f"].map((agent, index) => inBoxcutter({ at: `0${index}:00`, agent }));
    const shown = boxcutterAt(crowd, "07:00");
    expect(shown.names).toHaveLength(6);
    expect(shown.windows).toBe(boxcutterHouse.windows.length);
  });

  it("Q2: an agent that turns up in the feed without being announced is home all the same", () => {
    const lines = [
      feedLine({ at: "01:00", agent: "helper", step: "arrive" }),
      feedLine({ at: "02:00", agent: "night-owl", step: "prune", what: "Pruning the roses" }),
    ];
    expect(gardenAt("03:00", lines).agents.map((agent) => agent.name)).toEqual(["helper", "night-owl"]);
  });

  it("an agent that left is home again from its next line", () => {
    const lines = [
      feedLine({ at: "01:00", step: "arrive" }),
      feedLine({ at: "02:00", step: "leave", status: "done" }),
      feedLine({ at: "04:00", step: "water" }),
    ];
    expect(gardenAt("03:00", lines).agents).toEqual([]);
    expect(gardenAt("04:30", lines).agents).toMatchObject([{ name: "helper", homeSince: "2026-10-05T09:04:00Z" }]);
  });

  it("plain code is nobody's resident, but what it says is still news", () => {
    const lines = [feedLine({ at: "01:00", agent: SYSTEM_AGENT, step: "gate", what: "The gate let it through" })];
    const state = gardenAt("02:00", lines);
    expect(state.agents).toEqual([]);
    expect(state).toMatchObject({ isDark: false, lastNewsAt: "2026-10-05T09:01:00Z" });
  });
});

describe("a quiet house", () => {
  const lines = [feedLine({ at: "01:00", step: "arrive" }), feedLine({ at: "02:00", status: "needs_human", id: "ask" })];
  const lastNews = momentAt("02:00");
  const after = (ms: number): Date => new Date(lastNews.getTime() + ms);

  it("calls a house quiet an hour after its newest line", () => {
    expect(QUIET_AFTER_MS).toBe(60 * 60 * 1000);
  });

  it("H9: silence never darkens a house: after the hour nobody is home, and nothing is claimed", () => {
    expect(projectStateAt(garden, lines, after(QUIET_AFTER_MS)).agents).toHaveLength(1);
    expect(projectStateAt(garden, lines, after(QUIET_AFTER_MS + 1))).toMatchObject({
      isDark: false,
      whyDark: null,
      agents: [],
      workingCount: 0,
      lastNewsAt: "2026-10-05T09:02:00Z",
    });
  });

  it("what was waiting for the owner still waits in a quiet house", () => {
    const quiet = projectStateAt(garden, lines, after(QUIET_AFTER_MS + 1));
    expect(quiet.waiting.map((item) => item.line.id)).toEqual(["ask"]);
  });

  it("a project that has never said anything is lit and empty, not dark", () => {
    expect(projectStateAt(garden, [], lastNews)).toMatchObject({ isDark: false, whyDark: null, lastNewsAt: null, agents: [] });
  });

  it("the wait can be set for a test", () => {
    expect(projectStateAt(garden, lines, after(60_001), 60_000).agents).toEqual([]);
    expect(villageStateAt({ projects: [garden], lines, now: after(60_001), quietAfterMs: 60_000 }).projects[0].agents).toEqual([]);
  });

  it("everyone having gone home leaves the house lit with empty windows", () => {
    const goneHome = [inBoxcutter({ at: "01:00", step: "arrive" }), inBoxcutter({ at: "02:00", step: "leave", status: "done" })];
    const village = villageStateAt({ projects: villageProjects, lines: goneHome, now: momentAt("03:00") });
    expect(houseStatusFrom(boxcutterHouse, village)).toMatchObject({ isDark: false, litWindows: 0, softWindows: 0, note: null });
  });
});

describe("one broken project never stops the others", () => {
  const now = momentAt("09:00");
  const gardenLines = [feedLine({ at: "01:00" })];
  const projects = [...villageProjects, garden];
  const healthy = villageStateAt({ projects, lines: [...boxcutterMorning, ...gardenLines], now });

  function expectOnlyBoxcutterDark(village: VillageState): void {
    expect(projectStateOf(village, "boxcutter")).toEqual({
      project: "boxcutter",
      isDark: true,
      whyDark: "feed_failed",
      lastNewsAt: null,
      agents: [],
      workingCount: 0,
      waiting: [],
      ready: [],
    });
    expect(projectStateOf(village, "garden")).toEqual(projectStateOf(healthy, "garden"));
    expect(houseStatusFrom(boxcutterHouse, village)).toMatchObject({ isDark: true, note: "no news", litWindows: 0 });
  }

  it("the village in good health has every house lit", () => {
    expect(healthy.projects.map((project) => project.isDark)).toEqual([false, false]);
  });

  it("H9: a house whose feed fails goes dark while the others keep running", () => {
    expectOnlyBoxcutterDark(villageStateAt({ projects, lines: [...boxcutterMorning, ...gardenLines], unreadable: ["boxcutter"], now }));
  });

  it("H9: a house whose lines make no sense goes dark while the others keep running", () => {
    const noSense = { ...boxcutterMorning[0], when: "the day before yesterday" };
    expectOnlyBoxcutterDark(villageStateAt({ projects, lines: [...boxcutterMorning, noSense, ...gardenLines], now }));
  });

  it("H9: lines that make no sense are refused, never guessed at", () => {
    const noTime = { ...feedLine({ at: "01:00" }), when: "soon" };
    const notItsOwn = feedLine({ at: "01:00", project: "orchard" });
    expect(() => projectStateAt(garden, [noTime], momentAt("02:00"))).toThrow(FeedMakesNoSenseError);
    expect(() => projectStateAt(garden, [notItsOwn], momentAt("02:00"))).toThrow(FeedMakesNoSenseError);
  });
});

describe("what is waiting for the owner", () => {
  const asks = [
    feedLine({ at: "01:00", agent: "refunder", request: "TASK-7", step: "ask", status: "needs_human", id: "ask-old" }),
    feedLine({ at: "05:00", agent: "refunder", request: "TASK-8", step: "ask", status: "needs_human", id: "ask-new", urgent: true }),
    feedLine({ at: "06:00", agent: "refunder", request: "TASK-9", step: "ask", status: "needs_human", id: "ask-done" }),
    feedLine({ at: "06:30", agent: "refunder", request: "TASK-9", step: "done", status: "done" }),
  ];

  it("lists the open requests with their age and urgency, longest-waiting first", () => {
    const waiting = gardenAt("06:20", asks).waiting;
    expect(waiting.map((item) => [item.line.id, item.kind, item.waitedMs, item.isUrgent])).toEqual([
      ["ask-old", "decision", 320_000, false],
      ["ask-new", "decision", 80_000, true],
      ["ask-done", "decision", 20_000, false],
    ]);
    expect(waiting[0].line).toMatchObject({ status: "needs_human", choices: [{ id: "approve" }, { id: "reject" }] });
  });

  it("drops a request once it is finished", () => {
    expect(gardenAt("06:40", asks).waiting.map((item) => item.line.id)).toEqual(["ask-old", "ask-new"]);
  });

  it("lists the results that are ready, oldest first", () => {
    const ready = projectStateOf(villageStateAt({ projects: villageProjects, lines: boxcutterMorning, now: momentAt("09:00") }), "boxcutter")!.ready;
    expect(ready.map((item) => [item.kind, item.line.step, item.waitedMs])).toEqual([["result", "handover", 60_000]]);
  });

  it("adds up everything waiting across the village", () => {
    const village = villageStateAt({ projects: [...villageProjects, garden], lines: [...boxcutterMorning, ...asks], now: momentAt("09:00") });
    expect(village.waitingCount).toBe(1 + 1 + 2);
  });
});
