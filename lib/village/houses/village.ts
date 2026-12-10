import { houseLooks, houses as houseList, plainHouseLooks } from "../../../config/houses";
import type { VillageNews } from "../state/house-status";
import { placeHouses, type PlacedHouse } from "./place";
import { streetOf } from "./street";

/** The starting street of `config/houses.ts`, standing in the plaza, in list order. */
export const villageHouses: readonly PlacedHouse[] = placeHouses(houseList);

let lastStreet: { key: string; houses: readonly PlacedHouse[] } = { key: "", houses: villageHouses };

/**
 * The houses the news says stand on the street: its projects, in order, each
 * with its own looks. Before the first news it is the starting street. Worked
 * out once per street, so the picture can ask on every frame.
 */
export function streetHousesOf(news: VillageNews): readonly PlacedHouse[] {
  if (typeof news === "string") return lastStreet.houses;
  const street = news.projects.map(({ project }) => project);
  const key = JSON.stringify(street);
  if (key !== lastStreet.key) lastStreet = { key, houses: placedStreet(street) };
  return lastStreet.houses;
}

function placedStreet(street: readonly string[]): readonly PlacedHouse[] {
  try {
    return placeHouses(streetOf(street, houseLooks, plainHouseLooks));
  } catch {
    // The hub only moves in houses the village can build, so only a hand-edited state file gets here.
    return villageHouses;
  }
}

/** One plain sentence about the houses, for whoever cannot see the picture. */
export function describeHouses(houses: readonly PlacedHouse[] = villageHouses): string {
  const projects = houses.flatMap((house) => (house.project === null ? [] : [house.project]));
  const comingSoon = houses.filter((house) => house.isComingSoon).length;
  const forSale = houses.length - projects.length - comingSoon;
  const parts: string[] = [];
  if (projects.length > 0) {
    const named =
      projects.length === 1
        ? projects[0]
        : `${projects.slice(0, -1).join(", ")} and ${projects[projects.length - 1]}`;
    parts.push(`${projects.length === 1 ? "the house" : "the houses"} of ${named}`);
  }
  if (comingSoon > 0) parts.push(comingSoon === 1 ? "one house coming soon" : `${comingSoon} houses coming soon`);
  if (forSale > 0) parts.push(forSale === 1 ? "one house for sale" : `${forSale} houses for sale`);
  if (parts.length === 0) return "No houses stand around the plaza yet.";
  const listed = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1]}`;
  return `Around the plaza ${houses.length === 1 ? "stands" : "stand"} ${listed}.`;
}
