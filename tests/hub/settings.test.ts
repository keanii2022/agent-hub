import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CREW_RULES_FILE, crewRuleWithout, defaultChatRule } from "../../config/houses";
import { crewChatRuleIn } from "../../lib/hub/crew-rules";
import { crewAllowedOf, crewClockOf, OFF_WORDS, plainToolLinesOf, settingsOf, switchCrewClock, switchCrewRule, type CrewClockDoors } from "../../lib/hub/settings";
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

const ALL_CAN = ["Read(./**)", "Grep", "Glob", "Edit(./**)", "Write(./**)", "Bash(git status:*)", "Bash(git diff:*)", "Bash(git log:*)", "Bash(npm test:*)", "Bash(npm run test:*)"];

describe("what the crew may do", () => {
  it("says the house rule in plain lines, each Can line a switch", () => {
    const allowed = crewAllowedOf([]);
    expect(allowed.may.map((line) => line.words)).toEqual(["Read and search its own project", "Change files in its own project", "Look at git status, diffs and history", "Run the project's tests"]);
    expect(allowed.may.every((line) => line.on)).toBe(true);
    expect(allowed.never).toEqual(["Force push", "Delete files with rm", "Download with curl or wget", "Go on the web"]);
    expect(allowed.off).toBe(OFF_WORDS);
  });

  it("shows a tool it has no words for as written", () => {
    expect(plainToolLinesOf(["Grep", "Bash(make:*)"])).toEqual(["Read and search its own project", "Bash(make:*)"]);
  });

  it("turns a Can line off and back on in the data folder's file", () => {
    const off = switchCrewRule(folder, "tests", false);
    expect(off?.may.find((line) => line.switch === "tests")?.on).toBe(false);
    expect(JSON.parse(readFileSync(join(folder, CREW_RULES_FILE), "utf8"))).toEqual({ off: ["tests"] });
    expect(settingsOf(doors(), folder).crew.may.filter((line) => !line.on).map((line) => line.switch)).toEqual(["tests"]);
    expect(switchCrewRule(folder, "tests", true)?.may.every((line) => line.on)).toBe(true);
  });

  it("has no switch for anything but a Can line", () => {
    for (const name of ["rm", "Bash(rm:*)", "never", "WebFetch", "__proto__", "toString", 1, null]) expect(switchCrewRule(folder, name, true)).toBeNull();
    expect(switchCrewRule(folder, "read", "off")).toBeNull();
    expect(existsSync(join(folder, CREW_RULES_FILE))).toBe(false);
  });

  it("only ever takes allowances away", () => {
    expect(crewRuleWithout([]).allowedTools).toEqual(ALL_CAN);
    expect(crewRuleWithout(["read", "git"]).allowedTools).toEqual(["Edit(./**)", "Write(./**)", "Bash(npm test:*)", "Bash(npm run test:*)"]);
    expect(crewRuleWithout(["read", "change", "git", "tests"]).allowedTools).toEqual([]);
    expect(crewRuleWithout(["read", "change", "git", "tests"]).disallowedTools).toEqual(defaultChatRule.disallowedTools);
  });
});

describe("the crew's real rule follows the file", () => {
  const never = [...defaultChatRule.disallowedTools];

  it("starts with everything on, the same as the default", () => {
    expect(crewChatRuleIn(folder)).toEqual({ allowedTools: ALL_CAN, disallowedTools: never });
    expect([...defaultChatRule.allowedTools]).toEqual(ALL_CAN);
  });

  it("drops a switched-off Can item so it asks first, and puts it back", () => {
    switchCrewRule(folder, "change", false);
    expect(crewChatRuleIn(folder).allowedTools).toEqual(ALL_CAN.filter((tool) => !["Edit(./**)", "Write(./**)"].includes(tool)));
    expect(crewChatRuleIn(folder).disallowedTools).toEqual(never);
    switchCrewRule(folder, "change", true);
    expect(crewChatRuleIn(folder).allowedTools).toEqual(ALL_CAN);
  });

  it("lets a hostile file allow nothing more: no rm, force push, curl or web", () => {
    const hostile = [
      { off: [], allowedTools: ["Bash(rm:*)", "Bash(git push --force:*)", "Bash(curl:*)", "WebFetch", "WebSearch", "Bash"] },
      { off: ["Bash(rm:*)", "rm", "never", "WebFetch"], on: ["rm", "curl", "web", "force push"], never: [], disallowedTools: [] },
      { off: "everything", allow: { rm: true, curl: true, web: true, "force push": true } },
      { off: [{ toString: "read" }], ["__proto__"]: { allowedTools: ["Bash(rm:*)"] } },
      ["Bash(rm:*)", "WebSearch"],
    ];
    const junk = ["not json", "", "null", '"rm"', '{"off": null}', '{"__proto__": {"off": []}, "constructor": {"prototype": {"allowedTools": ["Bash(rm:*)"]}}}'];
    for (const words of [...hostile.map((file) => JSON.stringify(file)), ...junk]) {
      writeFileSync(join(folder, CREW_RULES_FILE), words);
      expect(crewChatRuleIn(folder).allowedTools).toEqual(ALL_CAN);
      expect(crewChatRuleIn(folder).disallowedTools).toEqual(never);
    }
    expect(crewChatRuleIn(folder).allowedTools.some((tool) => /rm|push|curl|wget|Web|^Bash$/.test(tool))).toBe(false);
  });
});

it("holds the clock and what the crew may do, and no row with nothing to tap", () => {
  expect(Object.keys(settingsOf(doors(), folder))).toEqual(["clock", "crew"]);
});
