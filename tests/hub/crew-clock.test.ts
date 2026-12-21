import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MONEY_AGENT_LABEL } from "../../scripts/money/agent";
import {
  CLOCK_AGENT_LABEL,
  clockAgentArgsOf,
  clockAgentFileOf,
  clockAgentPlistOf,
  installClockAgent,
  uninstallClockAgent,
  writeClockAgent,
} from "../../scripts/hub/crew-clock-agent";
import {
  EMPTY_CLOCK_STATE,
  PULSE_EVERY_MS,
  clockStateFileOf,
  nextJob,
  readClockState,
  tickClock,
  type ClockDoors,
  type ClockRunning,
  type ClockState,
  type ClockWorld,
  clockStreetOf,
  buildableHouses,
  planHashOf,
  calendarWorldOf,
} from "../../scripts/hub/crew-clock";
import { houseListOf } from "../../lib/hub/street-file";
import { carryingChatLauncher, type ChatDesk } from "../../scripts/hub/talk-to-house";
import type { CommandRun } from "../../scripts/hub/hub-agent";

const REPO = join(__dirname, "..", "..");
const ALL_SCRIPTS = new Set(["money:run", "crew:pulse", "crew:outreach", "crew:email"]);

function at(hour: number, minute = 0, day = 14): Date {
  return new Date(2026, 11, day, hour, minute);
}

function world(buildable: string[] = [], scripts: ReadonlySet<string> = ALL_SCRIPTS, roundable: string[] = []): ClockWorld {
  return { buildable, roundable, scripts };
}

const pulsedAt = (now: Date) => ({ ...EMPTY_CLOCK_STATE, lastPulseAt: now.toISOString() });

describe("nextJob", () => {
  it("pulses first when it never has, then every 2 hours", () => {
    expect(nextJob(EMPTY_CLOCK_STATE, at(7), world(["approval-desk"]))).toEqual({ kind: "script", script: "crew:pulse" });
    const state = pulsedAt(at(7));
    expect(nextJob(state, at(8, 59), world([], new Set(["crew:pulse"])))).toBeNull();
    expect(nextJob(state, new Date(at(7).getTime() + PULSE_EVERY_MS), world([], new Set(["crew:pulse"])))).toEqual({ kind: "script", script: "crew:pulse" });
  });

  it("builds before the money crew outside outreach hours", () => {
    expect(nextJob(pulsedAt(at(7)), at(7, 30), world(["approval-desk", "agent-hub"]))).toEqual({ kind: "build", project: "approval-desk" });
    expect(nextJob(pulsedAt(at(7)), at(7, 30), world([]))).toEqual({ kind: "script", script: "money:run" });
  });

  it("runs outreach at 9 and email at 9 and 3, once each, even over a ready build", () => {
    const state = pulsedAt(at(9));
    expect(nextJob(state, at(9, 15), world(["approval-desk"]))).toEqual({ kind: "script", script: "crew:outreach" });
    const afterOutreach: ClockState = { ...state, slotsRan: { "crew:outreach@9": "2026-12-14" } };
    expect(nextJob(afterOutreach, at(9, 30), world(["approval-desk"]))).toEqual({ kind: "script", script: "crew:email" });
    const afterMorning: ClockState = { ...state, slotsRan: { "crew:outreach@9": "2026-12-14", "crew:email@9": "2026-12-14" } };
    expect(nextJob(afterMorning, at(10), world(["approval-desk"]))).toEqual({ kind: "build", project: "approval-desk" });
    expect(nextJob({ ...afterMorning, lastPulseAt: at(15).toISOString() }, at(15, 10), world(["approval-desk"]))).toEqual({ kind: "script", script: "crew:email" });
    // The next day every slot is due again.
    expect(nextJob({ ...afterMorning, lastPulseAt: at(9, 0, 15).toISOString() }, at(9, 5, 15), world())).toEqual({ kind: "script", script: "crew:outreach" });
  });

  it("skips crew scripts that aren't in package.json yet", () => {
    expect(nextJob(EMPTY_CLOCK_STATE, at(9), world([], new Set(["money:run"])))).toEqual({ kind: "script", script: "money:run" });
    expect(nextJob(EMPTY_CLOCK_STATE, at(9), world([], new Set()))).toBeNull();
  });

  it("falls back to an improvement round once no house has a ready step", () => {
    const state = pulsedAt(at(7));
    expect(nextJob(state, at(7, 30), world(["agent-hub"], new Set(), ["approval-desk"]))).toEqual({ kind: "build", project: "agent-hub" });
    expect(nextJob(state, at(7, 30), world([], new Set(), ["approval-desk"]))).toEqual({ kind: "round", project: "approval-desk" });
  });

  it("gives the round to the project that waited longest for one, never-rounded first", () => {
    const state: ClockState = { ...pulsedAt(at(7)), lastRoundAt: { "approval-desk": at(6).toISOString(), "agent-hub": at(5).toISOString() } };
    const scripts = new Set<string>();
    expect(nextJob(state, at(7, 30), world([], scripts, ["approval-desk", "agent-hub"]))).toEqual({ kind: "round", project: "agent-hub" });
    expect(nextJob(state, at(7, 30), world([], scripts, ["approval-desk", "agent-hub", "boxcutter"]))).toEqual({ kind: "round", project: "boxcutter" });
  });

  it("takes turns between rounds and the money crew, money first", () => {
    const scripts = new Set(["money:run"]);
    const fresh = pulsedAt(at(7));
    expect(nextJob(fresh, at(7, 30), world([], scripts, ["approval-desk"]))).toEqual({ kind: "script", script: "money:run" });
    const afterMoney: ClockState = { ...fresh, lastMoneyAt: at(7, 30).toISOString() };
    expect(nextJob(afterMoney, at(8), world([], scripts, ["approval-desk"]))).toEqual({ kind: "round", project: "approval-desk" });
    const afterRound: ClockState = { ...afterMoney, lastRoundAt: { "approval-desk": at(8).toISOString() } };
    expect(nextJob(afterRound, at(8, 30), world([], scripts, ["approval-desk"]))).toEqual({ kind: "script", script: "money:run" });
  });
});

