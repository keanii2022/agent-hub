import { describe, expect, it } from "vitest";
import { HIDE_SPOTS, HOUSE_TINTS, LOT_WIDTH, NEON_WORDS, OUTER_ROOM, ROOF_GEAR, crewTaskOf, dogAt, dogRouteOf, hideAndSeekAt, houseLookOf, lifeAt, openSpansOf, streetTintsOf, planStageOf, roadXAt, scaffoldOf, streetLayout, streetMoves, streetFitOf, streetScaleOf, timeOfDay, tirednessAt } from "../../phone/street-look.js";

// Step 61f: the phone street's pure parts.
const at = (hour: number, minute = 0) => new Date(2026, 11, 11, hour, minute);

describe("the time of day, from the phone's clock", () => {
  it("runs dawn, day, dusk, night", () => {
    expect(timeOfDay(at(4, 59))).toBe("night");
    expect(timeOfDay(at(5))).toBe("dawn");
    expect(timeOfDay(at(7))).toBe("day");
    expect(timeOfDay(at(17, 59))).toBe("day");
    expect(timeOfDay(at(18))).toBe("dusk");
    expect(timeOfDay(at(20))).toBe("night");
    expect(timeOfDay(at(0))).toBe("night");
  });

  it("tires the crew's faces as the night gets late", () => {
    expect(tirednessAt(at(14))).toBe("fresh");
    expect(tirednessAt(at(21))).toBe("droopy");
    expect(tirednessAt(at(23, 30))).toBe("bags");
    expect(tirednessAt(at(3))).toBe("slumped");
    expect(tirednessAt(at(6))).toBe("fresh");
  });
});

describe("houses grow with the plan", () => {
  it("goes tent, cottage, house, then a manor with a flag at 100%", () => {
    expect(planStageOf({ done: 0, total: 8 })).toEqual({ stage: 0, flag: false });
    expect(planStageOf({ done: 2, total: 8 })).toEqual({ stage: 1, flag: false });
    expect(planStageOf({ done: 5, total: 8 })).toEqual({ stage: 2, flag: false });
    expect(planStageOf({ done: 8, total: 8 })).toEqual({ stage: 3, flag: true });
  });

  it("is a plain house with no plan to read", () => {
    expect(planStageOf(null)).toEqual({ stage: 2, flag: false });
  });

  it("adds scaffolding when steps are added, and the building never shrinks", () => {
    const before = { done: 49, total: 49 };
    const after = { done: 49, total: 60 };
    const built = planStageOf(before);
    expect(built).toEqual({ stage: 3, flag: true });
    expect(scaffoldOf(before)).toEqual({ pieces: 0, crane: false });
    // The phone remembers the manor; the flag comes down until the new steps are done.
    expect(planStageOf(after, built.stage)).toEqual({ stage: 3, flag: false });
    expect(scaffoldOf(after)).toEqual({ pieces: 8, crane: true });
    expect(scaffoldOf({ done: 49, total: 51 })).toEqual({ pieces: 2, crane: false });
  });

  it("swaps a scaffold piece for wall with each finished step", () => {
    const pieces = [1, 2, 3, 4].map((done) => scaffoldOf({ done, total: 5 }).pieces);
    expect(pieces).toEqual([4, 3, 2, 1]);
  });
});

describe("the street's layout", () => {
  it("keeps every house and its scaffolding room on screen from 320 to 430px wide, and in landscape", () => {
    for (const [cssWidth, cssHeight] of [
      [320, 420],
      [375, 560],
      [393, 600],
      [430, 680],
      [852, 280],
    ]) {
      const scale = streetScaleOf(cssWidth, cssHeight);
      expect(Number.isInteger(scale)).toBe(true);
      const width = Math.floor(cssWidth / scale);
      const layout = streetLayout(7, width);
      for (const lot of layout.lots) {
        expect(lot.x - (lot.side === "left" ? OUTER_ROOM : 0)).toBeGreaterThanOrEqual(0);
        expect(lot.x + 61 + (lot.side === "right" ? OUTER_ROOM : 0)).toBeLessThanOrEqual(width);
      }
    }
  });

  it("puts one house a row on a narrow screen, the road swinging side to side, and both sides on a wider one", () => {
    const narrow = streetLayout(3, 160);
    expect(narrow.twoSided).toBe(false);
    expect(narrow.lots.map((lot) => lot.side)).toEqual(["left", "right", "left"]);
    expect(roadXAt(narrow, narrow.lots[0].y + 20)).toBeGreaterThan(narrow.lots[0].x + 61);
    expect(roadXAt(narrow, narrow.lots[1].y + 20)).toBeLessThan(narrow.lots[1].x);
    const wide = streetLayout(4, 2 * LOT_WIDTH + 40);
    expect(wide.twoSided).toBe(true);
    expect(wide.lots.map((lot) => [lot.row, lot.side])).toEqual([
      [0, "left"],
      [0, "right"],
      [1, "left"],
      [1, "right"],
    ]);
  });
});

