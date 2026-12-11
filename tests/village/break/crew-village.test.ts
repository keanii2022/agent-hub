import { describe, expect, it } from "vitest";
import { houses as houseList } from "../../../config/houses";
import { translateCrewFile } from "../../../lib/feed/translators/build-board-crew";
import { anythingIsMoving, deliveryFollowing, deliverySceneOf, deliveryStartingAt, type DeliveryState } from "../../../lib/village/delivery";
import { placeHouses, villageHouses, type HouseEntry, type PlacedHouse } from "../../../lib/village/houses";
import { plazaLayout } from "../../../lib/village/plaza";
import { projectsOf, villageStateAt, type VillageState } from "../../../lib/village/state";

// Step 63, trying to break the crew in the whole village: the same calls the
// page makes each frame. Run ids and times are invented.

const NOW = new Date("2026-12-08T12:00:00.000Z");
const secondsAgo = (seconds: number) => Math.floor(NOW.getTime() / 1000) - seconds;
const SECOND = 1000;
const HOUR = 3600 * SECOND;

type RunInput = { id: string; who?: string; project?: string; startedAgo?: number };
const working = ({ id, who = "hexx", project = "boxcutter", startedAgo = 60 }: RunInput) => ({
  id,
  who,
  project,
  status: "working",
  started: secondsAgo(startedAgo),
});

function villageOf(open: object[], entries: readonly HouseEntry[] = houseList, now: Date = NOW): VillageState {
  const file = { updated: secondsAgo(5), open: Object.fromEntries(open.map((run) => [(run as { id: string }).id, run])), agents: {} };
  return villageStateAt({ projects: projectsOf(entries), lines: translateCrewFile(file).lines, now });
}

const hexxesIn = (state: DeliveryState, houses: readonly PlacedHouse[] = villageHouses) => deliverySceneOf(state, houses).crewOut.filter((figure) => /^hexx( \d+)?$/.test(figure.name));
const copies = (count: number, project = "boxcutter") => Array.from({ length: count }, (_, index) => working({ id: `run-${index}`, project, startedAgo: 600 - index }));

describe("odd numbers of copies", () => {
  it("no copies: nobody out, nothing moving", () => {
    const state = deliveryFollowing(deliveryStartingAt(0), 1000, villageOf([]));
    expect(hexxesIn(state)).toEqual([]);
    expect(anythingIsMoving(deliveryFollowing(state, 60_000, villageOf([])))).toBe(false);
  });

  it.each([4, 10])("%i copies working at once: three figures at the house, never more", (count) => {
    const village = villageOf(copies(count));
    const state = deliveryFollowing(deliveryFollowing(deliveryStartingAt(0), 1000, village), 40_000, village);
    expect(hexxesIn(state).map((figure) => figure.name)).toEqual(["hexx", "hexx 2", "hexx 3"]);
    expect(new Set(hexxesIn(state).map((figure) => `${figure.at.x},${figure.at.y}`)).size).toBe(3);
  });

  it("drops from 3 copies to 0 between two news: all three walk home, none left frozen at the house", () => {
    const three = villageOf(copies(3));
    const opened = deliveryFollowing(deliveryFollowing(deliveryStartingAt(0), 1000, three), 30_000, three);
    const gone = deliveryFollowing(opened, 31_000, villageOf([]));
    expect(hexxesIn(gone)).toHaveLength(3);
    expect(hexxesIn(gone).every((figure) => figure.task === null)).toBe(true);
    const home = deliveryFollowing(gone, 31_000 + 10 * 60_000, villageOf([]));
    expect(hexxesIn(home)).toEqual([]);
    expect(anythingIsMoving(home)).toBe(false);
  });
});

