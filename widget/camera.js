// The free camera in the close look: scroll or pinch zooms toward the pointer,
// a drag walks around, and a house's chat glides the camera to that house first.
// The camera only ever moves the lens inside its window (float.js), so the
// village keeps its pixels; it eases toward where it was asked to be, never jumps.
// A camera is { zoom, x, y }: how many times closer than the whole picture, and
// the spot of the picture in the middle of the window, as shares (0 to 1).
// Plain JavaScript, loaded by float.js next to it.

export const MAX_ZOOM = 5;
/** How close a house's chat brings the camera: the house, its sign and the crew at its door. */
export const HOUSE_ZOOM = 3;
export const GLIDE_MS = 900;
export const WHOLE_PICTURE = { zoom: 1, x: 0.5, y: 0.5 };
// How quickly the camera catches up with a scroll or a drag: a short ease, so input feels direct but never snaps.
const FOLLOW_MS = 70;
const WHEEL_STEP = 0.0022;
const PINCH_WHEEL_STEP = 0.01;
const LINE_PX = 16;
/** How far a press travels before it pans, so a plain click on a house still opens it. */
export const PAN_START_PX = 4;

function clamped(value, low, high) {
  return Math.min(Math.max(value, low), high);
}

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

/** How much one wheel event zooms: a trackpad pinch arrives as a wheel with ctrl held. */
export function wheelFactor({ deltaY, deltaMode, ctrlKey }) {
  const px = deltaMode === 1 ? deltaY * LINE_PX : deltaMode === 2 ? deltaY * 400 : deltaY;
  return Math.exp(-px * (ctrlKey ? PINCH_WHEEL_STEP : WHEEL_STEP));
}

/** The lens's transform for a camera, with its origin at the top left. */
export function cameraTransform({ zoom, x, y }) {
  const tx = (0.5 - zoom * x) * 100;
  const ty = (0.5 - zoom * y) * 100;
  return `translate(${tx.toFixed(3)}%, ${ty.toFixed(3)}%) scale(${zoom.toFixed(4)})`;
}

/** Part way from one camera to another, `t` from 0 to 1; the zoom moves evenly in how it feels, not in numbers. */
export function cameraBetween(from, to, t) {
  return {
    zoom: Math.exp(Math.log(from.zoom) + (Math.log(to.zoom) - Math.log(from.zoom)) * t),
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
  };
}

