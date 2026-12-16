// The lounge car, drawn small and scaled up crisp: the window with the night
// going by, one town per project, and the table where the visitor sits.
// A town's lights are the project's real state from the hub. The hills,
// poles, sky and the car's sway are scenery only.

import { drawCrew } from "./crew.js";

const WIDTH = 160;
const HEIGHT = 112;
const WINDOW = { x: 8, y: 12, w: 144, h: 48 };
const TOWN_EVERY = 64;
const SPEED = { hills: 2.5, towns: 7, poles: 34 };
const SEAT_X = 58;
const VISITOR_SCALE = 3;
const DOOR_X = 150;
const WALK_MS = 700;

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

/** Same name, same skyline, every time. */
function seedOf(words) {
  let seed = 7;
  for (const letter of words) seed = (seed * 31 + letter.charCodeAt(0)) >>> 0;
  return () => {
    seed = (seed * 1103515245 + 12345) >>> 0;
    return seed / 4294967296;
  };
}

/** The sky follows Keani's own clock: dusk, night, dawn, a grey day. */
function skyOf(hour) {
  if (hour >= 21 || hour < 5) return { top: "#070b1f", low: "#18203f", stars: true, hills: "#0b1024", far: "#121933" };
  if (hour < 7) return { top: "#1d1d45", low: "#e59a7a", stars: true, hills: "#241c3a", far: "#3b2c52" };
  if (hour < 17) return { top: "#5c7fb5", low: "#b8cbe6", stars: false, hills: "#3d5174", far: "#6b82a8" };
  return { top: "#2a2350", low: "#f08a5d", stars: false, hills: "#2a1f3d", far: "#4b335c" };
}

function townOf(project) {
  const random = seedOf(project);
  const houses = [];
  let x = 0;
  const count = 3 + Math.floor(random() * 3);
  for (let index = 0; index < count; index += 1) {
    const w = 6 + Math.floor(random() * 6);
    const h = 9 + Math.floor(random() * 14);
    houses.push({ x, w, h, roof: random() < 0.5, windows: Array.from({ length: Math.floor((w - 2) / 3) * Math.floor((h - 3) / 4) }, () => random()) });
    x += w + 1;
  }
  return { houses, width: x };
}

/** Where a crew member is in the car: walking in from the door, or sat down. */
function seatedX(visitor, now) {
  if (visitor === null) return null;
  if (reducedMotion.matches) return SEAT_X;
  const walked = Math.min(1, (now - visitor.since) / WALK_MS);
  const eased = 1 - (1 - walked) ** 3;
  return Math.round(DOOR_X + (SEAT_X - DOOR_X) * eased);
}

const PROPS = {
  ask: (context, x) => {
    context.fillStyle = "#f4ead2";
    context.fillRect(x, 0, 12, 8);
    context.fillStyle = "#b9a983";
    for (const row of [2, 4, 6]) context.fillRect(x + 2, row, 8, 1);
    context.fillStyle = "#c0392b";
    context.fillRect(x + 9, 5, 2, 2);
  },
  approval: (context, x) => {
    context.fillStyle = "#dfe8ff";
    context.fillRect(x, 1, 10, 7);
    context.fillStyle = "#4f8ff0";
    context.fillRect(x + 4, 2, 2, 1);
    context.fillRect(x + 5, 3, 1, 2);
    context.fillRect(x + 4, 6, 1, 1);
  },
  handoff: (context, x) => {
    context.fillStyle = "#ffd98a";
    context.fillRect(x, 2, 13, 6);
    context.fillStyle = "#b9862f";
    context.fillRect(x + 4, 2, 1, 6);
  },
  school: (context, x) => {
    context.fillStyle = "#3f6fb5";
    context.fillRect(x, 3, 12, 5);
    context.fillStyle = "#f4ead2";
    context.fillRect(x + 1, 2, 10, 2);
  },
  check: (context, x) => {
    context.fillStyle = "#8a6a4a";
    context.fillRect(x, 0, 10, 8);
    context.fillStyle = "#f4f4f4";
    context.fillRect(x + 1, 1, 8, 7);
    context.fillStyle = "#3fae5a";
    context.fillRect(x + 2, 4, 1, 1);
    context.fillRect(x + 3, 5, 1, 1);
    context.fillRect(x + 4, 4, 1, 1);
    context.fillRect(x + 5, 3, 1, 1);
    context.fillRect(x + 6, 2, 1, 1);
  },
  rule: (context, x) => {
    context.fillStyle = "#ffd98a";
    context.fillRect(x, 2, 12, 6);
    context.fillStyle = "#8a5a2a";
    context.fillRect(x + 2, 4, 8, 1);
    context.fillRect(x + 2, 6, 5, 1);
  },
  money: (context, x) => {
    context.fillStyle = "#e6b422";
    for (const [dx, dy] of [[0, 5], [0, 3], [0, 1], [5, 5], [5, 3]]) context.fillRect(x + dx, dy, 4, 2);
    context.fillStyle = "#a07a10";
    context.fillRect(x, 7, 9, 1);
  },
  fault: (context, x) => {
    context.fillStyle = "#9aa3b5";
    context.fillRect(x + 2, 3, 9, 2);
    context.fillRect(x, 1, 3, 6);
    context.fillStyle = "#1a2137";
    context.fillRect(x, 3, 1, 2);
  },
};

