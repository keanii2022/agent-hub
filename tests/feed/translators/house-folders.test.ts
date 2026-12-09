import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { houses, type WakeableHouseEntry } from "../../../config/houses";
import { crewFeed, readVillageOfHub, type RealFeed } from "../../../lib/demo/real-feeds";
import { TEAM_HOUSE_PROJECT } from "../../../lib/demo/scripts/team-house";
import { readCrewFeed, translateCrewFile } from "../../../lib/feed/translators/build-board-crew";
import { houseOfFolder } from "../../../lib/feed/translators/house-folders";
import { catchUpHub, lookAtRealFeeds } from "../../../lib/hub";
import { IN_MEMORY_DATABASE, openHubStore } from "../../../lib/store";
import { answerLine } from "../../../mcp/json-rpc";
import { HUB_TOOLS, type HubTools } from "../../../mcp/tools";
import { projectStateOf, type VillageProject } from "../../../lib/village/state";

// The BoxCutter building's real activity: crew runs and session reports from
// the folders its entry lists. Every folder below the home folder, run, id and
// time here is invented; no file inside either BoxCutter folder is ever read.

const NOW = new Date("2026-12-08T12:00:00.000Z");
const secondsAgo = (seconds: number) => Math.floor(NOW.getTime() / 1000) - seconds;
const HOME = "/home/example";

const temporaryFolders: string[] = [];
afterEach(() => {
  for (const folder of temporaryFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function temporaryFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "hub-house-folders-"));
  temporaryFolders.push(folder);
  return folder;
}

function crewFile(runs: { id: string; who: string; project: string; cwd: string }[]) {
  return {
    open: Object.fromEntries(
      runs.map((run) => [run.id, { ...run, status: "working", started: secondsAgo(60), task: "invented task" }]),
    ),
    agents: {},
    updated: secondsAgo(10),
  };
}

function writtenCrewFile(file: object): string {
  const path = join(temporaryFolder(), ".crew.json");
  writeFileSync(path, JSON.stringify(file));
  return path;
}

describe("which house a folder counts as", () => {
  const list: WakeableHouseEntry[] = [
    ...houses,
    {
      project: "invented-annex",
      lot: "far left of the upper street",
      build: "plaster cottage",
      sign: "pink star",
      props: [],
      data: "real",
      folders: ["~/Projects/boxcutter/annex"],
    },
  ];

  it.each([
    ["~/Projects/boxcutter", TEAM_HOUSE_PROJECT],
    ["~/Ventures/boxcutter-business", TEAM_HOUSE_PROJECT],
    [`${HOME}/Projects/boxcutter/prototype/invented`, TEAM_HOUSE_PROJECT],
    [`${HOME}/Ventures/boxcutter-business/invented-leads/week-1`, TEAM_HOUSE_PROJECT],
    [`${HOME}/Projects/boxcutter/annex/inside`, "invented-annex"],
    [`${HOME}/Projects/boxcutter-other`, null],
    [`${HOME}/Ventures`, null],
    ["/elsewhere/Projects/boxcutter", null],
  ])("%s counts as %s", (folder, project) => {
    expect(houseOfFolder(folder, list, HOME)).toBe(project);
  });
});

describe("crew runs in BoxCutter's folders", () => {
  it("light the BoxCutter building, whatever build-board named the project", () => {
    const file = crewFile([
      { id: "b1", who: "maya", project: "boxcutter-business", cwd: `${HOME}/Ventures/boxcutter-business/invented-leads` },
      { id: "b2", who: "hexx", project: "invented-name", cwd: `${HOME}/Projects/boxcutter` },
      { id: "o1", who: "sora", project: "agent-hub", cwd: `${HOME}/Projects/agent-hub` },
    ]);

    const lines = translateCrewFile(file, { houses, home: HOME }).lines;

    expect(lines.map((line) => [line.agent, line.project])).toEqual([
      ["maya", TEAM_HOUSE_PROJECT],
      ["hexx", TEAM_HOUSE_PROJECT],
      ["sora", "agent-hub"],
    ]);
    expect(lines.every((line) => line.demo === false)).toBe(true);
  });

  it("keep their own project name when no house lists their folder, or they name no folder", () => {
    const file = crewFile([{ id: "x1", who: "hexx", project: "build-board", cwd: `${HOME}/Projects/build-board` }]);
    const withoutFolder = { ...file, open: { x2: { ...file.open.x1, id: "x2", cwd: undefined } } };

    expect(translateCrewFile(file, { houses, home: HOME }).lines[0].project).toBe("build-board");
    expect(translateCrewFile(withoutFolder, { houses, home: HOME }).lines[0].project).toBe("build-board");
  });
});

