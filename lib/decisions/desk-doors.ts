import { configuredApprovalDeskDoor } from "./approval-desk-door";
import { STAND_IN_DOORS, type DecisionDoor } from "./doors";

type Environment = Record<string, string | undefined>;

/** Every door the desk can knock on: the real ones the hub was told about, then the stand-ins. */
export function deskDoors(environment: Environment = process.env): readonly DecisionDoor[] {
  const approvalDesk = configuredApprovalDeskDoor(environment);
  return approvalDesk === null ? STAND_IN_DOORS : [approvalDesk, ...STAND_IN_DOORS];
}