type FakeClock = { doors: ClockDoors; saved: ClockState[]; builds: string[]; rounds: string[]; scripts: string[] };

function fakeDoors(now: Date, state: ClockState, overrides: Partial<ClockDoors> = {}): FakeClock {
  const fake: FakeClock = { saved: [], builds: [], rounds: [], scripts: [], doors: undefined as unknown as ClockDoors };
  fake.doors = {
    now,
    state,
    world: () => world(["approval-desk"]),
    resting: () => null,
    stillRunning: () => false,
    startBuild: (project) => {
      fake.builds.push(project);
      return { started: true };
    },
    startRound: (project) => {
      fake.rounds.push(project);
      return { started: true };
    },
    startScript: (script) => {
      fake.scripts.push(script);
      return 4242;
    },
    save: (next) => fake.saved.push(next),
    ...overrides,
  };
  return fake;
}

describe("tickClock", () => {
  it("starts one job and remembers it", () => {
    const fake = fakeDoors(at(8), pulsedAt(at(8)));
    const outcome = tickClock(fake.doors);
    expect(outcome).toMatchObject({ outcome: "started", job: { kind: "build", project: "approval-desk" } });
    expect(fake.builds).toEqual(["approval-desk"]);
    expect(fake.saved.at(-1)?.running).toMatchObject({ job: { kind: "build", project: "approval-desk" }, pid: null });
  });

  it("starts nothing while its last job is still running", () => {
    const running: ClockRunning = { job: { kind: "script", script: "money:run" }, startedAt: at(10).toISOString(), pid: 4242 };
    const fake = fakeDoors(at(10, 15), { ...pulsedAt(at(10)), running }, { stillRunning: () => true });
    expect(tickClock(fake.doors).outcome).toBe("busy");
    expect([...fake.builds, ...fake.scripts]).toEqual([]);
    expect(fake.saved).toEqual([]);
  });

  it("rests at the share, and starts again by itself once the window resets", () => {
    const resetsAt = at(12);
    const gate = (now: Date) => () => (now < resetsAt ? "The crew's used its 60% of this 5-hour window, so it's resting." : null);
    const running: ClockRunning = { job: { kind: "build", project: "approval-desk" }, startedAt: at(10).toISOString(), pid: null };
    const resting = fakeDoors(at(11, 45), { ...pulsedAt(at(11)), running }, { resting: gate(at(11, 45)) });
    expect(tickClock(resting.doors).outcome).toBe("resting");
    expect(resting.builds).toEqual([]);
    // The finished run is forgotten even though nothing started.
    expect(resting.saved.at(-1)?.running).toBeNull();

    const reset = fakeDoors(at(12), resting.saved.at(-1)!, { resting: gate(at(12)), world: () => world([], new Set(["money:run"])) });
    expect(tickClock(reset.doors)).toMatchObject({ outcome: "started", job: { kind: "script", script: "money:run" } });
    expect(reset.scripts).toEqual(["money:run"]);
  });

  it("marks a slot run and stamps the pulse when it starts them", () => {
    const pulse = fakeDoors(at(9), EMPTY_CLOCK_STATE);
    tickClock(pulse.doors);
    expect(pulse.scripts).toEqual(["crew:pulse"]);
    expect(pulse.saved.at(-1)?.lastPulseAt).toBe(at(9).toISOString());

    // A late day: both email slots are due, so one email run covers both.
    const late = fakeDoors(at(16), { ...pulsedAt(at(16)), slotsRan: { "crew:outreach@9": "2026-12-14" } });
    tickClock(late.doors);
    expect(late.scripts).toEqual(["crew:email"]);
    expect(late.saved.at(-1)?.slotsRan).toEqual({ "crew:outreach@9": "2026-12-14", "crew:email@9": "2026-12-14", "crew:email@15": "2026-12-14" });
  });

  it("reports a build the house refused and keeps nothing running", () => {
    const fake = fakeDoors(at(8), pulsedAt(at(8)), { startBuild: () => ({ started: false, reason: "A reply is still coming." }) });
    expect(tickClock(fake.doors)).toMatchObject({ outcome: "not_started", job: { kind: "build" }, words: "A reply is still coming." });
    expect(fake.saved).toHaveLength(1);
    expect(fake.saved[0].running).toBeNull();
    expect(Object.values(fake.saved[0].lastBuildAt ?? {})).toEqual([at(8).toISOString()]);
  });

  it("starts a round and stamps when the project last had one", () => {
    const fake = fakeDoors(at(8), pulsedAt(at(8)), { world: () => world([], new Set(), ["approval-desk"]) });
    expect(tickClock(fake.doors)).toMatchObject({ outcome: "started", job: { kind: "round", project: "approval-desk" } });
    expect(fake.rounds).toEqual(["approval-desk"]);
    expect(fake.saved.at(-1)).toMatchObject({ lastRoundAt: { "approval-desk": at(8).toISOString() }, running: { job: { kind: "round", project: "approval-desk" } } });
  });

  it("moves on from a project whose round couldn't start", () => {
    const fake = fakeDoors(at(8), pulsedAt(at(8)), {
      world: () => world([], new Set(), ["approval-desk", "agent-hub"]),
      startRound: () => ({ started: false, reason: "approval-desk has no main branch." }),
    });
    expect(tickClock(fake.doors)).toEqual({ outcome: "not_started", job: { kind: "round", project: "approval-desk" }, words: "approval-desk has no main branch." });
    const saved = fake.saved.at(-1)!;
    expect(saved.running).toBeNull();
    expect(nextJob(saved, at(8, 5), world([], new Set(), ["approval-desk", "agent-hub"]))).toEqual({ kind: "round", project: "agent-hub" });
  });

  it("stamps the money crew when it starts it", () => {
    const fake = fakeDoors(at(8), pulsedAt(at(8)), { world: () => world([], new Set(["money:run"])) });
    tickClock(fake.doors);
    expect(fake.saved.at(-1)?.lastMoneyAt).toBe(at(8).toISOString());
  });

  it("is idle when there's nothing to start", () => {
    const fake = fakeDoors(at(10), pulsedAt(at(10)), { world: () => world([], new Set()) });
    expect(tickClock(fake.doors).outcome).toBe("idle");
  });
});

