import { checkFeedLine, feedTimeOf, type FeedLine } from "../../lib/feed";
import type { HubClock, HubTimer } from "../../lib/hub";

export const A_MOMENT = new Date("2026-10-05T14:07:00Z");

export type HandClock = {
  now: HubClock;
  moveTo(moment: Date): void;
  moveOn(seconds: number): void;
};

export function clockAt(start: Date): HandClock {
  let moment = start;
  return {
    now: () => moment,
    moveTo(next) {
      moment = next;
    },
    moveOn(seconds) {
      moment = new Date(moment.getTime() + seconds * 1000);
    },
  };
}

export type HandTimer = {
  timer: HubTimer;
  tick(): void;
  timesStarted(): number;
  isRunning(): boolean;
  everyMs(): number | null;
};

/** A timer that only ticks when a test says so, so no test ever waits. */
export function handTimer(): HandTimer {
  let onTick: (() => void) | null = null;
  let started = 0;
  let interval: number | null = null;
  return {
    timer(everyMs, tick) {
      started += 1;
      interval = everyMs;
      onTick = tick;
      return () => {
        onTick = null;
      };
    },
    tick() {
      onTick?.();
    },
    timesStarted: () => started,
    isRunning: () => onTick !== null,
    everyMs: () => interval,
  };
}

export function unixSeconds(feedTime: string): number {
  return Date.parse(feedTime) / 1000;
}

export const INVENTED_PROJECTS = ["boxcutter", "garden"] as const;

/**
 * `count` invented lines, one a minute up to `endingAt`, taking turns between
 * the two invented projects. Each is checked by the real feed checker. For
 * tests only: nothing like this is ever shown in the app.
 */
export function inventedLines(count: number, endingAt: Date = A_MOMENT): FeedLine[] {
  return Array.from({ length: count }, (_, index) => {
    const project = INVENTED_PROJECTS[index % INVENTED_PROJECTS.length];
    const checked = checkFeedLine({
      project,
      agent: "helper",
      request: `TASK-${Math.floor(index / 4) + 1}`,
      step: "work",
      what: `Invented step ${index + 1}`,
      status: "working",
      when: feedTimeOf(new Date(endingAt.getTime() - (count - 1 - index) * 60_000)),
      id: `invented-${index + 1}`,
      demo: false,
    });
    if (!checked.ok) throw new Error(checked.problems.map((problem) => problem.reason).join(" "));
    return checked.line;
  });
}
