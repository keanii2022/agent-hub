// The space behind everything: a long warm hallway at night, drawn smooth at
// the screen's own resolution. Its far end sits behind the glow. Each project
// is a door down the hall with light under it from its real state: orange
// and breathing when it needs Keani, warm and flickering while its crew works,
// a faint line when it rests, dark when there's no news. The ceiling lights
// breathe in a slow wave toward the far end, and dust drifts in the light.

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

const ORANGE = [255, 106, 31];
const AMBER = [255, 184, 102];
const FLOOR_Y = 0.9;
const CEILING_Y = -0.8;
const DOOR_TOP_Y = 0.05;
const FAR_Z = 14;
const NEAR_Z = 0.18;
const DOOR_DEPTH = 0.5;
const LIGHTS = 9;
const MOTES = 26;
const FRAME_MS = 50;

const rgba = ([r, g, b], alpha) => `rgba(${r},${g},${b},${alpha.toFixed(3)})`;

function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function startSpace(canvas) {
  const context = canvas.getContext("2d");
  let width = 0;
  let height = 0;
  let scale = 1;
  let focus = { x: 0.5, y: 0.36 };
  let doors = [];
  const random = seeded(7);
  const motes = Array.from({ length: MOTES }, () => ({ x: random() * 1.6 - 0.8, y: random() * 1.6 - 0.8, z: 1 + random() * 6, speed: 0.4 + random() * 0.6, phase: random() * Math.PI * 2 }));

  function resize() {
    scale = Math.min(window.devicePixelRatio || 1, 2);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    draw(performance.now());
  }

  /** Where a point in the hall lands on screen; the hall is two units wide. */
  function project(x, y, z) {
    const f = Math.max(width * 0.5, height * 0.32);
    return [width * focus.x + (x * f) / z, height * focus.y + (y * f) / z];
  }

  function quad(points, fill) {
    context.beginPath();
    points.forEach(([x, y, z], index) => {
      const [sx, sy] = project(x, y, z);
      if (index === 0) context.moveTo(sx, sy);
      else context.lineTo(sx, sy);
    });
    context.closePath();
    context.fillStyle = fill;
    context.fill();
  }

  function drawHall(seconds) {
    context.fillStyle = "#05060a";
    context.fillRect(0, 0, width, height);
    const [endX, endY] = project(0, 0, FAR_Z);
    const reach = Math.hypot(width, height);

    // The far end is where the light comes from.
    const glow = context.createRadialGradient(endX, endY, 0, endX, endY, reach * 0.7);
    glow.addColorStop(0, "rgba(255,170,90,0.20)");
    glow.addColorStop(0.25, "rgba(120,60,40,0.10)");
    glow.addColorStop(1, "rgba(5,6,10,0)");

    // Walls, floor and ceiling, darker as they come toward you.
    const wall = (side) => [[side, CEILING_Y, NEAR_Z], [side, CEILING_Y, FAR_Z], [side, FLOOR_Y, FAR_Z], [side, FLOOR_Y, NEAR_Z]];
    const shade = (alphaFar) => {
      const gradient = context.createRadialGradient(endX, endY, 0, endX, endY, reach * 0.6);
      gradient.addColorStop(0, `rgba(70,44,40,${alphaFar})`);
      gradient.addColorStop(1, "rgba(14,12,18,1)");
      return gradient;
    };
    quad(wall(-1), shade(1));
    quad(wall(1), shade(1));
    const floor = context.createRadialGradient(endX, endY, 0, endX, endY, reach * 0.6);
    floor.addColorStop(0, "rgba(96,40,44,1)");
    floor.addColorStop(1, "rgba(22,10,14,1)");
    quad([[-1, FLOOR_Y, NEAR_Z], [-1, FLOOR_Y, FAR_Z], [1, FLOOR_Y, FAR_Z], [1, FLOOR_Y, NEAR_Z]], floor);
    const ceiling = context.createRadialGradient(endX, endY, 0, endX, endY, reach * 0.6);
    ceiling.addColorStop(0, "rgba(60,46,48,1)");
    ceiling.addColorStop(1, "rgba(8,8,12,1)");
    quad([[-1, CEILING_Y, NEAR_Z], [-1, CEILING_Y, FAR_Z], [1, CEILING_Y, FAR_Z], [1, CEILING_Y, NEAR_Z]], ceiling);

    // The skirting line along each wall, so the hall reads as a hall.
    for (const side of [-1, 1]) {
      quad([[side, FLOOR_Y - 0.06, NEAR_Z], [side, FLOOR_Y - 0.06, FAR_Z], [side, FLOOR_Y, FAR_Z], [side, FLOOR_Y, NEAR_Z]], "rgba(150,110,90,0.10)");
    }

    // Ceiling lights, each a soft pool; a slow wave of brightness walks toward the end.
    for (let index = 0; index < LIGHTS; index += 1) {
      const z = 1.1 + index * 1.4;
      const wave = reducedMotion.matches ? 0.75 : 0.62 + 0.38 * Math.sin(seconds * 0.55 - index * 0.7);
      const [lx, ly] = project(0, CEILING_Y + 0.01, z);
      const size = Math.max(4, (0.32 * Math.max(width * 0.5, height * 0.32)) / z);
      const pool = context.createRadialGradient(lx, ly, 0, lx, ly, size * 2.4);
      pool.addColorStop(0, rgba(AMBER, 0.55 * wave));
      pool.addColorStop(0.35, rgba(AMBER, 0.12 * wave));
      pool.addColorStop(1, rgba(AMBER, 0));
      context.fillStyle = pool;
      context.fillRect(lx - size * 2.4, ly - size * 2.4, size * 4.8, size * 4.8);
      // and its light on the carpet below
      const [fx, fy] = project(0, FLOOR_Y, z + 0.3);
      const spill = context.createRadialGradient(fx, fy, 0, fx, fy, size * 3);
      spill.addColorStop(0, rgba(AMBER, 0.10 * wave));
      spill.addColorStop(1, rgba(AMBER, 0));
      context.fillStyle = spill;
      context.fillRect(fx - size * 3, fy - size * 3, size * 6, size * 6);
    }

    context.fillStyle = glow;
    context.fillRect(0, 0, width, height);
  }

  function drawDoors(seconds) {
    doors.forEach((door, index) => {
      const side = index % 2 === 0 ? -1 : 1;
      const z0 = 1.6 + Math.floor(index / 2) * 1.5 + (side === 1 ? 0.7 : 0);
      if (z0 > FAR_Z - 1) return;
      const z1 = z0 + DOOR_DEPTH;
      quad([[side, DOOR_TOP_Y, z0], [side, DOOR_TOP_Y, z1], [side, FLOOR_Y, z1], [side, FLOOR_Y, z0]], "rgba(10,8,12,0.92)");
      quad([[side, DOOR_TOP_Y - 0.03, z0 - 0.04], [side, DOOR_TOP_Y - 0.03, z1 + 0.04], [side, DOOR_TOP_Y, z1 + 0.04], [side, DOOR_TOP_Y, z0 - 0.04]], "rgba(150,110,90,0.18)");
      const { light } = door;
      if (light === "dark") return;
      const breathe = reducedMotion.matches ? 1 : light === "needs-you" ? 0.65 + 0.35 * Math.sin(seconds * 1.6 + index) : light === "working" ? 0.8 + 0.2 * Math.sin(seconds * 7 + index * 3) * Math.sin(seconds * 2.3) : 1;
      const color = light === "needs-you" ? ORANGE : AMBER;
      const strength = { "needs-you": 0.95, working: 0.7, idle: 0.22 }[light] ?? 0.2;
      // the line of light under the door, then a soft pool of it on the carpet
      quad([[side, FLOOR_Y - 0.008, z0], [side, FLOOR_Y - 0.008, z1], [side, FLOOR_Y, z1], [side, FLOOR_Y, z0]], rgba(color, 0.8 * strength * breathe));
      const [px, py] = project(side * 0.86, FLOOR_Y, (z0 + z1) / 2);
      const reach = Math.max(10, (0.5 * Math.max(width * 0.5, height * 0.32)) / z0);
      const pool = context.createRadialGradient(px, py, 0, px, py, reach);
      pool.addColorStop(0, rgba(color, 0.42 * strength * breathe));
      pool.addColorStop(1, rgba(color, 0));
      context.fillStyle = pool;
      context.fillRect(px - reach, py - reach, reach * 2, reach * 2);
    });
  }

  function drawMotes(seconds) {
    for (const mote of motes) {
      const drift = reducedMotion.matches ? 0 : seconds * 0.02 * mote.speed;
      const y = ((((mote.y - drift + 0.8) % 1.6) + 1.6) % 1.6) - 0.8;
      const x = mote.x + (reducedMotion.matches ? 0 : Math.sin(seconds * 0.3 + mote.phase) * 0.04);
      const [sx, sy] = project(x, y, mote.z);
      const twinkle = reducedMotion.matches ? 0.5 : 0.35 + 0.35 * Math.sin(seconds * 0.8 + mote.phase);
      context.fillStyle = rgba(AMBER, twinkle * 0.5);
      context.beginPath();
      context.arc(sx, sy, Math.max(0.6, 2.2 / mote.z), 0, Math.PI * 2);
      context.fill();
    }
  }

  function draw(time) {
    if (context === null || width === 0) return;
    const seconds = time / 1000;
    context.setTransform(scale, 0, 0, scale, 0, 0);
    drawHall(seconds);
    drawDoors(seconds);
    drawMotes(seconds);
  }

  let lastDrawn = 0;
  function frame(time) {
    // Slow light needs few frames; twenty a second keeps the battery calm.
    if (!document.hidden && !reducedMotion.matches && time - lastDrawn > FRAME_MS) {
      lastDrawn = time;
      draw(time);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  window.addEventListener("resize", resize);
  reducedMotion.addEventListener("change", () => draw(performance.now()));
  resize();

  return {
    /** One door per project, in the hub's order, lit by its real state. */
    setDoors(list) {
      doors = list.map((place) => ({ project: place.project, light: place.light }));
      if (reducedMotion.matches) draw(performance.now());
    },
    /** The hall's far end sits behind this point, in parts of the screen. */
    setFocus(x, y) {
      if (Math.abs(focus.x - x) < 0.001 && Math.abs(focus.y - y) < 0.001) return;
      focus = { x, y };
      draw(performance.now());
    },
  };
}