let folders: string[] = [];
afterEach(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
  folders = [];
});

function tempFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "crew-clock-"));
  folders.push(folder);
  return folder;
}

describe("the clock's state file", () => {
  it("sits next to the chats folder and reads as empty when missing or broken", () => {
    const folder = tempFolder();
    const file = clockStateFileOf(join(folder, "chats"));
    expect(file).toBe(join(folder, "crew-clock.json"));
    expect(readClockState(file)).toEqual(EMPTY_CLOCK_STATE);
    writeFileSync(file, "{not json");
    expect(readClockState(file)).toEqual(EMPTY_CLOCK_STATE);
    writeFileSync(file, JSON.stringify({ lastPulseAt: "2026-12-14T09:00:00.000Z" }));
    expect(readClockState(file)).toEqual({ ...EMPTY_CLOCK_STATE, lastPulseAt: "2026-12-14T09:00:00.000Z" });
  });
});

describe("the clock's launchd agent", () => {
  const place = (stateFolder: string) => ({ repo: REPO, nodePath: "/opt/node/bin/node", stateFolder, path: "/usr/bin" });

  it("runs crew:clock every 15 minutes, logging next to its state", () => {
    const plist = clockAgentPlistOf(place("/data"));
    expect(clockAgentArgsOf(REPO, "/opt/node/bin/node").at(-1)).toBe("scripts/hub/crew-clock.ts");
    expect(plist).toContain(`<string>${CLOCK_AGENT_LABEL}</string>`);
    expect(plist).toContain("<key>StartInterval</key>\n\t<integer>900</integer>");
    expect(plist).toContain("<string>/data/crew-clock.log</string>");
    expect(plist).toContain("<string>/opt/node/bin/node</string>");
  });

  it("--write writes the plist and runs nothing", () => {
    const folder = tempFolder();
    const ran: string[] = [];
    const file = writeClockAgent(place(folder), { folder, uid: 501, run: (program) => (ran.push(program), { ok: true, output: "" }) });
    expect(file).toBe(clockAgentFileOf(folder));
    expect(readFileSync(file, "utf8")).toContain(CLOCK_AGENT_LABEL);
    expect(ran).toEqual([]);
  });

  it("install turns the money crew's own schedule off, then loads the clock", () => {
    const folder = tempFolder();
    writeFileSync(join(folder, `${MONEY_AGENT_LABEL}.plist`), "<plist/>");
    const calls: string[] = [];
    const run: CommandRun = (program, args) => {
      calls.push(`${program} ${args.join(" ")}`);
      return { ok: true, output: "" };
    };
    const outcome = installClockAgent(place(folder), { folder, uid: 501, run });
    expect(outcome.done).toBe(true);
    expect(calls[0]).toBe(`launchctl bootout gui/501/${MONEY_AGENT_LABEL}`);
    expect(calls[1]).toContain("osascript");
    expect(calls.slice(2)).toEqual([`launchctl bootout gui/501/${CLOCK_AGENT_LABEL}`, `launchctl enable gui/501/${CLOCK_AGENT_LABEL}`, `launchctl bootstrap gui/501 ${clockAgentFileOf(folder)}`]);
    expect(existsSync(clockAgentFileOf(folder))).toBe(true);
  });

  it("--off stops the clock and trashes its plist", () => {
    const folder = tempFolder();
    const calls: string[] = [];
    const run: CommandRun = (program, args) => {
      calls.push(`${program} ${args[0]}`);
      return { ok: true, output: "" };
    };
    expect(uninstallClockAgent({ folder, uid: 501, run }).said[0]).toContain("no plist");
    writeFileSync(clockAgentFileOf(folder), "<plist/>");
    expect(uninstallClockAgent({ folder, uid: 501, run }).done).toBe(true);
    expect(calls).toEqual(["launchctl bootout", "launchctl bootout", "osascript -e"]);
  });
});

