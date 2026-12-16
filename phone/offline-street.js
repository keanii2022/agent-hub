// The street as it last was, for opening the app while the Mac is asleep.
// It keeps only what draws the houses (name, build, plan stage), never lights,
// replies or asks, so it can't pass for live. The shell keeps it only while the
// Face ID lock is known to be off, and forgets it once the lock is on.

const KEY = "street-snapshot";

export function keepStreet(houses, now = Date.now()) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ at: now, houses: houses.map(({ project, build, steps }) => ({ project, build, steps: steps ?? null })) }));
  } catch {
    // A full or blocked storage just means no offline street.
  }
}

/** { at: Date, houses } with every house at rest, or null when none is kept. */
export function lastStreet() {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (kept === null || !Array.isArray(kept.houses) || typeof kept.at !== "number") return null;
    return { at: new Date(kept.at), houses: kept.houses.map((house) => ({ ...house, light: "idle", answering: null, lastAgent: null, working: null })) };
  } catch {
    return null;
  }
}

export function forgetStreet() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing kept to forget.
  }
}
