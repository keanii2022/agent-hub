import type { DecisionDoor } from "./doors";
import type { DeskDecisions } from "./words";

/** Which projects the desk can answer: those with a door of their own. */
export function answerableProjects(doors: readonly DecisionDoor[]): Pick<DeskDecisions, "canAnswer"> {
  return { canAnswer: doors.map((door) => door.project) };
}
