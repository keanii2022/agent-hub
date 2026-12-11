import { describe, expect, it } from "vitest";
import { HORIZON_Y, plazaLayout } from "../../../lib/village/plaza";
import { BIRD_EVERY_MS, BIRD_FLIGHT_MS, PETALS, birdAt, petalAt, type Bird, type MovingPoint } from "../../../lib/village/plaza/life";

const blossom = plazaLayout.trees.find((tree) => tree.kind === "blossom")!.at;

describe("the small life of the plaza", () => {
  it("opens on an empty sky, then a bird crosses the sunset now and then, wings beating", () => {
    const bird: Bird = { x: 0, y: 0, wingsUp: false };
    expect(birdAt(0, bird)).toBe(false);
    const takeOff = BIRD_EVERY_MS - BIRD_FLIGHT_MS;
    const wings = new Set<boolean>();
    for (let timeMs = takeOff + 500; timeMs < BIRD_EVERY_MS - 500; timeMs += 90) {
      expect(birdAt(timeMs, bird)).toBe(true);
      expect(bird.x).toBeGreaterThanOrEqual(-4);
      expect(bird.x).toBeLessThan(plazaLayout.width + 4);
      expect(bird.y).toBeLessThan(HORIZON_Y);
      wings.add(bird.wingsUp);
    }
    expect(wings.size).toBe(2);
    expect(birdAt(BIRD_EVERY_MS + 1000, bird)).toBe(false);
  });

  it("drops petals near the blossom tree, into the point it is given, the same for the same time", () => {
    const petal: MovingPoint = { x: 0, y: 0 };
    let seen = 0;
    for (let timeMs = 0; timeMs < 10_000; timeMs += 100) {
      for (let index = 0; index < PETALS; index += 1) {
        if (!petalAt(index, timeMs, petal)) continue;
        seen += 1;
        expect(Math.abs(petal.x - blossom.x)).toBeLessThan(20);
        expect(petal.y).toBeLessThanOrEqual(blossom.y + 4);
        const again: MovingPoint = { x: 0, y: 0 };
        petalAt(index, timeMs, again);
        expect(again).toEqual(petal);
      }
    }
    expect(seen).toBeGreaterThan(0);
  });
});