describe("a house listed real without a feed of its own", () => {
  const listedReal: VillageProject[] = [{ project: TEAM_HOUSE_PROJECT, data: "real" }];

  function villageFedBy(feeds: RealFeed[]) {
    const store = openHubStore(IN_MEMORY_DATABASE);
    try {
      catchUpHub({ store, now: () => NOW, realFeeds: feeds });
      return readVillageOfHub({ store, projects: listedReal, now: NOW, realFeeds: lookAtRealFeeds(feeds) });
    } finally {
      store.close();
    }
  }

  it("drops its DEMO tag once crew runs in its folders come in, and shows only them", () => {
    const path = writtenCrewFile(
      crewFile([{ id: "b1", who: "maya", project: "boxcutter-business", cwd: join(homedir(), "Ventures/boxcutter-business") }]),
    );
    const house = projectStateOf(villageFedBy([crewFeed(path)]), TEAM_HOUSE_PROJECT);

    expect(house?.isDemo).toBe(false);
    expect(house?.agents.map((agent) => agent.name)).toEqual(["maya"]);
  });

  it("H10: with no real lines it plays its scripted day and keeps the DEMO tag", () => {
    const house = projectStateOf(villageFedBy([]), TEAM_HOUSE_PROJECT);

    expect(house?.isDemo).toBe(true);
    expect(house?.lastNewsAt).not.toBeNull();
  });
});

describe("session reports from BoxCutter's folders", () => {
  it("go to the BoxCutter building, whatever project the session names", () => {
    const store = openHubStore(IN_MEMORY_DATABASE);
    const hub: HubTools = {
      openStore: () => ({ ...store, close: () => {} }),
      now: () => NOW,
      realFeeds: () => [],
      plans: () => ({ plansFolder: null, hubFolder: process.cwd() }),
    };
    const reply = answerLine(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "report",
          arguments: {
            project: "boxcutter-business",
            folder: join(homedir(), "Ventures/boxcutter-business/invented-drafts"),
            what: "Drafted three invented follow-ups.",
          },
        },
      }),
      HUB_TOOLS,
      hub,
    );

    expect(JSON.stringify(reply)).toContain(`Added to ${TEAM_HOUSE_PROJECT}`);
    expect(store.readLines({ project: TEAM_HOUSE_PROJECT }).map((stored) => stored.line.what)).toEqual([
      "Drafted three invented follow-ups.",
    ]);
    store.close();
  });
});

describe("H3: the hub never writes to BoxCutter's folders", () => {
  function snapshot(folder: string): string[] {
    return readdirSync(folder, { recursive: true, withFileTypes: true }).map((entry) => {
      const path = join(entry.parentPath, entry.name);
      const contents = entry.isFile() ? createHash("sha256").update(readFileSync(path)).digest("hex") : "folder";
      return `${path} ${contents} ${statSync(path).mtimeMs}`;
    });
  }

  it("H3: reading crew runs and the village from both folders leaves every file in them as it was", () => {
    const home = temporaryFolder();
    const business = join(home, "Ventures/boxcutter-business");
    const repo = join(home, "Projects/boxcutter");
    for (const folder of [join(business, "invented-leads"), join(repo, "src")]) {
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, "invented.txt"), "invented rows only\n");
    }
    const before = [snapshot(business), snapshot(repo), statSync(home).mtimeMs];

    const path = writtenCrewFile(
      crewFile([
        { id: "b1", who: "maya", project: "boxcutter-business", cwd: join(business, "invented-leads") },
        { id: "b2", who: "hexx", project: "boxcutter", cwd: join(repo, "src") },
      ]),
    );
    const feed: RealFeed = { project: "build-board crew list", read: () => readCrewFeed(path, { houses, home }) };
    const store = openHubStore(IN_MEMORY_DATABASE);
    for (let ask = 0; ask < 3; ask += 1) {
      catchUpHub({ store, now: () => NOW, realFeeds: [feed] });
      readVillageOfHub({
        store,
        projects: [{ project: TEAM_HOUSE_PROJECT, data: "real" }],
        now: NOW,
        realFeeds: lookAtRealFeeds([feed]),
      });
    }
    store.close();

    expect([snapshot(business), snapshot(repo), statSync(home).mtimeMs]).toEqual(before);
  });
});
