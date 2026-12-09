import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { approvalDeskDatabasePath } from "../demo/real-feeds";
import { APPROVAL_DESK_PROJECT } from "../feed/translators/approval-desk";
import { DOOR_DOWN, type DecisionDoor } from "./doors";

// approval-desk's real door (Q6): a command approval-desk itself provides,
// `npm run hub:decide -- '<json>'`, run in its own folder. approval-desk checks
// the decision with its own rules, writes its own database and logbook, and
// prints one line: {"accepted": true|false, "reason": "..."}. The hub only runs
// the command and reads that line; it never writes approval-desk's files (H3).

export const APPROVAL_DESK_FOLDER_VARIABLE = "APPROVAL_DESK_FOLDER";

/** Long enough for npm and Node to start on a busy Mac; a decision itself takes milliseconds. */
export const APPROVAL_DESK_DOOR_TIMEOUT_MS = 15_000;

type Environment = Record<string, string | undefined>;

/** approval-desk's own folder, or null when the hub wasn't told: then its stand-in door stays. */
export function approvalDeskFolder(environment: Environment = process.env): string | null {
  const chosen = environment[APPROVAL_DESK_FOLDER_VARIABLE];
  return chosen === undefined || chosen.trim() === "" ? null : chosen;
}

export type CommandCall = {
  folder: string;
  args: readonly string[];
  /** Added to the hub's own environment. */
  environment: Record<string, string>;
  timeoutMs: number;
};

/** What the command printed, or "failed" when it couldn't start, timed out or exited with an error. */
export type CommandRunner = (call: CommandCall) => { stdout: string } | "failed";

export const runCommand: CommandRunner = ({ folder, args, environment, timeoutMs }) => {
  const ran = spawnSync("npm", ["run", "--silent", ...args], {
    cwd: folder,
    env: { ...process.env, ...environment },
    timeout: timeoutMs,
    encoding: "utf8",
  });
  return ran.error !== undefined || ran.status !== 0 ? "failed" : { stdout: ran.stdout };
};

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

export type ApprovalDeskDoorSetup = {
  folder: string;
  /** The database the hub reads (step 18). approval-desk is told to decide in that same one. */
  databasePath: string | null;
  run?: CommandRunner;
  timeoutMs?: number;
};

export function approvalDeskRealDoor({
  folder,
  databasePath,
  run = runCommand,
  timeoutMs = APPROVAL_DESK_DOOR_TIMEOUT_MS,
}: ApprovalDeskDoorSetup): DecisionDoor {
  return {
    project: APPROVAL_DESK_PROJECT,
    takesRealLines: true,
    knock({ ask, choice, note }) {
      const decision = JSON.stringify({ requestId: ask.request, choice: choice.id, ...(note !== null && { note }) });
      const ran = run({
        folder,
        args: ["hub:decide", "--", decision],
        // The command runs in approval-desk's folder, so a path relative to the hub is made whole first.
        environment: databasePath === null ? {} : { APPROVAL_DESK_DB: resolve(databasePath) },
        timeoutMs,
      });
      if (ran === "failed") return DOOR_DOWN;
      const answer = readPrintedAnswer(ran.stdout);
      if (answer === null) return DOOR_DOWN;
      // approval-desk writes its own logbook line, which the translator brings in and which closes the request.
      return answer.accepted ? { accepted: true, says: [] } : { accepted: false, reason: answer.reason };
    },
  };
}

/** approval-desk's real door when the hub is told its folder, or null. */
export function configuredApprovalDeskDoor(environment: Environment = process.env): DecisionDoor | null {
  const folder = approvalDeskFolder(environment);
  return folder === null ? null : approvalDeskRealDoor({ folder, databasePath: approvalDeskDatabasePath(environment) });
}
