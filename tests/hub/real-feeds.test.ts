import { afterEach, describe, expect, it } from "vitest";
import { CREW_FEED_NAME, CREW_LINE_DETAILS } from "../../lib/feed/translators/build-board-crew";
import {
  REAL_FEEDS_ASKED_EVERY_MS,
  configuredRealFeeds,
  readVillageOfHub,
  startRealFeeds,
  type HubTimer,
  type RealFeed,
} from "../../lib/hub";
import { IN_MEMORY_DATABASE, openHubStore, type HubStore } from "../../lib/store";
import { QUIET_AFTER_MS, projectStateOf, type VillageProject } from "../../lib/village/state";
import { A_MOMENT, inventedLines } from "./helpers";
import { keepTheNetworkOff } from "./network-off";

const network = keepTheNetworkOff();

const PROJECTS: VillageProject[] = [{ project: "boxcutter" }, { project: "garden" }];

/** Timers that only tick when a test says so, keeping every timer started on them. */
function handTimers() {
  const ticks: (() => void)[] = [];
  const everyMs: number[] = [];
  const timer: HubTimer = (every, tick) => {
    ticks.push(tick);
    everyMs.push(every);
    return () => {
      ticks.splice(ticks.indexOf(tick), 1);
    };
  };
  return { timer, everyMs, tickAll: () => [...ticks].forEach((tick) => tick()), running: () => ticks.length };
}

const stores: HubStore[] = [];

function emptyStore(): HubStore {
  const store = openHubStore(IN_MEMORY_DATABASE);
  stores.push(store);
  return store;
}

/** An invented feed for one project, giving the lines it is handed; it can be told to fail. */
function inventedFeed(project: string, lines = inventedLines(8).filter((line) => line.project === project)) {
  const state = { readable: true };
  const feed: RealFeed = {
    project,
    read() {
      if (!state.readable) throw new Error("the disk gave up");
      return { lines, refused: [], newestRow: null };
    },
  };
  return { feed, state };
}

afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  expect(network.attempts.splice(0)).toEqual([]);
});

describe("which feeds the hub reads", () => {
  it("H10: only the projects' own commands and the crew file: never anything invented", () => {
    expect(configuredRealFeeds({ HUB_CREW_FILE: "" }, { houses: [], places: [] })).toEqual([]);
    expect(configuredRealFeeds({ HUB_CREW_FILE: "/nowhere/.crew.json" }, { houses: [], places: [] }).map((feed) => feed.project)).toEqual([
      CREW_FEED_NAME,
    ]);
  });
});

describe("asking the feeds", () => {
  it("asks every feed at once and every few seconds after, adding only what is new", () => {
    const store = emptyStore();
    const timers = handTimers();
    const { feed } = inventedFeed("boxcutter");
    const running = startRealFeeds({ store, feeds: [feed], timer: timers.timer });

    expect(timers.everyMs).toEqual([REAL_FEEDS_ASKED_EVERY_MS]);
    expect(running.latestReports()).toMatchObject([{ project: "boxcutter", added: 4, alreadyStored: 0, problem: null }]);

    timers.tickAll();
    expect(running.latestReports()).toMatchObject([{ added: 0, alreadyStored: 4 }]);
    expect(store.readLines()).toHaveLength(4);
  });

  it("starts no timer when there is no feed", () => {
    const timers = handTimers();
    startRealFeeds({ store: emptyStore(), feeds: [], timer: timers.timer });
    expect(timers.running()).toBe(0);
  });

  it("stops asking when it is stopped", () => {
    const timers = handTimers();
    const running = startRealFeeds({ store: emptyStore(), feeds: [inventedFeed("boxcutter").feed], timer: timers.timer });
    running.stop();
    expect(timers.running()).toBe(0);
  });

  it("H10: a line marked demo is refused and reported, and the rest are still stored", () => {
    const store = emptyStore();
    const [first, second] = inventedLines(4).filter((line) => line.project === "boxcutter");
    const { feed } = inventedFeed("boxcutter", [first, { ...second, demo: true }]);

    const [report] = startRealFeeds({ store, feeds: [feed], timer: handTimers().timer }).latestReports();

    expect(report.added).toBe(1);
    expect(report.refused).toHaveLength(1);
    expect(store.readLines().map((stored) => stored.line.id)).toEqual([first.id]);
  });

  it("H9: lines the record can't take are read again on the next ask", () => {
    const store = emptyStore();
    let diskWorks = false;
    const flakyStore: Pick<HubStore, "addLines" | "readLines"> = {
      addLines(lines) {
        if (!diskWorks) throw new Error("the disk gave up");
        return store.addLines(lines);
      },
      readLines: (filter) => store.readLines(filter),
    };
    const timers = handTimers();
    const running = startRealFeeds({ store: flakyStore, feeds: [inventedFeed("boxcutter").feed], timer: timers.timer });
    expect(running.unreadable()).toEqual(["boxcutter"]);

    diskWorks = true;
    timers.tickAll();

    expect(running.unreadable()).toEqual([]);
    expect(store.readLines()).toHaveLength(4);
  });
});

describe("the village read from the hub's record", () => {
  it("H9: a house whose feed can't be read goes dark, and comes back when it can", () => {
    const store = emptyStore();
    const timers = handTimers();
    const boxcutter = inventedFeed("boxcutter");
    const garden = inventedFeed("garden");
    const realFeeds = startRealFeeds({ store, feeds: [boxcutter.feed, garden.feed], timer: timers.timer });
    const village = () => readVillageOfHub({ store, projects: PROJECTS, now: A_MOMENT, realFeeds });

    expect(projectStateOf(village(), "boxcutter")).toMatchObject({ isDark: false, agents: [{ name: "helper" }] });

    boxcutter.state.readable = false;
    timers.tickAll();
    expect(projectStateOf(village(), "boxcutter")).toMatchObject({ isDark: true, whyDark: "feed_failed", agents: [] });
    expect(projectStateOf(village(), "garden")).toMatchObject({ isDark: false });

    boxcutter.state.readable = true;
    timers.tickAll();
    expect(projectStateOf(village(), "boxcutter")?.isDark).toBe(false);
  });

  it("a house quiet for an hour is not dark: nobody is home, and nothing is claimed", () => {
    const store = emptyStore();
    store.addLines(inventedLines(4));
    const realFeeds = { projects: [], unreadable: () => [] };
    const later = new Date(A_MOMENT.getTime() + QUIET_AFTER_MS + 60_000);

    const state = projectStateOf(readVillageOfHub({ store, projects: PROJECTS, now: later, realFeeds }), "boxcutter");

    expect(state).toMatchObject({ isDark: false, whyDark: null, agents: [], workingCount: 0 });
  });

  it("crew runs in a project without a house go to Main Street, and count nowhere else", () => {
    const store = emptyStore();
    const [line] = inventedLines(1);
    store.addLines([{ ...line, project: "big-bro-pager", agent: "big-bro", details: CREW_LINE_DETAILS }]);
    const village = readVillageOfHub({ store, projects: PROJECTS, now: A_MOMENT, realFeeds: { projects: [], unreadable: () => [] } });

    expect(village.projects.every((state) => state.agents.length === 0)).toBe(true);
    expect(village.withoutHouse?.map((state) => state.project)).toEqual(["big-bro-pager"]);
  });
});
