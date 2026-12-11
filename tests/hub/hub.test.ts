import { afterEach, describe, expect, it } from "vitest";
import { HUB_DATABASE_PATH, IN_MEMORY_DATABASE, openHubStore, type HubStore } from "../../lib/store";
import {
  HUB_DATABASE_PATH_VARIABLE,
  HUB_FROZEN_AT_VARIABLE,
  hubDatabasePath,
  hubFrozenAt,
  startHubFeeding,
  type RealFeed,
} from "../../lib/hub";
import { handTimer, inventedLines } from "./helpers";
import { keepTheNetworkOff } from "./network-off";

keepTheNetworkOff();

const openStores: HubStore[] = [];

function storeInMemory(): HubStore {
  const store = openHubStore(IN_MEMORY_DATABASE);
  openStores.push(store);
  return store;
}

/** An invented feed that hands over one more line every time it is asked. */
function countingFeed(): RealFeed & { asked: () => number } {
  const lines = inventedLines(10);
  let asked = 0;
  return {
    project: "boxcutter",
    asked: () => asked,
    read() {
      asked += 1;
      return { lines: lines.slice(0, asked), refused: [], newestRow: null };
    },
  };
}

afterEach(() => {
  for (const store of openStores.splice(0)) store.close();
});

describe("where the hub keeps its record", () => {
  it("uses the store's own place when nothing else is chosen", () => {
    expect(hubDatabasePath({})).toBe(HUB_DATABASE_PATH);
    expect(hubDatabasePath({ [HUB_DATABASE_PATH_VARIABLE]: "  " })).toBe(HUB_DATABASE_PATH);
  });

  it("uses the place the environment names", () => {
    expect(hubDatabasePath({ [HUB_DATABASE_PATH_VARIABLE]: "elsewhere/hub.sqlite" })).toBe("elsewhere/hub.sqlite");
  });
});

describe("starting the hub", () => {
  it("H10: with no feeds the record stays empty: nothing is invented", () => {
    const store = storeInMemory();
    startHubFeeding({ store, realFeeds: [] });

    expect(store.readLines()).toEqual([]);
  });

  it("asks every feed at once and again on each tick", () => {
    const hand = handTimer();
    const feed = countingFeed();
    const store = storeInMemory();
    startHubFeeding({ store, realFeeds: [feed], timer: hand.timer });
    expect(store.readLines()).toHaveLength(1);

    hand.tick();

    expect(feed.asked()).toBe(2);
    expect(store.readLines()).toHaveLength(2);
  });
});

describe("freezing the hub, so every test sees the same village", () => {
  const FROZEN_AT = "2026-10-05T14:07:30Z";

  it("runs live when nothing asks it to freeze", () => {
    expect(hubFrozenAt({})).toBeNull();
    expect(hubFrozenAt({ [HUB_FROZEN_AT_VARIABLE]: "  " })).toBeNull();
  });

  it("reads the moment to freeze at from the environment", () => {
    expect(hubFrozenAt({ [HUB_FROZEN_AT_VARIABLE]: FROZEN_AT })).toEqual(new Date(FROZEN_AT));
  });

  it.each(["tomorrow", "2026-10-05", "2026-10-05T14:07:30", "2026-13-45T14:07:30Z"])(
    "refuses a freezing moment written as %s, and never guesses",
    (written) => {
      expect(() => hubFrozenAt({ [HUB_FROZEN_AT_VARIABLE]: written })).toThrow("isn't a time the hub can read");
    },
  );
});
