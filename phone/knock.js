// The knock (step 61f, part K): when a house needs the owner, its crew member
// comes up big behind the phone's glass, knocks, waits, smokes, and grows
// impatient. A fixed layer over whatever screen is up, so it doesn't care what
// draws the houses underneath; only the crew member's body takes taps. The
// timing and the swipe's rules are pure, in phone/knock-beats.js.

import { agent as crew, engine, plaza } from "/village/index.js";
import { ARRIVE_MS, beatAt, knocksBetween, queueOf, swipeChoiceOf } from "/phone/knock-beats.js";

// The picture's box in village pixels: the crew member stands at the bottom, with room above for smoke and to the right for the fist.
const BOX_WIDTH = 34;
const BOX_HEIGHT = 42;
const AT = { x: 7, y: BOX_HEIGHT - crew.AGENT_HEIGHT };
const TIP = crew.agentPoints.cigaretteTip.down;
// Pixel art reads best on whole-number scales, so the front of the queue is drawn this big at most, and each one behind a step smaller.
const SCALE_AT_MOST = 8;
const SCALE_AT_LEAST = 2;
// The front one takes about this much of the screen's width (and at most this much of its height): big enough to notice, small enough to leave the street readable.
const WIDTH_PART = 0.42;
const HEIGHT_PART = 0.4;
// On the street they stand behind the bottom bar, as at a window sill: these rows of their legs are hidden under it.
const ROWS_UNDER_SILL = 8;
// Drawing at 15 frames a second keeps the chunky pixel feel and spares the battery.
const FRAME_MS = 66;
const SHOWN_AT_MOST = 4;
const UNKNOWN_COLOUR = "mist";
const DRAG_MS = 120;
// Each one further back in the queue runs this far off the front's beat, so they don't drag and tap in step.
const QUEUE_OFFSET_MS = 2900;
const CHAT_CONTROLS = "#chat:not([hidden]) :is(#gone, #approvals, #confirm, #quick, #composer)";

// Its right arm raised to knock, in the village's own arm colours, with a big knuckled fist at the glass.
const KNOCKING_ARM = engine.spriteFromRows(
  ["....kkkk.", "...kuuuuk", "...kiuiuk", "...kiiiik", "...kkiikk", "..kiik...", ".kiik....", "kiik.....", "kok......", "kkk......"],
  { k: "ink", u: "cloud", i: "mist", o: "sunset" },
);
// The front-facing body's hanging right arm, cleared before the raised one is drawn. Columns and rows in the agent's box.
const HANGING_ARM = { left: 13, right: 14, top: 11, bottom: 17 };

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

function colourOf(agentName) {
  return plaza.plazaLayout.cottages.find((cottage) => cottage.name === agentName)?.colour ?? UNKNOWN_COLOUR;
}

function picturesOf(agentName, mood) {
  const colour = colourOf(agentName);
  // The bulb on its antenna goes ember once it's knocking hard.
  const look = { stripe: colour, bulb: mood === "hard" ? "ember" : colour, isWornOut: false };
  return { standing: crew.agentPicturesFor(look).emptyHanded, work: crew.agentWorkPicturesFor(look) };
}

/** The arm raised to the glass; `forward` moves the fist one pixel in as the knuckles land. */
function drawKnockingArm(surface, forward) {
  for (let y = HANGING_ARM.top; y <= HANGING_ARM.bottom; y += 1) {
    for (let x = HANGING_ARM.left; x <= HANGING_ARM.right; x += 1) surface.pixels[((AT.y + y) * surface.width + AT.x + x) * 4 + 3] = 0;
  }
  engine.drawSprite(surface, KNOCKING_ARM, AT.x + 12 + forward, AT.y + 3 - forward);
}

function drawSmoke(surface, timeMs, puffs) {
  for (let puff = 0; puff < puffs; puff += 1) {
    const age = (timeMs + puff * (2400 / puffs)) % 2400;
    const rise = age / 2400;
    // A thin wisp that curls wider as it rises.
    const x = AT.x + TIP.x + 1 + Math.round(rise * 4 + Math.sin(rise * 7 + timeMs / 700) * rise * 2);
    const y = AT.y + TIP.y - 1 - Math.round(rise * 14);
    // One pixel each, fading from cloud to mist: blown up to the glass, anything bigger reads as grey blocks.
    engine.setPixel(surface, x, y, rise < 0.5 ? "cloud" : "mist");
  }
}

