import { describe, expect, it } from "vitest";
import { pickTask, spellsAt, CREW_TASKS, CREW_STATIONS, type HouseWorker, type WorkSpell } from "../../../lib/village/crew";
import { houses as houseList } from "../../../config/houses";
import { placeHouses, villageHouses, type HouseEntry } from "../../../lib/village/houses";
import { plazaLayout } from "../../../lib/village/plaza";

// Step 63, trying to break the job loop: lots of workers, long runs, odd times.

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

const builtHouses = villageHouses.filter((house) => house.project !== null);
// The empty lot filled, as tests/village/houses/fifth-house.test.ts does: five houses on the street.
const fifthEntry: HouseEntry = { project: "pixel-bakery", lot: "right of the lower street", build: "plaster cottage", sign: "pink star", props: ["cardboard box"] };
const fiveHouses = placeHouses([...houseList.slice(0, 5), fifthEntry]).filter((house) => house.project !== null);
const boxcutter = builtHouses.find((house) => house.project === "boxcutter")!;

/** `members` crew members with `copies` copies each, all ready at `readyAtMs`. */
function crowd(members: number, copies: number, readyAtMs = 0, sinceMs = readyAtMs): HouseWorker[] {
  const names = plazaLayout.cottages.slice(0, members).map((cottage) => cottage.name);
  return names.flatMap((name) => Array.from({ length: copies }, (_, copy) => ({ key: `${name}#${copy}`, sinceMs, readyAtMs })));
}

type Broken = { atMs: number; what: string };

/** Steps the loop every `stepMs` up to `untilMs` and lists every moment a rule breaks. */
function watch(workers: readonly HouseWorker[], untilMs: number, stepMs: number, house = boxcutter): Broken[] {
  const broken: Broken[] = [];
  const last: (WorkSpell | null)[] = workers.map(() => null);
  for (let atMs = 0; atMs <= untilMs; atMs += stepMs) {
    const spells = spellsAt(house, workers, atMs);
    spells.forEach((spell, index) => {
      const before = last[index];
      if (spell && before && spell !== before && spell.task === before.task) broken.push({ atMs, what: `${workers[index].key} repeated ${spell.task}` });
      if (spell) last[index] = spell;
    });
    const on = spells.filter((spell): spell is WorkSpell => spell !== null);
    const tasks = on.map((spell) => spell.task);
    const stations = on.map((spell) => spell.station);
    if (new Set(tasks).size !== tasks.length) broken.push({ atMs, what: `two on one job: ${tasks.join(",")}` });
    if (new Set(stations).size !== stations.length) broken.push({ atMs, what: `two at one spot: ${stations.join(",")}` });
  }
  return broken;
}

describe("the job loop under a crowd", () => {
  it("one member, three copies, two hours: never a repeat, never two on one job or one spot", () => {
    expect(watch(crowd(1, 3), 2 * HOUR, 250)).toEqual([]);
  });

  // BUG: 9 workers already break it at t=0 (two or three on "stretching").
  // Hexx, C and Mello each with three copies in one house is a normal busy day.
  it.fails("three members, three copies each (9 at one house), two hours: rules hold", () => {
    expect(watch(crowd(3, 3), 2 * HOUR, 250).slice(0, 3)).toEqual([]);
  });

  // BUG: a house only has 7 stations. Ten cottages x 3 copies can put up to 30
  // workers at one house; once every station is held, pickTask's fallback
  // hands out "stretching"/"yawning" at the worker's own spot without checking
  // busyTasks or busyStations (the first job falls back to GROUND_STATIONS[0]),
  // so several workers stand on one spot doing the same thing.
  it.fails("the whole crew at one house (10 members x 3 copies): still never two on one job or one spot", () => {
    expect(watch(crowd(10, 3), 30 * MINUTE, 500).slice(0, 3)).toEqual([]);
  });

  // BUG: same fallback at a smaller crowd. 8 workers fill all 7 stations.
  // Step 63a: the fallback now spreads over free jobs and spots and only shares
  // once all are taken, but 7 spots can't hold 8 workers apart: these three
  // pass only if a worker past the seventh waits its turn instead.
  it.fails("eight workers at one house: the eighth never shares a spot", () => {
    expect(watch(crowd(4, 2), 30 * MINUTE, 500).slice(0, 3)).toEqual([]);
  });

  it("the fallback never repeats the worker's own last job, even with no task open", () => {
    const allBusy = [...CREW_TASKS];
    for (const previous of ["stretching", "yawning", null] as const) {
      const pick = pickTask({ previous, station: "roof", busyTasks: allBusy, busyStations: [...CREW_STATIONS], workedMs: 0, random: 0.4 });
      expect(pick.task).not.toBe(previous);
    }
  });

  it("random right at the top of its range (0.9999999999) still picks an open job, not the fallback", () => {
    const pick = pickTask({ previous: null, station: null, busyTasks: ["stretching"], busyStations: [], workedMs: 0, random: 0.9999999999 });
    expect(pick.task).not.toBe("stretching");
  });
});