describe("clocks", () => {
  // BUG (low): the translator accepts a run whose start is in the future, but
  // the village state drops lines dated after "now", so a working run with a
  // skewed or hand-edited clock never shows: the crew member stays home while
  // the crew file says they're working. Either refuse it in
  // build-board-crew.ts (H8) or clamp it to now; today it silently vanishes.
  it.fails("a run that says it started an hour from now: the copy still works and looks fresh", () => {
    const village = villageOf([working({ id: "future", startedAgo: -3600 })]);
    const state = deliveryFollowing(deliveryFollowing(deliveryStartingAt(0), 1000, village), 30_000, village);
    const [hexx] = hexxesIn(state);
    expect(hexx).toBeDefined();
    expect(hexx.look.tiredness).toBe("fresh");
  });

  it("the page sleeps eight hours mid-work and wakes to fresh news: three figures, in one cheap frame", () => {
    const village = villageOf(copies(3));
    const before = deliveryFollowing(deliveryFollowing(deliveryStartingAt(0), 1000, village), 20_000, village);
    // Fresh news on waking: the same three still working, each started under an hour before the new now.
    const wakeNow = new Date(NOW.getTime() + 8 * HOUR);
    const stillAtIt = Array.from({ length: 3 }, (_, index) => ({ ...working({ id: `run-${index}` }), started: Math.floor(wakeNow.getTime() / 1000) - 3000 + index }));
    const started = performance.now();
    const woke = deliveryFollowing(before, 20_000 + 8 * HOUR, villageOf(stillAtIt, houseList, wakeNow));
    const figures = hexxesIn(woke);
    expect(performance.now() - started).toBeLessThan(250);
    expect(figures).toHaveLength(3);
    expect(figures.every((figure) => figure.look.tiredness === "slumped")).toBe(true);
    expect(anythingIsMoving(woke)).toBe(true);
  });

  // BUG (high): a crew run's only line is "crew_at_work", dated when it
  // started. village-state.ts calls a project quiet once its newest line is
  // over QUIET_AFTER_MS (1 hour) old and then lists no agents at all, so a
  // crew run still working after an hour vanishes: the copies walk home
  // mid-run and the house goes dark, even though the crew file still says
  // "working". Fix in village-state.ts (don't let a still-working crew line
  // go quiet) or build-board-crew.ts (date a working line by the file's
  // `updated`). Tiredness tops out at "slumped" after 30 min, so this cuts in
  // just as the long-run look gets interesting.
  it.fails("a crew run still working after 61 minutes is still at work in its house", () => {
    const long = villageOf([working({ id: "long", startedAgo: 61 * 60 })]);
    const boxcutter = long.projects.find((project) => project.project === "boxcutter")!;
    expect(boxcutter.agents.map((agent) => [agent.name, agent.isWorking])).toEqual([["hexx", true]]);
  });

  it("a crew run working for 59 minutes is still at work (the edge before the hour)", () => {
    const long = villageOf([working({ id: "long", startedAgo: 59 * 60 })]);
    expect(long.projects.find((project) => project.project === "boxcutter")!.agents.map((agent) => agent.isWorking)).toEqual([true]);
  });
});

describe("news jitter", () => {
  // FRAGILE / PERF: each copy's sinceMs is worked out again on every news as
  // homeSince - asOf + page time. The page clock and the hub's asOf never line
  // up exactly (fetch latency), so sinceMs moves by a few ms each news. It is
  // part of spellsAt's signature, so every news (every few seconds) throws the
  // job loop away and replays it from the start: ~6 ms per house after 8 h,
  // ~50 ms after 72 h (measured), times five busy houses.
  it.fails("the same run, a news later with its clock 20 ms off: the copy's start time doesn't move", () => {
    const first = villageOf(copies(1));
    const opened = deliveryFollowing(deliveryFollowing(deliveryStartingAt(0), 1000, first), 5000, first);
    const later = villageOf(copies(1), houseList, new Date(NOW.getTime() + 5000 + 20));
    const after = deliveryFollowing(opened, 10_000, later);
    expect(after.crew[0].workers[0].sinceMs).toBe(opened.crew[0].workers[0].sinceMs);
  });
});