/** One frame of a crew member at the glass. */
function drawKnocker(surface, knocker, beat, timeMs, { still, arriving }) {
  surface.pixels.fill(0);
  const { standing, work } = picturesOf(knocker.agent, beat.mood);
  const atMouth = beat.pose === "drag" || beat.pose === "watch" || beat.pose === "light";
  const body = arriving ? standing.walking.down[Math.floor(timeMs / 150) % 4] : beat.pose === "tap" && beat.footUp ? standing.walking.down[0] : atMouth ? work.handToMouth : standing.standing.down;
  engine.drawSprite(surface, body, AT.x, AT.y);
  if (beat.hasCig && beat.pose !== "watch" && !arriving) {
    const tip = beat.pose === "drag" || beat.flame ? "lamp" : "ember";
    engine.fillRect(surface, AT.x + TIP.x - 2, AT.y + TIP.y, 2, 1, "cream");
    engine.setPixel(surface, AT.x + TIP.x, AT.y + TIP.y, tip);
  }
  if (beat.pose === "watch") engine.setPixel(surface, AT.x + 13, AT.y + 11, "lamp");
  if (beat.flame) {
    engine.setPixel(surface, AT.x + TIP.x + 1, AT.y + TIP.y - 1, "lamp");
    engine.setPixel(surface, AT.x + TIP.x + 1, AT.y + TIP.y - 2, "sunset");
  }
  if (beat.flight !== null) {
    // The finished butt, flicked in an arc off the side of the screen.
    const x = AT.x + TIP.x + Math.round(beat.flight * 24);
    const y = AT.y + TIP.y - Math.round(Math.sin(Math.PI * beat.flight) * 10) + Math.round(beat.flight * 6);
    engine.setPixel(surface, x, y, "cream");
    engine.setPixel(surface, x + 1, y, "ember");
  }
  if (beat.pose === "fist") drawKnockingArm(surface, 0);
  if (beat.pose === "rap") {
    drawKnockingArm(surface, 1);
    // A little burst where the knuckles meet the glass.
    const fist = { x: AT.x + 16, y: AT.y + 2 };
    for (const [x, y] of [[-1, -2], [3, -3], [7, -2], [8, 1], [8, 4]]) engine.setPixel(surface, fist.x + x, fist.y + y, "lamp");
  }
  if (still) {
    // Reduced motion: a lamp "!" over the head instead of the knocking.
    engine.fillRect(surface, AT.x + 9, 2, 2, 7, "lamp");
    engine.fillRect(surface, AT.x + 9, 11, 2, 2, "lamp");
  } else if (beat.hasCig && !arriving) drawSmoke(surface, timeMs, beat.mood === "chain" || beat.mood === "hard" ? 6 : 4);
}

/**
 * Starts the knock layer. `open(project)` opens a house's chat; `play(name)`
 * plays one of the widget's sounds at the owner's volume.
 * `show(waiting, { where, aside })` puts `waiting` ({ project, agent, display })
 * at the glass on the "home" or "chat" screen; the house named `aside` is open
 * with its request showing, so its crew member steps aside and stays quiet.
 */