describe("the job loop over long runs", () => {
  it("ten thousand job changes for one worker: no stuck job, every job is 6 to 15 seconds", () => {
    const workers = crowd(1, 1);
    let previous: WorkSpell | null = null;
    let changes = 0;
    for (let atMs = 0; changes < 10_000; atMs += 3 * SECOND) {
      const spell = spellsAt(boxcutter, workers, atMs)[0]!;
      if (spell !== previous) {
        changes += 1;
        expect(spell.endMs - spell.startMs).toBeGreaterThanOrEqual(6000);
        expect(spell.endMs - spell.startMs).toBeLessThanOrEqual(15000);
        expect(spell.startMs).toBeLessThanOrEqual(atMs);
        expect(spell.endMs).toBeGreaterThan(atMs);
        previous = spell;
      }
    }
  });

  it("every one of the 14 jobs shows up over an hour of three copies, breaks included", () => {
    const workers = crowd(1, 3, 0, -40 * MINUTE);
    const seen = new Set<string>();
    for (let atMs = 0; atMs < HOUR; atMs += SECOND) for (const spell of spellsAt(boxcutter, workers, atMs)) if (spell) seen.add(spell.task);
    expect([...seen].sort()).toEqual([...CREW_TASKS].sort());
  });
});

describe("time jumps", () => {
  it("the page sleeps for eight hours and wakes: the same answer as stepping there, and the frame stays cheap", () => {
    const workers = crowd(3, 3);
    spellsAt(boxcutter, workers, 0);
    const started = performance.now();
    const woke = spellsAt(boxcutter, workers, 8 * HOUR).map((spell) => spell?.task);
    const tookMs = performance.now() - started;
    spellsAt(boxcutter, crowd(3, 3, 1), 0); // a new signature, so it starts over
    expect(spellsAt(boxcutter, workers, 8 * HOUR).map((spell) => spell?.task)).toEqual(woke);
    // A single 60 fps frame is 16 ms; waking up may cost one frame, not seconds.
    expect(tookMs).toBeLessThan(250);
  });

  // FRAGILE / PERF: waking after a long sleep replays every job since the
  // workers got there, one at a time. Three days for 5 houses x 3 workers is
  // ~370k picks in a single frame.
  it("a weekend asleep (three days) at five busy houses wakes inside two seconds, even with the whole suite running", () => {
    const workers = crowd(1, 3);
    const houses = fiveHouses;
    for (const house of houses) spellsAt(house, workers, 0);
    const started = performance.now();
    for (const house of houses) spellsAt(house, workers, 72 * HOUR);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it("the clock going back (a hidden tab's clock reset) starts over instead of showing a job from the future", () => {
    const workers = crowd(1, 3);
    spellsAt(boxcutter, workers, 2 * HOUR);
    for (const spell of spellsAt(boxcutter, workers, MINUTE)) if (spell) expect(spell.startMs).toBeLessThanOrEqual(MINUTE);
  });

  it("workers who arrive in the future show nothing until they get there", () => {
    expect(spellsAt(boxcutter, crowd(1, 3, HOUR), 0)).toEqual([null, null, null]);
  });

  it("a run that started in the future (clock skew) still works and isn't tired", () => {
    const spells = spellsAt(boxcutter, crowd(1, 3, 0, 5 * HOUR), 30 * SECOND);
    expect(spells.every((spell) => spell !== null)).toBe(true);
  });

  it("no workers at all gives no jobs and doesn't throw", () => {
    expect(spellsAt(boxcutter, [], 10 * MINUTE)).toEqual([]);
  });
});

describe("per-frame cost", () => {
  it("5 houses x 3 workers, 3600 frames (a minute at 60 fps): well under a millisecond a frame", () => {
    const workers = crowd(1, 3);
    const houses = fiveHouses;
    expect(houses.length).toBe(5);
    for (const house of houses) spellsAt(house, workers, 0);
    const started = performance.now();
    for (let frame = 0; frame < 3600; frame += 1) {
      // The page asks once per worker per frame (workerPlaceAt), so 3 asks per house.
      for (const house of houses) for (let ask = 0; ask < 3; ask += 1) spellsAt(house, workers, frame * (1000 / 60));
    }
    expect((performance.now() - started) / 3600).toBeLessThan(1);
  });
});
