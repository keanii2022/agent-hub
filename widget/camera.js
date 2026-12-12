// The free camera in the close look, played the way a Mac sends input: two fingers on the
// trackpad walk the picture around, a pinch or a mouse wheel zooms toward the pointer, a drag
// walks it and coasts on when let go, a double-click steps in. A house's chat glides the camera
// to that house first.
// The camera only ever moves the lens inside its window (float.js), so the village keeps
// its pixels; it eases toward where it was asked to be, never jumps.
// A camera is { zoom, x, y }: how many times closer than the whole picture, and
// the spot of the picture in the middle of the window, as shares (0 to 1).
// Plain JavaScript, loaded by float.js next to it.

export const MAX_ZOOM = 5;
/** How close a house's chat brings the camera: the house, its sign and the crew at its door. */
export const HOUSE_ZOOM = 3;
export const WHOLE_PICTURE = { zoom: 1, x: 0.5, y: 0.5 };
/** How far a press travels before it pans, so a plain click on a house still opens it. */
export const PAN_START_PX = 4;
/** How much a double-click, or + and - on the keyboard, zooms in or out. */
export const ZOOM_STEP = 2;
/** Safari and Chrome on a Mac send one mouse wheel notch as a whole number of these pixels. */
export const WHEEL_NOTCH_PX = 4.000244140625;
export const SHORTEST_GLIDE_MS = 350;
export const LONGEST_GLIDE_MS = 900;

const MIDDLE = { x: 0.5, y: 0.5 };
// How quickly the camera catches up with a pinch, a two-finger scroll or a drag: a short ease, so it feels direct but never snaps.
const FOLLOW_MS = 70;
const GLIDE_MS_PER_LENGTH = 300;
// How high a glide between far spots rises (van Wijk and Nuij's rho). d3 and MapLibre use about 1.4, which pulls far out.
const GLIDE_RISE = 1;
const WHEEL_EASE_MS = 200;
const STEP_EASE_MS = 250;
const SPRING_EASE_MS = 250;
// MapLibre's mouse wheel numbers: the zoom per pixel, and how long a pause makes the next wheel event a new roll.
const WHEEL_ZOOM_PER_PX = 1 / 450;
const WHEEL_QUIET_MS = 400;
const LINE_PX = 40;
const PAGE_PX = 400;
// d3-zoom's pinch rate, with tldraw's cap on one event so a single big delta can't lurch.
const PINCH_ZOOM_PER_PX = 0.02;
const PINCH_MOST_PX = 10;
const COAST_SAMPLE_MS = 60;
const COAST_SLOWING = 2500;
const COAST_TOP_SPEED = 1400;
const COAST_LEAST_SPEED = 60;
const FRAME_MS = 1000 / 60;
// How far past an edge a two-finger scroll can pull the picture, as a share of the window, and how long the fingers rest before it springs back.
const STRETCH_LIMIT = 0.08;
const STRETCH_REST_MS = 120;
const KEY_PAN_SHARE = 0.15;
// A move whose frames never come (the widget hidden, frames throttled) is finished this long after it was due.
const LATE_FRAMES_MS = 250;
const TAKES_FOCUS = "button, a, input, textarea, select, [contenteditable], [tabindex]:not([tabindex='-1'])";
const OWNS_ITS_CLICKS = "button, a, input, textarea, select, [role='button'], .ask-layer";

function clamped(value, low, high) {
  return Math.min(Math.max(value, low), high);
}

/** A CSS cubic-bezier timing curve, as a function from time (0 to 1) to progress. */
export function cubicBezier(x1, y1, x2, y2) {
  const along = (a, b, s) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
  return (t) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    let low = 0;
    let high = 1;
    for (let round = 0; round < 24; round += 1) {
      const s = (low + high) / 2;
      if (along(x1, x2, s) < t) low = s;
      else high = s;
    }
    return along(y1, y2, (low + high) / 2);
  };
}