describe("clockStreetOf", () => {
  it("looks after the street's houses first, then every other project, never a frozen one", () => {
    const street = [{ project: "boxcutter", folder: "/p/boxcutter" }, { project: "demo-day", folder: "/p/demo-day" }];
    const others = [{ project: "boxcutter", folder: "/p/boxcutter" }, { project: "life-plan", folder: "/p/life-plan" }, { project: "frozen-one", folder: "/p/frozen-one" }];
    expect(clockStreetOf(street, others, new Set(["frozen-one"])).map((house) => house.project)).toEqual(["boxcutter", "demo-day", "life-plan"]);
  });
});

describe("clockAgentPlistOf frozen list", () => {
  it("carries the frozen projects into launchd only when some are set", () => {
    const place = { repo: REPO, nodePath: "/n/node", stateFolder: "/s", path: "/bin" };
    expect(clockAgentPlistOf({ ...place, frozen: "one,two" })).toContain("<key>HUB_FROZEN_PROJECTS</key>\n\t\t<string>one,two</string>");
    expect(clockAgentPlistOf(place)).not.toContain("HUB_FROZEN_PROJECTS");
  });
});

describe("projects take turns building", () => {
  it("sends /parallel to the project sent longest ago, and not again to one sent in the last six hours", () => {
    const now = at(11);
    const state = { ...pulsedAt(now), slotsRan: { "crew:outreach@9": "2026-12-14", "crew:email@9": "2026-12-14" }, lastBuildAt: { boxcutter: at(10).toISOString(), "demo-day": at(2).toISOString() } };
    expect(nextJob(state, now, world(["boxcutter", "demo-day", "life-plan"]))).toEqual({ kind: "build", project: "life-plan" });
    expect(nextJob(state, now, world(["boxcutter", "demo-day"]))).toEqual({ kind: "build", project: "demo-day" });
    expect(nextJob(state, now, world(["boxcutter"]))).not.toEqual({ kind: "build", project: "boxcutter" });
  });

  it("stamps a project whose run couldn't start, so the next tick moves on", () => {
    const now = at(11);
    const state = { ...pulsedAt(now), slotsRan: { "crew:outreach@9": "2026-12-14", "crew:email@9": "2026-12-14" } };
    const clock = fakeDoors(now, state, { world: () => world(["boxcutter", "demo-day"]), startBuild: () => ({ started: false, reason: "messy folder" }) });
    tickClock(clock.doors);
    expect(clock.saved.at(-1)?.lastBuildAt?.boxcutter).toBe(now.toISOString());
  });
});

