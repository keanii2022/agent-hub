import type { MainStreetEntry, WakeableHouseEntry } from "../../config/houses";
import { configuredApprovalDeskDoor } from "./approval-desk-door";
import { configuredCommandDoors } from "./command-door";
import { STAND_IN_DOORS, type DecisionDoor } from "./doors";

type Environment = Record<string, string | undefined>;

/** Every door the desk can knock on: the real ones the hub was told about, then the stand-ins. */
export function deskDoors(
  environment: Environment = process.env,
  houses?: readonly WakeableHouseEntry[],
  places?: readonly MainStreetEntry[],
): readonly DecisionDoor[] {
  const approvalDesk = configuredApprovalDeskDoor(environment);
  const real = [...(approvalDesk === null ? [] : [approvalDesk]), ...configuredCommandDoors(houses, places)];
  return real.length === 0 ? STAND_IN_DOORS : [...real, ...STAND_IN_DOORS];
}