/** CSS ease-in-out: the curve place.js eases the island with, so a glide and the island move as one. */
export const glideEase = cubicBezier(0.42, 0, 0.58, 1);
const stepEase = cubicBezier(0.25, 0.1, 0.25, 1);
const coastEase = (t) => 1 - (1 - t) ** 2;
const springEase = (t) => 1 - (1 - t) ** 3;

/** The camera held inside the picture: never closer than MAX_ZOOM, never past an edge. */
export function clampedCamera({ zoom, x, y }) {
  const z = clamped(zoom, 1, MAX_ZOOM);
  const half = 0.5 / z;
  return { zoom: z, x: clamped(x, half, 1 - half), y: clamped(y, half, 1 - half) };
}

/** The camera after zooming by `factor`, keeping the picture spot under `pointer` (window shares) still. */
export function zoomedToward(camera, factor, pointer) {
  const zoom = clamped(camera.zoom * factor, 1, MAX_ZOOM);
  const underX = camera.x + (pointer.x - 0.5) / camera.zoom;
  const underY = camera.y + (pointer.y - 0.5) / camera.zoom;
  return clampedCamera({ zoom, x: underX - (pointer.x - 0.5) / zoom, y: underY - (pointer.y - 0.5) / zoom });
}

/** The camera after the picture is dragged by `moved` (window shares): the picture follows the pointer. */
export function pannedBy(camera, moved) {
  return clampedCamera({ zoom: camera.zoom, x: camera.x - moved.x / camera.zoom, y: camera.y - moved.y / camera.zoom });
}

/**
 * Whether a wheel event came from a mouse wheel or a trackpad (MapLibre's rule). A roll or a
 * swipe keeps the kind it started with until the wheel has been quiet for WHEEL_QUIET_MS.
 * `quietMs` is the time since the last wheel event, `last` the kind that one was.
 */
export function wheelKind({ deltaX, deltaY, deltaMode }, { quietMs, last }) {
  if (deltaMode !== 0) return "wheel";
  const size = Math.abs(deltaY);
  if (size > 0 && size % WHEEL_NOTCH_PX === 0) return "wheel";
  if (size > 0 && size < 4) return "trackpad";
  if (quietMs < WHEEL_QUIET_MS && last !== null) return last;
  return Number.isInteger(deltaY) && deltaX === 0 && size >= 50 ? "wheel" : "trackpad";
}

/** How much one mouse wheel event zooms. */
export function wheelFactor({ deltaY, deltaMode }) {
  const px = deltaMode === 1 ? deltaY * LINE_PX : deltaMode === 2 ? deltaY * PAGE_PX : deltaY;
  return Math.exp(-px * WHEEL_ZOOM_PER_PX);
}

/** How much one pinch event zooms: a trackpad pinch arrives as a wheel with ctrl held. */
export function pinchFactor({ deltaY }) {
  return 2 ** (-clamped(deltaY, -PINCH_MOST_PX, PINCH_MOST_PX) * PINCH_ZOOM_PER_PX);
}

/** How far past an edge the picture shows, for how far past it a scroll asked: less and less the further it goes. */
function stretched(over) {
  return (STRETCH_LIMIT * over) / (STRETCH_LIMIT + Math.abs(over));
}

function unstretched(shownOver) {
  const size = Math.min(Math.abs(shownOver), STRETCH_LIMIT * 0.999);
  return (Math.sign(shownOver) * STRETCH_LIMIT * size) / (STRETCH_LIMIT - size);
}

/**
 * The camera after a two-finger scroll of `moved` (window shares, the way the fingers went):
 * the picture walks 1:1, but past an edge it gives less and less, like a rubber band, never
 * more than STRETCH_LIMIT of the window. Coming back from past an edge is 1:1 again at once.
 */
