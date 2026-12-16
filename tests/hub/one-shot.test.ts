import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { CREW_FILE_VARIABLE } from "../../config/houses";
import {
  HUB_DATABASE_PATH_VARIABLE,
  HUB_FROZEN_AT_VARIABLE,
  catchUpHub,
  type RealFeed,
} from "../../lib/hub";
import { HUB_PROJECTS_FOLDERS_VARIABLE } from "../../lib/hub/street-file";
import { openHubStore } from "../../lib/store";
import { feedLine } from "../feed/lines";
import { keepTheNetworkOff } from "./network-off";

keepTheNetworkOff();

const run = promisify(execFile);
const FROZEN_AT = "2026-10-05T14:07:30Z";
const REPO = join(import.meta.dirname, "..", "..");
const NODE_FLAGS = [
  "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
  "--disable-warning=ExperimentalWarning",
  "--import",
  "./scripts/hub/find-typescript.ts",
];

const temporaryFolders: string[] = [];
const PROJECT = "boxcutter";
const FROZEN_SECONDS = Math.floor(new Date(FROZEN_AT).getTime() / 1000);

/** An invented crew file, shaped like build-board's: three runs, one still going. */
function inventedCrewFile(): string {
  const folder = mkdtempSync(join(tmpdir(), "agent-hub-one-shot-crew-"));
  temporaryFolders.push(folder);
  const path = join(folder, ".crew.json");
  const run = (id: string, who: string, startedAgo: number) => ({ id, who, project: PROJECT, status: "working", task: "invented task", started: FROZEN_SECONDS - startedAgo });
  const ended = (id: string, who: string, startedAgo: number) => ({ ...run(id, who, startedAgo), status: "done", ended: FROZEN_SECONDS - startedAgo + 60, reason: null });
  writeFileSync(path, JSON.stringify({
    open: { "run-1": run("run-1", "hexx", 120) },
    agents: { mello: { history: [ended("run-2", "mello", 600)] }, c: { history: [ended("run-3", "c", 900)] } },
    updated: FROZEN_SECONDS - 10,
  }));
  return path;
}

function temporaryDatabasePath(): string {
  const folder = mkdtempSync(join(tmpdir(), "agent-hub-one-shot-"));
  temporaryFolders.push(folder);
  return join(folder, "hub.sqlite");
}

afterEach(() => {
  for (const folder of temporaryFolders.splice(0)) {
    rmSync(folder, { recursive: true, force: true });
  }
});

/** Runs one of the commands the way `npm run` does, as its own process that ends. */
async function command(name: "catch-up" | "village-state", databasePath: string, crewFile: string): Promise<string> {
  // An empty home: the houses' "~/Projects/..." asks commands would otherwise run the
  // real projects on this computer, whose answers change from one run to the next.
  const home = mkdtempSync(join(tmpdir(), "agent-hub-one-shot-home-"));
  temporaryFolders.push(home);
  const environment: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: home,
    [HUB_PROJECTS_FOLDERS_VARIABLE]: join(home, "Projects"),
    [HUB_DATABASE_PATH_VARIABLE]: databasePath,
    [HUB_FROZEN_AT_VARIABLE]: FROZEN_AT,
    [CREW_FILE_VARIABLE]: crewFile,
  };
  const { stdout } = await run(process.execPath, [...NODE_FLAGS, `scripts/hub/${name}.ts`], {
    cwd: REPO,
    env: environment,
  });
  return stdout;
}

function addedBy(catchUpOutput: string): number {
  const added = /: (\d+) new lines,/.exec(catchUpOutput);
  if (added === null) throw new Error(`Catch-up said something unexpected: ${catchUpOutput}`);
  return Number(added[1]);
}

function storedIds(databasePath: string): string[] {
  const store = openHubStore(databasePath);
  try {
    return store.readLines().map((stored) => `${stored.line.project}/${stored.line.id}`);
  } finally {
    store.close();
  }
}


describe("the hub without a server", () => {
  it("prints the village state at the one frozen moment, with the projects its desk can answer", async () => {
    const crewFile = inventedCrewFile();
    const databasePath = temporaryDatabasePath();
    await command("catch-up", databasePath, crewFile);
    const printed = JSON.parse(await command("village-state", databasePath, crewFile));

    expect(printed.asOf).toBe(FROZEN_AT);
    expect(Array.isArray(printed.projects)).toBe(true);
    expect(Array.isArray(printed.canAnswer)).toBe(true);
  });

  it("catching up twice adds nothing twice", async () => {
    const databasePath = temporaryDatabasePath();
    const crewFile = inventedCrewFile();
    const first = addedBy(await command("catch-up", databasePath, crewFile));
    const afterFirst = storedIds(databasePath);
    const second = addedBy(await command("catch-up", databasePath, crewFile));

    expect(first).toBeGreaterThan(0);
    expect(first).toBe(afterFirst.length);
    expect(second).toBe(0);
    expect(storedIds(databasePath)).toEqual(afterFirst);
  });

  it("catching up twice reads a real feed again but stores its lines once", () => {
    const realLines = [
      feedLine({ at: "01:00", project: PROJECT }),
      feedLine({ at: "02:00", project: PROJECT }),
    ];
    let reads = 0;
    const realFeed: RealFeed = {
      project: PROJECT,
      read() {
        reads += 1;
        return { lines: realLines, refused: [], newestRow: 2 };
      },
    };
    const store = openHubStore(temporaryDatabasePath());
    try {
      const catchUp = () =>
        catchUpHub({ store, realFeeds: [realFeed] });
      expect(catchUp().realFeeds).toEqual([
        { project: PROJECT, added: 2, alreadyStored: 0, refused: [], problem: null },
      ]);
      expect(catchUp().realFeeds[0]).toMatchObject({ added: 0, alreadyStored: 2 });
      expect(reads).toBe(2);
      expect(store.readLines({ project: PROJECT })).toHaveLength(2);
    } finally {
      store.close();
    }
  });

  it("the village-state command only reads", async () => {
    const databasePath = temporaryDatabasePath();
    const crewFile = inventedCrewFile();
    await command("catch-up", databasePath, crewFile);
    const before = storedIds(databasePath);
    await command("village-state", databasePath, crewFile);
    expect(storedIds(databasePath)).toEqual(before);
  });

  it("several catch-ups on one record at the same time write no line twice", async () => {
    const crewFile = inventedCrewFile();
    const alone = temporaryDatabasePath();
    const linesOfOneCatchUp = addedBy(await command("catch-up", alone, crewFile));

    const shared = temporaryDatabasePath();
    const added = (await Promise.all([1, 2, 3, 4].map(() => command("catch-up", shared, crewFile)))).map(addedBy);

    const stored = storedIds(shared);
    expect(new Set(stored).size).toBe(stored.length);
    expect(stored).toHaveLength(linesOfOneCatchUp);
    // Every line was added by exactly one of the four writers.
    expect(added.reduce((sum, count) => sum + count, 0)).toBe(linesOfOneCatchUp);
  });
});