function easeInOut(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

function sameCamera(a, b) {
  return Math.abs(a.zoom - b.zoom) < 0.001 && Math.abs(a.x - b.x) < 0.0002 && Math.abs(a.y - b.y) < 0.0002;
}

/**
 * Wires the camera to `lens` inside `window`. `isFree()` says whether the
 * owner may move it (the close look); `onSettled()` is told each time a glide
 * ends, or the owner takes over from it. Returns glideTo(camera), reset(), and stop().
 */
export function startCamera({ lens, window: frame, isFree, onSettled = () => {} }) {
  const view = lens.ownerDocument.defaultView;
  const still = () => view.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
  let shown = WHOLE_PICTURE;
  let wanted = WHOLE_PICTURE;
  let glide = null;
  let frameAsked = null;
  let lastFrameMs = null;
  let press = null;
  let panned = false;

  // The owner's own move ends a glide where it is; what waited on the glide goes ahead.
  function interrupt() {
    if (glide === null) return;
    glide = null;
    onSettled();
  }

  const show = () => {
    lens.style.transform = cameraTransform(shown);
    lens.dataset.camera = shown.zoom > 1.001 ? "in" : "out";
    lens.dataset.zoom = shown.zoom.toFixed(2);
  };

  function step(nowMs) {
    frameAsked = null;
    const dt = lastFrameMs === null ? 16 : Math.min(nowMs - lastFrameMs, 64);
    lastFrameMs = nowMs;
    if (glide !== null) {
      const t = Math.min((nowMs - glide.startMs) / GLIDE_MS, 1);
      shown = cameraBetween(glide.from, wanted, easeInOut(t));
      if (t >= 1) {
        glide = null;
        shown = wanted;
        onSettled();
      }
    } else {
      shown = cameraBetween(shown, wanted, 1 - Math.exp(-dt / FOLLOW_MS));
      if (sameCamera(shown, wanted)) shown = wanted;
    }
    show();
    if (shown !== wanted || glide !== null) frameAsked = view.requestAnimationFrame(step);
    else lastFrameMs = null;
  }

  function moveTo(camera) {
    wanted = clampedCamera(camera);
    if (still()) {
      glide = null;
      shown = wanted;
      show();
      return;
    }
    if (frameAsked === null) frameAsked = view.requestAnimationFrame(step);
  }

  /** Where the pointer is over the window, as shares. */
  function pointerShare(event) {
    const box = frame.getBoundingClientRect();
    return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height, box };
  }

  const onWheel = (event) => {
    if (!isFree()) return;
    event.preventDefault();
    interrupt();
    moveTo(zoomedToward(wanted, wheelFactor(event), pointerShare(event)));
  };
  // Safari's web view (Übersicht) reports a trackpad pinch as gesture events, not as a ctrl wheel.
  let pinchFrom = null;
  const onGestureStart = (event) => {
    if (!isFree()) return;
    event.preventDefault();
    interrupt();
    pinchFrom = { camera: wanted, pointer: pointerShare(event) };
  };
  const onGestureChange = (event) => {
    if (pinchFrom === null) return;
    event.preventDefault();
    moveTo(zoomedToward(pinchFrom.camera, event.scale, pinchFrom.pointer));
  };
  const onGestureEnd = () => {
    pinchFrom = null;
  };

  const onPointerDown = (event) => {
    if (!isFree() || event.button !== 0 || event.target.closest("input, textarea, select, .ask-layer") !== null) return;
    press = { id: event.pointerId, lastX: event.clientX, lastY: event.clientY, startX: event.clientX, startY: event.clientY, panning: false };
    panned = false;
  };
  const onPointerMove = (event) => {
    if (press === null || event.pointerId !== press.id) return;
    if (!press.panning) {
      if (Math.hypot(event.clientX - press.startX, event.clientY - press.startY) < PAN_START_PX) return;
      press.panning = true;
      interrupt();
      frame.dataset.panning = "yes";
      frame.setPointerCapture?.(event.pointerId);
    }
    const box = frame.getBoundingClientRect();
    const moved = { x: (event.clientX - press.lastX) / box.width, y: (event.clientY - press.lastY) / box.height };
    press.lastX = event.clientX;
    press.lastY = event.clientY;
    moveTo(pannedBy(wanted, moved));
  };
  const onPointerEnd = (event) => {
    if (press === null || event.pointerId !== press.id) return;
    panned = press.panning;
    press = null;
    frame.dataset.panning = "no";
  };
  // A drag that walked the camera somewhere is not a click on the house it ended over.
  const onClick = (event) => {
    if (!panned) return;
    panned = false;
    event.preventDefault();
    event.stopPropagation();
  };

  frame.addEventListener("wheel", onWheel, { passive: false });
  frame.addEventListener("gesturestart", onGestureStart);
  frame.addEventListener("gesturechange", onGestureChange);
  frame.addEventListener("gestureend", onGestureEnd);
  frame.addEventListener("pointerdown", onPointerDown);
  frame.addEventListener("pointermove", onPointerMove);
  frame.addEventListener("pointerup", onPointerEnd);
  frame.addEventListener("pointercancel", onPointerEnd);
  frame.addEventListener("click", onClick, true);
  show();

  function glideTo(camera) {
    wanted = clampedCamera(camera);
    if (still()) {
      glide = null;
      shown = wanted;
      show();
      onSettled();
      return;
    }
    glide = { from: shown, startMs: view.performance.now() };
    lastFrameMs = null;
    if (frameAsked === null) frameAsked = view.requestAnimationFrame(step);
  }

  return {
    get camera() {
      return wanted;
    },
    glideTo,
    reset() {
      glideTo(WHOLE_PICTURE);
    },
    stop() {
      if (frameAsked !== null) view.cancelAnimationFrame(frameAsked);
      frame.removeEventListener("wheel", onWheel);
      frame.removeEventListener("gesturestart", onGestureStart);
      frame.removeEventListener("gesturechange", onGestureChange);
      frame.removeEventListener("gestureend", onGestureEnd);
      frame.removeEventListener("pointerdown", onPointerDown);
      frame.removeEventListener("pointermove", onPointerMove);
      frame.removeEventListener("pointerup", onPointerEnd);
      frame.removeEventListener("pointercancel", onPointerEnd);
      frame.removeEventListener("click", onClick, true);
    },
  };
}