describe("a house going away mid-work", () => {
  const withoutBoxcutter = houseList.filter((entry) => !("project" in entry) || entry.project !== "boxcutter");
  const fewerHouses: readonly PlacedHouse[] = placeHouses(withoutBoxcutter);
  const boxcutter = villageHouses.find((house) => house.project === "boxcutter")!;

  // BUG: crewAfterNews looks the old house up in the NEW house list
  // (walks.ts, `oldHouse = houseOf(member.goal.project, houses)`). Once the
  // house is gone it finds nothing, so workSpotNow falls back to spotOf(),
  // which also can't find the house and answers the cottage doorstep. Every
  // copy then "walks home" from its own front door: the three workers vanish
  // from the roof and yard in one frame instead of walking off.
  it.fails("copies at work walk home from where they stood at the house, not from their cottage door", () => {
    const three = villageOf(copies(3));
    const working = deliveryFollowing(deliveryFollowing(deliveryStartingAt(0), 1000, three), 30_000, three);
    const after = deliveryFollowing(working, 30_016, villageOf([], withoutBoxcutter), fewerHouses);
    const hexx = after.crew.find((member) => member.name === "hexx")!;
    const startsOfWalks = [hexx.walk, ...hexx.leaving].flatMap((walk) => (walk ? [walk.route.points[0]] : []));
    expect(startsOfWalks).toHaveLength(3);
    for (const start of startsOfWalks) expect(Math.abs(start.x - boxcutter.doorstep.x) + Math.abs(start.y - boxcutter.doorstep.y)).toBeLessThan(60);
  });

  it("a house appearing mid-day with crew already working there: they show up and get to work", () => {
    const empty = deliveryFollowing(deliveryStartingAt(0), 1000, villageOf([], withoutBoxcutter), fewerHouses);
    const village = villageOf(copies(2));
    const arrived = deliveryFollowing(deliveryFollowing(empty, 2000, village), 2000 + 5 * 60_000, village);
    const figures = hexxesIn(arrived);
    expect(figures).toHaveLength(2);
    expect(figures.every((figure) => figure.task !== null || figure.stride !== null)).toBe(true);
  });

  // BUG (low): crew "at work" in a project the street doesn't place keeps
  // crewIsWalking true forever (`member.workers.length > 0`), but no figure
  // is drawn for them (crewFiguresAt finds no house and crewPlaceAt says the
  // cottage door, standing). The page draws every frame with nothing moving.
  // Reachable when streetHousesOf falls back to the starting street.
  it.fails("crew at work in a project with no house on the street: if nobody shows, nothing counts as moving", () => {
    const village = villageOf(copies(2));
    const state = deliveryFollowing(deliveryFollowing(deliveryStartingAt(0), 1000, village, fewerHouses), 10 * 60_000, village, fewerHouses);
    expect(hexxesIn(state, fewerHouses)).toEqual([]);
    expect(anythingIsMoving(state)).toBe(false);
  });
});

describe("animation stopping", () => {
  it("never stops while a copy is visibly mid-task, across a whole hour of frames", () => {
    const village = villageOf(copies(3));
    let state = deliveryFollowing(deliveryStartingAt(0), 1000, village);
    for (let atMs = 1000; atMs < HOUR; atMs += 997) {
      state = deliveryFollowing(state, atMs, village);
      if (hexxesIn(state).some((figure) => figure.task !== null || figure.stride !== null)) expect(anythingIsMoving(state)).toBe(true);
    }
  });

  it("stops once every walk is done and nobody works", () => {
    const one = villageOf(copies(1));
    const opened = deliveryFollowing(deliveryFollowing(deliveryStartingAt(0), 1000, one), 20_000, one);
    const later = deliveryFollowing(deliveryFollowing(opened, 21_000, villageOf([])), 21_000 + 10 * 60_000, villageOf([]));
    expect(anythingIsMoving(later)).toBe(false);
  });
});

describe("every house busy, five houses", () => {
  const fifthEntry: HouseEntry = { project: "pixel-bakery", lot: "right of the lower street", build: "plaster cottage", sign: "pink star", props: ["cardboard box"] };
  const entries = [...houseList.slice(0, 5), fifthEntry];
  const fiveHouses = placeHouses(entries);
  const projects = fiveHouses.flatMap((house) => (house.project === null ? [] : [house.project]));
  const members = plazaLayout.cottages.slice(0, projects.length).map((cottage) => cottage.name);
  const runs = projects.flatMap((project, index) =>
    [0, 1, 2].map((copy) => working({ id: `${project}-${copy}`, who: members[index], project, startedAgo: 900 - copy * 200 })),
  );

  it("5 houses x 3 workers: fifteen figures, and a frame (step + scene) costs under 2 ms on average", () => {
    expect(projects).toHaveLength(5);
    const village = villageOf(runs, entries);
    let state = deliveryFollowing(deliveryStartingAt(0), 1000, village, fiveHouses);
    state = deliveryFollowing(state, 60_000, village, fiveHouses);
    const working = deliverySceneOf(state, fiveHouses).crewOut.filter((figure) => figure.task !== null || figure.stride !== null);
    expect(working).toHaveLength(15);
    const started = performance.now();
    for (let frame = 0; frame < 1800; frame += 1) {
      state = deliveryFollowing(state, 60_000 + frame * 16.7, "loading", fiveHouses);
      deliverySceneOf(state, fiveHouses);
    }
    expect((performance.now() - started) / 1800).toBeLessThan(2);
  });
});
