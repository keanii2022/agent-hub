import type { FeedChoice, WaitingFeedLine } from "../feed/format";

// A project's decision door: the one way an owner's decision gets in (H3).
// The project re-checks every decision with its own rules and may refuse (H2).
// Every door is a command the project itself runs (Q6): see `command-door.ts`.

export type DoorDelivery = {
  /** The waiting line the owner answered, as the hub's record holds it. */
  ask: WaitingFeedLine;
  /** The choice the owner picked, out of the ones the line itself lists. */
  choice: FeedChoice;
  note: string | null;
  at: Date;
};

export type DoorAnswer =
  /** `says`: the lines the project now adds to its own feed. Not checked yet: the hub's checker has the last word. */
  | { accepted: true; says: readonly unknown[] }
  /** `reason`: the project's own reason, in plain words. */
  | { accepted: false; reason: string };

/** The door couldn't be reached: the decision is not counted as sent. */
export const DOOR_DOWN = "door_down";

export type DecisionDoor = {
  project: string;
  /** A project's own command answers in its own time; the desk waits for it. */
  knock(delivery: DoorDelivery): DoorAnswer | typeof DOOR_DOWN | Promise<DoorAnswer | typeof DOOR_DOWN>;
};