/**
 * Draws the car onto `canvas` and keeps it moving. `passing(town)` hears which
 * project's town is in the middle of the window, for the caption under it.
 */
export function startScene(canvas, passing) {
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext("2d");
  let towns = [];
  let visitor = null;
  let lastPassing = null;
  let sway = 0;
  const sky = seedOf("night train");
  const stars = Array.from({ length: 34 }, (_, index) => ({ x: Math.floor(sky() * WINDOW.w), y: Math.floor(sky() * 28), twinkle: index % 5 }));

  function drawOutside(time) {
    const seconds = reducedMotion.matches ? 40 : time / 1000;
    const sky = skyOf(new Date().getHours());
    context.save();
    context.beginPath();
    context.rect(WINDOW.x, WINDOW.y, WINDOW.w, WINDOW.h);
    context.clip();
    const gradient = context.createLinearGradient(0, WINDOW.y, 0, WINDOW.y + WINDOW.h);
    gradient.addColorStop(0, sky.top);
    gradient.addColorStop(1, sky.low);
    context.fillStyle = gradient;
    context.fillRect(WINDOW.x, WINDOW.y, WINDOW.w, WINDOW.h);
    if (sky.stars) {
      for (const star of stars) {
        context.fillStyle = star.twinkle === Math.floor(seconds) % 5 ? "rgba(255,255,255,0.35)" : "rgba(255,255,255,0.8)";
        context.fillRect(WINDOW.x + star.x, WINDOW.y + star.y, 1, 1);
      }
      context.fillStyle = "#f3efd9";
      context.fillRect(WINDOW.x + 112, WINDOW.y + 6, 6, 6);
      context.fillRect(WINDOW.x + 111, WINDOW.y + 7, 8, 4);
      context.fillStyle = sky.top;
      context.fillRect(WINDOW.x + 115, WINDOW.y + 6, 4, 4);
    }
    // far hills, slow
    const hillsShift = (seconds * SPEED.hills) % 200;
    for (let x = 0; x < WINDOW.w; x += 1) {
      const at = x + hillsShift;
      const h = 8 + Math.round(Math.sin(at / 23) * 4 + Math.sin(at / 9) * 2);
      context.fillStyle = sky.far;
      context.fillRect(WINDOW.x + x, WINDOW.y + WINDOW.h - 10 - h, 1, h + 10);
    }
    // the towns: one per project, lights from the hub
    const ground = WINDOW.y + WINDOW.h - 6;
    context.fillStyle = sky.hills;
    context.fillRect(WINDOW.x, ground, WINDOW.w, 6);
    let centred = null;
    if (towns.length > 0) {
      const loop = Math.max(towns.length * TOWN_EVERY, WINDOW.w + TOWN_EVERY);
      const shift = (seconds * SPEED.towns) % loop;
      towns.forEach((town, index) => {
        // Scenery runs right to left; a town past the left edge comes round again on the right.
        const along = (((index * TOWN_EVERY - shift) % loop) + loop) % loop;
        const left = WINDOW.x - TOWN_EVERY / 2 + along;
        if (left > WINDOW.x + WINDOW.w || left + town.shape.width < WINDOW.x) return;
        drawTown(town, left, ground, seconds);
        const middle = left + town.shape.width / 2;
        if (Math.abs(middle - (WINDOW.x + WINDOW.w / 2)) < TOWN_EVERY / 2) centred = town;
      });
    }
    // poles and the wire, fast
    const poleShift = (seconds * SPEED.poles) % 48;
    context.fillStyle = "rgba(10,10,20,0.85)";
    for (let x = -poleShift; x < WINDOW.w + 48; x += 48) {
      context.fillRect(WINDOW.x + Math.round(x), WINDOW.y + 4, 2, WINDOW.h);
      context.fillRect(WINDOW.x + Math.round(x) - 3, WINDOW.y + 7, 8, 1);
    }
    context.fillStyle = "rgba(10,10,20,0.6)";
    context.fillRect(WINDOW.x, WINDOW.y + 9, WINDOW.w, 1);
    context.restore();
    const name = centred?.project ?? null;
    if (name !== lastPassing) {
      lastPassing = name;
      passing(centred);
    }
  }

  function drawTown(town, left, ground, seconds) {
    const blink = Math.floor(seconds * 2) % 2 === 0;
    for (const house of town.shape.houses) {
      const x = Math.round(left + house.x);
      const top = ground - house.h;
      context.fillStyle = town.light === "dark" ? "#0d1020" : "#262d4d";
      context.fillRect(x, top, house.w, house.h);
      if (house.roof) {
        context.fillRect(x + 1, top - 1, house.w - 2, 1);
        context.fillRect(x + 2, top - 2, house.w - 4, 1);
      }
      let slot = 0;
      for (let wy = top + 2; wy + 2 <= ground - 1; wy += 4) {
        for (let wx = x + 1; wx + 2 <= x + house.w - 1; wx += 3) {
          const chance = house.windows[slot] ?? 0;
          slot += 1;
          const lit = town.light === "working" ? chance < 0.8 : town.light === "needs-you" ? chance < 0.5 : town.light === "idle" ? chance < 0.3 : false;
          if (!lit) continue;
          const flicker = town.light === "working" && chance < 0.08 && blink;
          context.fillStyle = flicker ? "#ffe9b0" : town.light === "idle" ? "#7d8db8" : "#ffc76a";
          context.fillRect(wx, wy, 2, 2);
        }
      }
    }
    // Every town's station lamp: green while its crew works, grey when it's quiet, out when there's no news.
    const post = Math.round(left + town.shape.width + 3);
    if (town.light === "working" || town.light === "idle") {
      context.fillStyle = "#2a2d3a";
      context.fillRect(post, ground - 12, 1, 12);
      context.fillStyle = town.light === "working" ? "#6ef0a0" : "#8a93b0";
      context.fillRect(post - 1, ground - 14, 3, 2);
    }
    if (town.light === "needs-you") {
      context.fillStyle = "#2a2d3a";
      context.fillRect(post, ground - 16, 1, 16);
      context.fillStyle = blink || reducedMotion.matches ? "#ffb454" : "#a86a24";
      context.fillRect(post - 1, ground - 19, 3, 3);
      if (blink || reducedMotion.matches) {
        context.fillStyle = "rgba(255,180,84,0.25)";
        context.fillRect(post - 3, ground - 21, 7, 7);
      }
    }
  }

  function drawInside(time) {
    // the wall, the rack, the window frame
    context.fillStyle = "#2b2142";
    context.fillRect(0, 0, WIDTH, HEIGHT);
    context.fillStyle = "#3a2c56";
    context.fillRect(0, 0, WIDTH, 6);
    context.fillStyle = "#c9a24a";
    context.fillRect(0, 6, WIDTH, 1);
    context.fillStyle = "#1c1630";
    context.fillRect(WINDOW.x - 3, WINDOW.y - 3, WINDOW.w + 6, WINDOW.h + 6);
    context.fillStyle = "#4b3a6b";
    context.fillRect(WINDOW.x - 2, WINDOW.y - 2, WINDOW.w + 4, 1);
    context.fillRect(WINDOW.x - 2, WINDOW.y + WINDOW.h + 1, WINDOW.w + 4, 1);
    drawOutside(time);
    context.fillStyle = "#1c1630";
    context.fillRect(WINDOW.x + WINDOW.w / 2 - 1, WINDOW.y, 2, WINDOW.h);
    context.fillStyle = "rgba(255,255,255,0.06)";
    context.fillRect(WINDOW.x + 6, WINDOW.y + 3, 18, 1);
    context.fillRect(WINDOW.x + 84, WINDOW.y + 3, 12, 1);
    // lower wall panelling
    context.fillStyle = "#4a2f3a";
    context.fillRect(0, 64, WIDTH, HEIGHT - 64);
    context.fillStyle = "#5a3a46";
    for (let x = 4; x < WIDTH; x += 26) context.fillRect(x, 68, 22, 20);
    // the bench across the table
    context.fillStyle = "#7a2f45";
    context.fillRect(34, 70, 76, 22);
    context.fillStyle = "#93405a";
    context.fillRect(36, 72, 72, 3);
    // the door at the end of the car
    context.fillStyle = "#3a2633";
    context.fillRect(142, 62, 16, 36);
    context.fillStyle = "#c9a24a";
    context.fillRect(144, 80, 2, 2);
  }

  function drawTable(time) {
    const top = 94;
    context.fillStyle = "#6b4433";
    context.fillRect(20, top, 112, 4);
    context.fillStyle = "#8a5a43";
    context.fillRect(20, top, 112, 1);
    context.fillStyle = "#3a2430";
    context.fillRect(72, top + 4, 8, HEIGHT - top - 4);
    // the lamp
    context.fillStyle = "rgba(255,210,140,0.10)";
    context.fillRect(108, top - 22, 22, 22);
    context.fillStyle = "#c9a24a";
    context.fillRect(118, top - 10, 2, 10);
    context.fillStyle = "#ffcf7a";
    context.fillRect(114, top - 16, 10, 6);
    if (visitor === null) {
      // an empty cup, still warm
      context.fillStyle = "#e9eef8";
      context.fillRect(60, top - 5, 6, 5);
      context.fillRect(66, top - 4, 2, 2);
      if (!reducedMotion.matches) {
        const rise = Math.floor(time / 600) % 3;
        context.fillStyle = "rgba(255,255,255,0.35)";
        context.fillRect(62 + (rise % 2), top - 8 - rise, 1, 2);
      }
    } else {
      const prop = PROPS[visitor.kind];
      if (prop !== undefined) {
        context.save();
        context.translate(0, top - 9);
        prop(context, 40);
        context.restore();
      }
    }
  }

  /** Whoever is working right now sits in the corner seats with a laptop glowing, one per busy project. */
  function drawWorkers(time) {
    const working = towns.filter((town) => town.worker !== null).slice(0, 2);
    working.forEach((town, index) => {
      const x = 4 + index * 14;
      const frame = reducedMotion.matches ? 0 : Math.floor(time / 420 + index) % 2;
      context.fillStyle = "#3a2633";
      context.fillRect(x - 2, 84, 14, 14);
      drawCrew(context, town.worker, x, 76, "work", frame);
      context.fillStyle = "#2a2d3a";
      context.fillRect(x + 1, 88, 7, 1);
      context.fillStyle = frame === 1 ? "#9fe8ff" : "#7cc7e8";
      context.fillRect(x + 2, 84, 5, 4);
    });
  }

  function drawVisitor(time) {
    const x = seatedX(visitor, time);
    if (visitor === null || x === null) return;
    const walking = x !== SEAT_X;
    const frame = reducedMotion.matches ? 0 : walking ? Math.floor(time / 150) % 2 : Math.floor(time / 900) % 2;
    context.save();
    // Sat down, the legs go under the table; walking in, the whole person shows over the aisle.
    context.translate(x, walking ? 56 + (frame === 1 ? -1 : 0) : 58);
    context.scale(VISITOR_SCALE, VISITOR_SCALE);
    const pose = walking ? "rest" : visitor.kind === "school" ? "read" : visitor.kind === "ask" || visitor.kind === "approval" ? "talk" : "work";
    drawCrew(context, visitor.agent, 0, 0, pose, walking ? 0 : frame);
    context.restore();
  }

  function draw(time) {
    if (context === null) return;
    const rock = reducedMotion.matches ? 0 : Math.round(Math.sin(time / 1400) * 0.6 + (Math.floor(time / 3000) % 7 === 0 ? 0.5 : 0));
    if (rock !== sway) sway = rock;
    context.save();
    context.translate(0, sway);
    drawInside(time);
    drawWorkers(time);
    drawVisitor(time);
    drawTable(time);
    context.restore();
  }

  let lastDrawn = 0;
  function frame(time) {
    // Twelve frames a second is plenty for pixels, and kind to the battery.
    if (!document.hidden && (reducedMotion.matches ? lastDrawn === 0 : time - lastDrawn > 80)) {
      lastDrawn = time;
      draw(time);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  const redrawStill = () => {
    if (reducedMotion.matches) draw(performance.now());
  };
  reducedMotion.addEventListener("change", redrawStill);

  return {
    /** One town per project, in the hub's order, lit by its real state. */
    setTowns(list) {
      towns = list.map((town) => ({ ...town, shape: townOf(town.project) }));
      redrawStill();
    },
    /** The crew member at the table, or null for an empty seat. */
    seat(next) {
      const same = visitor !== null && next !== null && visitor.key === next.key;
      if (!same) visitor = next === null ? null : { agent: next.agent, kind: next.kind, key: next.key, since: performance.now() };
      redrawStill();
    },
  };
}