export function startKnocks({ open, play }) {
  const layer = document.createElement("div");
  layer.id = "knock";
  layer.className = "knock";
  document.body.append(layer);

  const since = new Map();
  const shown = new Map();
  const listeners = [];
  let waiting = [];
  let where = "home";
  let aside = null;
  let front = null;
  let heardUpTo = 0;
  let frame = null;
  let drawnAt = 0;
  let shaken = null;

  const waitedOf = (project, now) => now - since.get(project) - ARRIVE_MS;

  function knockerNode(knocker) {
    const box = document.createElement("div");
    box.className = "knocker";
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    const button = document.createElement("button");
    button.type = "button";
    button.addEventListener("click", () => open(knocker.project));
    box.append(canvas, button);
    layer.append(box);
    return { box, canvas, button, surface: engine.createSurface(BOX_WIDTH, BOX_HEIGHT), scale: 0 };
  }

  function place(node, knocker, slot) {
    const isAside = knocker.project === aside;
    const fits = Math.min(Math.floor((innerWidth * WIDTH_PART) / BOX_WIDTH), Math.floor((innerHeight * HEIGHT_PART) / BOX_HEIGHT));
    const frontScale = Math.max(SCALE_AT_LEAST, Math.min(SCALE_AT_MOST, fits) - (where === "chat" ? 1 : 0));
    const scale = Math.max(SCALE_AT_LEAST, frontScale - (isAside ? 1 : slot));
    if (node.scale !== scale) {
      node.scale = scale;
      node.canvas.width = BOX_WIDTH * scale;
      node.canvas.height = BOX_HEIGHT * scale;
      Object.assign(node.button.style, { left: `${AT.x * scale}px`, top: `${AT.y * scale}px`, width: `${crew.AGENT_WIDTH * scale}px`, height: `${crew.AGENT_HEIGHT * scale}px` });
    }
    node.box.dataset.slot = String(slot);
    node.box.dataset.aside = isAside ? "yes" : "no";
    node.box.dataset.project = knocker.project;
    node.box.style.zIndex = String(SHOWN_AT_MOST - slot);
    node.box.style.setProperty("--step", String(slot));
    node.box.style.setProperty("--width", `${BOX_WIDTH * scale}px`);
    node.box.style.setProperty("--pixel", `${scale}px`);
    node.box.style.setProperty("--under-sill", `${ROWS_UNDER_SILL * scale}px`);
    node.button.disabled = isAside;
    node.button.setAttribute("aria-label", `${knocker.display} is knocking: ${knocker.project} needs you`);
    if (isAside) node.box.setAttribute("aria-hidden", "true");
    else node.box.removeAttribute("aria-hidden");
  }

  function paint(node, knocker, now, { isFront, slot }) {
    const still = reducedMotion.matches;
    const waited = waitedOf(knocker.project, now);
    const arriving = !still && waited < 0;
    let beat = beatAt(still ? ARRIVE_MS : Math.max(0, waited) + slot * QUEUE_OFFSET_MS);
    // Only the front of the queue knocks; the rest wait their turn.
    if ((!isFront || knocker.project === aside || still) && (beat.pose === "rap" || beat.pose === "fist")) beat = { ...beat, pose: "look", shake: 0 };
    if (still) beat = { ...beat, pose: "look", flight: null, flame: false, hasCig: true };
    drawKnocker(node.surface, knocker, beat, now, { still, arriving });
    node.box.style.setProperty("--grow", arriving ? String(0.35 + 0.65 * (1 + waited / ARRIVE_MS)) : "1");
    const pen = node.canvas.getContext("2d");
    pen.imageSmoothingEnabled = false;
    pen.clearRect(0, 0, node.canvas.width, node.canvas.height);
    pen.drawImage(pixelsOf(node.surface), 0, 0, node.canvas.width, node.canvas.height);
    return beat;
  }

  function shake(beat) {
    const screen = document.querySelector("main.screen:not([hidden])");
    if (shaken !== null && shaken !== screen) shaken.style.translate = "";
    shaken = screen;
    if (screen === null) return;
    // Up only: the screens fill the viewport exactly, so a jolt down or sideways would make the page scroll for a moment.
    screen.style.translate = beat.shake === 0 ? "" : `0 ${-beat.shake}px`;
  }

  function draw(now) {
    layer.style.setProperty("--sill", `${sillOf()}px`);
    const queue = queueOf(waiting, since).slice(0, SHOWN_AT_MOST);
    const knocking = queue.filter((knocker) => knocker.project !== aside);
    const first = knocking[0]?.project ?? null;
    if (first !== front) {
      front = first;
      heardUpTo = first === null ? 0 : Math.max(waitedOf(first, now), -ARRIVE_MS);
    }
    let slot = 0;
    for (const knocker of queue) {
      const node = shown.get(knocker.project);
      const placed = knocker.project === aside ? 0 : slot;
      place(node, knocker, placed);
      const isFront = knocker.project === front;
      const beat = paint(node, knocker, now, { isFront, slot: placed });
      if (knocker.project !== aside) slot += 1;
      if (!isFront) continue;
      if (!reducedMotion.matches) shake(beat);
      const waited = waitedOf(knocker.project, now);
      // A hidden page still draws on each poll; it stays quiet, and only counts the knocks as heard.
      if (!document.hidden && !reducedMotion.matches && knocksBetween(heardUpTo, waited) > 0) play("approval");
      heardUpTo = waited;
    }
    if (front === null) shake({ shake: 0 });
  }

  function tick() {
    frame = null;
    // The same clock `since` was read from, rather than the frame's own timestamp.
    const now = performance.now();
    if (now - drawnAt >= FRAME_MS) {
      drawnAt = now;
      draw(now);
    }
    keepGoing();
  }

  function keepGoing() {
    if (frame !== null || document.hidden || reducedMotion.matches || shown.size === 0) return;
    frame = requestAnimationFrame(tick);
  }

  function stop() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  }

  /**
   * How far up from the bottom of the screen the layer stops. On the street:
   * the bottom bar, the sill they stand behind. In a chat: the first row of
   * controls (the request, quick replies, the composer), so no knocker ever
   * sits over a button meant for this house, however short the screen.
   */
  function sillOf() {
    if (where === "chat") {
      const tops = [...document.querySelectorAll(CHAT_CONTROLS)].map((element) => element.getBoundingClientRect()).filter((box) => box.height > 0).map((box) => box.top);
      return tops.length === 0 ? 0 : Math.max(0, innerHeight - Math.min(...tops));
    }
    const road = document.querySelector("#home:not([hidden]) #road:not([hidden])");
    return road === null ? 0 : Math.max(0, innerHeight - road.getBoundingClientRect().top);
  }

  function redraw() {
    layer.dataset.where = where;
    layer.dataset.still = reducedMotion.matches ? "yes" : "no";
    draw(performance.now());
    keepGoing();
  }

  function show(list, options = {}) {
    where = options.where ?? where;
    aside = options.aside ?? null;
    waiting = list;
    const now = performance.now();
    const before = [...shown.keys()];
    for (const knocker of list) {
      if (shown.has(knocker.project)) continue;
      // Reduced motion knocks once, when they arrive, and stands still after.
      if (reducedMotion.matches && knocker.project !== aside && !document.hidden) play("approval");
      since.set(knocker.project, now);
      shown.set(knocker.project, knockerNode(knocker));
    }
    for (const project of before) {
      if (list.some((knocker) => knocker.project === project)) continue;
      shown.get(project).box.remove();
      shown.delete(project);
      since.delete(project);
    }
    for (const [project, node] of shown) node.box.hidden = !queueOf(list, since).slice(0, SHOWN_AT_MOST).some((knocker) => knocker.project === project);
    const after = [...shown.keys()];
    if (before.length !== after.length || before.some((project) => !shown.has(project))) for (const listener of listeners) listener(after);
    if (shown.size === 0) stop();
    redraw();
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop();
    else {
      // No catching up on knocks missed while the phone was face down.
      if (front !== null) heardUpTo = waitedOf(front, performance.now());
      keepGoing();
    }
  });
  // Turning the phone moves the controls; with reduced motion no frame would follow it.
  addEventListener("resize", redraw);
  reducedMotion.addEventListener("change", () => {
    if (reducedMotion.matches) {
      stop();
      shake({ shake: 0 });
    }
    redraw();
  });

  return {
    show,
    /** Moves whoever is waiting to another screen, as `show` does, without a new list. */
    moveTo: (nextWhere, nextAside = null) => show(waiting, { where: nextWhere, aside: nextAside }),
    get waiting() {
      return waiting;
    },
    /** `listener(projects)` hears which houses' crew are at the glass, each time that changes. */
    onKnockersChange(listener) {
      listeners.push(listener);
    },
  };
}

