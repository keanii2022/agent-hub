import { houses } from "../../config/houses";
import { withoutSeenResults } from "../decisions/seen";
import {
  startDemoPlayer,
  type DemoClock,
  type DemoTimer,
  type PlayReport,
  type RunningDemoPlayer,
} from "../demo/player";
import {
  readVillageOfHub,
  startRealFeeds,
  type RealFeed,
  type RealFeedReport,
  type RunningRealFeeds,
} from "../demo/real-feeds";
import type { DemoScript } from "../demo/script";
import { DEMO_SCRIPTS } from "../demo/scripts";
import type { HubStore } from "../store/hub-store";
import { projectsOf, type VillageState } from "../village/state/village-state";

// The one place where the web hub and the one-shot commands (scripts/hub/)
// fill the record and read the village, so the two can never drift apart.

export const neverTicks: DemoTimer = () => () => {};

export type HubFeeding = {
  store: Pick<HubStore, "addLines" | "readLines">;
  now: DemoClock;
  scripts?: readonly DemoScript[];
  realFeeds: readonly RealFeed[];
  timer?: DemoTimer;
};

export type RunningHubFeeding = {
  player: RunningDemoPlayer;
  realFeeds: RunningRealFeeds;
};

/**
 * Plays the scripted days up to now and asks every real feed once, then keeps
 * doing both on the timer. A project with a real feed is read from its own
 * records, and its scripted day is not played.
 */
export function startHubFeeding(feeding: HubFeeding): RunningHubFeeding {
  const { store, now, realFeeds: feeds, timer } = feeding;
  const isReal = (project: string) => feeds.some((feed) => feed.project === project);
  const player = startDemoPlayer({
    store,
    scripts: (feeding.scripts ?? DEMO_SCRIPTS).filter((script) => !isReal(script.project)),
    now,
    timer,
  });
  const realFeeds = startRealFeeds({ store, feeds, timer });
  return { player, realFeeds };
}

export type CatchUpReport = {
  play: PlayReport;
  realFeeds: RealFeedReport[];
};

/**
 * Does once what the running hub does on its first moment, and nothing keeps
 * running afterwards. The record keeps each line once, so catching up again,
 * or while a web hub fills the same record, adds nothing twice.
 */
export function catchUpHub(feeding: Omit<HubFeeding, "timer">): CatchUpReport {
  const { player, realFeeds } = startHubFeeding({ ...feeding, timer: neverTicks });
  player.stop();
  realFeeds.stop();
  return { play: player.firstPlay, realFeeds: realFeeds.latestReports() };
}

/**
 * Which real projects there are and which can't be read right now, from one
 * fresh look at each project's own records. Never writes anything.
 */
export function lookAtRealFeeds(feeds: readonly RealFeed[]): Pick<RunningRealFeeds, "projects" | "unreadable"> {
  const unreadable = feeds
    .filter((feed) => {
      try {
        feed.read(null);
        return false;
      } catch {
        return true;
      }
    })
    .map((feed) => feed.project);
  return { projects: feeds.map((feed) => feed.project), unreadable: () => unreadable };
}

// H9: a record that can't be read already leaves every house dark with nothing on the desk, so no marks are needed.
function seenResultsOrNone(store: Pick<HubStore, "readSeenResults">) {
  try {
    return store.readSeenResults();
  } catch {
    return [];
  }
}

export type VillageNowReading = {
  store: Pick<HubStore, "readLines" | "readSeenResults">;
  now: Date;
  realFeeds: Pick<RunningRealFeeds, "projects" | "unreadable">;
};

/** What the village should show at `now`. Only ever reads. */
export function villageNow({ store, now, realFeeds }: VillageNowReading): VillageState {
  const village = readVillageOfHub({ store, projects: projectsOf(houses), now, realFeeds });
  // The plaza and the desk both read this answer, so a result the owner has seen leaves both at once.
  return withoutSeenResults(village, seenResultsOrNone(store));
}
