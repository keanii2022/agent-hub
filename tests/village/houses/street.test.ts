import { describe, expect, it } from "vitest";
import { houseLooks, plainHouseLooks } from "../../../config/houses";
import { STREET_HOLDS, STREET_LOTS, isForSale, placeHouses, streetOf } from "../../../lib/village/houses";

const street = (projects: readonly string[]) => streetOf(projects, houseLooks, plainHouseLooks);
const sixProjects = ["agent-hub", "boxcutter", "big-bro-pager", "demo-day", "year-2029", "kite-shop"];

describe("the street the owner picks", () => {
  it("puts each house on the next lot, in the owner's order, and the first lot left over is for sale", () => {
    const entries = street(["kite-shop", "boxcutter"]);
    expect(entries).toEqual([
      expect.objectContaining({ project: "kite-shop", lot: STREET_LOTS[0] }),
      expect.objectContaining({ project: "boxcutter", lot: STREET_LOTS[1] }),
      { forSale: true, lot: STREET_LOTS[2] },
    ]);
    expect(placeHouses(entries)).toHaveLength(3);
  });

  it("closes the gap when a house moves out: the houses after it each move up a lot", () => {
    const before = street(["agent-hub", "boxcutter", "demo-day"]);
    const after = street(["agent-hub", "demo-day"]);
    expect(after.map((entry) => entry.lot)).toEqual(before.slice(0, 3).map((entry) => entry.lot));
    expect(after[1]).toMatchObject({ project: "demo-day", lot: STREET_LOTS[1] });
  });

  it("boxcutter keeps its own looks wherever it stands; any other project gets the plain house", () => {
    const [kiteShop, boxcutter] = street(["kite-shop", "boxcutter"]);
    expect(boxcutter).toMatchObject({ build: "timber workshop", sign: "blue arrow" });
    expect(kiteShop).toMatchObject({ build: plainHouseLooks.build, sign: plainHouseLooks.sign });
    expect(kiteShop).not.toHaveProperty("look");
  });

  it("knows the folder a house was picked from, ahead of the folders its looks list", () => {
    const [boxcutter] = streetOf([{ project: "boxcutter", folder: "/picked/boxcutter" }], houseLooks, plainHouseLooks);
    expect("folders" in boxcutter && boxcutter.folders?.[0]).toBe("/picked/boxcutter");
    const [plain] = street(["kite-shop"]);
    expect(plain).not.toHaveProperty("folders");
  });

  it("a full street has no lot for sale, and a house past the last lot is left off", () => {
    expect(STREET_HOLDS).toBe(6);
    const full = street(sixProjects);
    expect(full.some(isForSale)).toBe(false);
    expect(street([...sixProjects, "one-too-many"])).toEqual(full);
    expect(placeHouses(full)).toHaveLength(STREET_HOLDS);
  });

  it("an empty street is one lot for sale", () => {
    expect(street([])).toEqual([{ forSale: true, lot: STREET_LOTS[0] }]);
  });
});

describe("the heart's neighbours", () => {
  const saved = ["boxcutter", "big-bro-pager", "demo-day", "year-2029", "money-crew", "approval-desk"];
  const lotOf = (street: string[], project: string) => streetOf(street, houseLooks, plainHouseLooks).find((entry) => !isForSale(entry) && entry.project === project)?.lot;

  it("keeps every house on a six-house street with a heart, the money crew next door to it", () => {
    const placed = streetOf(saved, houseLooks, plainHouseLooks).filter((entry) => !isForSale(entry));
    expect(placed).toHaveLength(6);
    expect(lotOf(saved, "approval-desk")).toBe("top of the road");
    expect(lotOf(saved, "money-crew")).toBe("left of the upper street");
  });

  it("leaves the heart's other side as grass until the street is full", () => {
    const placed = streetOf(saved, houseLooks, plainHouseLooks);
    expect(placed.find((entry) => !isForSale(entry) && entry.lot === "right of the upper street")).toBeUndefined();
    expect(placed.at(-1)).toMatchObject({ forSale: true, lot: "right of the upper street" });
  });
});
