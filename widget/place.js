// Where the floating village sits on the desktop, how big it is, and the close
// look at the plaza. Dragging the island moves it; dragging any of its edges or
// corners resizes it, held to the picture's shape; a click on the village grows
// it big and moves the camera in on the plaza, and the shrink button or Esc
// takes it back. Position and size
// are kept in the widget's localStorage, so they survive a refresh and an
// Übersicht restart. The drawing is never changed: the size is a scale on the
// whole island and the camera is a scale on the picture, both plain CSS.
// Plain JavaScript, loaded by float.js next to it.

export const DEFAULT_SCALE = 1;
// Step 35 saved one of three named sizes; a saved name still comes back as its scale.
const STEP_35_SIZES = { small: 0.75, medium: 1, large: 1.4 };
/** The narrowest the island can be dragged, in screen pixels. */
export const MIN_WIDTH = 160;
/** How thick the invisible grab bands along the edges are, in screen pixels; corners are twice that. */
export const EDGE_BAND_PX = 8;
export const EDGES = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];
export const PLACE_KEY = "agent-hub-widget-place";
/** Room kept between the island and the screen edge where it first appears. */
export const EDGE_GAP = 24;
/** How far the pointer travels before a press becomes a drag, so a plain click still counts as a click. */
export const DRAG_START_PX = 4;
/** How much of the screen the big view takes, at most, in each direction. */
export const BIG_SHARE = 0.86;
export const CAMERA_ZOOM = 1.5;
const EASE_MS = 600;
const LOOK_ID = "agent-hub-place-look";

const LOOK = `
.agent-hub-place {
  position: fixed;
  transform-origin: 0 0;
  touch-action: none;
  cursor: grab;
}
.agent-hub-place[data-dragging="yes"] { cursor: grabbing; }
.agent-hub-place[data-zoomed="yes"] { cursor: default; }
.agent-hub-place[data-zoomed="no"] .agent-hub-stage canvas { cursor: zoom-in; }
.agent-hub-stage { overflow: hidden; border-radius: 6px; }
.agent-hub-lens { position: relative; transform-origin: 0 0; }
.agent-hub-place[data-easing="yes"],
.agent-hub-place[data-easing="yes"] .agent-hub-lens {
  transition: left ${EASE_MS}ms ease-in-out, top ${EASE_MS}ms ease-in-out, transform ${EASE_MS}ms ease-in-out;
}
@media (prefers-reduced-motion: reduce) {
  .agent-hub-place[data-easing="yes"],
  .agent-hub-place[data-easing="yes"] .agent-hub-lens { transition: none; }
}
.agent-hub-handle {
  position: absolute;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1px solid rgba(255, 244, 214, 0.55);
  border-radius: 6px;
  background: rgba(20, 16, 28, 0.55);
  color: #fff4d6;
  font: 700 12px/1 system-ui, sans-serif;
  cursor: pointer;
  opacity: 0.55;
}
.agent-hub-handle:hover, .agent-hub-handle:focus-visible { opacity: 1; }
.agent-hub-handle[hidden] { display: none; }
.agent-hub-edge { position: absolute; z-index: 2; touch-action: none; }
.agent-hub-edge[hidden] { display: none; }
.agent-hub-edge[data-edge="n"], .agent-hub-edge[data-edge="s"] { left: calc(var(--band) * 2); right: calc(var(--band) * 2); height: var(--band); cursor: ns-resize; }
.agent-hub-edge[data-edge="e"], .agent-hub-edge[data-edge="w"] { top: calc(var(--band) * 2); bottom: calc(var(--band) * 2); width: var(--band); cursor: ew-resize; }
.agent-hub-edge[data-edge="ne"], .agent-hub-edge[data-edge="nw"],
.agent-hub-edge[data-edge="se"], .agent-hub-edge[data-edge="sw"] { width: calc(var(--band) * 2); height: calc(var(--band) * 2); }
.agent-hub-edge[data-edge="nw"], .agent-hub-edge[data-edge="se"] { cursor: nwse-resize; }
.agent-hub-edge[data-edge="ne"], .agent-hub-edge[data-edge="sw"] { cursor: nesw-resize; }
.agent-hub-edge[data-edge="n"], .agent-hub-edge[data-edge="ne"], .agent-hub-edge[data-edge="nw"] { top: 0; }
.agent-hub-edge[data-edge="s"], .agent-hub-edge[data-edge="se"], .agent-hub-edge[data-edge="sw"] { bottom: 0; }
.agent-hub-edge[data-edge="e"], .agent-hub-edge[data-edge="ne"], .agent-hub-edge[data-edge="se"] { right: 0; }
.agent-hub-edge[data-edge="w"], .agent-hub-edge[data-edge="nw"], .agent-hub-edge[data-edge="sw"] { left: 0; }
.agent-hub-shrink { left: 4px; top: 4px; }
`;

