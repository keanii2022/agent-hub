import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "../../app/api/village/route";
import {
  APPROVAL_DESK_DATABASE_VARIABLE,
  HUB_DATABASE_PATH_VARIABLE,
  HUB_FROZEN_AT_VARIABLE,
  closeDemoHub,
  demoHub,
  type RealFeed,
} from "../../lib/demo";
import { APPROVAL_DESK_PROJECT } from "../../lib/feed/translators/approval-desk";
import { catchUpHub } from "../../lib/hub";
import { openHubStore } from "../../lib/store";
import { keepTheNetworkOff } from "../demo/network-off";
import { feedLine } from "../feed/lines";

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

function temporaryDatabasePath(): string {
  const folder = mkdtempSync(join(tmpdir(), "agent-hub-one-shot-"));
  temporaryFolders.push(folder);
  return join(folder, "hub.sqlite");
}

afterEach(() => {
  closeDemoHub();
  vi.unstubAllEnvs();
  for (const folder of temporaryFolders.splice(0)) {
    rmSync(folder, { recursive: true, force: true });
  }
});

/** Runs one of the commands the way `npm run` does, as its own process that ends. */
async function command(name: "catch-up" | "village-state", databasePath: string): Promise<string> {
  const environment: NodeJS.ProcessEnv = {
    ...process.env,
    [HUB_DATABASE_PATH_VARIABLE]: databasePath,
    [HUB_FROZEN_AT_VARIABLE]: FROZEN_AT,
  };
  delete environment[APPROVAL_DESK_DATABASE_VARIABLE];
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

function webHubOn(databasePath: string) {
  vi.stubEnv(HUB_DATABASE_PATH_VARIABLE, databasePath);
  vi.stubEnv(HUB_FROZEN_AT_VARIABLE, FROZEN_AT);
  vi.stubEnv(APPROVAL_DESK_DATABASE_VARIABLE, "");
  return demoHub();
}

describe("the hub without a server", () => {
  it("prints the very village state the web hub serves at one frozen moment", async () => {
    webHubOn(temporaryDatabasePath());
    const served = await GET().json();

    const databasePath = temporaryDatabasePath();
    await command("catch-up", databasePath);
    const printed = JSON.parse(await command("village-state", databasePath));

    // Besides the web hub's answer, the widget is told which projects its desk can answer.
    const { canAnswer, canAnswerReal, ...village } = printed;
    expect(printed.asOf).toBe(FROZEN_AT);
    expect(village).toEqual(served);
    expect(canAnswer).toEqual(expect.arrayContaining(["approval-desk"]));
    expect(canAnswerReal).toEqual([]);
  });

  it("catching up twice adds nothing twice", async () => {
    const databasePath = temporaryDatabasePath();
    const first = addedBy(await command("catch-up", databasePath));
    const afterFirst = storedIds(databasePath);
    const second = addedBy(await command("catch-up", databasePath));

    expect(first).toBeGreaterThan(0);
    expect(first).toBe(afterFirst.length);
    expect(second).toBe(0);
    expect(storedIds(databasePath)).toEqual(afterFirst);
  });

  it("catching up twice reads a real feed again but stores its lines once", () => {
    const realLines = [
      feedLine({ at: "01:00", project: APPROVAL_DESK_PROJECT, demo: false }),
      feedLine({ at: "02:00", project: APPROVAL_DESK_PROJECT, demo: false }),
    ];
    let reads = 0;
    const realFeed: RealFeed = {
      project: APPROVAL_DESK_PROJECT,
      read() {
        reads += 1;
        return { lines: realLines, refused: [], newestRow: 2 };
      },
    };
    const store = openHubStore(temporaryDatabasePath());
    try {
      const catchUp = () =>
        catchUpHub({ store, now: () => new Date(FROZEN_AT), realFeeds: [realFeed] });
      expect(catchUp().realFeeds).toEqual([
        { project: APPROVAL_DESK_PROJECT, added: 2, alreadyStored: 0, refused: [], problem: null },
      ]);
      expect(catchUp().realFeeds[0]).toMatchObject({ added: 0, alreadyStored: 2 });
      expect(reads).toBe(2);
      expect(store.readLines({ project: APPROVAL_DESK_PROJECT })).toHaveLength(2);
    } finally {
      store.close();
    }
  });

  it("the village-state command only reads", async () => {
    const databasePath = temporaryDatabasePath();
    await command("catch-up", databasePath);
    const before = storedIds(databasePath);
    await command("village-state", databasePath);
    expect(storedIds(databasePath)).toEqual(before);
  });

  it("the web hub and several catch-ups on one record at the same time write no line twice", async () => {
    const alone = temporaryDatabasePath();
    const linesOfOneCatchUp = addedBy(await command("catch-up", alone));

    const shared = temporaryDatabasePath();
    const catchUps = [1, 2, 3].map(() => command("catch-up", shared));
    // The web hub's own start fills the record while the commands are running.
    const webHubAdded = webHubOn(shared).player.firstPlay.added;
    const commandsAdded = (await Promise.all(catchUps)).map(addedBy);

    const stored = storedIds(shared);
    expect(new Set(stored).size).toBe(stored.length);
    expect(stored).toHaveLength(linesOfOneCatchUp);
    // Every line was added by exactly one of the four writers.
    expect(webHubAdded + commandsAdded.reduce((sum, added) => sum + added, 0)).toBe(linesOfOneCatchUp);
  });
});
