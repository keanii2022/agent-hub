// The knock's pure parts (step 61f, part K): when a waiting crew member knocks,
// what they do between knocks as they grow impatient, who stands at the front
// of the queue, and what a swipe on the request card means. No page, so vitest
// can load it; phone/knock.js draws it.

/** A knock on the glass about this often, for as long as the request waits. */
export const KNOCK_EVERY_MS = 8000;
/** How long the walk up to the glass takes before the first knock. */
export const ARRIVE_MS = 900;
/** A swipe answers only past this part of the card's width. */
export const SWIPE_PART = 0.4;

/** Impatience in beats: calm drags, then glancing at the watch, then chain-smoking, then knocking harder. */
export const MOODS = [
  { mood: "calm", fromMs: 0 },
  { mood: "glancing", fromMs: 24000 },
  { mood: "chain", fromMs: 48000 },
  { mood: "hard", fromMs: 80000 },
];

/** How impatient a crew member is after waiting `waitedMs` at the glass. */
export function moodAt(waitedMs) {
  let found = MOODS[0].mood;
  for (const { mood, fromMs } of MOODS) if (waitedMs >= fromMs) found = mood;
  return found;
}

const RAP_MS = 110;
const RAPS = { calm: [0, 260], glancing: [0, 260], chain: [0, 240], hard: [0, 170, 340] };
const KNOCKING_MS = 900;

// What happens between knocks, by mood: [pose, from, to] within one KNOCK_EVERY_MS cycle; "look" fills the gaps.
const BETWEEN = {
  calm: [["drag", 1800, 3200], ["tap", 4300, 6300]],
  glancing: [["drag", 1700, 2700], ["watch", 3000, 4500], ["tap", 4800, 6900]],
  chain: [["drag", 1600, 2400], ["flick", 2800, 3400], ["light", 3400, 4700], ["tap", 5000, 7300]],
  hard: [["drag", 1500, 2200], ["flick", 2500, 3100], ["light", 3100, 4300], ["tap", 4600, 7500]],
};
const TAP_EVERY_MS = { calm: 320, glancing: 260, chain: 210, hard: 150 };

/**
 * What the crew member does `waitedMs` after reaching the glass:
 * `pose` is "fist" (wound up), "rap" (knuckles on the glass), "look" (at you),
 * "tap" (foot up or down, see `footUp`), "drag" (cig at the mouth), "watch"
 * (glancing at the wrist), "flick" (the butt flying off, `flight` 0 to 1) or
 * "light" (a new one lit, `flame` on or off). `hasCig` is false between the
 * flick and the light. `shake` is how far the screen jolts, in pixels.
 */
export function beatAt(waitedMs) {
  const mood = moodAt(waitedMs);
  const phase = ((waitedMs % KNOCK_EVERY_MS) + KNOCK_EVERY_MS) % KNOCK_EVERY_MS;
  const beat = { mood, pose: "look", shake: 0, footUp: false, flight: null, flame: false, hasCig: true };
  if (phase < KNOCKING_MS) {
    const rapping = RAPS[mood].some((at) => phase >= at && phase < at + RAP_MS);
    return { ...beat, pose: rapping ? "rap" : "fist", shake: rapping ? (mood === "hard" ? 4 : 2) : 0 };
  }
  const now = BETWEEN[mood].find(([, from, to]) => phase >= from && phase < to);
  if (now === undefined) return beat;
  const [pose, from, to] = now;
  if (pose === "tap") return { ...beat, pose, footUp: Math.floor((phase - from) / TAP_EVERY_MS[mood]) % 2 === 0 };
  if (pose === "flick") return { ...beat, pose, flight: (phase - from) / (to - from), hasCig: false };
  if (pose === "light") return { ...beat, pose, flame: Math.floor((phase - from) / 90) % 2 === 0 && phase - from < (to - from) * 0.6 };
  return { ...beat, pose };
}

/** How many knocks start after `fromMs` and up to `toMs` of waiting: each one plays the knock sound. */
export function knocksBetween(fromMs, toMs) {
  if (toMs <= fromMs) return 0;
  const startsBy = (ms) => (ms < 0 ? 0 : Math.floor(ms / KNOCK_EVERY_MS) + 1);
  return startsBy(toMs) - startsBy(fromMs);
}

/**
 * The queue at the glass: whoever has waited longest stands at the front, then
 * the rest by how long they've waited, ties by house name.
 * @param {{ project: string }[]} waiting
 * @param {Map<string, number>} since when each house began waiting, in ms
 */
export function queueOf(waiting, since) {
  const at = (house) => since.get(house.project) ?? Infinity;
  return [...waiting].sort((one, other) => at(one) - at(other) || (one.project < other.project ? -1 : one.project > other.project ? 1 : 0));
}

/**
 * What a swipe on the request card does once let go: "allow" past SWIPE_PART of
 * the width to the right, "deny" to the left, "spring" back when short. A risky
 * request "ignore"s swipes (only the held press allows it), and a truncated one
 * nobody opened answers "locked" instead of allowing or denying.
 */
export function swipeChoiceOf({ dx, width, risk, locked }) {
  if (risk === "risky") return "ignore";
  if (!(width > 0) || Math.abs(dx) < width * SWIPE_PART) return "spring";
  if (locked) return "locked";
  return dx > 0 ? "allow" : "deny";
}