describe("the reduced-motion still frame", () => {
  it("is the same scene at any moment: clouds where they start, lamps steady, no fireflies", () => {
    for (const time of ["dawn", "day", "dusk", "night"] as const) {
      const first = lifeAt({ time, ms: 1000, width: 196, height: 600, reduced: true });
      expect(lifeAt({ time, ms: 98_765, width: 196, height: 600, reduced: true })).toEqual(first);
      expect(first.fireflies).toEqual([]);
    }
    expect(lifeAt({ time: "dusk", ms: 5, width: 196, height: 600, reduced: true }).lampsLit).toBe(true);
    expect(lifeAt({ time: "day", ms: 5, width: 196, height: 600, reduced: true }).lampsLit).toBe(false);
  });

  it("keeps the right time of day: fireflies at night only out of reduced motion, clouds by day", () => {
    expect(lifeAt({ time: "night", ms: 0, width: 196, height: 600, reduced: false }).fireflies.length).toBeGreaterThan(0);
    expect(lifeAt({ time: "night", ms: 0, width: 196, height: 600, reduced: false }).clouds).toEqual([]);
    expect(lifeAt({ time: "day", ms: 0, width: 196, height: 600, reduced: false }).clouds.length).toBeGreaterThan(0);
    const later = lifeAt({ time: "day", ms: 4000, width: 196, height: 600, reduced: false });
    expect(later.clouds).not.toEqual(lifeAt({ time: "day", ms: 0, width: 196, height: 600, reduced: false }).clouds);
  });

  it("lets the loop sleep: nothing moves under reduced motion or while the Mac is out of reach, except a door opening", () => {
    expect(streetMoves({ reduced: true, offline: false, opening: false })).toBe(false);
    expect(streetMoves({ reduced: false, offline: true, opening: false })).toBe(false);
    expect(streetMoves({ reduced: false, offline: false, opening: false })).toBe(true);
    expect(streetMoves({ reduced: true, offline: false, opening: true })).toBe(true);
  });

  it("gives each light its crew's job", () => {
    expect(["working", "idle", "needs-you", "dark"].map(crewTaskOf)).toEqual(["hammering", "smoke break", "waiting", null]);
  });
});

// Step 61k: the street fits the screen.
describe("fitting the street to the screen", () => {
  const signHeightOf = (signScale: number) => 28 + 7 * signScale;

  it("keeps whole device pixels, and shows six houses without scrolling on a phone, a small phone and sideways", () => {
    for (const [cssWidth, cssHeight, pixelRatio] of [[390, 724, 3], [375, 547, 2], [844, 270, 3]]) {
      const fit = streetFitOf({ count: 6, cssWidth, cssHeight, pixelRatio, signHeightOf });
      expect(fit.fits).toBe(true);
      expect(Number.isInteger(fit.scale * pixelRatio)).toBe(true);
      expect(fit.scale).toBeGreaterThanOrEqual(1);
    }
  });

  it("pulls rows together before it shrinks the houses, and falls back to scrolling for a long street", () => {
    const phone = streetFitOf({ count: 6, cssWidth: 390, cssHeight: 724, pixelRatio: 3, signHeightOf });
    expect(phone.scale).toBe(2);
    expect(phone.rowHeight).toBeLessThan(108);
    const long = streetFitOf({ count: 30, cssWidth: 390, cssHeight: 724, pixelRatio: 3, signHeightOf });
    expect(long).toMatchObject({ fits: false, rowHeight: 108 });
  });
});

