import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import type { Surface } from "../../lib/village/engine";
import type { VillageNews } from "../../lib/village/state/house-status";
import { WIDGET_PACKAGE_FOLDER, buildWidgetPackage } from "../../scripts/widget-build/package";
import * as fromTheSource from "../../scripts/widget-build/village";

type VillageDrawing = typeof fromTheSource;

let fromThePackage: VillageDrawing;

beforeAll(async () => {
  await buildWidgetPackage();
  fromThePackage = await import(pathToFileURL(join(WIDGET_PACKAGE_FOLDER, "index.js")).href);
}, 60_000);

/** One plaza frame, put together the way the web page's plaza screen does it. */
function plazaFrame(village: VillageDrawing, timeMs: number, news: VillageNews): Surface {
  const surface = village.engine.createSurface();
  const delivery = village.delivery.deliveryFollowing(village.delivery.deliveryStartingAt(timeMs), timeMs, news);
  const scene = village.delivery.deliverySceneOf(delivery);
  village.houses.drawVillage(
    surface,
    village.plaza.plazaStateAt(timeMs, { computerHasFocus: false, ownerIsBeingTapped: scene.ownerIsBeingTapped }),
    village.houses.villageHouses,
    village.villageState.statusOfVillage(news),
    [...village.delivery.deliveryDrawables(scene), village.clipboardOnTheDesk],
  );
  village.delivery.drawDeliveryAir(surface, scene);
  return surface;
}

function insideFrame(village: VillageDrawing, timeMs: number): Surface {
  const surface = village.engine.createSurface();
  village.interiors.drawInside(surface, village.interiors.insideOf(village.houses.villageHouses[0], "unreachable"), timeMs);
  return surface;
}

describe("the widget package", () => {
  it("is plain JavaScript that loads with nothing but itself", () => {
    expect(Object.keys(fromThePackage).sort()).toEqual(
      expect.arrayContaining(["agent", "delivery", "engine", "houses", "human", "interiors", "manager", "plaza"]),
    );
  });

  it.each([0, 4200, 61_000])("draws the plaza at %i ms exactly as the source does", (timeMs) => {
    for (const news of ["loading", "unreachable"] as const) {
      const expected = plazaFrame(fromTheSource, timeMs, news).pixels;
      expect(expected.some((part) => part !== 0)).toBe(true);
      expect(plazaFrame(fromThePackage, timeMs, news).pixels).toEqual(expected);
    }
  });

  it("draws the inside of a house exactly as the source does", () => {
    expect(insideFrame(fromThePackage, 4200).pixels).toEqual(insideFrame(fromTheSource, 4200).pixels);
  });
});
