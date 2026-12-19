import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultChatRule } from "../../config/houses";
import { crewAllowedOf, crewClockOf, PAGER_WORDS, plainToolLinesOf, settingsOf, switchCrewClock, type CrewClockDoors } from "../../lib/hub/settings";
import { CLOCK_AGENT_LABEL, clockAgentFileOf } from "../../scripts/hub/crew-clock-agent";
import type { CommandRun } from "../../scripts/hub/hub-agent";

// The stage's Settings (step 156). launchd is always a fake here: the real crew clock is never touched.

let folder: string;
let ran: string[];
let loaded: boolean;

const fakeLaunchd: CommandRun = (program, args) => {
  ran.push([program, ...args].join(" "));
  if (program === "launchctl" && args[0] === "print") return { ok: loaded, output: "" };
  if (program === "launchctl" && args[0] === "bootstrap") loaded = true;
  if (program === "launchctl" && args[0] === "bootout") loaded = false;
  return { ok: true, output: "" };
};

const doors = (uid: number | null = 501): CrewClockDoors => ({ folder, uid, run: fakeLaunchd });
const place = () => ({ repo: process.cwd(), nodePath: "/usr/local/bin/node", stateFolder: folder });

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "settings-"));
  ran = [];
  loaded = false;
});

afterEach(() => rmSync(folder, { recursive: true, force: true }));

describe("the crew clock's switch", () => {
  it("reads on or off from launchd", () => {
    expect(crewClockOf(doors())).toEqual({ on: false, canSwitch: true, everyMinutes: 15 });
    expect(ran).toEqual([`launchctl print gui/501/${CLOCK_AGENT_LABEL}`]);
    loaded = true;
    expect(crewClockOf(doors()).on).toBe(true);
  });

  it("turns on the way crew:clock:install does: writes the plist and loads it", () => {
    const switched = switchCrewClock(true, doors(), place);
    expect(switched).toMatchObject({ on: true, done: true });
    expect(existsSync(clockAgentFileOf(folder))).toBe(true);
    expect(ran).toContain(`launchctl bootstrap gui/501 ${clockAgentFileOf(folder)}`);
  });

  it("turns off the way crew:clock:install -- --off does", () => {
    loaded = true;
    const switched = switchCrewClock(false, doors(), place);
    expect(switched).toMatchObject({ on: false, done: true });
    expect(ran).toContain(`launchctl bootout gui/501/${CLOCK_AGENT_LABEL}`);
    expect(ran.some((line) => line.includes("bootstrap"))).toBe(false);
  });

  it("can't be switched off a Mac, and asks nothing", () => {
    expect(crewClockOf(doors(null))).toEqual({ on: false, canSwitch: false, everyMinutes: 15 });
    expect(switchCrewClock(true, doors(null), place)).toMatchObject({ done: false, on: false });
    expect(ran).toEqual([]);
  });
});

describe("what the crew may do", () => {
  it("says the house rule in plain lines, one per kind", () => {
    const allowed = crewAllowedOf(defaultChatRule);
    expect(allowed.may).toEqual(["Read and search its own project", "Change files in its own project", "Look at git status, diffs and history", "Run the project's tests"]);
    expect(allowed.never).toEqual(["Force push", "Delete files with rm", "Download with curl or wget", "Go on the web"]);
    expect(allowed.parked).toMatch(/parked/);
  });

  it("shows a tool it has no words for as written", () => {
    expect(plainToolLinesOf(["Grep", "Bash(make:*)"])).toEqual(["Read and search its own project", "Bash(make:*)"]);
  });
});

it("puts the pager's one line with the rest", () => {
  expect(settingsOf(doors(), defaultChatRule).pager.words).toBe(PAGER_WORDS);
});