export function scrolledCamera(camera, moved) {
  const zoom = clamped(camera.zoom, 1, MAX_ZOOM);
  const half = 0.5 / zoom;
  const along = (now, by) => {
    const kept = clamped(now, half, 1 - half);
    const over = (now - kept) * zoom;
    const asked = now - by / zoom;
    const askedKept = clamped(asked, half, 1 - half);
    const askedOver = (asked - askedKept) * zoom;
    const furtherOut = askedOver * over >= 0 && Math.abs(askedOver) > Math.abs(over);
    if (!furtherOut) return askedKept + askedOver / zoom;
    return askedKept + stretched(unstretched(over) + askedOver - over) / zoom;
  };
  return { zoom, x: along(camera.x, moved.x), y: along(camera.y, moved.y) };
}

/** A move's translate, in percent of the lens, set on whole device pixels: `devicePixels` across that side. */
function onWholePixels(percent, devicePixels) {
  return (Math.round((percent / 100) * devicePixels) / devicePixels) * 100;
}

/**
 * The lens's transform for a camera, with its origin at the top left. Given the lens's size in
 * pixels and how many device pixels each one covers, the move lands on whole device pixels.
 */
export function cameraTransform({ zoom, x, y }, pixels = null) {
  let tx = (0.5 - zoom * x) * 100;
  let ty = (0.5 - zoom * y) * 100;
  if (pixels !== null) {
    tx = onWholePixels(tx, pixels.width * pixels.ratio);
    ty = onWholePixels(ty, pixels.height * pixels.ratio);
  }
  return `translate(${tx.toFixed(4)}%, ${ty.toFixed(4)}%) scale(${zoom.toFixed(4)})`;
}

/**
 * Part way from one camera to another, `t` from 0 to 1; the zoom moves evenly in how it feels,
 * not in numbers, and the picture spot under `anchor` (window shares) moves straight across.
 */
export function cameraBetween(from, to, t, anchor = MIDDLE) {
  const zoom = Math.exp(Math.log(from.zoom) + (Math.log(to.zoom) - Math.log(from.zoom)) * t);
  const spot = (camera, axis) => camera[axis] + (anchor[axis] - 0.5) / camera.zoom;
  const between = (axis) => spot(from, axis) + (spot(to, axis) - spot(from, axis)) * t - (anchor[axis] - 0.5) / zoom;
  return { zoom, x: between("x"), y: between("y") };
}

function sameCamera(a, b) {
  return Math.abs(a.zoom - b.zoom) < 0.001 && Math.abs(a.x - b.x) < 0.0002 && Math.abs(a.y - b.y) < 0.0002;
}

/**
 * van Wijk and Nuij's smooth zoom and pan: the way between two cameras that feels shortest,
 * rising out over a long way across. `width` is how much of the picture the window holds
 * (1 / zoom); `length` is how long the way feels; `widest` is the most it ever holds.
 */
function flightBetween(from, to) {
  const rho = GLIDE_RISE;
  const [w0, w1] = [1 / from.zoom, 1 / to.zoom];
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const across = Math.hypot(dx, dy);
  if (across < 1e-6) {
    const signed = Math.log(w1 / w0) / rho;
    return {
      length: Math.abs(signed),
      widest: Math.max(w0, w1),
      at: (p) => ({ zoom: 1 / (w0 * Math.exp(rho * p * signed)), x: from.x + p * dx, y: from.y + p * dy }),
    };
  }
  const rise = (sign, w) => (w1 * w1 - w0 * w0 + sign * rho ** 4 * across * across) / (2 * w * rho * rho * across);
  const r0 = Math.asinh(-rise(1, w0));
  const r1 = Math.asinh(-rise(-1, w1));
  const length = (r1 - r0) / rho;
  return {
    length,
    widest: r0 < 0 && r0 + rho * length > 0 ? w0 * Math.cosh(r0) : Math.max(w0, w1),
    at: (p) => {
      const turned = rho * p * length + r0;
      const u = (w0 / (rho * rho * across)) * (Math.cosh(r0) * Math.tanh(turned) - Math.sinh(r0));
      return { zoom: Math.cosh(turned) / (w0 * Math.cosh(r0)), x: from.x + u * dx, y: from.y + u * dy };
    },
  };
}

