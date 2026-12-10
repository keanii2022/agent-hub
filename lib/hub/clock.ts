export type HubClock = () => Date;
export type StopHubTimer = () => void;
export type HubTimer = (everyMs: number, tick: () => void) => StopHubTimer;

export const everyInterval: HubTimer = (everyMs, tick) => {
  const interval = setInterval(tick, everyMs);
  // The feeds alone should never keep the server process from closing.
  interval.unref();
  return () => clearInterval(interval);
};

export const neverTicks: HubTimer = () => () => {};
