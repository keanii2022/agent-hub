import { describe, expect, it } from "vitest";
import { MAX_ZOOM, WHOLE_PICTURE, cameraBetween, cameraTransform, clampedCamera, pannedBy, wheelFactor, zoomedToward } from "../../widget/camera.js";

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

  it("scrolling up zooms in, down zooms out, and a pinch (ctrl wheel) counts more per pixel", () => {
    expect(wheelFactor({ deltaY: -100, deltaMode: 0, ctrlKey: false })).toBeGreaterThan(1);
    expect(wheelFactor({ deltaY: 100, deltaMode: 0, ctrlKey: false })).toBeLessThan(1);
    expect(wheelFactor({ deltaY: -10, deltaMode: 0, ctrlKey: true })).toBeGreaterThan(wheelFactor({ deltaY: -10, deltaMode: 0, ctrlKey: false }));
    expect(wheelFactor({ deltaY: -3, deltaMode: 1, ctrlKey: false })).toBeCloseTo(wheelFactor({ deltaY: -48, deltaMode: 0, ctrlKey: false }), 10);
  });

  it("draws the whole picture with no move, and a close camera moved so its spot is in the middle", () => {
    expect(cameraTransform(WHOLE_PICTURE)).toBe("translate(0.000%, 0.000%) scale(1.0000)");
    expect(cameraTransform({ zoom: 2, x: 0.75, y: 0.25 })).toBe("translate(-100.000%, 0.000%) scale(2.0000)");
  });

  it("eases the zoom evenly by feel: halfway from 1x to 4x is 2x", () => {
    expect(cameraBetween(WHOLE_PICTURE, { zoom: 4, x: 0.7, y: 0.3 }, 0.5)).toEqual({ zoom: 2, x: 0.6, y: 0.4 });
  });
});
