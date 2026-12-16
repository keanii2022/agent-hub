import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { houses, type HouseWake, type WakeableHouseEntry } from "../../config/houses";
import { HUB_DATABASE_PATH_VARIABLE, lookAtRealFeeds, villageNow } from "../../lib/hub";
import { openHubStore } from "../../lib/store";
import { carryingLauncher, runStatus, startRun, type RunDesk, type RunToLaunch } from "../../scripts/hub/run-house";
import { keepTheNetworkOff } from "./network-off";

keepTheNetworkOff();

const run = promisify(execFile);
const REPO = join(import.meta.dirname, "..", "..");
const STAND_IN = join(import.meta.dirname, "stand-in-agent.mjs");
const NOW = new Date("2026-10-05T09:10:00Z");
const HOUSE = "boxcutter";

const temporaryFolders: string[] = [];

function temporaryFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "agent-hub-run-"));
  temporaryFolders.push(folder);
  return folder;
}

afterEach(() => {
  for (const folder of temporaryFolders.splice(0)) {
    rmSync(folder, { recursive: true, force: true });
  }
});

/** The real house list, with one house given a way to wake: only ever in a test. */
function housesWith(wake: HouseWake): WakeableHouseEntry[] {
  return houses.map((entry) => ("project" in entry && entry.project === HOUSE ? { ...entry, wake } : entry));
}

const standInWake = (folder: string, ...extra: string[]): HouseWake => ({
  kind: "project command",
  folder,
  command: [process.execPath, STAND_IN, HOUSE, ...extra],
});

/** A launcher that starts nothing: it writes down what it would have run and says the run is alive. */
function fakeLauncher() {
  const launched: RunToLaunch[] = [];
  return { launched, launch: (toLaunch: RunToLaunch) => (launched.push(toLaunch), process.pid) };
}

function deskWith(wake: HouseWake | null, launch: RunDesk["launch"]): RunDesk {
  return { houses: wake === null ? houses : housesWith(wake), runsFolder: join(temporaryFolder(), "runs"), launch, now: NOW };
}

describe("the run button's command", () => {
  it("one press starts one run, and a second press during the run starts none", () => {
    const { launched, launch } = fakeLauncher();
    const desk = deskWith(standInWake("/projects/stand-in"), launch);

    expect(startRun(desk, [HOUSE]).outcome).toBe("started");
    expect(launched).toHaveLength(1);
    expect(launched[0]).toMatchObject({ folder: "/projects/stand-in", command: [process.execPath, STAND_IN, HOUSE] });
    expect(runStatus(desk.houses, desk.runsFolder)).toEqual([{ project: HOUSE, lastRanAt: NOW.toISOString(), running: true }]);

    expect(startRun(desk, [HOUSE]).outcome).toBe("still_running");
    expect(launched).toHaveLength(1);
  });

  it("once the run has ended, the next press starts a new one", () => {
    const { launched, launch } = fakeLauncher();
    const desk = deskWith(standInWake("/projects/stand-in"), launch);
    startRun(desk, [HOUSE]);
    writeFileSync(launched[0].doneFile, JSON.stringify({ runId: launched[0].runId, finishedAt: NOW.toISOString(), exitCode: 0 }));

    expect(runStatus(desk.houses, desk.runsFolder)[0].running).toBe(false);
    expect(startRun(desk, [HOUSE]).outcome).toBe("started");
    expect(launched).toHaveLength(2);
  });

  it("a run whose watcher is gone without writing its end no longer counts as running", () => {
    const desk = deskWith(standInWake("/projects/stand-in"), () => 2 ** 22 + 12345);
    startRun(desk, [HOUSE]);
    expect(runStatus(desk.houses, desk.runsFolder)[0].running).toBe(false);
  });

  it("two presses at the same moment start one run", () => {
    const { launched, launch } = fakeLauncher();
    const desk = deskWith(standInWake("/projects/stand-in"), launch);
    // The other press is half way through starting.
    mkdirSync(join(desk.runsFolder, `${HOUSE}.starting`), { recursive: true });

    expect(startRun(desk, [HOUSE]).outcome).toBe("still_running");
    expect(launched).toHaveLength(0);
  });

  it("a house with no way to wake it has no button and starts nothing", () => {
    const { launched, launch } = fakeLauncher();
    const desk = deskWith(null, launch);

    expect(runStatus(desk.houses, desk.runsFolder)).toEqual([]);
    expect(startRun(desk, [HOUSE])).toMatchObject({ outcome: "no_way_to_wake" });
    expect(startRun(desk, ["no-such-house"])).toMatchObject({ outcome: "no_way_to_wake" });
    expect(launched).toHaveLength(0);
  });

  it("no real house can be woken yet, so the village shows no run button", () => {
    expect(houses.filter((entry) => "wake" in entry)).toEqual([]);
  });

  it("anything but one house name is refused", () => {
    const { launched, launch } = fakeLauncher();
    const desk = deskWith(standInWake("/projects/stand-in"), launch);
    expect(startRun(desk, []).outcome).toBe("not_understood");
    expect(startRun(desk, [HOUSE, HOUSE]).outcome).toBe("not_understood");
    expect(launched).toHaveLength(0);
  });

  it("a Claude session wake starts claude in the project's folder with the house's prompt (never launched here)", () => {
    const { launched, launch } = fakeLauncher();
    const desk = deskWith({ kind: "claude session", folder: "/projects/stand-in", prompt: "Look at today's inbox." }, launch);

    expect(startRun(desk, [HOUSE]).outcome).toBe("started");
    expect(launched).toEqual([
      expect.objectContaining({ folder: "/projects/stand-in", command: ["claude", "-p", "Look at today's inbox."] }),
    ]);
  });

  it("the command refuses a house the list gives no way to wake", async () => {
    const record = join(temporaryFolder(), "hub.sqlite");
    const environment: NodeJS.ProcessEnv = { ...process.env, [HUB_DATABASE_PATH_VARIABLE]: record };
    const { stdout } = await run(
      process.execPath,
      ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--disable-warning=ExperimentalWarning", "--import", "./scripts/hub/find-typescript.ts", "scripts/hub/run.ts", HOUSE],
      { cwd: REPO, env: environment },
    );
    expect(JSON.parse(stdout)).toMatchObject({ outcome: "no_way_to_wake" });
    expect(existsSync(join(temporaryFolders.at(-1) ?? "", "runs", `${HOUSE}.started.json`))).toBe(false);
  });
});

