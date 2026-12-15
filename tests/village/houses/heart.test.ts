import { describe, expect, it } from "vitest";
import { houseLooks, plainHouseLooks } from "../../../config/houses";
import type { Rect } from "../../../lib/village/plaza";
import { BODY_HEIGHT, BODY_WIDTH, DOOR, ROWS_ABOVE_ROOF, bodySprite, buildNames, placeHouses } from "../../../lib/village/houses";
import { isInHeart, windowsOf } from "../../../lib/village/houses/builds";
import { streetOf } from "../../../lib/village/houses/street";
import { SCREENSHOT_MS, coloursIn, pixelsIn, villageAt } from "./helpers";

const body: Rect = { x: 0, y: 0, width: BODY_WIDTH, height: BODY_HEIGHT };
const widthOfRow = (y: number) => pixelsIn({ ...body, y, height: 1 }).filter((pixel) => isInHeart(pixel.x, pixel.y)).length;
const isWhollyInHeart = (area: Rect) => pixelsIn(area).every((pixel) => isInHeart(pixel.x, pixel.y));

describe("the heart build", () => {
  it("is a build a house can ask for, and approval-desk does", () => {
    expect(buildNames).toContain("heart");
    expect(houseLooks["approval-desk"]?.build).toBe("heart");
  });

  it("is shaped like a heart: two lobes with a dip between them, narrowing to the ground", () => {
    const middle = (BODY_WIDTH - 1) / 2;
    // The sign hangs over the body's top five rows, so the heart starts under it.
    const underTheSign = 5;
    expect(isInHeart(middle - 16, underTheSign + 1)).toBe(true);
    expect(isInHeart(middle + 16, underTheSign + 1)).toBe(true);
    for (let y = underTheSign; y < underTheSign + 8; y += 1) expect(isInHeart(middle, y), `row ${y}`).toBe(false);
    expect(isInHeart(middle, underTheSign + 12)).toBe(true);
    expect(isInHeart(0, 0)).toBe(false);
    expect(isInHeart(BODY_WIDTH - 1, 0)).toBe(false);
    expect(isInHeart(0, BODY_HEIGHT - 1)).toBe(false);
    expect(isInHeart(BODY_WIDTH - 1, BODY_HEIGHT - 1)).toBe(false);

    const widest = Math.max(...pixelsIn({ ...body, width: 1 }).map((pixel) => widthOfRow(pixel.y)));
    expect(widest).toBe(BODY_WIDTH);
    expect(widthOfRow(BODY_HEIGHT - 1)).toBeLessThan(BODY_WIDTH / 2);
    for (let y = 26; y < BODY_HEIGHT - 1; y += 1) expect(widthOfRow(y + 1), `row ${y}`).toBeLessThanOrEqual(widthOfRow(y));
  });

  it("is the same on both sides", () => {
    for (const { x, y } of pixelsIn(body)) expect(isInHeart(BODY_WIDTH - 1 - x, y), `${x},${y}`).toBe(isInHeart(x, y));
  });

  it("keeps the door every build shares, with wall on both sides of it", () => {
    expect(isWhollyInHeart(DOOR)).toBe(true);
    expect(isInHeart(DOOR.x - 3, BODY_HEIGHT - 1)).toBe(true);
    expect(isInHeart(DOOR.x + DOOR.width + 2, BODY_HEIGHT - 1)).toBe(true);
  });

  it("has its windows inside the heart, one each side of the door and clear of it", () => {
    const windows = windowsOf("heart");
    expect(windows.some((window) => window.x + window.width <= DOOR.x)).toBe(true);
    expect(windows.some((window) => window.x >= DOOR.x + DOOR.width)).toBe(true);
    for (const window of windows) {
      expect(isWhollyInHeart({ x: window.x - 1, y: window.y - 1, width: window.width + 2, height: window.height + 2 })).toBe(true);
      expect(window.y + window.height).toBeLessThanOrEqual(DOOR.y);
    }
  });

  it("follows the outline rule: an ink rim all the way round, and nothing painted outside the heart", () => {
    const sprite = bodySprite("heart", false);
    const colourAt = (x: number, y: number) => sprite.pixels[(y + ROWS_ABOVE_ROOF) * sprite.width + x];
    for (const { x, y } of pixelsIn(body)) {
      if (!isInHeart(x, y)) {
        expect(colourAt(x, y), `${x},${y}`).toBeNull();
        continue;
      }
      const onRim = !isInHeart(x - 1, y) || !isInHeart(x + 1, y) || !isInHeart(x, y - 1) || !isInHeart(x, y + 1);
      if (onRim) expect(colourAt(x, y), `${x},${y}`).toBe("ink");
    }
    expect(sprite.width).toBe(bodySprite("brick office", false).width);
    expect(sprite.height).toBe(bodySprite("brick office", false).height);
  });

  it("stands in the village as approval-desk's house: red, with its door and a lit window", () => {
    const street = placeHouses(streetOf(["approval-desk", "boxcutter"], houseLooks, plainHouseLooks));
    const house = street.find((placed) => placed.project === "approval-desk")!;
    const picture = villageAt(SCREENSHOT_MS, street);
    expect(house.build).toBe("heart");
    expect(coloursIn(picture, house.body)).toContain("ember");
    expect(coloursIn(picture, house.door)).toContain("plum");
    expect(coloursIn(picture, house.windows[0])).toContain("lamp");
    expect(street.find((placed) => placed.project === "boxcutter")!.build).toBe("timber workshop");
  });
});
