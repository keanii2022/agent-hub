import { afterEach, describe, expect, it } from "vitest";
import { GET } from "../../../app/api/village/route";
import { houses } from "../../../config/houses";
import { closeRunningHub, runningHub } from "../../../lib/hub";
import { IN_MEMORY_DATABASE, openHubStore, type HubStore, type LineFilter } from "../../../lib/store";
import { villageHouses } from "../../../lib/village/houses";
import {
  VILLAGE_LOOKS_BACK_MS,
  VILLAGE_STATE_ROUTE,
  houseStatusFrom,
  projectStateOf,
  projectsOf,
  readVillageState,
  villageStateAt,
  type VillageProject,
  type VillageState,
} from "../../../lib/village/state";
import { feedLine, momentAt } from "../../feed/lines";
import { handTimer } from "../../hub/helpers";
import { keepTheNetworkOff } from "../../hub/network-off";

const network = keepTheNetworkOff();

const boxcutterHouse = villageHouses.find((house) => house.project === "boxcutter")!;
const projects: VillageProject[] = [{ project: "boxcutter" }, { project: "garden" }];
const NOW = momentAt("10:00");

// Invented lines: one agent working in each project.
const inventedLines = () => [
  feedLine({ at: "01:00", project: "boxcutter", agent: "builder" }),
  feedLine({ at: "02:00", project: "garden", agent: "helper" }),
];

const openStores: HubStore[] = [];

function storeWithLines(): HubStore {
  const store = openHubStore(IN_MEMORY_DATABASE);
  openStores.push(store);
  store.addLines(inventedLines());
  return store;
}

afterEach(() => {
  closeRunningHub();
  for (const store of openStores.splice(0)) store.close();
});

describe("reading the village's state from the hub's record", () => {
  it("gives the state of the lines the record holds, at the moment asked for", () => {
    const store = storeWithLines();
    const state = readVillageState({ store, projects, now: NOW });

    expect(state).toEqual(villageStateAt({ projects, lines: store.readLines().map((stored) => stored.line), now: NOW }));
    expect(state.asOf).toBe("2026-10-05T09:10:00Z");
    expect(projectStateOf(state, "boxcutter")).toMatchObject({ isDark: false, workingCount: 1 });
    expect(projectStateOf(state, "garden")).toMatchObject({ isDark: false, workingCount: 1 });
  });

  it("H4: only reads; the record holds the same lines afterwards", () => {
    const store = storeWithLines();
    const before = store.readLines({ order: "stored" });
    readVillageState({ store, projects, now: NOW });
    readVillageState({ store, projects, now: NOW });
    expect(store.readLines({ order: "stored" })).toEqual(before);
  });

  it("follows the record as new lines come in", () => {
    const store = storeWithLines();
    const working = () => projectStateOf(readVillageState({ store, projects, now: NOW }), "boxcutter")!.workingCount;
    expect(working()).toBe(1);
    store.addLines([feedLine({ at: "03:00", project: "boxcutter", agent: "builder", status: "done" })]);
    expect(working()).toBe(0);
  });

  it("looks back one day and no further", () => {
    expect(VILLAGE_LOOKS_BACK_MS).toBe(24 * 60 * 60 * 1000);

    const asked: LineFilter[] = [];
    const store: Pick<HubStore, "readLines"> = {
      readLines(filter = {}) {
        asked.push(filter);
        return [];
      },
    };
    readVillageState({ store, projects, now: NOW });
    expect(asked).toEqual(projects.map(({ project }) => ({ project, happenedSince: new Date(NOW.getTime() - VILLAGE_LOOKS_BACK_MS) })));
  });

  it("leaves out what is older than it looks back", () => {
    const store = openHubStore(IN_MEMORY_DATABASE);
    openStores.push(store);
    store.addLines([
      feedLine({ at: "01:00", status: "needs_human", id: "old ask", request: "TASK-1" }),
      feedLine({ at: "09:00", status: "needs_human", id: "new ask", request: "TASK-2" }),
    ]);
    const read = (looksBackMs: number): string[] =>
      readVillageState({ store, projects: [{ project: "garden" }], now: momentAt("10:00"), looksBackMs }).projects[0].waiting.map(
        (item) => item.line.id,
      );

    expect(read(10 * 60 * 1000)).toEqual(["old ask", "new ask"]);
    expect(read(2 * 60 * 1000)).toEqual(["new ask"]);
  });
});

