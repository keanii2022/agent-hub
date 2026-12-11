import { describe, expect, it } from "vitest";
import { houses } from "../../../config/houses";
import { translateCrewFile } from "../../../lib/feed/translators/build-board-crew";
import {
  CREW_BREAKS,
  CREW_TASKS,
  pickTask,
  spellsAt,
  tirednessAfter,
  type HouseWorker,
  type TaskChoice,
} from "../../../lib/village/crew";
import { deliveryFollowing, deliverySceneOf, deliveryStartingAt } from "../../../lib/village/delivery";
import { villageHouses } from "../../../lib/village/houses";
import { projectsOf, villageStateAt } from "../../../lib/village/state";

const MINUTE = 60_000;
const boxcutter = villageHouses.find((house) => house.project === "boxcutter")!;

const choice = (given: Partial<TaskChoice>): TaskChoice => ({
  previous: null,
  station: null,
  busyTasks: [],
  busyStations: [],
  workedMs: 0,
  random: 0.5,
  ...given,
});

const randoms = (count: number) => Array.from({ length: count }, (_, index) => (index + 0.5) / count);

describe("picking a worker's next job", () => {
  it("never picks the job they just did", () => {
    for (const previous of CREW_TASKS) {
      for (const random of randoms(50)) expect(pickTask(choice({ previous, station: "front yard", random })).task).not.toBe(previous);
    }
  });

  it("never picks a job a housemate is on, nor a station a housemate holds", () => {
    const busyTasks = ["hammering", "painting", "smoke break"] as const;
    const busyStations = ["roof", "left wall"] as const;
    for (const random of randoms(200)) {
      const pick = pickTask(choice({ previous: "sweeping", station: "beside the door", busyTasks, busyStations, random }));
      expect(busyTasks).not.toContain(pick.task);
      expect(busyStations).not.toContain(pick.station);
    }
  });

  it("takes more breaks the longer they have been at it", () => {
    const breakShare = (workedMs: number) => {
      const picks = randoms(1000).map((random) => pickTask(choice({ previous: "sweeping", station: "front yard", workedMs, random })).task);
      return picks.filter((task) => CREW_BREAKS.includes(task)).length / picks.length;
    };
    const fresh = breakShare(2 * MINUTE);
    const tired = breakShare(15 * MINUTE);
    const wrecked = breakShare(45 * MINUTE);
    expect(fresh).toBeGreaterThan(0);
    expect(tired).toBeGreaterThan(fresh);
    expect(wrecked).toBeGreaterThan(tired);
  });
});

describe("how tired a worker looks", () => {
  it("is fresh under 10 minutes, droopy then baggy-eyed up to 30, and slumped after", () => {
    expect([0, 9.9, 10, 19.9, 20, 29.9, 30, 120].map((minutes) => tirednessAfter(minutes * MINUTE))).toEqual([
      "fresh",
      "fresh",
      "droopy",
      "droopy",
      "bags",
      "bags",
      "slumped",
      "slumped",
    ]);
  });
});

describe("the job loop at one house", () => {
  const workers: HouseWorker[] = [
    { key: "hexx#0", sinceMs: 0, readyAtMs: 0 },
    { key: "hexx#1", sinceMs: 0, readyAtMs: 0 },
    { key: "hexx#2", sinceMs: 0, readyAtMs: 500 },
  ];

  it("keeps each job 6 to 15 seconds, never twice in a row, and never two workers on one job or station at once", () => {
    const seen = workers.map(() => [] as { task: string; startMs: number; endMs: number }[]);
    for (let atMs = 0; atMs < 40 * MINUTE; atMs += 250) {
      const spells = spellsAt(boxcutter, workers, atMs);
      const now = spells.filter((spell) => spell !== null);
      expect(new Set(now.map((spell) => spell.task)).size).toBe(now.length);
      expect(new Set(now.map((spell) => spell.station)).size).toBe(now.length);
      spells.forEach((spell, index) => {
        const list = seen[index];
        if (spell && list[list.length - 1]?.startMs !== spell.startMs) list.push(spell);
      });
    }
    for (const list of seen) {
      expect(list.length).toBeGreaterThan(100);
      list.forEach((spell, index) => {
        expect(spell.endMs - spell.startMs).toBeGreaterThanOrEqual(6000);
        expect(spell.endMs - spell.startMs).toBeLessThanOrEqual(15000);
        if (index > 0) expect(spell.task).not.toBe(list[index - 1].task);
      });
      expect(new Set(list.map((spell) => spell.task)).size).toBeGreaterThanOrEqual(10);
    }
  });

  it("finds the same worker on the same job at the same moment, however it got there", () => {
    const later = spellsAt(boxcutter, workers, 20 * MINUTE).map((spell) => spell?.task);
    spellsAt(boxcutter, workers, 0);
    expect(spellsAt(boxcutter, workers, 20 * MINUTE).map((spell) => spell?.task)).toEqual(later);
  });
});

describe("three copies of one crew member at work", () => {
  const NOW = new Date("2026-12-08T12:00:00.000Z");
  const secondsAgo = (seconds: number) => Math.floor(NOW.getTime() / 1000) - seconds;
  const working = (id: string, startedAgo: number) => ({ id, who: "hexx", project: "boxcutter", status: "working", started: secondsAgo(startedAgo) });
  const villageOf = (open: object[]) =>
    villageStateAt({
      projects: projectsOf(houses),
      lines: translateCrewFile({ updated: secondsAgo(5), open: Object.fromEntries(open.map((run) => [(run as { id: string }).id, run])), agents: {} }).lines,
      now: NOW,
    });

  it("shows three figures at the house, told apart by their plates, each as tired as its own run is long", () => {
    const village = villageOf([working("a", 45 * 60), working("b", 15 * 60), working("c", 60)]);
    const opened = deliveryFollowing(deliveryStartingAt(0), 1000, village);
    const hexxes = deliverySceneOf(deliveryFollowing(opened, 30_000, village)).crewOut.filter((figure) => figure.name.startsWith("hexx"));

    expect(hexxes.map((figure) => figure.name)).toEqual(["hexx", "hexx 2", "hexx 3"]);
    expect(new Set(hexxes.map((figure) => figure.look.shirt)).size).toBe(3);
    expect(hexxes.map((figure) => figure.look.tiredness)).toEqual(["slumped", "droopy", "fresh"]);
    expect(new Set(hexxes.map((figure) => figure.task)).size).toBe(3);
  });

  it("sends a new copy over from the cottage, and one that stops walks home while the others work on", () => {
    const two = villageOf([working("a", 300), working("b", 200)]);
    const three = villageOf([working("a", 300), working("b", 200), working("c", 10)]);
    const opened = deliveryFollowing(deliveryStartingAt(0), 1000, two);
    expect(opened.crew[0].workers).toHaveLength(2);

    const joined = deliveryFollowing(opened, 5000, three);
    expect(joined.crew[0].workers).toHaveLength(3);
    expect(joined.crew[0].workers[2].walk).not.toBeNull();

    const left = deliveryFollowing(joined, 60_000, two);
    expect(left.crew[0].workers).toHaveLength(2);
    expect(left.crew[0].leaving).toHaveLength(1);
    expect(deliverySceneOf(deliveryFollowing(left, 61_000, two)).crewOut.filter((figure) => figure.name.startsWith("hexx"))).toHaveLength(3);
  });
});
