import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { houses } from "../../../config/houses";
import {
  buildNames,
  isForSale,
  placeHouses,
  propNames,
  signStyleNames,
  villageHouses,
  type ProjectHouse,
} from "../../../lib/village/houses";
import { plazaLayout } from "../../../lib/village/plaza";

const LIST_FILE = "config/houses.ts";
const HOUSES_FOLDER = "lib/village/houses";
const housesCode = readdirSync(HOUSES_FOLDER).map((file) => join(HOUSES_FOLDER, file));

const projectHouses = houses.filter((entry): entry is ProjectHouse => !isForSale(entry));

describe("the house list", () => {
  it("starts with the owner's five main projects and one lot for sale", () => {
    expect(projectHouses.map((entry) => entry.project)).toEqual(["agent-hub", "boxcutter", "big-bro-pager", "demo-day", "year-2029"]);
    expect(houses.filter(isForSale)).toHaveLength(1);
    expect(houses).toHaveLength(6);
  });

  it("can be built as it stands, and is what the village shows", () => {
    expect(() => placeHouses(houses)).not.toThrow();
    expect(villageHouses).toEqual(placeHouses(houses));
  });

  it("gives every house a lot of its own from the plaza", () => {
    const lots = houses.map((entry) => entry.lot);
    expect(new Set(lots).size).toBe(lots.length);
    for (const lot of lots) expect(plazaLayout.houseLots.map((candidate) => candidate.name)).toContain(lot);
  });

  it("leaves a box and a box cutter outside the boxcutter house", () => {
    const teamHouse = projectHouses.find((entry) => entry.project === "boxcutter");
    expect(teamHouse?.props).toEqual(["cardboard box", "box cutter"]);
  });

  it("names every build, sign and prop the village can draw in its how-to note", () => {
    const note = readFileSync(LIST_FILE, "utf8");
    for (const name of [...buildNames, ...signStyleNames, ...propNames]) {
      expect(note, name).toContain(`"${name}"`);
    }
    const takenLots = new Set(houses.map((entry) => entry.lot));
    for (const lot of plazaLayout.houseLots.filter((candidate) => !takenLots.has(candidate.name))) {
      expect(note, lot.name).toContain(`"${lot.name}"`);
    }
  });

  it("keeps the database out of the browser: house code never loads the hub or anything of Node's", () => {
    for (const file of [LIST_FILE, ...housesCode]) {
      const imports = [...readFileSync(file, "utf8").matchAll(/from "([^"]+)"/g)].map((match) => match[1]);
      for (const imported of imports) {
        expect(imported, file).not.toMatch(/^node:/);
        expect(imported, file).not.toMatch(/(\/hub|\/store|\/feed)(\/index)?$/);
      }
    }
  });
});
