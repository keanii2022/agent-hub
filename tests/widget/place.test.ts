import { describe, expect, it } from "vitest";
import {
  BIG_SHARE,
  DEFAULT_SIZE,
  EDGE_GAP,
  PLACE_KEY,
  bigScale,
  cameraOn,
  centredSpot,
  clampedSpot,
  cornerSpot,
  loadPlace,
  nextSize,
  placeFromSaved,
  savePlace,
} from "../../widget/place.js";

const SCREEN = { width: 1470, height: 923 };
const ISLAND = { width: 412, height: 350 };

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    items,
  };
}

describe("the widget's saved place", () => {
  it("comes back as it was saved", () => {
    const storage = memoryStorage();
    savePlace(storage, { size: "large", spot: { x: 40, y: 120 } });
    expect(loadPlace(storage)).toEqual({ size: "large", spot: { x: 40, y: 120 } });
  });

  it("keeps a size with no spot when the island was sized but never moved", () => {
    const storage = memoryStorage();
    savePlace(storage, { size: "small", spot: null });
    expect(JSON.parse(storage.items.get(PLACE_KEY)!)).toEqual({ size: "small" });
    expect(loadPlace(storage)).toEqual({ size: "small", spot: null });
  });

  it("starts medium in the corner when nothing is saved", () => {
    expect(loadPlace(memoryStorage())).toEqual({ size: DEFAULT_SIZE, spot: null });
  });

  it("ignores what it can't read", () => {
    for (const text of [null, "", "not json", "null", "[]", '{"size":"huge","x":1,"y":2}', '{"x":1,"y":2}']) {
      expect(placeFromSaved(text)).toBeNull();
    }
    expect(placeFromSaved('{"size":"small","x":"left","y":2}')).toEqual({ size: "small", spot: null });
  });

  it("still works when storage refuses", () => {
    const refusing = {
      getItem: () => {
        throw new Error("no storage");
      },
      setItem: () => {
        throw new Error("no storage");
      },
    };
    expect(loadPlace(refusing)).toEqual({ size: DEFAULT_SIZE, spot: null });
    expect(() => savePlace(refusing, { size: "large", spot: { x: 1, y: 1 } })).not.toThrow();
  });

  it("steps through small, medium, large and round again", () => {
    expect(nextSize("small")).toBe("medium");
    expect(nextSize("medium")).toBe("large");
    expect(nextSize("large")).toBe("small");
  });
});

describe("keeping the island on screen", () => {
  it("leaves a spot that fits alone", () => {
    expect(clampedSpot({ x: 300, y: 200 }, ISLAND, SCREEN)).toEqual({ x: 300, y: 200 });
  });

  it("pulls an island back from every edge", () => {
    expect(clampedSpot({ x: -80, y: -5 }, ISLAND, SCREEN)).toEqual({ x: 0, y: 0 });
    expect(clampedSpot({ x: 5000, y: 5000 }, ISLAND, SCREEN)).toEqual({ x: SCREEN.width - ISLAND.width, y: SCREEN.height - ISLAND.height });
  });

  it("pins an island bigger than the screen to the top-left", () => {
    expect(clampedSpot({ x: 50, y: 50 }, { width: 2000, height: 1200 }, SCREEN)).toEqual({ x: 0, y: 0 });
  });

  it("first appears in the bottom-right corner, where the widget always was", () => {
    expect(cornerSpot(ISLAND, SCREEN)).toEqual({ x: SCREEN.width - ISLAND.width - EDGE_GAP, y: SCREEN.height - ISLAND.height - EDGE_GAP });
  });

  it("centres the big view", () => {
    expect(centredSpot({ width: 1000, height: 800 }, SCREEN)).toEqual({ x: 235, y: 62 });
  });
});

describe("the close look", () => {
  it("grows the island as far as the screen allows, held to its shape", () => {
    const scale = bigScale(ISLAND, SCREEN, 1);
    expect(scale).toBeCloseTo((SCREEN.height * BIG_SHARE) / ISLAND.height);
    expect(ISLAND.width * scale).toBeLessThanOrEqual(SCREEN.width * BIG_SHARE);
  });

  it("never shrinks an island that is already bigger", () => {
    expect(bigScale(ISLAND, { width: 500, height: 400 }, 1.4)).toBe(1.4);
  });

  it("puts the focus in the middle of the view", () => {
    const view = { width: 400, height: 300 };
    const camera = cameraOn({ x: 0.5, y: 0.5 }, view, 1.5);
    expect(camera).toEqual({ x: -100, y: -75, zoom: 1.5 });
    // The focus lands in the middle: offset plus focus times zoom.
    expect(camera.x + 0.5 * view.width * camera.zoom).toBe(view.width / 2);
    expect(camera.y + 0.5 * view.height * camera.zoom).toBe(view.height / 2);
  });

  it("stops at the picture's edge rather than show past it", () => {
    const view = { width: 400, height: 300 };
    expect(cameraOn({ x: 0, y: 0 }, view, 2)).toEqual({ x: 0, y: 0, zoom: 2 });
    expect(cameraOn({ x: 1, y: 1 }, view, 2)).toEqual({ x: -400, y: -300, zoom: 2 });
  });

  it("does not move at zoom one", () => {
    const camera = cameraOn({ x: 0.3, y: 0.8 }, { width: 400, height: 300 }, 1);
    expect(camera.x).toBeCloseTo(0);
    expect(camera.y).toBeCloseTo(0);
  });
});
