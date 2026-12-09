import { describe, expect, it } from "vitest";
import {
  BIG_SHARE,
  DEFAULT_SCALE,
  EDGE_GAP,
  MIN_WIDTH,
  PLACE_KEY,
  bigScale,
  cameraOn,
  centredSpot,
  clampedSpot,
  cornerSpot,
  fittedScale,
  loadPlace,
  minScale,
  placeFromSaved,
  resizedPlace,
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
    savePlace(storage, { scale: 1.37, spot: { x: 40, y: 120 } });
    expect(loadPlace(storage)).toEqual({ scale: 1.37, spot: { x: 40, y: 120 } });
  });

  it("keeps a size with no spot when the island was sized but never moved", () => {
    const storage = memoryStorage();
    savePlace(storage, { scale: 0.6, spot: null });
    expect(JSON.parse(storage.items.get(PLACE_KEY)!)).toEqual({ scale: 0.6 });
    expect(loadPlace(storage)).toEqual({ scale: 0.6, spot: null });
  });

  it("starts at today's size in the corner when nothing is saved", () => {
    expect(loadPlace(memoryStorage())).toEqual({ scale: DEFAULT_SCALE, spot: null });
  });

  it("reads step 35's named sizes as their scale", () => {
    expect(placeFromSaved('{"size":"large","x":10,"y":20}')).toEqual({ scale: 1.4, spot: { x: 10, y: 20 } });
    expect(placeFromSaved('{"size":"small"}')).toEqual({ scale: 0.75, spot: null });
  });

  it("ignores what it can't read", () => {
    for (const text of [null, "", "not json", "null", "[]", '{"size":"huge","x":1,"y":2}', '{"x":1,"y":2}', '{"scale":0}', '{"scale":-2}', '{"scale":"big"}']) {
      expect(placeFromSaved(text)).toBeNull();
    }
    expect(placeFromSaved('{"scale":0.9,"x":"left","y":2}')).toEqual({ scale: 0.9, spot: null });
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
    expect(loadPlace(refusing)).toEqual({ scale: DEFAULT_SCALE, spot: null });
    expect(() => savePlace(refusing, { scale: 1.4, spot: { x: 1, y: 1 } })).not.toThrow();
  });

  it("fits a saved size to a smaller screen when it comes back", () => {
    expect(fittedScale(5, ISLAND, SCREEN)).toBeCloseTo(SCREEN.height / ISLAND.height);
    expect(fittedScale(0.01, ISLAND, SCREEN)).toBeCloseTo(MIN_WIDTH / ISLAND.width);
    expect(fittedScale(1.2, ISLAND, SCREEN)).toBe(1.2);
  });
});

describe("resizing from an edge", () => {
  const from = { spot: { x: 400, y: 300 }, scale: 1 };
  const widthOf = (scale: number) => ISLAND.width * scale;

  it("grows from the right edge, keeping the left edge and the shape", () => {
    const after = resizedPlace(from, "e", { x: 103, y: 0 }, ISLAND, SCREEN);
    expect(widthOf(after.scale)).toBeCloseTo(ISLAND.width + 103);
    expect(after.spot.x).toBe(400);
    // Height grows by the same share, centred on where it was.
    expect(after.spot.y).toBe(Math.round(300 - (ISLAND.height * after.scale - ISLAND.height) / 2));
  });

  it("grows from the left edge, keeping the right edge", () => {
    const after = resizedPlace(from, "w", { x: -100, y: 0 }, ISLAND, SCREEN);
    expect(widthOf(after.scale)).toBeCloseTo(ISLAND.width + 100);
    expect(after.spot.x + widthOf(after.scale)).toBeCloseTo(400 + ISLAND.width, 0);
  });

  it("grows from the top edge, keeping the bottom edge", () => {
    const after = resizedPlace(from, "n", { x: 0, y: -70 }, ISLAND, SCREEN);
    expect(ISLAND.height * after.scale).toBeCloseTo(ISLAND.height + 70);
    expect(after.spot.y + ISLAND.height * after.scale).toBeCloseTo(300 + ISLAND.height, 0);
  });

  it("shrinks from the bottom edge", () => {
    const after = resizedPlace(from, "s", { x: 0, y: -175 }, ISLAND, SCREEN);
    expect(after.scale).toBeCloseTo(0.5);
    expect(after.spot.y).toBe(300);
  });

  it("follows the stronger pull on a corner and keeps the opposite corner", () => {
    const wider = resizedPlace(from, "nw", { x: -120, y: -10 }, ISLAND, SCREEN);
    expect(widthOf(wider.scale)).toBeCloseTo(ISLAND.width + 120);
    expect(wider.spot.x + widthOf(wider.scale)).toBeCloseTo(400 + ISLAND.width, 0);
    expect(wider.spot.y + ISLAND.height * wider.scale).toBeCloseTo(300 + ISLAND.height, 0);
    const taller = resizedPlace(from, "se", { x: 5, y: 70 }, ISLAND, SCREEN);
    expect(ISLAND.height * taller.scale).toBeCloseTo(ISLAND.height + 70);
    expect(taller.spot).toEqual({ x: 400, y: 300 });
  });

  it("stops at the narrowest width", () => {
    const after = resizedPlace(from, "se", { x: -2000, y: -2000 }, ISLAND, SCREEN);
    expect(after.scale).toBe(minScale(ISLAND));
    expect(widthOf(after.scale)).toBeCloseTo(MIN_WIDTH);
  });

  it("stops where the screen ends past the dragged edge", () => {
    const after = resizedPlace(from, "se", { x: 5000, y: 5000 }, ISLAND, SCREEN);
    expect(after.spot).toEqual({ x: 400, y: 300 });
    expect(ISLAND.height * after.scale).toBeCloseTo(SCREEN.height - 300);
  });

  it("reaches the whole screen from a corner at the screen's corner", () => {
    const after = resizedPlace({ spot: { x: 0, y: 0 }, scale: 1 }, "se", { x: 5000, y: 5000 }, ISLAND, SCREEN);
    expect(after.scale).toBeCloseTo(Math.min(SCREEN.width / ISLAND.width, SCREEN.height / ISLAND.height));
    expect(after.spot).toEqual({ x: 0, y: 0 });
  });

  it("never leaves the screen on the side it isn't dragged", () => {
    const after = resizedPlace({ spot: { x: 0, y: 0 }, scale: 1 }, "e", { x: 600, y: 0 }, ISLAND, SCREEN);
    expect(after.spot.y).toBe(0);
    expect(ISLAND.height * after.scale).toBeLessThanOrEqual(SCREEN.height);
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
