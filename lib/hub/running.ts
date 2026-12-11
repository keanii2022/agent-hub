import { HUB_DATABASE_PATH } from "../store";

export const HUB_DATABASE_PATH_VARIABLE = "HUB_DATABASE_PATH";

type Environment = Record<string, string | undefined>;

/** Where the hub keeps its record. Several hubs can run side by side, each with its own. */
export function hubDatabasePath(environment: Environment = process.env): string {
  const chosen = environment[HUB_DATABASE_PATH_VARIABLE];
  return chosen === undefined || chosen.trim() === "" ? HUB_DATABASE_PATH : chosen;
}

export const HUB_FROZEN_AT_VARIABLE = "HUB_FROZEN_AT";

const UTC_MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

/**
 * The moment the hub is frozen at, or null when it runs live. A frozen hub
 * reads its feeds once and its clock never moves on, so a test sees
 * the very same village on every run.
 */
export function hubFrozenAt(environment: Environment = process.env): Date | null {
  const chosen = environment[HUB_FROZEN_AT_VARIABLE];
  if (chosen === undefined || chosen.trim() === "") return null;
  const moment = new Date(chosen);
  if (!UTC_MOMENT.test(chosen) || Number.isNaN(moment.getTime())) {
    throw new Error(
      `${HUB_FROZEN_AT_VARIABLE} is "${chosen}", which isn't a time the hub can read. It has to look like 2026-10-05T14:07:30Z.`,
    );
  }
  return moment;
}