describe("a plan whose rest is on the owner (step 126)", () => {
  const ready = { ...pulsedAt(at(11)), slotsRan: { "crew:outreach@9": "2026-12-14", "crew:email@9": "2026-12-14" } };
  const buildRun = (head: string): ClockRunning => ({ job: { kind: "build", project: "phone-setup" }, startedAt: at(9).toISOString(), pid: null, headAtStart: head });

  it("remembers the plan when a clock build ends with no new commit", () => {
    const clock = fakeDoors(at(11), { ...ready, running: buildRun("abc") }, { world: () => world([]), headOf: () => "abc", planHashOf: () => "plan-1" });
    tickClock(clock.doors);
    expect(clock.saved.at(-1)?.nothingToBuild).toEqual({ "phone-setup": "plan-1" });
  });

  it("forgets it once a build commits, and never judges a run that's still going", () => {
    const built = fakeDoors(at(11), { ...ready, running: buildRun("abc"), nothingToBuild: { "phone-setup": "plan-0" } }, { world: () => world([]), headOf: () => "def", planHashOf: () => "plan-1" });
    tickClock(built.doors);
    expect(built.saved.at(-1)?.nothingToBuild).toEqual({});
    const going = fakeDoors(at(11), { ...ready, running: buildRun("abc") }, { stillRunning: () => true, stuckWords: () => "moved on", headOf: () => "abc", planHashOf: () => "plan-1" });
    tickClock(going.doors);
    expect(going.saved.at(-1)?.nothingToBuild).toBeUndefined();
  });

  it("writes down the house's commit when it starts a build", () => {
    const clock = fakeDoors(at(11), ready, { headOf: () => "abc" });
    tickClock(clock.doors);
    expect(clock.saved.at(-1)?.running).toMatchObject({ job: { kind: "build" }, headAtStart: "abc" });
  });

  it("skips the house until its PLAN.md changes, and says so plainly", () => {
    const root = mkdtempSync(join(tmpdir(), "agent-hub-clock-"));
    try {
      const folder = join(root, "phone-setup");
      mkdirSync(folder);
      const plan = "# Plan\n\n### 1. Pair the phone\n- **Status:** current\n";
      writeFileSync(join(folder, "PLAN.md"), plan);
      const street = [{ project: "phone-setup", folder }];
      const desk: ChatDesk = { street, houses: houseListOf(street), chatsFolder: join(root, "chats"), claudeHome: join(root, "claude"), environment: {}, launch: carryingChatLauncher, now: at(11) };
      const told: string[] = [];
      expect(buildableHouses(desk, (_, words) => told.push(words))).toEqual(["phone-setup"]);
      expect(buildableHouses(desk, (_, words) => told.push(words), { "phone-setup": planHashOf(plan) })).toEqual([]);
      expect(told).toEqual(["Skipped phone-setup: what's left needs you. The clock tries again once its PLAN.md changes."]);
      writeFileSync(join(folder, "PLAN.md"), `${plan}\n### 2. Try it\n- **Status:** not yet\n`);
      expect(buildableHouses(desk, () => {}, { "phone-setup": planHashOf(plan) })).toEqual(["phone-setup"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("the crew studies when there's no work (step 128)", () => {
  const scripts = new Set([...ALL_SCRIPTS, "crew:school"]);
  const ready = { ...pulsedAt(at(11)), slotsRan: { "crew:outreach@9": "2026-12-14", "crew:email@9": "2026-12-14" }, schoolToday: { day: "2026-12-14", runs: 3 }, lastSchoolAt: at(10).toISOString(), lastMoneyAt: at(2).toISOString() };
  const idleWorld = (buildable: string[] = [], roundable: string[] = []): ClockWorld => ({ buildable, roundable, scripts, crewCount: 3 });

  it("goes to school past the daily slots when nothing is buildable or roundable, but never twice in a row", () => {
    expect(nextJob(ready, at(11), idleWorld())).toEqual({ kind: "script", script: "crew:school" });
    expect(nextJob({ ...ready, lastWasSchool: true }, at(11), idleWorld())).toEqual({ kind: "script", script: "money:run" });
  });

  it("leaves the usual turns alone when there's a build or a round", () => {
    expect(nextJob(ready, at(11), idleWorld(["boxcutter"]))).toEqual({ kind: "build", project: "boxcutter" });
    expect(nextJob(ready, at(11), idleWorld([], ["boxcutter"]))).toEqual({ kind: "round", project: "boxcutter" });
  });

  it("says in plain words who's studying, and starts nothing while the crew rests", () => {
    const clock = fakeDoors(at(11), ready, { world: () => idleWorld(), nextStudent: () => "Neo" });
    expect(tickClock(clock.doors)).toMatchObject({ outcome: "started", words: "Nothing to build, so Neo's studying." });
    expect(clock.scripts).toEqual(["crew:school"]);
    const resting = fakeDoors(at(11), ready, { world: () => idleWorld(), resting: () => "The crew's used its 60% of this 5-hour window." });
    expect(tickClock(resting.doors).outcome).toBe("resting");
    expect(resting.scripts).toEqual([]);
  });
});

describe("the weekly role check (step 142)", () => {
  const scripts = new Set(["crew:school", "crew:check"]);
  const checkWorld = (): ClockWorld => ({ buildable: ["boxcutter"], roundable: [], scripts, crewCount: 3 });
  const studied = { ...pulsedAt(at(11)), slotsRan: { "crew:outreach@9": "2026-12-14", "crew:email@9": "2026-12-14" }, schoolToday: { day: "2026-12-14", runs: 3 }, lastSchoolAt: at(10).toISOString(), lastWasSchool: true };

  it("runs once school has run, ahead of a build", () => {
    expect(nextJob(studied, at(11), checkWorld())).toEqual({ kind: "script", script: "crew:check" });
    expect(nextJob({ ...studied, lastSchoolAt: undefined }, at(11), checkWorld())).toEqual({ kind: "build", project: "boxcutter" });
  });

  it("runs again only after a week and a school run since", () => {
    const checked = { ...studied, lastCheckAt: at(10, 30).toISOString() };
    expect(nextJob(checked, at(11), checkWorld())).toEqual({ kind: "build", project: "boxcutter" });
    expect(nextJob(checked, at(11, 0, 22), checkWorld())).toEqual({ kind: "build", project: "boxcutter" });
    const schoolSince = { ...checked, lastSchoolAt: at(9, 0, 20).toISOString(), schoolToday: { day: "2026-12-22", runs: 3 } };
    expect(nextJob(schoolSince, at(11, 0, 22), checkWorld())).toEqual({ kind: "script", script: "crew:check" });
    expect(nextJob(schoolSince, at(11, 0, 16), checkWorld())).toEqual({ kind: "build", project: "boxcutter" });
  });

  it("stamps the check and leaves the build turn where it was", () => {
    const clock = fakeDoors(at(11), studied, { world: checkWorld });
    expect(tickClock(clock.doors)).toMatchObject({ outcome: "started" });
    expect(clock.scripts).toEqual(["crew:check"]);
    expect(clock.saved.at(-1)).toMatchObject({ lastCheckAt: at(11).toISOString(), lastWasSchool: false });
  });
});

describe("the clock on the school calendar", () => {
  const scripts = new Set(["crew:school", "crew:check", "crew:report-day", "crew:retention"]);
  const calendarWorld = (extra: Partial<ClockWorld> = {}): ClockWorld => ({ buildable: ["boxcutter"], roundable: [], scripts, crewCount: 3, checksDue: 0, ...extra });
  const settled = { ...pulsedAt(at(11)), slotsRan: { "crew:outreach@9": "2026-12-14", "crew:email@9": "2026-12-14" }, schoolToday: { day: "2026-12-14", runs: 3 }, lastWasSchool: true };

  it("starts the check when someone's due, school or not, and retries a run that left someone due only after 6 hours", () => {
    expect(nextJob(settled, at(11), calendarWorld({ checksDue: 1 }))).toEqual({ kind: "script", script: "crew:check" });
    expect(nextJob(settled, at(11), calendarWorld({ checksDue: 0 }))).toEqual({ kind: "build", project: "boxcutter" });
    const checked = { ...settled, lastCheckAt: at(10).toISOString() };
    expect(nextJob(checked, at(11), calendarWorld({ checksDue: 1 }))).toEqual({ kind: "build", project: "boxcutter" });
    expect(nextJob(checked, at(16), calendarWorld({ checksDue: 1 }))).toEqual({ kind: "script", script: "crew:check" });
  });

  it("runs report day once per window after its makeups, then retention, then goes back to building", () => {
    const world = () => calendarWorld({ closedWindow: "window-1" });
    expect(nextJob(settled, at(11), calendarWorld({ checksDue: 1, closedWindow: "window-1" }))).toEqual({ kind: "script", script: "crew:check" });
    const clock = fakeDoors(at(11), settled, { world });
    expect(tickClock(clock.doors)).toMatchObject({ outcome: "started" });
    expect(clock.scripts).toEqual(["crew:report-day"]);
    const reported = clock.saved.at(-1) as ClockState;
    expect(reported).toMatchObject({ reportDayFor: "window-1" });
    const retained = { ...reported, running: null };
    // Report day wrote its done marker for window-1.
    const filed = () => calendarWorld({ closedWindow: "window-1", reportedWindow: "window-1" });
    expect(nextJob(retained, at(12), filed())).toEqual({ kind: "script", script: "crew:retention" });
    const after = fakeDoors(at(12), retained, { world: filed });
    tickClock(after.doors);
    expect(after.scripts).toEqual(["crew:retention"]);
    const done = { ...(after.saved.at(-1) as ClockState), running: null };
    expect(done).toMatchObject({ reportDayFor: "window-1", retentionFor: "window-1" });
    expect(nextJob(done, at(13), filed())).toEqual({ kind: "build", project: "boxcutter" });
    expect(nextJob(done, at(13), calendarWorld({ closedWindow: "window-2" }))).toEqual({ kind: "script", script: "crew:report-day" });
  });

  it("does nothing new with no calendar: the weekly check after school, no report day", () => {
    const world: ClockWorld = { buildable: ["boxcutter"], roundable: [], scripts, crewCount: 3 };
    expect(nextJob(settled, at(11), world)).toEqual({ kind: "build", project: "boxcutter" });
    expect(nextJob({ ...settled, lastSchoolAt: at(10).toISOString() }, at(11), world)).toEqual({ kind: "script", script: "crew:check" });
  });

  it("reads who's due and the closed window from the calendar, and nothing without one", () => {
    const folder = mkdtempSync(join(tmpdir(), "clock-calendar-"));
    try {
      expect(calendarWorldOf(folder, new Date(2027, 0, 22, 12))).toEqual({});
      writeFileSync(join(folder, "calendar.json"), JSON.stringify({ startsOn: "2026-12-16" }));
      expect(calendarWorldOf(folder, new Date(2027, 0, 21, 12))).not.toHaveProperty("closedWindow");
      expect(calendarWorldOf(folder, new Date(2027, 0, 22, 12))).toMatchObject({ closedWindow: "window-1" });
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
