import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CREW_FILE_VARIABLE } from "../../../config/houses";
import { configuredRealFeeds, crewFeed, type RealFeed } from "../../../lib/hub/real-feeds";
import {
  CREW_FEED_NAME,
  crewFilePath,
  readCrewFeed,
  translateCrewFile,
} from "../../../lib/feed/translators/build-board-crew";
import { catchUpHub, lookAtRealFeeds, villageNow } from "../../../lib/hub";
import { IN_MEMORY_DATABASE, openHubStore } from "../../../lib/store";
import { crewGoalOf } from "../../../lib/village/crew";
import { projectStateOf, type VillageState } from "../../../lib/village/state";
import { pagerHasNews } from "../../../lib/village/street";

// A crew file shaped like the one build-board's crew-hook.py writes. Every
// run, id and time in it is invented; crew names and project names are the
// only real words.

const NOW = new Date("2026-12-08T12:00:00.000Z");
const secondsAgo = (seconds: number) => Math.floor(NOW.getTime() / 1000) - seconds;

type InventedRun = { id: string; who: string; project: string; status: string; started: number; ended?: number };

function run(
  id: string,
  who: string,
  project: string,
  status: string,
  startedAgo: number,
  endedAgo?: number,
): InventedRun {
  return {
    id,
    who,
    project,
    status,
    started: secondsAgo(startedAgo),
    ...(endedAgo !== undefined && { ended: secondsAgo(endedAgo) }),
  };
}

function crewFile(open: InventedRun[], finished: InventedRun[] = []) {
  const agents: Record<string, { history: object[] }> = {};
  for (const ended of finished) {
    (agents[ended.who] ??= { history: [] }).history.push({ ...ended, task: "invented task", reason: null });
  }
  return {
    open: Object.fromEntries(open.map((working) => [working.id, { ...working, task: "invented task" }])),
    agents,
    updated: secondsAgo(10),
  };
}

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function writtenCrewFile(contents: string): { folder: string; path: string } {
  const folder = mkdtempSync(join(tmpdir(), "hub-crew-"));
  folders.push(folder);
  const path = join(folder, ".crew.json");
  writeFileSync(path, contents);
  return { folder, path };
}

function villageFedBy(feeds: RealFeed[]): VillageState {
  const store = openHubStore(IN_MEMORY_DATABASE);
  try {
    catchUpHub({ store, realFeeds: feeds });
    return villageNow({ store, now: NOW, realFeeds: lookAtRealFeeds(feeds) });
  } finally {
    store.close();
  }
}

const villageWithCrew = (file: object) => villageFedBy([crewFeed(writtenCrewFile(JSON.stringify(file)).path)]);

/** Which crew members are at work in a project, each once however many copies of them there are. */
function crewAtWork(village: VillageState, project: string): string[] {
  const agents = projectStateOf(village, project)?.agents ?? [];
  const names = agents.filter((agent) => agent.isWorking).map((agent) => agent.name.replace(/ \d+$/, ""));
  return [...new Set(names)].filter((name) => ["hexx", "mello", "sora"].includes(name));
}

const residentsAt = (village: VillageState, project: string) =>
  (projectStateOf(village, project)?.agents ?? []).map((agent) => [agent.name, agent.isWorking]);

const crewAtHome = (village: VillageState, project: string) =>
  (projectStateOf(village, project)?.agents ?? [])
    .map((agent) => agent.name)
    .filter((name) => ["hexx", "mello", "sora"].includes(name));

describe("where the crew file is", () => {
  it("is the setting, the hub's own data/crew.json when unset, and nowhere when set empty", () => {
    expect(CREW_FILE_VARIABLE).toBe("HUB_CREW_FILE");
    expect(crewFilePath({})).toBe("data/crew.json");
    expect(crewFilePath({ HUB_CREW_FILE: " somewhere/.crew.json " })).toBe("somewhere/.crew.json");
    expect(crewFilePath({ HUB_CREW_FILE: "" })).toBeNull();
    expect(configuredRealFeeds({ HUB_CREW_FILE: "somewhere/.crew.json" }, { houses: [], places: [] }).map((feed) => feed.project)).toEqual([
      CREW_FEED_NAME,
    ]);
  });
});

