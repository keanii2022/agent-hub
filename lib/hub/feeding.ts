import { houses as startingHouses } from "../../config/houses";
import type { HouseEntry } from "../village/houses/list";
import { withoutSeenResults } from "../decisions/seen";
import type { HubStore } from "../store/hub-store";
import { projectsOf, type VillageState } from "../village/state/village-state";
import { neverTicks, type HubTimer } from "./clock";
import {
  readVillageOfHub,
  startRealFeeds,
  type RealFeed,
  type RealFeedReport,
  type RunningRealFeeds,
} from "./real-feeds";

// The one place where the web hub and the one-shot commands (scripts/hub/)
// fill the record and read the village, so the two can never drift apart.

export type HubFeeding = {
  store: Pick<HubStore, "addLines" | "readLines">;
  realFeeds: readonly RealFeed[];
  timer?: HubTimer;
};

/** Asks every feed once, then keeps asking on the timer. */
export function startHubFeeding(feeding: HubFeeding): RunningRealFeeds {
  const { store, realFeeds: feeds, timer } = feeding;
  return startRealFeeds({ store, feeds, timer });
}

export type CatchUpReport = {
  realFeeds: RealFeedReport[];
};

/**
 * Does once what the running hub does on its first moment, and nothing keeps
 * running afterwards. The record keeps each line once, so catching up again,
 * or while a web hub fills the same record, adds nothing twice.
 */
export function catchUpHub(feeding: Omit<HubFeeding, "timer">): CatchUpReport {
  const realFeeds = startHubFeeding({ ...feeding, timer: neverTicks });
  realFeeds.stop();
  return { realFeeds: realFeeds.latestReports() };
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
  /** The street the owner picked; the starting street without one. */
  houses?: readonly HouseEntry[];
};

/** What the village should show at `now`. Only ever reads. */
export function villageNow({ store, now, realFeeds, houses = startingHouses }: VillageNowReading): VillageState {
  const village = readVillageOfHub({ store, projects: projectsOf(houses), now, realFeeds });
  // The plaza and the desk both read this answer, so a result the owner has seen leaves both at once.
  return withoutSeenResults(village, seenResultsOrNone(store));
}
