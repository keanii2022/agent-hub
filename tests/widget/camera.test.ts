import { describe, expect, it } from "vitest";
import {
  HOUSE_ZOOM,
  LONGEST_GLIDE_MS,
  MAX_ZOOM,
  SHORTEST_GLIDE_MS,
  WHEEL_NOTCH_PX,
  WHOLE_PICTURE,
  cameraBetween,
  cameraTransform,
  clampedCamera,
  cubicBezier,
  glideBetween,
  pannedBy,
  pinchFactor,
  releaseVelocity,
  scrolledCamera,
  wheelFactor,
  wheelKind,
  zoomedToward,
} from "../../widget/camera.js";

describe("the free camera", () => {
  it("never goes past the picture's edges, closer than its limit, or further out than the whole picture", () => {
    expect(clampedCamera({ zoom: 0.5, x: 0.9, y: 0.1 })).toEqual(WHOLE_PICTURE);
    expect(clampedCamera({ zoom: 99, x: 0, y: 1 })).toEqual({ zoom: MAX_ZOOM, x: 0.1, y: 0.9 });
    expect(clampedCamera({ zoom: 2, x: 0.1, y: 0.6 })).toEqual({ zoom: 2, x: 0.25, y: 0.6 });
  });

  it("zooms toward the pointer: the spot under it stays under it", () => {
    const pointer = { x: 0.8, y: 0.3 };
    const before = { zoom: 2, x: 0.5, y: 0.5 };
    const after = zoomedToward(before, 1.5, pointer);
    const under = (camera: typeof before) => ({ x: camera.x + (pointer.x - 0.5) / camera.zoom, y: camera.y + (pointer.y - 0.5) / camera.zoom });
    expect(after.zoom).toBe(3);
    expect(under(after).x).toBeCloseTo(under(before).x, 10);
    expect(under(after).y).toBeCloseTo(under(before).y, 10);
  });

  it("zooming all the way out shows the whole picture again, wherever the pointer is", () => {
    expect(zoomedToward({ zoom: 4, x: 0.2, y: 0.8 }, 0.01, { x: 0.9, y: 0.1 })).toEqual(WHOLE_PICTURE);
  });

  it("a drag moves the picture with the pointer, less far the closer the camera is", () => {
    expect(pannedBy({ zoom: 2, x: 0.5, y: 0.5 }, { x: 0.1, y: -0.2 })).toEqual({ zoom: 2, x: 0.45, y: 0.6 });
    expect(pannedBy(WHOLE_PICTURE, { x: 0.3, y: 0.3 })).toEqual(WHOLE_PICTURE);
  });

  it("a mouse wheel notch up zooms in, down zooms out, a line counting as 40 pixels", () => {
    expect(wheelFactor({ deltaY: -100, deltaMode: 0 })).toBeCloseTo(Math.exp(100 / 450), 10);
    expect(wheelFactor({ deltaY: 100, deltaMode: 0 })).toBeLessThan(1);
    expect(wheelFactor({ deltaY: -3, deltaMode: 1 })).toBeCloseTo(wheelFactor({ deltaY: -120, deltaMode: 0 }), 10);
  });

  it("a pinch (ctrl wheel) zooms by d3's rate, one event never more than ten pixels' worth", () => {
    expect(pinchFactor({ deltaY: -5 })).toBeCloseTo(2 ** 0.1, 10);
    expect(pinchFactor({ deltaY: 5 })).toBeCloseTo(2 ** -0.1, 10);
    expect(pinchFactor({ deltaY: -400 })).toBe(pinchFactor({ deltaY: -10 }));
  });

  it("tells a mouse wheel from a trackpad the way MapLibre does", () => {
    const fresh = { quietMs: 1000, last: null };
    expect(wheelKind({ deltaX: 0, deltaY: 3, deltaMode: 1 }, fresh)).toBe("wheel");
    expect(wheelKind({ deltaX: 0, deltaY: WHEEL_NOTCH_PX * 3, deltaMode: 0 }, { quietMs: 5, last: "trackpad" })).toBe("wheel");
    expect(wheelKind({ deltaX: 0, deltaY: -2.5, deltaMode: 0 }, { quietMs: 5, last: "wheel" })).toBe("trackpad");
    expect(wheelKind({ deltaX: 0, deltaY: 100, deltaMode: 0 }, fresh)).toBe("wheel");
    expect(wheelKind({ deltaX: 0, deltaY: 50, deltaMode: 0 }, fresh)).toBe("wheel");
    // Not quiet long enough to start something new: a roll or a swipe keeps its kind.
    expect(wheelKind({ deltaX: 0, deltaY: 100, deltaMode: 0 }, { quietMs: 30, last: "trackpad" })).toBe("trackpad");
    expect(wheelKind({ deltaX: 0, deltaY: 6.5, deltaMode: 0 }, { quietMs: 30, last: "wheel" })).toBe("wheel");
    // A fresh start that isn't plainly a wheel is the trackpad.
    expect(wheelKind({ deltaX: 0, deltaY: 49, deltaMode: 0 }, fresh)).toBe("trackpad");
    expect(wheelKind({ deltaX: 0, deltaY: 62.5, deltaMode: 0 }, fresh)).toBe("trackpad");
    expect(wheelKind({ deltaX: 3, deltaY: 60, deltaMode: 0 }, fresh)).toBe("trackpad");
    expect(wheelKind({ deltaX: 12, deltaY: 0, deltaMode: 0 }, fresh)).toBe("trackpad");
  });

  it("a two-finger scroll walks 1:1, gives a little past an edge, and comes straight back from it", () => {
    const edge = { zoom: 2, x: 0.75, y: 0.5 };
    expect(scrolledCamera({ zoom: 2, x: 0.5, y: 0.5 }, { x: -0.1, y: 0.2 })).toEqual({ zoom: 2, x: 0.55, y: 0.4 });
    const past = (camera: typeof edge) => (camera.x - 0.75) * 2;
    const nudged = scrolledCamera(edge, { x: -0.01, y: 0 });
    expect(past(nudged)).toBeGreaterThan(0);
    expect(past(nudged)).toBeLessThan(0.01);
    let pushed = edge;
    for (let push = 0; push < 100; push += 1) pushed = scrolledCamera(pushed, { x: -0.05, y: 0 });
    expect(past(pushed)).toBeGreaterThan(0.07);
    expect(past(pushed)).toBeLessThan(0.08);
    // However far it was pushed, scrolling back moves it back 1:1 at once.
    const back = scrolledCamera(pushed, { x: 0.03, y: 0 });
    expect(past(back)).toBeCloseTo(past(pushed) - 0.03, 10);
    expect(scrolledCamera(pushed, { x: 0.2, y: 0 }).x).toBeCloseTo(0.75 - (0.2 - past(pushed)) / 2, 10);
  });

  it("coasts on at the speed of the last 60 ms of a drag, capped, and not at all after resting", () => {
    const trail = [
      { x: 0, y: 0, ms: 0 },
      { x: 10, y: 0, ms: 20 },
      { x: 20, y: 0, ms: 40 },
    ];
    expect(releaseVelocity(trail, 40)).toEqual({ x: 500, y: 0 });
    expect(releaseVelocity(trail, 200)).toEqual({ x: 0, y: 0 });
    const flung = releaseVelocity([{ x: 0, y: 0, ms: 0 }, { x: 0, y: 500, ms: 50 }], 50);
    expect(flung.y).toBeCloseTo(1400, 6);
    // A burst of moves inside one frame stands for a frame each.
    expect(releaseVelocity([{ x: 0, y: 0, ms: 10 }, { x: 5, y: 0, ms: 11 }], 11).x).toBeCloseTo(300, 6);
  });

  it("glides take no time when already there, longer for a longer way, within their limits", () => {
    const house = { zoom: HOUSE_ZOOM, x: 0.3, y: 0.4 };
    expect(glideBetween(house, house).ms).toBe(0);
    const near = glideBetween(house, { ...house, x: 0.32 }).ms;
    const far = glideBetween(house, { ...house, x: 0.8 }).ms;
    const fromWhole = glideBetween(WHOLE_PICTURE, house).ms;
    expect(near).toBeGreaterThanOrEqual(SHORTEST_GLIDE_MS);
    expect(far).toBeGreaterThan(near);
    expect(far).toBeLessThanOrEqual(LONGEST_GLIDE_MS);
    expect(fromWhole).toBeGreaterThan(near);
    expect(glideBetween(WHOLE_PICTURE, { zoom: MAX_ZOOM, x: 0.1, y: 0.9 }).ms).toBeLessThanOrEqual(LONGEST_GLIDE_MS);
  });

  it("a glide to a far house while zoomed in dips out a little mid-way and lands exactly", () => {
    const from = { zoom: HOUSE_ZOOM, x: 0.2, y: 0.5 };
    const to = { zoom: HOUSE_ZOOM, x: 0.8, y: 0.45 };
    const way = glideBetween(from, to);
    const zooms = Array.from({ length: 21 }, (_, step) => way.at(step / 20).zoom);
    expect(Math.min(...zooms)).toBeLessThan(HOUSE_ZOOM * 0.9);
    expect(Math.min(...zooms)).toBeGreaterThan(1.5);
    expect(way.at(0).zoom).toBeCloseTo(HOUSE_ZOOM, 6);
    expect(way.at(1).zoom).toBeCloseTo(HOUSE_ZOOM, 6);
    expect(way.at(1).x).toBeCloseTo(0.8, 6);
    expect(way.at(1).y).toBeCloseTo(0.45, 6);
  });

  it("a glide from the whole picture in to a house only ever zooms in, never out past the whole picture", () => {
    for (const house of [{ x: 0.5, y: 0.5 }, { x: 0.15, y: 0.2 }, { x: 0.85, y: 0.8 }]) {
      const way = glideBetween(WHOLE_PICTURE, { zoom: HOUSE_ZOOM, ...house });
      const zooms = Array.from({ length: 41 }, (_, step) => way.at(step / 40).zoom);
      zooms.forEach((zoom, step) => {
        expect(zoom).toBeGreaterThanOrEqual(1 - 1e-9);
        if (step > 0) expect(zoom).toBeGreaterThanOrEqual(zooms[step - 1] - 1e-9);
      });
      expect(way.at(1).x).toBeCloseTo(house.x, 6);
    }
  });

  it("glides on CSS ease-in-out, the island's curve", () => {
    const easeInOut = cubicBezier(0.42, 0, 0.58, 1);
    expect(easeInOut(0)).toBe(0);
    expect(easeInOut(1)).toBe(1);
    expect(easeInOut(0.5)).toBeCloseTo(0.5, 6);
    expect(easeInOut(0.25)).toBeCloseTo(0.1291, 3);
  });

  it("eases the zoom evenly by feel: halfway from 1x to 4x is 2x", () => {
    expect(cameraBetween(WHOLE_PICTURE, { zoom: 4, x: 0.7, y: 0.3 }, 0.5)).toEqual({ zoom: 2, x: 0.6, y: 0.4 });
  });
});