describe("crew residents in the village", () => {
  it("lights the house of the project a crew member is working in, and no other", () => {
    const village = villageWithCrew(
      crewFile([run("a1", "hexx", "boxcutter", "working", 60), run("m1", "maya", "a-houseless-project", "working", 60)]),
    );

    expect(crewAtWork(village, "boxcutter")).toEqual(["hexx"]);
    expect(village.projects.map((project) => project.project)).not.toContain("a-houseless-project");
  });

  it("doesn't light a house for a run that is done, failed or stuck", () => {
    const village = villageWithCrew(
      crewFile(
        [run("s1", "sora", "boxcutter", "stuck", 600)],
        [run("d1", "hexx", "boxcutter", "done", 300, 120), run("f1", "mello", "boxcutter", "failed", 300, 60)],
      ),
    );

    expect(crewAtWork(village, "boxcutter")).toEqual([]);
    // A finished run's resident has gone home; a stuck one is still there, just not at work.
    expect(crewAtHome(village, "boxcutter")).toEqual(["sora"]);
  });

  it("keeps a crew member at work while another copy of them still works in the same house", () => {
    const village = villageWithCrew(
      crewFile(
        [run("a2", "hexx", "boxcutter", "working", 200)],
        [run("a1", "hexx", "boxcutter", "done", 300, 60)],
      ),
    );

    expect(crewAtWork(village, "boxcutter")).toEqual(["hexx"]);
  });

  it("makes each copy of a crew member working in one house its own resident", () => {
    const village = villageWithCrew(
      crewFile([
        run("a1", "hexx", "boxcutter", "working", 300),
        run("a2", "hexx", "boxcutter", "working", 200),
        run("a3", "hexx", "boxcutter", "working", 100),
      ]),
    );

    expect(residentsAt(village, "boxcutter")).toEqual(
      expect.arrayContaining([
        ["hexx", true],
        ["hexx 2", true],
        ["hexx 3", true],
      ]),
    );
    expect(residentsAt(village, "boxcutter")).toHaveLength(3);
  });

  it("shows at most three copies in one house: a fourth at once shares the third's resident", () => {
    const file = crewFile([
      run("a1", "hexx", "boxcutter", "working", 400),
      run("a2", "hexx", "boxcutter", "working", 300),
      run("a3", "hexx", "boxcutter", "working", 200),
      run("a4", "hexx", "boxcutter", "working", 100),
    ]);

    expect(new Set(translateCrewFile(file).lines.map((line) => line.agent))).toEqual(new Set(["hexx", "hexx 2", "hexx 3"]));
    expect(residentsAt(villageWithCrew(file), "boxcutter")).toHaveLength(3);
  });

  it("keeps a copy's resident from start to end, and gives a freed one to the next copy", () => {
    const file = crewFile(
      [run("a2", "hexx", "boxcutter", "working", 200), run("a3", "hexx", "boxcutter", "working", 50)],
      [run("a1", "hexx", "boxcutter", "done", 300, 100)],
    );
    const agentOf = (id: string) => translateCrewFile(file).lines.find((line) => line.request === `crew-${id}`)?.agent;

    expect([agentOf("a1"), agentOf("a2"), agentOf("a3")]).toEqual(["hexx", "hexx 2", "hexx"]);
    expect(residentsAt(villageWithCrew(file), "boxcutter")).toEqual(
      expect.arrayContaining([
        ["hexx", true],
        ["hexx 2", true],
      ]),
    );
  });

  it("sends a run in a project without a house to Main Street, never into a house", () => {
    const file = crewFile(
      [run("x1", "hexx", "phone-setup", "working", 60)],
      [run("x2", "mello", "build-board", "done", 90, 30)],
    );

    expect(new Set(translateCrewFile(file).lines.map((line) => line.project))).toEqual(new Set(["phone-setup", "build-board"]));
    const village = villageWithCrew(file);
    const empty = villageFedBy([]);
    expect(village.projects).toEqual(empty.projects);
    expect(village.waitingCount).toBe(empty.waitingCount);
    const withoutHouse = village.withoutHouse ?? [];
    expect(withoutHouse.map((project) => project.project)).toEqual(["build-board", "phone-setup"]);
    expect(withoutHouse.find((project) => project.project === "phone-setup")?.agents.map((agent) => [agent.name, agent.isWorking])).toEqual([
      ["hexx", true],
    ]);
    expect(withoutHouse.find((project) => project.project === "build-board")?.agents).toEqual([]);
  });

  it("walks Big Bro to big-bro-pager's own house while it is on the street, and coding in a house still comes first", () => {
    const village = villageWithCrew(
      crewFile([
        run("p1", "big-bro", "big-bro-pager", "working", 60),
        run("m1", "maya", "a-houseless-project", "working", 60),
        run("m2", "maya", "boxcutter", "working", 30),
      ]),
    );

    expect(crewGoalOf("big-bro", village)).toEqual({ kind: "at work", project: "big-bro-pager" });
    expect(crewGoalOf("maya", village)).toEqual({ kind: "at work", project: "boxcutter" });
    expect(pagerHasNews(village)).toBe(false);
  });

  it("H8: refuses a run that doesn't say enough, and still shows the others", () => {
    const file = crewFile(
      [run("a1", "hexx", "boxcutter", "working", 60)],
      [run("d1", "mello", "boxcutter", "done", 90)],
    );
    const feed = translateCrewFile(file);

    expect(feed.refused).toHaveLength(1);
    expect(feed.refused[0].problems[0].field).toBe("when");
    expect(crewAtWork(villageWithCrew(file), "boxcutter")).toEqual(["hexx"]);
  });

  it("never copies a run's task into the hub's lines", () => {
    const feed = translateCrewFile(crewFile([run("a1", "hexx", "boxcutter", "working", 60)]));

    expect(JSON.stringify(feed.lines)).not.toContain("invented task");
  });
});

describe("H9: a crew file that is missing or broken leaves the village as it was", () => {
  it.each([
    ["missing", null],
    ["not JSON", "{ open: "],
    ["the wrong shape", JSON.stringify({ open: [], agents: "none" })],
  ])("when the file is %s", (_, contents) => {
    const path = contents === null ? join(tmpdir(), "hub-crew-nowhere", ".crew.json") : writtenCrewFile(contents).path;

    expect(() => readCrewFeed(path)).toThrow("crew file");
    expect(villageFedBy([crewFeed(path)])).toEqual(villageFedBy([]));
  });
});

describe("H3: the hub never writes the crew file", () => {
  it("H3: reading it again and again leaves the file and its folder exactly as they were", () => {
    const { folder, path } = writtenCrewFile(
      JSON.stringify(
        crewFile(
          [run("a1", "hexx", "boxcutter", "working", 60)],
          [run("d1", "mello", "boxcutter", "done", 90, 30)],
        ),
      ),
    );
    const sha256 = () => createHash("sha256").update(readFileSync(path)).digest("hex");
    const before = { hash: sha256(), changedAt: statSync(path).mtimeMs, files: readdirSync(folder) };

    for (let ask = 0; ask < 3; ask += 1) villageFedBy([crewFeed(path)]);

    expect({ hash: sha256(), changedAt: statSync(path).mtimeMs, files: readdirSync(folder) }).toEqual(before);
  });
});
