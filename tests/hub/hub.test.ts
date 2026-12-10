import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HUB_DATABASE_PATH, IN_MEMORY_DATABASE } from "../../lib/store";
import {
  HUB_DATABASE_PATH_VARIABLE,
  HUB_FROZEN_AT_VARIABLE,
  closeRunningHub,
  hubDatabasePath,
  hubFrozenAt,
  runningHub,
  type RealFeed,
} from "../../lib/hub";
import { A_MOMENT, handTimer, inventedLines } from "./helpers";
import { keepTheNetworkOff } from "./network-off";

keepTheNetworkOff();

const temporaryFolders: string[] = [];

function temporaryDatabasePath(): string {
  const folder = mkdtempSync(join(tmpdir(), "agent-hub-running-"));
  temporaryFolders.push(folder);
  return join(folder, "nested", "hub.sqlite");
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
  closeRunningHub();
  vi.unstubAllEnvs();
  for (const folder of temporaryFolders.splice(0)) {
    rmSync(folder, { recursive: true, force: true });
  }
});

describe("where the hub keeps its record", () => {
  it("uses the store's own place when nothing else is chosen", () => {
    expect(hubDatabasePath({})).toBe(HUB_DATABASE_PATH);
    expect(hubDatabasePath({ [HUB_DATABASE_PATH_VARIABLE]: "  " })).toBe(HUB_DATABASE_PATH);
  });

  it("uses the place the environment names", () => {
    expect(hubDatabasePath({ [HUB_DATABASE_PATH_VARIABLE]: "elsewhere/hub.sqlite" })).toBe("elsewhere/hub.sqlite");
  });

  it("opens the hub's record at the place the environment names", () => {
    const databasePath = temporaryDatabasePath();
    vi.stubEnv(HUB_DATABASE_PATH_VARIABLE, databasePath);

    const hub = runningHub({ now: () => A_MOMENT, realFeeds: [], timer: handTimer().timer });

    expect(hub.databasePath).toBe(databasePath);
    expect(existsSync(databasePath)).toBe(true);
  });
});

describe("starting the hub", () => {
  it("H10: with no feeds the record stays empty: nothing is invented", () => {
    const hub = runningHub({ databasePath: IN_MEMORY_DATABASE, now: () => A_MOMENT, realFeeds: [] });

    expect(hub.store.readLines()).toEqual([]);
  });

  it("asks every feed at once and again on each tick", () => {
    const hand = handTimer();
    const feed = countingFeed();
    const hub = runningHub({ databasePath: IN_MEMORY_DATABASE, now: () => A_MOMENT, realFeeds: [feed], timer: hand.timer });
    expect(hub.store.readLines()).toHaveLength(1);

    hand.tick();

    expect(feed.asked()).toBe(2);
    expect(hub.store.readLines()).toHaveLength(2);
  });

  it("starts the feeds once, however often the hub is asked for", () => {
    const hand = handTimer();
    const options = { databasePath: IN_MEMORY_DATABASE, now: () => A_MOMENT, realFeeds: [countingFeed()], timer: hand.timer };

    const first = runningHub(options);
    const second = runningHub(options);

    expect(second).toBe(first);
    expect(hand.timesStarted()).toBe(1);
  });

  it("still has one hub after the code is loaded again, as a hot reload does", async () => {
    const hand = handTimer();
    const first = runningHub({ databasePath: IN_MEMORY_DATABASE, now: () => A_MOMENT, realFeeds: [countingFeed()], timer: hand.timer });

    vi.resetModules();
    const reloaded = await import("../../lib/hub/running");

    expect(reloaded.runningHub).not.toBe(runningHub);
    expect(reloaded.runningHub({ timer: hand.timer })).toBe(first);
    expect(hand.timesStarted()).toBe(1);
  });

  it("can be closed and started afresh", () => {
    const hand = handTimer();
    const options = { databasePath: IN_MEMORY_DATABASE, now: () => A_MOMENT, realFeeds: [countingFeed()], timer: hand.timer };
    const first = runningHub(options);

    closeRunningHub();
    expect(hand.isRunning()).toBe(false);

    expect(runningHub(options)).not.toBe(first);
  });
});

describe("freezing the hub, so every browser test sees the same village", () => {
  const FROZEN_AT = "2026-10-05T14:07:30Z";

  afterEach(() => {
    vi.useRealTimers();
  });

  it("runs live when nothing asks it to freeze: its clock is the real time", () => {
    expect(hubFrozenAt({})).toBeNull();
    expect(hubFrozenAt({ [HUB_FROZEN_AT_VARIABLE]: "  " })).toBeNull();
    vi.stubEnv(HUB_FROZEN_AT_VARIABLE, "");

    const before = Date.now();
    const hand = handTimer();
    const hub = runningHub({ databasePath: IN_MEMORY_DATABASE, realFeeds: [countingFeed()], timer: hand.timer });

    expect(hub.isFrozen).toBe(false);
    expect(hub.now().getTime()).toBeGreaterThanOrEqual(before);
    expect(hub.now().getTime()).toBeLessThanOrEqual(Date.now());
    expect(hand.isRunning()).toBe(true);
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

  it("a frozen hub stays on its moment: its clock never moves and its feeds are asked once", () => {
    vi.useFakeTimers();
    vi.stubEnv(HUB_FROZEN_AT_VARIABLE, FROZEN_AT);
    const feed = countingFeed();

    const hub = runningHub({ databasePath: IN_MEMORY_DATABASE, realFeeds: [feed] });

    expect(hub.isFrozen).toBe(true);
    expect(hub.now()).toEqual(new Date(FROZEN_AT));
    expect(vi.getTimerCount()).toBe(0);

    vi.advanceTimersByTime(10 * 60 * 1000);
    expect(hub.now()).toEqual(new Date(FROZEN_AT));
    expect(feed.asked()).toBe(1);
  });
});