const scratch = document.createElement("canvas");
scratch.width = BOX_WIDTH;
scratch.height = BOX_HEIGHT;

function pixelsOf(surface) {
  scratch.getContext("2d").putImageData(new ImageData(surface.pixels, surface.width, surface.height), 0, 0);
  return scratch;
}

/**
 * Swipe the request card right to Allow or left to Deny (step 61f, K3): it
 * follows the finger with the answer's word on it, and answers only when let go
 * past SWIPE_PART of its width. Shorter, it springs back. A risky request
 * ignores swipes, and a truncated one nobody opened springs back and says why
 * (`onLocked`). Starting on a button or the request's text does nothing, so
 * taps and reading stay as they were.
 */
export function swipeToAnswer(card, { risk, isLocked, canAnswer, answer, onLocked }) {
  if (risk === "risky") return;
  let start = null;
  let dx = 0;
  let sliding = false;

  const settle = () => {
    card.style.transition = reducedMotion.matches ? "" : `transform ${DRAG_MS * 1.5}ms ease-out`;
    card.style.transform = "";
    delete card.dataset.swipe;
    start = null;
    sliding = false;
    dx = 0;
  };

  card.addEventListener("pointerdown", (event) => {
    if (start !== null || !canAnswer() || event.target.closest("button, pre, a")) return;
    start = { x: event.clientX, y: event.clientY, id: event.pointerId };
    dx = 0;
  });
  card.addEventListener("pointermove", (event) => {
    if (start === null || event.pointerId !== start.id) return;
    dx = event.clientX - start.x;
    if (!sliding) {
      // Up and down is the page scrolling, not a swipe.
      if (Math.abs(event.clientY - start.y) > Math.abs(dx)) {
        if (Math.abs(event.clientY - start.y) > 10) start = null;
        return;
      }
      if (Math.abs(dx) < 8) return;
      sliding = true;
      card.setPointerCapture(event.pointerId);
      card.style.transition = "none";
    }
    card.style.transform = `translateX(${dx}px) rotate(${dx / 60}deg)`;
    card.dataset.swipe = dx > 0 ? "allow" : "deny";
  });
  card.addEventListener("pointerup", (event) => {
    if (start === null || event.pointerId !== start.id) return;
    const choice = sliding ? swipeChoiceOf({ dx, width: card.getBoundingClientRect().width, risk, locked: isLocked() }) : "spring";
    settle();
    if (choice === "locked") onLocked();
    else if ((choice === "allow" || choice === "deny") && canAnswer()) answer(choice);
  });
  card.addEventListener("pointercancel", settle);
}
