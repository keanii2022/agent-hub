import { describe, expect, it } from "vitest";
import {
  defaultHouseStatus,
  houseStateAt,
  isHouseBusy,
  villageHouses,
  type HouseStatus,
  type PlacedHouse,
} from "../../../lib/village/houses";
import { SCREENSHOT_MS, coloursIn, pixelsThatDiffer, villageAt } from "./helpers";

const working: HouseStatus = { litWindows: 1, softWindows: 0, isDark: false, note: null };
const homeOnly: HouseStatus = { litWindows: 0, softWindows: 2, isDark: false, note: null };
const dark: HouseStatus = { litWindows: 3, softWindows: 0, isDark: true, note: null };

const house = villageHouses.find((candidate) => candidate.sign !== null)!;
const statusFor = (status: HouseStatus) => (other: PlacedHouse) => (other === house ? status : defaultHouseStatus(other));
const scaffoldArea = { x: house.body.x - 6, y: house.body.y + 18, width: 6, height: house.footY - house.body.y - 17 };
const skyOverSign = { x: house.body.x + 40, y: 0, width: 20, height: house.sign!.board.y - 3 };

describe("a busy house", () => {
  it("is busy while one of its agents works, and not while they are only home or the house is dark", () => {
    expect(isHouseBusy(working)).toBe(true);
    expect(isHouseBusy(homeOnly)).toBe(false);
    expect(isHouseBusy(dark)).toBe(false);
    expect(houseStateAt(house, SCREENSHOT_MS, working).isBusy).toBe(true);
    expect(houseStateAt(house, SCREENSHOT_MS, homeOnly).isBusy).toBe(false);
  });

  it("puts up scaffolding beside its wall only while busy", () => {
    expect(coloursIn(villageAt(SCREENSHOT_MS, villageHouses, statusFor(working)), scaffoldArea)).toContain("sand");
    expect(coloursIn(villageAt(SCREENSHOT_MS, villageHouses, statusFor(homeOnly)), scaffoldArea)).not.toContain("sand");
  });

  it("smokes above its sign, and the smoke rises over time", () => {
    const busy = villageAt(SCREENSHOT_MS, villageHouses, statusFor(working));
    const idle = villageAt(SCREENSHOT_MS, villageHouses, statusFor(homeOnly));
    expect(pixelsThatDiffer(busy, idle, skyOverSign).length).toBeGreaterThan(0);
    const later = villageAt(SCREENSHOT_MS + 400, villageHouses, statusFor(working));
    expect(pixelsThatDiffer(busy, later, skyOverSign).length).toBeGreaterThan(0);
  });
});
