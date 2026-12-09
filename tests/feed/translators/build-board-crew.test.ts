import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CREW_FILE_VARIABLE } from "../../../config/houses";
import { TEAM_HOUSE_PROJECT } from "../../../lib/demo/scripts/team-house";
import { configuredRealFeeds, crewFeed, type RealFeed } from "../../../lib/demo/real-feeds";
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
    catchUpHub({ store, now: () => NOW, realFeeds: feeds });
    return villageNow({ store, now: NOW, realFeeds: lookAtRealFeeds(feeds) });
  } finally {
    store.close();
  }
}

const villageWithCrew = (file: object) => villageFedBy([crewFeed(writtenCrewFile(JSON.stringify(file)).path)]);

function crewAtWork(village: VillageState, project: string): string[] {
  const agents = projectStateOf(village, project)?.agents ?? [];
  return agents
    .filter((agent) => agent.isWorking && ["hexx", "mello", "sora"].includes(agent.name))
    .map((agent) => agent.name);
}

const crewAtHome = (village: VillageState, project: string) =>
  (projectStateOf(village, project)?.agents ?? [])
    .map((agent) => agent.name)
    .filter((name) => ["hexx", "mello", "sora"].includes(name));

describe("where the crew file is", () => {
  it("is the setting, its usual place under home when unset, and nowhere when set empty", () => {
    expect(CREW_FILE_VARIABLE).toBe("HUB_CREW_FILE");
    expect(crewFilePath({})).toBe(
      join(homedir(), "Library/Application Support/Übersicht/widgets/build-board/.crew.json"),
    );
    expect(crewFilePath({ HUB_CREW_FILE: " somewhere/.crew.json " })).toBe("somewhere/.crew.json");
    expect(crewFilePath({ HUB_CREW_FILE: "" })).toBeNull();
    expect(configuredRealFeeds({ HUB_CREW_FILE: "somewhere/.crew.json" }).map((feed) => feed.project)).toEqual([
      CREW_FEED_NAME,
    ]);
  });
});

describe("crew residents in the village", () => {
  it("lights the house of the project a crew member is working in, and no other", () => {
    const village = villageWithCrew(crewFile([run("a1", "hexx", "approval-desk", "working", 60)]));

    expect(crewAtWork(village, "approval-desk")).toEqual(["hexx"]);
    expect(crewAtHome(village, TEAM_HOUSE_PROJECT)).toEqual([]);
  });

  it("H10: a crew resident in a scripted house leaves the house saying demo", () => {
    const village = villageWithCrew(crewFile([run("a1", "hexx", "approval-desk", "working", 60)]));
    expect(projectStateOf(village, "approval-desk")?.isDemo).toBe(true);
  });

  it("doesn't light a house for a run that is done, failed or stuck", () => {
    const village = villageWithCrew(
      crewFile(
        [run("s1", "sora", TEAM_HOUSE_PROJECT, "stuck", 600)],
        [run("d1", "hexx", "approval-desk", "done", 300, 120), run("f1", "mello", "approval-desk", "failed", 300, 60)],
      ),
    );

    expect(crewAtWork(village, "approval-desk")).toEqual([]);
    expect(crewAtWork(village, TEAM_HOUSE_PROJECT)).toEqual([]);
    // A finished run's resident has gone home; a stuck one is still there, just not at work.
    expect(crewAtHome(village, "approval-desk")).toEqual([]);
    expect(crewAtHome(village, TEAM_HOUSE_PROJECT)).toEqual(["sora"]);
  });

  it("keeps a crew member at work while another copy of them still works in the same house", () => {
    const village = villageWithCrew(
      crewFile(
        [run("a2", "hexx", "approval-desk", "working", 200)],
        [run("a1", "hexx", "approval-desk", "done", 300, 60)],
      ),
    );

    expect(crewAtWork(village, "approval-desk")).toEqual(["hexx"]);
  });

  it("sends a run in a project without a house to Main Street, never into a house", () => {
    const file = crewFile(
      [run("x1", "hexx", "agent-hub", "working", 60)],
      [run("x2", "mello", "build-board", "done", 90, 30)],
    );

    expect(new Set(translateCrewFile(file).lines.map((line) => line.project))).toEqual(new Set(["agent-hub", "build-board"]));
    const village = villageWithCrew(file);
    const empty = villageFedBy([]);
    expect(village.projects).toEqual(empty.projects);
    expect(village.waitingCount).toBe(empty.waitingCount);
    const withoutHouse = village.withoutHouse ?? [];
    expect(withoutHouse.map((project) => project.project)).toEqual(["build-board", "agent-hub"]);
    expect(withoutHouse.find((project) => project.project === "agent-hub")?.agents.map((agent) => [agent.name, agent.isWorking])).toEqual([
      ["hexx", true],
    ]);
    expect(withoutHouse.find((project) => project.project === "build-board")?.agents).toEqual([]);
  });

  it("walks Big Bro to the post office for real when he works on big-bro-pager, and coding in a house still comes first", () => {
    const village = villageWithCrew(
      crewFile([
        run("p1", "big-bro", "big-bro-pager", "working", 60),
        run("m1", "maya", "a-houseless-project", "working", 60),
        run("m2", "maya", "approval-desk", "working", 30),
      ]),
    );

    expect(crewGoalOf("big-bro", village)).toEqual({ kind: "life work", project: "big-bro-pager", place: "post office" });
    expect(crewGoalOf("maya", village)).toEqual({ kind: "at work", project: "approval-desk" });
    expect(pagerHasNews(village)).toBe(false);
    expect(village.projects.find((project) => project.project === "approval-desk")?.isDemo).toBe(true);
  });

  it("H8: refuses a run that doesn't say enough, and still shows the others", () => {
    const file = crewFile(
      [run("a1", "hexx", "approval-desk", "working", 60)],
      [run("d1", "mello", "approval-desk", "done", 90)],
    );
    const feed = translateCrewFile(file);

    expect(feed.refused).toHaveLength(1);
    expect(feed.refused[0].problems[0].field).toBe("when");
    expect(crewAtWork(villageWithCrew(file), "approval-desk")).toEqual(["hexx"]);
  });

  it("never copies a run's task into the hub's lines", () => {
    const feed = translateCrewFile(crewFile([run("a1", "hexx", "approval-desk", "working", 60)]));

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
          [run("a1", "hexx", "approval-desk", "working", 60)],
          [run("d1", "mello", "approval-desk", "done", 90, 30)],
        ),
      ),
    );
    const sha256 = () => createHash("sha256").update(readFileSync(path)).digest("hex");
    const before = { hash: sha256(), changedAt: statSync(path).mtimeMs, files: readdirSync(folder) };

    for (let ask = 0; ask < 3; ask += 1) villageFedBy([crewFeed(path)]);

    expect({ hash: sha256(), changedAt: statSync(path).mtimeMs, files: readdirSync(folder) }).toEqual(before);
  });
});
