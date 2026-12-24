// The moving maths every toy shares, kept free of the page and of three.js so it can be tested on its own.
// Nothing here makes a new object once a toy is built: it all runs every frame.

/** The longest slice of time one step may cover, and the most time one frame may catch up on. */
const SLICE_S = 1 / 240;
const LONGEST_FRAME_S = 0.25;

/** A spring by feel: `response` is the seconds one swing takes, `damping` 1 settles without a bounce and 0 never settles. */
export const springOf = (response, damping, value = 0) => ({ value, speed: 0, target: value, response, damping });

/** One slice of a spring's motion. `calm` (reduced motion) takes the bounce out. */
export function stepSpring(spring, slice, calm = false) {
  const swing = (2 * Math.PI) / spring.response;
  const damping = calm ? Math.max(1, spring.damping) : spring.damping;
  spring.speed += (swing * swing * (spring.target - spring.value) - 2 * damping * swing * spring.speed) * slice;
  spring.value += spring.speed * slice;
}

export const atRest = (spring, close = 0.0005) => Math.abs(spring.target - spring.value) < close && Math.abs(spring.speed) < close * 20;

export function snapToRest(spring) {
  spring.value = spring.target;
  spring.speed = 0;
}

/** How many equal slices to cut a frame into, so a slow one can't blow a spring up. */
export const slicesIn = (seconds) => Math.max(1, Math.ceil(Math.min(Math.max(seconds, 0), LONGEST_FRAME_S) / SLICE_S));
export const sliceOf = (seconds, slices) => Math.min(Math.max(seconds, 0), LONGEST_FRAME_S) / slices;

export const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/** Gives less the further it's pulled and never reaches `limit`. The first bit follows almost one to one. */
export const rubber = (pulled, limit) => Math.sign(pulled) * limit * (1 - 1 / (Math.abs(pulled) / limit + 1));

/** The same angle, brought within half a turn of `near`, so a dial dragged past the top doesn't jump a whole turn. */
export const unwrap = (angle, near) => angle - Math.round((angle - near) / (2 * Math.PI)) * 2 * Math.PI;

/** Which notch an angle sits in, and the angle that notch rests at. */
export const notchOf = (angle, notch) => Math.round(angle / notch);
/** Where a notched dial really shows for a finger at `angle`: it hangs back in each notch, then slips to the next. */
export const inNotch = (angle, notch) => angle - Math.sin((2 * Math.PI * angle) / notch) * (notch / (2 * Math.PI)) * 0.85;

/** A sideways flick: quick, mostly level, and begun near the edge of the thing (`fromMiddle` is 0 there, 1 at its edge). */
export const isFlick = (heldMs, speedX, speedY, fromMiddle) => heldMs < 320 && Math.abs(speedX) > 0.45 && Math.abs(speedX) > 1.5 * Math.abs(speedY) && fromMiddle > 0.5;

/**
 * A two-bone arm in a flat plane: the lean from straight up of each bone so the end lands on (out, up).
 * Too far and it points there stretched, too near and it folds; `side` 1 or -1 picks which way the elbow goes.
 */
export function reachTwo(out, up, first, second, side, answer) {
  const far = clamp(Math.hypot(out, up), Math.abs(first - second) + 0.001, first + second - 0.001);
  const aim = Math.atan2(out, up);
  const shoulder = Math.acos(clamp((first * first + far * far - second * second) / (2 * first * far), -1, 1));
  const elbow = Math.acos(clamp((first * first + second * second - far * far) / (2 * first * second), -1, 1));
  answer.first = aim - side * shoulder;
  answer.second = answer.first + side * (Math.PI - elbow);
  return answer;
}

/**
 * Where to set a part that moves one way only (a door, a stick, a shutter) so the spot you hold sits under the finger.
 * `shown(value, out)` puts that spot's place on the screen in `out`. A part seen edge-on barely moves on screen, so it
 * is only ever nudged a little at a time instead of flying off.
 */
const here = { x: 0, y: 0 };
const next = { x: 0, y: 0 };
export function followFinger(shown, value, x, y, low, high, nudge) {
  let at = value;
  for (let turn = 0; turn < 4; turn += 1) {
    shown(at, here);
    shown(at + nudge, next);
    const alongX = (next.x - here.x) / nudge;
    const alongY = (next.y - here.y) / nudge;
    const step = ((x - here.x) * alongX + (y - here.y) * alongY) / (alongX * alongX + alongY * alongY + 400);
    at = clamp(at + clamp(step, -40 * nudge, 40 * nudge), low, high);
  }
  return at;
}

/** The time as a clock shows it, from the phone's own hour and minute. */
export function clockWords(hours, minutes, halfDay) {
  const hour = halfDay ? hours % 12 || 12 : hours;
  return `${halfDay ? hour : String(hour).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/** A deep, uneven stutter for a lamp someone just knocked: 1 is its own light, 0 is out. */
export function flickerAt(seconds, lasts) {
  if (seconds >= lasts) return 1;
  const stutter = Math.sin(seconds * 61) * Math.sin(seconds * 37 + 1.3) + 0.35 * Math.sin(seconds * 97);
  const calmer = seconds / lasts;
  return clamp(stutter > 0.05 - 0.6 * calmer ? 1 - 0.25 * (1 - calmer) : 0.08 + 0.5 * calmer, 0, 1);
}