/** The saved place, or null when nothing usable was saved. */
export function placeFromSaved(text) {
  if (typeof text !== "string") return null;
  try {
    const saved = JSON.parse(text);
    if (typeof saved !== "object" || saved === null) return null;
    const scale = Number.isFinite(saved.scale) && saved.scale > 0 ? saved.scale : Object.hasOwn(STEP_35_SIZES, saved.size) ? STEP_35_SIZES[saved.size] : null;
    if (scale === null) return null;
    const hasSpot = Number.isFinite(saved.x) && Number.isFinite(saved.y);
    return { scale, spot: hasSpot ? { x: saved.x, y: saved.y } : null };
  } catch {
    return null;
  }
}

// Storage can refuse (private mode, full disk); the widget still works, it just forgets.
export function loadPlace(storage) {
  try {
    return placeFromSaved(storage.getItem(PLACE_KEY)) ?? { scale: DEFAULT_SCALE, spot: null };
  } catch {
    return { scale: DEFAULT_SCALE, spot: null };
  }
}

export function savePlace(storage, { scale, spot }) {
  try {
    storage.setItem(PLACE_KEY, JSON.stringify({ scale, ...(spot !== null && { x: spot.x, y: spot.y }) }));
  } catch {
    // See loadPlace.
  }
}

function clampedTo(value, low, high) {
  return Math.min(Math.max(value, low), Math.max(low, high));
}

/** Keeps a box of `box` size, top-left at `spot`, wholly on a screen of `screen` size. Too big to fit: pinned to the top-left. */
export function clampedSpot(spot, box, screen) {
  return {
    x: Math.round(clampedTo(spot.x, 0, screen.width - box.width)),
    y: Math.round(clampedTo(spot.y, 0, screen.height - box.height)),
  };
}

const scaled = (box, scale) => ({ width: box.width * scale, height: box.height * scale });

/** The scale that makes the island MIN_WIDTH wide. */
export function minScale(island) {
  return MIN_WIDTH / island.width;
}

/** A saved scale made to fit this screen: no narrower than MIN_WIDTH, no bigger than the whole screen. */
export function fittedScale(scale, island, screen) {
  return clampedTo(scale, minScale(island), Math.min(screen.width / island.width, screen.height / island.height));
}

/**
 * The island after its `edge` (a side "n", "s", "e", "w" or a corner like "se")
 * is dragged by `delta` from `from` ({ spot, scale }, as shown). The picture
 * keeps its shape, so one scale moves width and height together. The opposite
 * side stays put; dragging a plain side keeps the island centred along it. It
 * can't get narrower than MIN_WIDTH, nor bigger than the room the screen leaves
 * from the side that stays put.
 */
export function resizedPlace(from, edge, delta, island, screen) {
  const towardX = edge.includes("e") ? 1 : edge.includes("w") ? -1 : 0;
  const towardY = edge.includes("s") ? 1 : edge.includes("n") ? -1 : 0;
  const start = scaled(island, from.scale);
  const byWidth = (start.width + towardX * delta.x) / island.width;
  const byHeight = (start.height + towardY * delta.y) / island.height;
  // On a corner the pointer usually moves one way more than the other; that one leads.
  const wanted = towardX === 0 ? byHeight : towardY === 0 || Math.abs(byWidth - from.scale) >= Math.abs(byHeight - from.scale) ? byWidth : byHeight;
  const room = (toward, at, length, screenLength) => (toward > 0 ? screenLength - at : toward < 0 ? at + length : screenLength);
  const most = Math.min(room(towardX, from.spot.x, start.width, screen.width) / island.width, room(towardY, from.spot.y, start.height, screen.height) / island.height);
  const scale = clampedTo(wanted, minScale(island), most);
  const box = scaled(island, scale);
  const anchored = (toward, at, startLength, length) => (toward > 0 ? at : toward < 0 ? at + startLength - length : at + (startLength - length) / 2);
  return {
    scale,
    spot: clampedSpot({ x: anchored(towardX, from.spot.x, start.width, box.width), y: anchored(towardY, from.spot.y, start.height, box.height) }, box, screen),
  };
}

