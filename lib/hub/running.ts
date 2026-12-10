import { HUB_DATABASE_PATH, openHubStore, type HubStore } from "../store";
import { neverTicks, type HubClock, type HubTimer } from "./clock";
import { startHubFeeding } from "./feeding";
import { configuredRealFeeds, type RealFeed, type RunningRealFeeds } from "./real-feeds";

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
 * reads its feeds once and its clock never moves on, so a browser test sees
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

export type RunningHub = {
  databasePath: string;
  store: HubStore;
  /** The projects' own feeds and the crew feed. */
  realFeeds: RunningRealFeeds;
  /** The hub's own clock: the real time, or the one frozen moment. Everything that answers "as of now" asks here. */
  now: HubClock;
  isFrozen: boolean;
};

export type RunningHubOptions = {
  databasePath?: string;
  realFeeds?: readonly RealFeed[];
  now?: HubClock;
  timer?: HubTimer;
};

// `next dev` loads this file again on every hot reload, which would forget a
// plain variable and start the feeds twice. A slot on the process itself lasts
// as long as the server does.
const RUNNING_HUB = Symbol.for("agent-hub.running-hub");
type HubHolder = { [RUNNING_HUB]?: RunningHub };
const holder = globalThis as HubHolder;

/**
 * The one hub of this server process. The first call opens the record and
 * starts asking the feeds; every later call gets the same hub back, and its
 * options are ignored. With `HUB_FROZEN_AT` set, the clock stays on that
 * moment and the feeds are asked once.
 */
export function runningHub(options: RunningHubOptions = {}): RunningHub {
  const running = holder[RUNNING_HUB];
  if (running !== undefined) return running;

  const frozenAt = hubFrozenAt();
  const isFrozen = frozenAt !== null;
  const now = options.now ?? (isFrozen ? () => frozenAt : () => new Date());
  const databasePath = options.databasePath ?? hubDatabasePath();
  const feeds = options.realFeeds ?? configuredRealFeeds(process.env, { now });
  const timer = options.timer ?? (isFrozen ? neverTicks : undefined);
  const store = openHubStore(databasePath);
  try {
    const realFeeds = startHubFeeding({ store, realFeeds: feeds, timer });
    const hub = { databasePath, store, realFeeds, now, isFrozen };
    holder[RUNNING_HUB] = hub;
    return hub;
  } catch (problem) {
    store.close();
    throw problem;
  }
}

export function closeRunningHub(): void {
  const running = holder[RUNNING_HUB];
  if (running === undefined) return;
  running.realFeeds.stop();
  running.store.close();
  delete holder[RUNNING_HUB];
}
