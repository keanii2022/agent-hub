import { describe, expect, it } from "vitest";
import { createSurface, colourAt } from "../../../lib/village/engine";
import { characterAt, drawNameOver, type DeliveryScene } from "../../../lib/village/delivery";

// A scene with only what the names read: the manager, one walking agent and one crew member out.
const scene = {
  manager: { at: { x: 40, y: 100 } },
  walkers: [{ name: "tobias", at: { x: 200, y: 150 } }],
  crewOut: [{ name: "maya", at: { x: 205, y: 160 } }],
} as unknown as DeliveryScene;

describe("a character's name on hover", () => {
  it("finds whoever stands under the pointer, the nearer one when two overlap", () => {
    expect(characterAt(scene, { x: 40, y: 90 })?.name).toBe("Manager");
    expect(characterAt(scene, { x: 192, y: 130 })?.name).toBe("Tobias");
    expect(characterAt(scene, { x: 204, y: 150 })?.name).toBe("Maya");
    expect(characterAt(scene, { x: 10, y: 10 })).toBeNull();
  });

  it("draws the name over their head, and nothing with no pointer", () => {
    const named = createSurface();
    drawNameOver(named, scene, { x: 40, y: 90 });
    const nameplateRow = 100 - 26 - 3;
    expect(colourAt(named, 40, nameplateRow)).not.toBeNull();

    const plain = createSurface();
    drawNameOver(plain, scene, null);
    expect(plain.pixels.every((value) => value === 0)).toBe(true);
  });
});
