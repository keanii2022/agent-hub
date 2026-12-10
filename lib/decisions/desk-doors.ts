import type { MainStreetEntry, WakeableHouseEntry } from "../../config/houses";
import { configuredCommandDoors } from "./command-door";
import type { DecisionDoor } from "./doors";

/** Every door the desk can knock on: one per house or Main Street place that names its own commands. */
export function deskDoors(
  houses?: readonly WakeableHouseEntry[],
  places?: readonly MainStreetEntry[],
): readonly DecisionDoor[] {
  return configuredCommandDoors(houses, places);
}