/** Where the island sits before it has ever been moved: the bottom-right corner, where the widget always was. */
export function cornerSpot(box, screen) {
  return clampedSpot({ x: screen.width - box.width - EDGE_GAP, y: screen.height - box.height - EDGE_GAP }, box, screen);
}

export function centredSpot(box, screen) {
  return clampedSpot({ x: (screen.width - box.width) / 2, y: (screen.height - box.height) / 2 }, box, screen);
}

/** The scale of the big view: as large as fits in BIG_SHARE of the screen, and never smaller than the island already is. */
export function bigScale(box, screen, currentScale) {
  const fits = Math.min((screen.width * BIG_SHARE) / box.width, (screen.height * BIG_SHARE) / box.height);
  return Math.max(fits, currentScale);
}

/**
 * The camera that looks at `focus` (a point given as fractions of the picture,
 * 0 to 1 across and down) through a view of `view` size, `zoom` times closer.
 * The picture is moved by (x, y) after scaling from its top-left corner. The
 * focus sits in the middle of the view unless that would show past the
 * picture's edge; then the camera stops at the edge.
 */
export function cameraOn(focus, view, zoom) {
  const along = (fraction, length) => clampedTo(length / 2 - fraction * length * zoom, length - length * zoom, 0);
  return { x: along(focus.x, view.width), y: along(focus.y, view.height), zoom };
}

function addLookOnce(page) {
  if (page.getElementById(LOOK_ID)) return;
  const look = page.createElement("style");
  look.id = LOOK_ID;
  look.textContent = LOOK;
  page.head.append(look);
}

function handle(page, className, label, text) {
  const button = page.createElement("button");
  button.type = "button";
  button.className = `agent-hub-handle ${className}`;
  button.setAttribute("aria-label", label);
  button.title = label;
  button.textContent = text;
  return button;
}

/**
 * Wires the island in `place` up for moving, resizing and the close look.
 * `lens` holds the picture and what is pinned to it; `focus` is the plaza's
 * middle as fractions of the picture. `onZoom(zoomed)` is told when the close
 * look starts or ends.
 */
