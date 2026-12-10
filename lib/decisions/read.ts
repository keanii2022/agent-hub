import type { HubStore } from "../store/hub-store";
import { VILLAGE_LOOKS_BACK_MS } from "../village/state/read";
import { deskAnswerOf } from "./decide";
import type { DecisionDoor } from "./doors";
import type { DeskDecisions } from "./words";

export type DeskDecisionsReading = {
  store: Pick<HubStore, "readDecisions">;
  doors: readonly DecisionDoor[];
  now: Date;
  looksBackMs?: number;
};

/** Which projects the desk can answer: those with a door of their own. */
export function answerableProjects(doors: readonly DecisionDoor[]): Pick<DeskDecisions, "canAnswer"> {
  return { canAnswer: doors.map((door) => door.project) };
}

/**
 * The decisions the desk needs to know about: as far back as the village
 * itself looks, since nothing older is still on the desk. Only ever reads.
 */
export function readDeskDecisions(reading: DeskDecisionsReading): DeskDecisions {
  const { store, doors, now, looksBackMs = VILLAGE_LOOKS_BACK_MS } = reading;
  return {
    answers: store.readDecisions({ decidedSince: new Date(now.getTime() - looksBackMs) }).map(deskAnswerOf),
    ...answerableProjects(doors),
  };
}