/**
 * How a glide goes from one camera to another: `at(progress)` and how many ms it takes. Already
 * there takes none; a longer way takes longer. A far way across while zoomed in dips out a little
 * and back in, unless that would pull out past the whole picture.
 */
export function glideBetween(from, to) {
  if (sameCamera(from, to)) return { at: () => to, ms: 0 };
  const flight = flightBetween(from, to);
  const ms = Math.round(clamped(SHORTEST_GLIDE_MS + flight.length * GLIDE_MS_PER_LENGTH, SHORTEST_GLIDE_MS, LONGEST_GLIDE_MS));
  return { at: flight.widest <= 1 ? flight.at : (p) => cameraBetween(from, to, p), ms };
}

/**
 * How fast the pointer was going as it let go, in pixels a second, from `trail` ({ x, y, ms }).
 * Capped at COAST_TOP_SPEED; still if it rested before letting go.
 */
export function releaseVelocity(trail, releaseMs) {
  const recent = trail.filter((point) => releaseMs - point.ms <= COAST_SAMPLE_MS);
  if (recent.length < 2) return { x: 0, y: 0 };
  const [first, last] = [recent[0], recent[recent.length - 1]];
  // Browsers send at most one pointermove a frame, so a burst closer together than that is spread over the frames it stands for.
  const spanMs = Math.max(last.ms - first.ms, (recent.length - 1) * FRAME_MS);
  const velocity = { x: ((last.x - first.x) / spanMs) * 1000, y: ((last.y - first.y) / spanMs) * 1000 };
  const speed = Math.hypot(velocity.x, velocity.y);
  if (speed <= COAST_TOP_SPEED) return velocity;
  return { x: (velocity.x / speed) * COAST_TOP_SPEED, y: (velocity.y / speed) * COAST_TOP_SPEED };
}

/**
 * Wires the camera to `lens` inside `window`. `isFree()` says whether the owner may move it
 * (the close look); `keys` is where its keyboard is heard; `onSettled()` is told each time a
 * glide ends, or the owner takes over from it. Returns glideTo(camera, { ms }) (which says how
 * many ms the glide takes), reset({ ms }), focusInPlace(element), and stop().
 */