export function startPlacement({ place, lens, focus, onZoom }) {
  const page = place.ownerDocument;
  const view = page.defaultView;
  const storage = view.localStorage;
  addLookOnce(page);

  const edgeBands = EDGES.map((edge) => {
    const band = page.createElement("div");
    band.className = "agent-hub-edge";
    band.dataset.edge = edge;
    return band;
  });
  const shrinkHandle = handle(page, "agent-hub-shrink", "Back to the small village", "×");
  shrinkHandle.hidden = true;
  place.append(...edgeBands, shrinkHandle);

  let { scale, spot } = loadPlace(storage);
  let zoomed = false;
  // While a house's inside shows, the camera steps back so the whole room is in view.
  let wholePicture = false;
  let easeTimer = null;

  const screenSize = () => ({ width: view.innerWidth, height: view.innerHeight });
  // The island's own size, before any scale: a transform never changes offsetWidth.
  const islandSize = () => ({ width: place.offsetWidth, height: place.offsetHeight });
  const shownScale = () => fittedScale(scale, islandSize(), screenSize());

  function shownSpot() {
    const box = scaled(islandSize(), shownScale());
    return spot === null ? cornerSpot(box, screenSize()) : clampedSpot(spot, box, screenSize());
  }

  function layOut() {
    const island = islandSize();
    const screen = screenSize();
    let shown = shownScale();
    let at = shownSpot();
    if (zoomed) {
      shown = bigScale(island, screen, shown);
      at = centredSpot(scaled(island, shown), screen);
      const camera = cameraOn(focus, { width: lens.offsetWidth, height: lens.offsetHeight }, CAMERA_ZOOM);
      lens.style.transform = wholePicture ? "" : `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})`;
    } else {
      lens.style.transform = "";
    }
    place.style.left = `${at.x}px`;
    place.style.top = `${at.y}px`;
    place.style.transform = `scale(${shown})`;
    // The bands sit inside the scaled island, so their thickness is undone by the scale to stay EDGE_BAND_PX on screen.
    place.style.setProperty("--band", `${EDGE_BAND_PX / shown}px`);
    place.dataset.zoomed = zoomed ? "yes" : "no";
    for (const band of edgeBands) band.hidden = zoomed;
    shrinkHandle.hidden = !zoomed;
  }

  function easeInto(change) {
    place.dataset.easing = "yes";
    change();
    view.clearTimeout(easeTimer);
    easeTimer = view.setTimeout(() => {
      place.dataset.easing = "no";
    }, EASE_MS + 50);
  }

  function zoomTo(wantZoomed) {
    if (zoomed === wantZoomed) return;
    easeInto(() => {
      zoomed = wantZoomed;
      layOut();
    });
    onZoom(zoomed);
    if (zoomed) shrinkHandle.focus({ preventScroll: true });
  }

  shrinkHandle.addEventListener("click", () => zoomTo(false));

  // A press on anything that does its own thing on click is left to it.
  const ownsItsClicks = (target) => target.closest("button, a, input, textarea, select, .agent-hub-desk") !== null;
  let press = null;

  place.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || zoomed || ownsItsClicks(event.target)) return;
    const edge = event.target.dataset.edge ?? null;
    press = { id: event.pointerId, startX: event.clientX, startY: event.clientY, from: shownSpot(), fromScale: shownScale(), edge, dragging: false, target: event.target, onPicture: event.target.tagName === "CANVAS" };
    // Keeps the resize cursor and the moves on the band even when the pointer runs ahead of the edge.
    if (edge !== null) event.target.setPointerCapture?.(event.pointerId);
  });
  // Moves and releases are heard on the whole page: a quick drag leaves the island before it counts as a drag.
  const followPress = (event) => {
    if (press === null || event.pointerId !== press.id || zoomed) return;
    const dx = event.clientX - press.startX;
    const dy = event.clientY - press.startY;
    if (press.edge !== null) {
      press.dragging = true;
      ({ scale, spot } = resizedPlace({ spot: press.from, scale: press.fromScale }, press.edge, { x: dx, y: dy }, islandSize(), screenSize()));
      layOut();
      return;
    }
    if (!press.dragging) {
      if (Math.hypot(dx, dy) < DRAG_START_PX) return;
      press.dragging = true;
      place.dataset.dragging = "yes";
    }
    spot = clampedSpot({ x: press.from.x + dx, y: press.from.y + dy }, scaled(islandSize(), shownScale()), screenSize());
    layOut();
  };
  const endPress = (event) => {
    if (press === null || event.pointerId !== press.id) return;
    const ended = press;
    press = null;
    place.dataset.dragging = "no";
    if (ended.dragging) {
      savePlace(storage, { scale, spot });
    } else if (event.type === "pointerup" && ended.onPicture && event.target === ended.target) {
      zoomTo(true);
    }
  };
  page.addEventListener("pointermove", followPress);
  page.addEventListener("pointerup", endPress);
  page.addEventListener("pointercancel", endPress);

  const escape = (event) => {
    // The desk handles its own Esc first and stops it there.
    if (event.key === "Escape" && zoomed) zoomTo(false);
  };
  page.addEventListener("keydown", escape);
  view.addEventListener("resize", layOut);

  layOut();
  return {
    isZoomed: () => zoomed,
    /** In the big view, shows the whole picture (true) or the close look at the plaza (false). */
    showWholePicture(whole) {
      if (wholePicture === whole) return;
      easeInto(() => {
        wholePicture = whole;
        layOut();
      });
    },
    stop() {
      page.removeEventListener("pointermove", followPress);
      page.removeEventListener("pointerup", endPress);
      page.removeEventListener("pointercancel", endPress);
      page.removeEventListener("keydown", escape);
      view.removeEventListener("resize", layOut);
      view.clearTimeout(easeTimer);
    },
  };
}
