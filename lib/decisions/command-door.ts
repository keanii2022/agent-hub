import type { HouseCommands, MainStreetEntry, WakeableHouseEntry } from "../../config/houses";
import { SENT_BACK_FOR_REWORK, feedTimeOf } from "../feed/format";
import { projectsWithCommands } from "../hub/real-feeds";
import { stampRoleOf } from "../village/asks/asks";
import {
  ASKS_STEP,
  PROJECT_COMMAND_TIMEOUT_MS,
  runProjectCommand,
  type ProjectCommandRunner,
} from "../feed/translators/project-commands";
import { DOOR_DOWN, type DecisionDoor } from "./doors";

// The door of a project whose house names its own commands (step 38, Q6): its
// `decide` command, run in its folder with the owner's pick as one JSON line
// on its standard input, {"id", "choice", "note"}. Never as an argument: npm
// hands a script's arguments to a shell. The project checks the pick with its
// own rules and prints {"accepted", "reason"}; the hub only reads that (H2, H3).

export type PrintedAnswer = { accepted: boolean; reason: string };

/** The command's last printed line, if it is exactly the answer a project's decide command promises. */
export function readPrintedAnswer(stdout: string): PrintedAnswer | null {
  const last = stdout.trim().split("\n").at(-1) ?? "";
  try {
    const printed: unknown = JSON.parse(last);
    if (typeof printed !== "object" || printed === null) return null;
    const { accepted, reason } = printed as Record<string, unknown>;
    if (typeof accepted !== "boolean" || typeof reason !== "string" || reason.trim() === "") return null;
    return { accepted, reason };
  } catch {
    return null;
  }
}

export type CommandDoorSetup = {
  project: string;
  commands: HouseCommands;
  run?: ProjectCommandRunner;
  timeoutMs?: number;
};

export function projectCommandDoor({
  project,
  commands,
  run = runProjectCommand,
  timeoutMs = PROJECT_COMMAND_TIMEOUT_MS,
}: CommandDoorSetup): DecisionDoor {
  return {
    project,
    async knock({ ask, choice, note, at }) {
      const pick = JSON.stringify({ id: ask.request, choice: choice.id, note });
      const ran = await run({ folder: commands.folder, args: commands.decide, timeoutMs, input: `${pick}\n` });
      if (ran === "failed") return DOOR_DOWN;
      const answer = readPrintedAnswer(ran.stdout);
      if (answer === null) return DOOR_DOWN;
      if (!answer.accepted) return { accepted: false, reason: answer.reason };
      // The project keeps no logbook the hub reads, so the hub closes the ask itself once the project took the pick.
      return {
        accepted: true,
        says: [
          {
            project,
            agent: ask.agent,
            request: ask.request,
            step: ASKS_STEP,
            what: `The owner answered at the desk: ${choice.label}`,
            status: "done",
            when: feedTimeOf(at),
            id: `${ask.id}-answered`,
            refers_to: ask.id,
            details: {
              choice: choice.id,
              ...(note !== null && { note }),
              ...(note !== null && sendsBackForRework(stampRoleOf(ask, choice.id)) && { [SENT_BACK_FOR_REWORK]: true }),
              answered: "at the hub's desk",
            },
            demo: false,
          },
        ],
      };
    },
  };
}

/** An edit or a no with the owner's note goes back to the agent who made the ask, who reworks it into a fresh one. */
export function sendsBackForRework(role: string | null): boolean {
  return role === "edit" || role === "no";
}

/** One door for each house or Main Street place that names its own commands. */
export function configuredCommandDoors(
  houses?: readonly WakeableHouseEntry[],
  places?: readonly MainStreetEntry[],
): DecisionDoor[] {
  return projectsWithCommands(houses, places).map(({ project, commands }) => projectCommandDoor({ project, commands }));
}