describe("one broken project never stops the others", () => {
  it("H9: a house whose lines cannot be read goes dark while the others keep running", () => {
    const store = storeWithLines();
    const failsForBoxcutter: Pick<HubStore, "readLines"> = {
      readLines(filter) {
        if (filter?.project === "boxcutter") throw new Error("the disk gave up");
        return store.readLines(filter);
      },
    };
    const state = readVillageState({ store: failsForBoxcutter, projects, now: NOW });

    expect(projectStateOf(state, "boxcutter")).toMatchObject({ isDark: true, whyDark: "feed_failed", agents: [] });
    expect(houseStatusFrom(boxcutterHouse, state)).toMatchObject({ isDark: true, note: "no news" });
    expect(projectStateOf(state, "garden")).toEqual(projectStateOf(readVillageState({ store, projects, now: NOW }), "garden"));
  });

  it("H9: a house lights up again once its lines can be read again", () => {
    const store = storeWithLines();
    let diskWorks = false;
    const flaky: Pick<HubStore, "readLines"> = {
      readLines(filter) {
        if (!diskWorks && filter?.project === "boxcutter") throw new Error("the disk gave up");
        return store.readLines(filter);
      },
    };
    expect(readVillageState({ store: flaky, projects, now: NOW }).projects[0].isDark).toBe(true);
    diskWorks = true;
    expect(readVillageState({ store: flaky, projects, now: NOW }).projects[0].isDark).toBe(false);
  });

  it("H9: with every project unreadable the village still answers, with every house dark", () => {
    const store: Pick<HubStore, "readLines"> = {
      readLines() {
        throw new Error("the disk gave up");
      },
    };
    const state = readVillageState({ store, projects, now: NOW });
    expect(state.projects.map((project) => project.whyDark)).toEqual(["feed_failed", "feed_failed"]);
    expect(state.waitingCount).toBe(0);
  });
});

describe("the page's way to the village's state", () => {
  const startHub = () => runningHub({ databasePath: IN_MEMORY_DATABASE, now: () => NOW, realFeeds: [], timer: handTimer().timer });

  it("H11: answers with the state at the hub's own clock, without the network", async () => {
    const hub = startHub();
    hub.store.addLines(inventedLines());
    const response = GET();
    // The whiteboards come from the plans on disk, not the record: step 37's tests cover them.
    const { whiteboards, ...state } = (await response.json()) as VillageState;

    expect(response.status).toBe(200);
    expect(Array.isArray(whiteboards)).toBe(true);
    expect(state.projects).toEqual(readVillageState({ store: hub.store, projects: projectsOf(houses), now: NOW }).projects);
    expect(state.asOf).toBe("2026-10-05T09:10:00Z");
    expect(network.attempts).toEqual([]);
  });

  it("H10: with nothing in the record, nobody is home and nothing is made up", async () => {
    startHub();
    const state = (await GET().json()) as VillageState;
    expect(state.projects.map((project) => project.project)).toEqual(projectsOf(houses).map(({ project }) => project));
    for (const project of state.projects) expect(project).toMatchObject({ isDark: false, agents: [], waiting: [], ready: [] });
  });

  it("H9: still answers when the record cannot be read at all, with every house dark", async () => {
    startHub().store.close();
    const response = GET();
    const state = (await response.json()) as VillageState;

    expect(response.status).toBe(200);
    expect(state.projects.map((project) => project.whyDark)).toEqual(projectsOf(houses).map(() => "feed_failed"));
  });

  it("is where the page asks", () => {
    expect(VILLAGE_STATE_ROUTE).toBe("/api/village");
  });
});
