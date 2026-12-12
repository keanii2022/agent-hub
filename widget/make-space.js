// "Make space": a blank screen's worth of room after the newest turn, so the owner can think on a clear
// chat and still scroll back up to what came before. Kept per house as turn counts, so it survives a reload.

const keyOf = (house) => `agent-hub-space:${house}`;

/** The turn counts a house has space after, dropping any the thread no longer reaches. */
export function spacesOf(storage, house, turnCount) {
  let stored = [];
  try {
    stored = JSON.parse(storage?.getItem(keyOf(house)) ?? "[]");
  } catch {
    stored = [];
  }
  return Array.isArray(stored) ? stored.filter((at) => Number.isInteger(at) && at > 0 && at <= turnCount) : [];
}

/** Adds space after the newest turn; pressing again before anything new is said changes nothing. */
export function makeSpace(storage, house, turnCount) {
  const spaces = spacesOf(storage, house, turnCount);
  if (turnCount === 0 || spaces.includes(turnCount)) return spaces;
  const next = [...spaces, turnCount];
  try {
    storage?.setItem(keyOf(house), JSON.stringify(next));
  } catch {
    // Storage can be off (private mode): the space still shows until the next reload.
  }
  return next;
}

/** The log's items with a spacer after each turn that has space; `turnsUpTo` says how many turns an item closes. */
export function withSpaceAfter(items, spaces, spacer, turnsUpTo = (_, at) => at + 1) {
  return items.flatMap((item, at) => {
    const upTo = turnsUpTo(item, at);
    return upTo !== null && spaces.includes(upTo) ? [item, spacer()] : [item];
  });
}