// Step 76f: the broken-future block's pure parts.
describe("each house's own wear", () => {
  const names = ["bakery", "rocket", "kite-shop", "garden", "library", "agent-hub"];

  it("is the same every load, from the house's name", () => {
    for (const name of names) expect(houseLookOf(name)).toEqual(houseLookOf(name));
  });

  it("picks only from the street's own parts", () => {
    for (const name of names) {
      const look = houseLookOf(name);
      expect(look.gear.length).toBeGreaterThan(0);
      for (const gear of look.gear) expect(ROOF_GEAR).toContain(gear);
      expect(new Set(look.gear).size).toBe(look.gear.length);
      expect(HOUSE_TINTS).toContain(look.tint);
      if (look.neon !== null) {
        expect(NEON_WORDS).toContain(look.neon.word);
        expect(look.neon.flicker).toBeLessThan(look.neon.word.length);
      }
    }
  });

  it("doesn't make the houses on a street look alike", () => {
    const looks = names.map((name) => JSON.stringify(houseLookOf(name)));
    expect(new Set(looks).size).toBe(names.length);
    const tints = streetTintsOf(names);
    for (let at = 1; at < tints.length; at += 1) expect(tints[at]).not.toBe(tints[at - 1]);
    expect(streetTintsOf(["bakery"])).toEqual([houseLookOf("bakery").tint]);
  });
});

describe("open ground for the street's life", () => {
  it("is what's left of a row once houses and the road are taken out", () => {
    const spans = openSpansOf([{ row: 0, y: 50, blocked: [[60, 120], [10, 30]] }], { left: 0, right: 200, narrowest: 12 });
    expect(spans.map(({ left, right }) => [left, right])).toEqual([[30, 60], [120, 200]]);
  });

  it("drops stretches too narrow for a scene, and copes with overlaps", () => {
    const spans = openSpansOf([{ row: 0, y: 50, blocked: [[5, 40], [30, 90], [95, 190]] }], { left: 0, right: 200, narrowest: 12 });
    expect(spans).toEqual([]);
  });
});

describe("hide and seek", () => {
  it("starts with the seeker counting at the wall and the others running off to hide", () => {
    const game = hideAndSeekAt(500, false);
    expect(game.kids[game.seeker]).toMatchObject({ out: 0, pose: "count" });
    expect(game.says).toBe("1");
    const hidden = hideAndSeekAt(3500, false);
    const hiders = hidden.kids.filter((_, at) => at !== hidden.seeker);
    expect(hiders.map((kid) => kid.out).sort()).toEqual([...HIDE_SPOTS].sort());
    for (const kid of hiders) expect(["hide", "peek"]).toContain(kid.pose);
  });

  it("finds each hider, then everyone heads back and the seeker changes next round", () => {
    expect(hideAndSeekAt(6700, false).says).toBe("!");
    const done = hideAndSeekAt(15_000, false);
    for (const kid of done.kids) expect(kid.pose).toBe("stand");
    expect(hideAndSeekAt(16_500, false).seeker).not.toBe(hideAndSeekAt(500, false).seeker);
  });

  it("holds one still pose under reduced motion", () => {
    expect(hideAndSeekAt(1000, true)).toEqual(hideAndSeekAt(99_999, true));
  });
});

describe("the stray dog's rounds", () => {
  const stops = [
    { x: 40, y: 100 },
    { x: 60, y: 100 },
    { x: 40, y: 200 },
    { x: 60, y: 200 },
  ];
  const route = dogRouteOf(stops, () => 50);

  it("walks between the trash piles and stops at each to sniff", () => {
    expect(route!.periodMs).toBeGreaterThan(0);
    const poses = new Set<string>();
    for (let ms = 0; ms < route!.periodMs; ms += 250) {
      const dog = dogAt(ms, route, false);
      poses.add(dog.pose);
      expect(dog.x).toBeGreaterThanOrEqual(40);
      expect(dog.x).toBeLessThanOrEqual(60);
      expect(dog.y).toBeGreaterThanOrEqual(100);
      expect(dog.y).toBeLessThanOrEqual(200);
    }
    expect(poses).toContain("walk");
    expect(poses).toContain("sniff");
  });

  it("goes round the same way every lap", () => {
    expect(dogAt(1234, route, false)).toEqual(dogAt(1234 + route!.periodMs, route, false));
  });

  it("lies down at its first pile under reduced motion", () => {
    expect(dogAt(5000, route, true)).toMatchObject({ x: 40, y: 100, pose: "lie" });
  });
});

it("a street with no trash piles has no dog route instead of crashing", () => {
  expect(dogRouteOf([], () => 50)).toBeNull();
});
