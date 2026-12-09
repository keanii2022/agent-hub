import { houses as houseList } from "../../../config/houses";
import type { VillageNews } from "../state/house-status";
import { placeHouses, type PlacedHouse } from "./place";

/** The houses of `config/houses.ts`, standing in the plaza, in list order. */
export const villageHouses: readonly PlacedHouse[] = placeHouses(houseList);

/**
 * One plain sentence about the houses, for whoever cannot see the picture.
 * `news` is what the hub said: a house listed real but showing scripted lines
 * is still a demo house (H10), as its tag says.
 */
export function describeHouses(houses: readonly PlacedHouse[] = villageHouses, news?: VillageNews): string {
  const states = typeof news === "object" ? news.projects : [];
  const isDemo = (house: PlacedHouse) =>
    house.data === "demo" || states.some((project) => project.project === house.project && project.isDemo);
  // A demo house says so in words too, for whoever cannot see its tag.
  const projects = houses.flatMap((house) =>
    house.project === null ? [] : [isDemo(house) ? `${house.project} (demo)` : house.project],
  );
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