describe("H1: no path starts a run without the owner's press", () => {
  const source = (path: string) => readFileSync(join(REPO, path), "utf8");
  const codeFolders = ["lib", "mcp", "scripts", "widget", "config"];

  function filesUnder(folder: string): string[] {
    return readdirSync(join(REPO, folder), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.(ts|tsx|js|mjs)$/.test(entry.name))
      .map((entry) => join(entry.parentPath, entry.name).slice(REPO.length + 1));
  }

  it("only the run command starts a run, and only the widget's run button calls it", () => {
    const allCode = codeFolders.flatMap(filesUnder);
    expect(allCode.filter((path) => /\bstartRun\b/.test(source(path))).sort()).toEqual([
      "scripts/hub/phone-actions.ts",
      "scripts/hub/run-house.ts",
      "scripts/hub/run.ts",
    ]);
    expect(allCode.filter((path) => /npm run --silent hub:run/.test(source(path)))).toEqual(["widget/install.ts"]);
    expect(allCode.filter((path) => /\brunCommandFor\(|\.runCommand\b/.test(source(path))).sort()).toEqual(["widget/run.js"]);
  });

  it("the button runs it from a press and nowhere else, and nothing about runs keeps time", () => {
    const button = source("widget/run.js");
    expect(button.match(/\bpress\(/g)).toHaveLength(2); // its definition and the click listener
    expect(button).toContain('addEventListener("click", () => press(run.project))');
    expect(button.match(/runCommandFor\(/g)).toHaveLength(2); // its definition and the one call inside press
    for (const path of ["widget/run.js", "scripts/hub/run-house.ts", "scripts/hub/run.ts", "scripts/hub/carry-run.mjs", "scripts/hub/phone-actions.ts"]) {
      expect(source(path)).not.toMatch(/setInterval|setTimeout|setImmediate/);
    }
  });

  it("the commands that run on every refresh only read the runs", () => {
    for (const path of ["scripts/hub/village-state.ts", "scripts/hub/catch-up.ts", "mcp/server.ts", "mcp/tools.ts"]) {
      expect(source(path)).not.toMatch(/\bstartRun\b|carryingLauncher/);
    }
  });
});

describe("the whole loop with the stand-in agent", () => {
  it("a press wakes the stand-in, it reports through the MCP server, and the village shows it", async () => {
    const hubFolder = temporaryFolder();
    const record = join(hubFolder, "hub.sqlite");
    const project = temporaryFolder();
    const holdUntil = join(hubFolder, "let-it-report");
    // The report tool only takes crew: a shelf beside the record makes the stand-in one.
    mkdirSync(join(hubFolder, "crew-school", "stand-in"), { recursive: true });
    const environment: NodeJS.ProcessEnv = { ...process.env, [HUB_DATABASE_PATH_VARIABLE]: record };
    const desk: RunDesk = {
      houses: housesWith(standInWake(project, holdUntil)),
      runsFolder: join(hubFolder, "runs"),
      launch: carryingLauncher(environment),
      now: new Date(),
    };

    expect(startRun(desk, [HOUSE]).outcome).toBe("started");
    expect(startRun(desk, [HOUSE]).outcome).toBe("still_running");
    writeFileSync(holdUntil, "");

    for (let tries = 0; runStatus(desk.houses, desk.runsFolder)[0].running && tries < 200; tries += 1) await wait(50);
    expect(runStatus(desk.houses, desk.runsFolder)[0]).toMatchObject({ running: false, lastRanAt: desk.now.toISOString() });

    const store = openHubStore(record);
    try {
      const village = villageNow({ store, now: new Date(), realFeeds: lookAtRealFeeds([]) });
      const standIn = village.projects.find((house) => house.project === HOUSE)?.agents.find((agent) => agent.name === "stand-in");
      expect(standIn?.latest).toMatchObject({ status: "done", step: "wake" });
      expect(standIn?.latest.what).toContain(basename(project));
    } finally {
      store.close();
    }
    // H3: the project's folder is exactly as it was.
    expect(readdirSync(project)).toEqual([]);
    // One press, one run: the stand-in reported once.
    expect(readFileSync(join(desk.runsFolder, `${HOUSE}.log`), "utf8").trim().split("\n")).toHaveLength(1);
  }, 20_000);
});

describe("the crew's share of the 5-hour window (step 68)", () => {
  it("starts no run while the crew is resting, and says why", () => {
    const { launched, launch } = fakeLauncher();
    const desk = { ...deskWith(standInWake("/projects/stand-in"), launch), resting: () => "The crew's resting." };
    expect(startRun(desk, [HOUSE])).toEqual({ outcome: "resting", words: "The crew's resting." });
    expect(launched).toEqual([]);
    expect(startRun({ ...desk, resting: () => null }, [HOUSE]).outcome).toBe("started");
  });
});