export function startCamera({ lens, window: frame, keys = frame, isFree, onSettled = () => {} }) {
  const view = lens.ownerDocument.defaultView;
  const still = () => view.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
  let shown = WHOLE_PICTURE;
  let wanted = WHOLE_PICTURE;
  // A timed move under way: a glide, a wheel or key step, a drag's coast, or a pulled edge springing back.
  let move = null;
  let lateTimer = null;
  let frameAsked = null;
  let lastFrameMs = null;
  let press = null;
  let panned = false;
  let pinch = null;
  let restTimer = null;
  let lastWheel = { ms: -Infinity, kind: null };
  let focusingInPlace = false;

  function lensPixels() {
    const [width, frameWidth] = [lens.offsetWidth, frame.offsetWidth];
    if (width === 0 || frameWidth === 0) return null;
    const onScreen = frame.getBoundingClientRect().width / frameWidth;
    return { width, height: lens.offsetHeight, ratio: (view.devicePixelRatio || 1) * onScreen };
  }

  const show = () => {
    lens.style.transform = cameraTransform(shown, lensPixels());
    lens.dataset.camera = shown.zoom > 1.001 ? "in" : "out";
    lens.dataset.zoom = shown.zoom.toFixed(2);
  };

  const askFrame = () => {
    if (frameAsked === null) frameAsked = view.requestAnimationFrame(step);
  };

  function step(nowMs) {
    frameAsked = null;
    const dt = lastFrameMs === null ? 16 : Math.min(nowMs - lastFrameMs, 64);
    lastFrameMs = nowMs;
    if (move !== null) {
      const t = move.ms <= 0 ? 1 : clamped((nowMs - move.startMs) / move.ms, 0, 1);
      if (t >= 1) finishMove();
      else shown = move.at(t);
    } else {
      shown = cameraBetween(shown, wanted, 1 - Math.exp(-dt / FOLLOW_MS));
      if (sameCamera(shown, wanted)) shown = wanted;
    }
    show();
    if (move !== null || shown !== wanted) askFrame();
    else lastFrameMs = null;
  }

  function finishMove() {
    const ended = move;
    move = null;
    view.clearTimeout(lateTimer);
    shown = ended.to;
    if (ended.settles) onSettled();
  }

  // A move that replaces one something waits on (a house's glide) carries that wait to its own end.
  function startMove(kind, to, ms, at, settles = false) {
    view.clearTimeout(lateTimer);
    wanted = to;
    move = { kind, to, ms, at, settles: settles || move?.settles === true, startMs: view.performance.now() };
    if (still()) {
      finishMove();
      show();
      return;
    }
    const started = move;
    lateTimer = view.setTimeout(() => {
      if (move !== started) return;
      finishMove();
      show();
    }, ms + LATE_FRAMES_MS);
    lastFrameMs = null;
    askFrame();
  }

  // The owner's own move ends a timed one. A glide, coast or spring stops where the camera is,
  // not where it was going; a wheel or key step keeps its aim, so quick steps add up.
  function takeOver() {
    if (move === null) return;
    const ended = move;
    move = null;
    view.clearTimeout(lateTimer);
    if (ended.kind !== "step") wanted = shown;
    if (ended.settles) onSettled();
  }

  function letGoOfEdge() {
    view.clearTimeout(restTimer);
    wanted = clampedCamera(wanted);
  }

  function ownerMoves() {
    takeOver();
    letGoOfEdge();
  }

  function follow(camera) {
    wanted = camera;
    if (still()) {
      shown = wanted;
      show();
      return;
    }
    askFrame();
  }

  const moveTo = (camera) => follow(clampedCamera(camera));

  function stepTo(target, ms, anchor) {
    if (sameCamera(target, wanted)) return;
    const from = shown;
    startMove("step", target, ms, (t) => clampedCamera(cameraBetween(from, target, stepEase(t), anchor)));
  }

  function glide(camera, { ms, settles }) {
    view.clearTimeout(restTimer);
    const to = clampedCamera(camera);
    const way = glideBetween(shown, to);
    const glideMs = way.ms === 0 ? 0 : (ms ?? way.ms);
    startMove("glide", to, glideMs, (t) => clampedCamera(way.at(glideEase(t))), settles);
    return glideMs;
  }

  /** Where the pointer is over the window, as shares. */
  function pointerShare(event) {
    const box = frame.getBoundingClientRect();
    return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height };
  }

  function springBack() {
    const held = clampedCamera(wanted);
    if (sameCamera(held, wanted)) return;
    const from = shown;
    startMove("spring", held, SPRING_EASE_MS, (t) => cameraBetween(from, held, springEase(t)));
  }

  // Two fingers walk the picture 1:1 with the screen; the Mac's own momentum tail is the coast.
  function scrollBy(event) {
    takeOver();
    if (wanted.zoom <= 1.001) return;
    const box = frame.getBoundingClientRect();
    view.clearTimeout(restTimer);
    restTimer = view.setTimeout(springBack, STRETCH_REST_MS);
    follow(scrolledCamera(wanted, { x: -event.deltaX / box.width, y: -event.deltaY / box.height }));
  }

  const onWheel = (event) => {
    if (!isFree()) return;
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) {
      ownerMoves();
      // The gesture events got here first for this pinch: what they zoomed is undone, so it counts once.
      if (pinch !== null && !pinch.byWheel) {
        pinch.byWheel = true;
        wanted = pinch.from;
      }
      moveTo(zoomedToward(wanted, pinchFactor(event), pointerShare(event)));
      return;
    }
    const nowMs = view.performance.now();
    const kind = wheelKind(event, { quietMs: nowMs - lastWheel.ms, last: lastWheel.kind });
    lastWheel = { ms: nowMs, kind };
    if (kind === "trackpad") {
      scrollBy(event);
      return;
    }
    ownerMoves();
    const pointer = pointerShare(event);
    stepTo(zoomedToward(wanted, wheelFactor(event), pointer), WHEEL_EASE_MS, pointer);
  };

  // Safari may send a pinch both as ctrl wheels and as gesture events; the wheels zoom, and the
  // gesture only does when no ctrl wheel came with it (Übersicht's web view sends no wheels).
  const onGestureStart = (event) => {
    if (!isFree()) return;
    event.preventDefault();
    ownerMoves();
    pinch = { from: wanted, pointer: pointerShare(event), byWheel: false };
  };
  const onGestureChange = (event) => {
    if (!isFree()) return;
    event.preventDefault();
    if (pinch === null || pinch.byWheel) return;
    moveTo(zoomedToward(pinch.from, event.scale, pinch.pointer));
  };
  const onGestureEnd = (event) => {
    if (isFree()) event.preventDefault();
    pinch = null;
  };

  const onPointerDown = (event) => {
    if (!isFree()) return;
    // The canvas can't take focus, so a press on it would leave the keys with the page body.
    if (event.target.closest(TAKES_FOCUS) === null) frame.focus({ preventScroll: true });
    if (event.button !== 0 || event.target.closest("input, textarea, select, .ask-layer") !== null) return;
    if (move?.kind === "coast") takeOver();
    const at = { x: event.clientX, y: event.clientY, ms: event.timeStamp };
    press = { id: event.pointerId, start: at, last: at, trail: [at], panning: false };
    panned = false;
  };
  const onPointerMove = (event) => {
    if (press === null || event.pointerId !== press.id) return;
    const at = { x: event.clientX, y: event.clientY, ms: event.timeStamp };
    press.trail = [...press.trail.filter((point) => at.ms - point.ms <= COAST_SAMPLE_MS * 2), at];
    if (!press.panning) {
      if (Math.hypot(at.x - press.start.x, at.y - press.start.y) < PAN_START_PX) return;
      press.panning = true;
      ownerMoves();
      frame.dataset.panning = "yes";
      frame.setPointerCapture?.(event.pointerId);
    }
    const box = frame.getBoundingClientRect();
    const moved = { x: (at.x - press.last.x) / box.width, y: (at.y - press.last.y) / box.height };
    press.last = at;
    moveTo(pannedBy(wanted, moved));
  };
  const onPointerEnd = (event) => {
    if (press === null || event.pointerId !== press.id) return;
    const ended = press;
    press = null;
    frame.dataset.panning = "no";
    panned = ended.panning;
    if (!panned) return;
    // The click that follows this release comes before the timeout; a cancel brings none, and the flag must not outlive it.
    view.setTimeout(() => {
      panned = false;
    }, 0);
    if (event.type === "pointerup") coast(releaseVelocity(ended.trail, event.timeStamp));
  };
  // A drag that walked the camera somewhere is not a click on the house it ended over. A keyboard click (detail 0) always is.
  const onClick = (event) => {
    if (!panned || event.detail === 0) return;
    panned = false;
    event.preventDefault();
    event.stopPropagation();
  };

  function coast(velocity) {
    const speed = Math.hypot(velocity.x, velocity.y);
    if (speed < COAST_LEAST_SPEED) return;
    const box = frame.getBoundingClientRect();
    const distance = (speed * speed) / (2 * COAST_SLOWING);
    const to = pannedBy(wanted, { x: ((velocity.x / speed) * distance) / box.width, y: ((velocity.y / speed) * distance) / box.height });
    const from = shown;
    startMove("coast", to, (speed / COAST_SLOWING) * 1000, (t) => cameraBetween(from, to, coastEase(t)));
  }

  const onDoubleClick = (event) => {
    if (!isFree() || event.target.closest(OWNS_ITS_CLICKS) !== null) return;
    event.preventDefault();
    ownerMoves();
    const pointer = pointerShare(event);
    stepTo(zoomedToward(wanted, event.shiftKey ? 1 / ZOOM_STEP : ZOOM_STEP, pointer), STEP_EASE_MS, pointer);
  };

  const KEY_PANS = { ArrowLeft: { x: 1, y: 0 }, ArrowRight: { x: -1, y: 0 }, ArrowUp: { x: 0, y: 1 }, ArrowDown: { x: 0, y: -1 } };
  const onKey = (event) => {
    if (!isFree() || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target.closest?.("input, textarea, select, [contenteditable]")) return;
    const pan = KEY_PANS[event.key];
    if (event.key === "+" || event.key === "=" || event.key === "-" || event.key === "_") {
      ownerMoves();
      stepTo(zoomedToward(wanted, event.key === "+" || event.key === "=" ? ZOOM_STEP : 1 / ZOOM_STEP, MIDDLE), STEP_EASE_MS, MIDDLE);
    } else if (event.key === "0") {
      ownerMoves();
      glide(WHOLE_PICTURE, { settles: false });
    } else if (pan !== undefined && wanted.zoom > 1.001) {
      ownerMoves();
      stepTo(pannedBy(wanted, { x: pan.x * KEY_PAN_SHARE, y: pan.y * KEY_PAN_SHARE }), STEP_EASE_MS, MIDDLE);
    } else {
      return;
    }
    event.preventDefault();
  };

  // Focus landing on something out of sight (Tab) brings it into view with the camera, at the same zoom.
  const onFocusIn = (event) => {
    if (!isFree() || focusingInPlace || !lens.contains(event.target)) return;
    const spot = event.target.getBoundingClientRect();
    const picture = lens.getBoundingClientRect();
    const at = { x: (spot.left + spot.width / 2 - picture.left) / picture.width, y: (spot.top + spot.height / 2 - picture.top) / picture.height };
    const half = 0.5 / wanted.zoom;
    if (Math.abs(at.x - wanted.x) < half && Math.abs(at.y - wanted.y) < half) return;
    glide({ zoom: wanted.zoom, ...at }, { settles: false });
  };
  // The browser scrolls even a hidden-overflow window to show what gets focus; the camera does that job instead.
  const onScroll = () => {
    frame.scrollLeft = 0;
    frame.scrollTop = 0;
  };

  const listeners = [
    [frame, "wheel", onWheel, { passive: false }],
    [frame, "gesturestart", onGestureStart],
    [frame, "gesturechange", onGestureChange],
    [frame, "gestureend", onGestureEnd],
    [frame, "pointerdown", onPointerDown],
    [frame, "pointermove", onPointerMove],
    [frame, "pointerup", onPointerEnd],
    [frame, "pointercancel", onPointerEnd],
    [frame, "click", onClick, true],
    [frame, "dblclick", onDoubleClick],
    [frame, "focusin", onFocusIn],
    [frame, "scroll", onScroll],
    [keys, "keydown", onKey],
  ];
  for (const [target, type, listener, options] of listeners) target.addEventListener(type, listener, options);
  frame.tabIndex = -1;
  show();

  return {
    get camera() {
      return wanted;
    },
    /** Glides to `camera` over `ms`, or a time that suits the way; says how many ms it takes (0 when already there). */
    glideTo(camera, { ms } = {}) {
      return glide(camera, { ms, settles: true });
    },
    reset({ ms } = {}) {
      pinch = null;
      press = null;
      frame.dataset.panning = "no";
      return glide(WHOLE_PICTURE, { ms, settles: true });
    },
    /** Gives `element` focus without bringing it into view: focus handed back, not a Tab. */
    focusInPlace(element) {
      focusingInPlace = true;
      try {
        element.focus({ preventScroll: true });
      } finally {
        focusingInPlace = false;
      }
    },
    stop() {
      if (frameAsked !== null) view.cancelAnimationFrame(frameAsked);
      view.clearTimeout(lateTimer);
      view.clearTimeout(restTimer);
      for (const [target, type, listener, options] of listeners) target.removeEventListener(type, listener, options);
    },
  };
}
