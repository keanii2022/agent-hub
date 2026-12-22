import type { CrewAgent } from "../../scripts/hub/crew";
import { hallVoiceOf, movesVoiceOf } from "../../scripts/hub/hall";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  EMPTY_MOVES_STATE,
  MOVE_WAITS_AT_MOST_MS,
  afterTick,
  chooseMoves,
  choosePromptOf,
  crewMovesTodayOf,
  menuOf,
  needsOf,
  nextPickOf,
  picksOf,
  readMovesState,
  saveMoves,
  sheetOf,
  wantsOf,
  type MovesState,
  type Sheet,
} from "../../scripts/hub/crew-moves";
import { nextJob, EMPTY_CLOCK_STATE, type ClockWorld } from "../../scripts/hub/crew-clock";

const SCRIPTS = new Set(["crew:school", "money:run", "crew:email", "crew:outreach", "crew:pulse"]);
const WORLD = { buildable: ["boxcutter"], roundable: ["approval-desk"], scripts: SCRIPTS };
const NOW = new Date(2026, 11, 21, 10, 0);
const HOUR = 60 * 60 * 1000;

function claudeSaid(reply: unknown): string {
  return JSON.stringify({ is_error: false, result: JSON.stringify(reply) });
}

function sheetFor(agent: string, state: MovesState = EMPTY_MOVES_STATE, world = WORLD): Sheet {
  return sheetOf(agent, agent, ["Builds things, quietly."], [{ goal: "Ship smaller steps", done: 1, steps: 5, from: "card" }], [], world, state, NOW);
}

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("the crew chooses its own moves (step 170)", () => {
  it("menus hold only moves the clock could start now, plus study and carry on", () => {
    expect(menuOf("hexx", WORLD).map((move) => move.id)).toEqual(["build:boxcutter", "study", "carry-on"]);
    expect(menuOf("jig", WORLD).map((move) => move.id)).toEqual(["round:approval-desk", "study", "carry-on"]);
    expect(menuOf("big-bro", WORLD).map((move) => move.id)).toEqual(["email", "study", "carry-on"]);
    expect(menuOf("maya", WORLD).map((move) => move.id)).toEqual(["study", "carry-on"]);
    expect(menuOf("hexx", { buildable: [], roundable: [], scripts: new Set() }).map((move) => move.id)).toEqual(["carry-on"]);
    expect(menuOf("maya", WORLD).find((move) => move.id === "study")?.job).toEqual({ kind: "script", script: "crew:school", member: "maya" });
  });

  it("needs come from how long since the member's own last move, and stay low with nothing to scratch them", () => {
    const menu = menuOf("hexx", WORLD);
    expect(needsOf("hexx", menu, {}, NOW)[0]).toEqual({ label: "restless over steps nobody has built", level: "high" });
    expect(needsOf("hexx", menu, { hexx: { build: new Date(NOW.getTime() - HOUR).toISOString() } }, NOW)[0].level).toBe("low");
    expect(needsOf("hexx", menu, { hexx: { build: new Date(NOW.getTime() - 5 * HOUR).toISOString() } }, NOW)[0].level).toBe("some");
    expect(needsOf("hexx", menuOf("hexx", { ...WORLD, buildable: [] }), {}, NOW)[0].level).toBe("low");
    expect(needsOf("maya", menuOf("maya", WORLD), {}, NOW)).toEqual([{ label: "curious, and nobody has handed her research", level: "high" }]);
  });

  it("study on the side of a member's real work fills over days, so it can't win most of the day's runs", () => {
    const menu = menuOf("hexx", WORLD);
    const studiedHoursAgo = (hours: number) => needsOf("hexx", menu, { hexx: { study: new Date(NOW.getTime() - hours * HOUR).toISOString() } }, NOW)[1];
    expect(studiedHoursAgo(12)).toEqual({ label: "learning something new", level: "low" });
    expect(studiedHoursAgo(30).level).toBe("some");
    expect(studiedHoursAgo(50).level).toBe("high");
    expect(needsOf("hexx", menu, {}, NOW)[1].level).toBe("high");
  });

  it("wants are open goals, the card's growth goal first", () => {
    expect(wantsOf([{ goal: "Done one", done: 3, steps: 3 }, { goal: "Own", done: 0, steps: 2 }, { goal: "Card", done: 1, steps: 5, from: "card" }])).toEqual(["Card (1 of 5)", "Own (0 of 2)"]);
  });

  it("the prompt gives each sheet and menu, never orders", () => {
    const prompt = choosePromptOf([sheetFor("hexx")]);
    expect(prompt).toContain("## hexx");
    expect(prompt).toContain("- build:boxcutter: Build the next step in boxcutter");
    expect(prompt).toContain("Ship smaller steps (1 of 5)");
    expect(prompt).toContain("the sheet says who they are, not what to do");
  });

  it("a pick off the member's menu is turned down; replies that aren't JSON are no picks at all", () => {
    const menus = new Map([["hexx", new Set(["build:boxcutter", "study", "carry-on"])]]);
    const picks = picksOf(claudeSaid({ members: [{ agent: "hexx", moves: [{ move: "build:boxcutter", why: "That step's been bugging me." }, { move: "push", why: "ship it" }] }, { agent: "stranger", moves: [{ move: "study" }] }] }), menus);
    expect(picks?.chosen.get("hexx")).toEqual([{ move: "build:boxcutter", why: "That step's been bugging me." }]);
    expect(picks?.refused).toEqual([{ agent: "hexx", move: "push", why: "ship it" }]);
    expect(picks?.chosen.has("stranger")).toBe(false);
    expect(picksOf("not json", menus)).toBeNull();
    expect(picksOf(JSON.stringify({ is_error: true, result: "x" }), menus)).toBeNull();
  });

  it("asks Claude only for members whose sheet changed; the rest are quiet ticks that cost nothing", () => {
    const asked: string[] = [];
    const ask = (prompt: string) => {
      asked.push(prompt);
      return claudeSaid({ members: [{ agent: "hexx", moves: [{ move: "build:boxcutter", why: "Itching to build." }] }, { agent: "maya", moves: [{ move: "carry-on", why: "Reading still." }] }] });
    };
    const first = chooseMoves([sheetFor("hexx"), sheetFor("maya")], EMPTY_MOVES_STATE, NOW, ask);
    expect(asked).toHaveLength(1);
    expect(first.asked).toEqual(["hexx", "maya"]);
    expect(first.state.queue).toEqual([{ agent: "hexx", move: "build:boxcutter", why: "Itching to build.", chosenAt: NOW.toISOString() }]);
    expect(first.entries.map((entry) => `${entry.agent} ${entry.kind} ${entry.move}`)).toEqual(["hexx chose build:boxcutter", "maya chose carry-on"]);

    const second = chooseMoves([sheetFor("hexx"), sheetFor("maya")], first.state, NOW, ask);
    expect(asked).toHaveLength(1);
    expect(second.quiet).toEqual(["hexx", "maya"]);
    expect(second.state.today.quiet).toEqual({ hexx: 1, maya: 1 });
    expect(second.state.today.claudeRuns).toBe(1);

    const moved = chooseMoves([sheetFor("hexx", second.state, { ...WORLD, buildable: [] }), sheetFor("maya")], second.state, NOW, ask);
    expect(asked).toHaveLength(2);
    expect(moved.asked).toEqual(["hexx"]);
  });

  it("everyone's first pick queues before anyone's second", () => {
    const ask = () => claudeSaid({ members: [{ agent: "hexx", moves: [{ move: "build:boxcutter", why: "a" }, { move: "study", why: "b" }] }, { agent: "maya", moves: [{ move: "study", why: "c" }] }] });
    const chosen = chooseMoves([sheetFor("hexx"), sheetFor("maya")], EMPTY_MOVES_STATE, NOW, ask);
    expect(chosen.state.queue.map((queued) => `${queued.agent} ${queued.move}`)).toEqual(["hexx build:boxcutter", "maya study", "hexx study"]);
  });

  it("a pick made again keeps its place in line, so a member who re-picks isn't sent to the back every time", () => {
    const earlier = new Date(NOW.getTime() - 2 * HOUR).toISOString();
    const before: MovesState = { ...EMPTY_MOVES_STATE, queue: [{ agent: "sora", move: "round:approval-desk", why: "old", chosenAt: earlier }, { agent: "sora", move: "study", why: "old", chosenAt: earlier }, { agent: "maya", move: "study", why: "m", chosenAt: new Date(NOW.getTime() - HOUR).toISOString() }] };
    const ask = () => claudeSaid({ members: [{ agent: "sora", moves: [{ move: "round:approval-desk", why: "still want it" }, { move: "carry-on", why: "x" }] }] });
    const chosen = chooseMoves([sheetFor("sora")], before, NOW, ask);
    expect(chosen.state.queue.map((queued) => `${queued.agent} ${queued.move} ${queued.chosenAt === earlier ? "kept" : "new"}`)).toEqual(["maya study new", "sora round:approval-desk kept"]);
    expect(chosen.state.queue.find((queued) => queued.agent === "sora")?.why).toBe("still want it");
  });

  it("a Claude run that fails keeps no fingerprints, so the same members are asked next tick", () => {
    const failed = chooseMoves([sheetFor("hexx")], EMPTY_MOVES_STATE, NOW, () => null);
    expect(failed.failed).toBe(true);
    expect(failed.state.fingerprints).toEqual({});
    expect(failed.state.today.claudeRuns).toBe(1);
  });

  it("the clock takes the oldest pick still on the menu, and turns down stale or impossible ones", () => {
    const state: MovesState = {
      ...EMPTY_MOVES_STATE,
      queue: [
        { agent: "jig", move: "round:gone", why: "", chosenAt: new Date(NOW.getTime() - HOUR).toISOString() },
        { agent: "hexx", move: "build:boxcutter", why: "Itching.", chosenAt: new Date(NOW.getTime() - 2 * HOUR).toISOString() },
        { agent: "maya", move: "study", why: "", chosenAt: new Date(NOW.getTime() - MOVE_WAITS_AT_MOST_MS - 1).toISOString() },
        { agent: "benjamin", move: "money", why: "Bills.", chosenAt: NOW.toISOString() },
      ],
    };
    const menus = new Map(["jig", "hexx", "maya", "benjamin"].map((agent) => [agent, menuOf(agent, WORLD)]));
    const picked = nextPickOf(state, menus, NOW);
    expect(picked.next).toEqual({ agent: "hexx", move: "build:boxcutter", job: { kind: "build", project: "boxcutter" } });
    expect(picked.entries.map((entry) => `${entry.agent}: ${entry.reason}`)).toEqual(["jig: It wasn't possible any more.", "maya: It waited too long for its turn."]);
    expect(picked.state.queue.map((queued) => queued.agent)).toEqual(["hexx", "benjamin"]);
  });

  it("the clock runs a pick after its fixed duties, never before", () => {
    const chosen = { kind: "build" as const, project: "boxcutter" };
    // No outreach scripts, so no 9 a.m. slot is due: that would come first too.
    const world: ClockWorld = { buildable: [], roundable: ["approval-desk"], scripts: new Set(["crew:pulse", "crew:school", "money:run"]), chosen };
    expect(nextJob({ ...EMPTY_CLOCK_STATE, lastPulseAt: NOW.toISOString() }, NOW, world)).toEqual(chosen);
    expect(nextJob(EMPTY_CLOCK_STATE, NOW, world)).toEqual({ kind: "script", script: "crew:pulse" });
    expect(nextJob({ ...EMPTY_CLOCK_STATE, lastPulseAt: NOW.toISOString() }, NOW, { ...world, newReport: "r1" })).toEqual({ kind: "fix", report: "r1" });
  });

  it("after the tick a picked move is marked ran or turned down, and any start eases its owners' needs", () => {
    const picked = { agent: "hexx", move: "build:boxcutter", job: { kind: "build" as const, project: "boxcutter" } };
    const state: MovesState = { ...EMPTY_MOVES_STATE, queue: [{ agent: "hexx", move: "build:boxcutter", why: "Itching.", chosenAt: NOW.toISOString() }] };
    const ran = afterTick(state, { outcome: "started", job: picked.job, words: "Started." }, picked, ["hexx", "jig"], NOW);
    expect(ran.state.queue).toEqual([]);
    expect(ran.entries).toEqual([{ at: NOW.toISOString(), agent: "hexx", kind: "ran", move: "build:boxcutter", words: "Build the next step in boxcutter", why: "Itching." }]);
    expect(ran.state.lastRan).toEqual({ hexx: { build: NOW.toISOString() } });

    const refused = afterTick(state, { outcome: "not_started", job: picked.job, words: "The folder has changes nobody committed." }, picked, ["hexx"], NOW);
    expect(refused.entries[0]).toMatchObject({ kind: "turned-down", reason: "The folder has changes nobody committed." });
    expect(refused.state.queue).toEqual([]);

    const clockOwn = afterTick(EMPTY_MOVES_STATE, { outcome: "started", job: { kind: "round", project: "approval-desk" }, words: "Started." }, null, ["hexx", "jig", "mello"], NOW);
    expect(Object.keys(clockOwn.state.lastRan)).toEqual(["jig", "mello"]);
  });

  it("the phone reads today's picks with what came of them, and the quiet ticks", () => {
    const folder = mkdtempSync(join(tmpdir(), "crew-moves-"));
    folders.push(folder);
    const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60 * 1000).toISOString();
    const state: MovesState = { ...EMPTY_MOVES_STATE, today: { day: "2026-12-21", quiet: { hexx: 3 }, asked: { hexx: 1 }, claudeRuns: 1 } };
    saveMoves(folder, state, [
      { at: at(0), agent: "hexx", kind: "chose", move: "build:boxcutter", words: "Build the next step in boxcutter", why: "Itching." },
      { at: at(0), agent: "hexx", kind: "chose", move: "study", words: "Study", why: "Then a lesson." },
      { at: at(15), agent: "hexx", kind: "ran", move: "build:boxcutter", words: "Build the next step in boxcutter" },
    ]);
    expect(readMovesState(folder).today.quiet).toEqual({ hexx: 3 });
    const today = crewMovesTodayOf(folder, new Date(NOW.getTime() + HOUR));
    expect(today.claudeRuns).toBe(1);
    expect(today.members.hexx.quiet).toBe(3);
    expect(today.members.hexx.moves.map((row) => `${row.words}: ${row.status}`)).toEqual(["Study: waiting", "Build the next step in boxcutter: ran"]);
  });

  it("today's leads show under whoever owns outreach, and nowhere when there are none", () => {
    const folder = mkdtempSync(join(tmpdir(), "crew-moves-"));
    folders.push(folder);
    const lead = { at: NOW.toISOString(), board: "BoxCutter leads", name: "Cobbler", detail: "shoe repair" };
    expect(crewMovesTodayOf(folder, NOW, [lead]).members.mars.leads).toEqual([lead]);
    expect(crewMovesTodayOf(folder, NOW).members.mars).toBeUndefined();
  });
});

describe("asking a member why they picked a move (step 170)", () => {
  const sora = { name: "sora", description: "Sora, the Designer. Screens and layout.", callNames: [] } as unknown as CrewAgent;
  const today = {
    sora: {
      quiet: 2,
      asked: 1,
      moves: [
        { at: "2026-12-21T09:00:00.000Z", move: "study", words: "Study", why: "I want a sharper eye for empty states.", status: "waiting" as const },
        { at: "2026-12-21T08:00:00.000Z", move: "round:boxcutter", words: "Improvement round in boxcutter", why: "The empty state looks unfinished.", status: "turned down" as const, reason: "Boxcutter is frozen." },
      ],
    },
  };

  it("H10: the Hall hears each member's real picks and reasons, and nothing for a member with none", () => {
    const voice = hallVoiceOf([sora], false, new Map(), today);
    expect(voice).toContain("- Study (waiting): I want a sharper eye for empty states.");
    expect(voice).toContain("- Improvement round in boxcutter (turned down): The empty state looks unfinished. [Boxcutter is frozen.]");
    expect(voice).toContain("answers from their own reason");
    expect(movesVoiceOf("sora", undefined)).toEqual([]);
  });
});
