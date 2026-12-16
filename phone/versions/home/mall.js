// The backdrop: an empty mall at night, drawn as one perspective SVG. A hall
// of shut storefronts, fluorescent panels receding in rows, a glossy tiled
// floor that mirrors them, a dim vending machine down the far end, and one
// tiny green status light that softly blinks. It's decoration: it never stands in for activity.

const SVG = "http://www.w3.org/2000/svg";
const WIDE = 1000;
const HIGH = 1000;
const FOCAL = 430;
const HORIZON = 300;
const FLOOR = -1;
const CEILING = 1.15;
const HALF = 1.45;
const NEAR = 0.55;
const FAR = 44;

function node(tag, attributes = {}, ...children) {
  const made = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) made.setAttribute(key, String(value));
  made.append(...children);
  return made;
}

/** A point in the hall (x across, y up, z away from you) on the picture. */
const at = (x, y, z) => [WIDE / 2 + (FOCAL * x) / z, HORIZON - (FOCAL * y) / z];
const shape = (points, attributes) => node("polygon", { points: points.map((point) => at(...point).map((value) => value.toFixed(1)).join(",")).join(" "), ...attributes });
const line = (from, to, attributes) => {
  const [x1, y1] = at(...from);
  const [x2, y2] = at(...to);
  return node("line", { x1: x1.toFixed(1), y1: y1.toFixed(1), x2: x2.toFixed(1), y2: y2.toFixed(1), ...attributes });
};

function gradient(id, stops, { x2 = 0, y2 = 1 } = {}) {
  return node("linearGradient", { id, x1: 0, y1: 0, x2, y2 }, ...stops.map(([offset, colour, opacity = 1]) => node("stop", { offset, "stop-color": colour, "stop-opacity": opacity })));
}

const fade = (z) => Math.max(0.12, 1 - z / (FAR * 0.85));

function grid(y, step, until, colour, opacity) {
  const lines = [];
  for (let x = -HALF; x <= HALF + 0.001; x += step) lines.push(line([x, y, NEAR], [x, y, FAR], { stroke: colour, "stroke-opacity": opacity, "stroke-width": 1 }));
  for (let z = NEAR + step; z < until; z += step) lines.push(line([-HALF, y, z], [HALF, y, z], { stroke: colour, "stroke-opacity": opacity * fade(z), "stroke-width": z < 3 ? 1.4 : 0.8 }));
  return node("g", {}, ...lines);
}

/** Shopfronts down one wall: shut grilles, dark glass, pillars between. */
function wall(side) {
  const x = side * HALF;
  const parts = [shape([[x, FLOOR, NEAR], [x, CEILING, NEAR], [x, CEILING, FAR], [x, FLOOR, FAR]], { fill: `url(#wall-${side < 0 ? "l" : "r"})` })];
  let z = NEAR + 0.3;
  let shop = side < 0 ? 0 : 1;
  while (z < FAR - 2) {
    const depth = 2.6;
    const shut = shop % 3 !== 1;
    parts.push(shape([[x, FLOOR, z], [x, 0.62, z], [x, 0.62, z + depth], [x, FLOOR, z + depth]], { fill: shut ? "#181c1e" : "#090a0a", "fill-opacity": fade(z) }));
    if (shut) for (let y = FLOOR + 0.1; y < 0.6; y += 0.11) parts.push(line([x, y, z], [x, y, z + depth], { stroke: "#2d3336", "stroke-opacity": 0.55 * fade(z), "stroke-width": 0.8 }));
    else parts.push(shape([[x, -0.2, z + 0.4], [x, 0.3, z + 0.4], [x, 0.3, z + 1.2], [x, -0.2, z + 1.2]], { fill: "#1a2023", "fill-opacity": 0.5 * fade(z) }));
    parts.push(shape([[x, FLOOR, z + depth], [x, CEILING, z + depth], [x, CEILING, z + depth + 0.35], [x, FLOOR, z + depth + 0.35]], { fill: "#31373a", "fill-opacity": 0.55 * fade(z) }));
    z += depth + 0.35;
    shop += 1;
  }
  return node("g", {}, ...parts);
}

function lights() {
  const panels = [];
  const glows = [];
  const mirrored = [];
  let row = 0;
  for (let z = 1.6; z < FAR; z += 2.4) {
    for (const [left, right] of [
      [-0.95, -0.5],
      [0.5, 0.95],
    ]) {
      const corners = [[left, CEILING, z], [right, CEILING, z], [right, CEILING, z + 0.85], [left, CEILING, z + 0.85]];
      const flicker = row === 5 && left > 0;
      panels.push(shape(corners, { fill: "#3f474b", "fill-opacity": 0.35 * fade(z), class: flicker ? "flicker" : "" }));
      glows.push(shape(corners, { fill: "#5a666b", "fill-opacity": 0.12 * fade(z) }));
      // On wet-looking tile the panel shows again below the floor line, stretched toward you.
      const low = 2 * FLOOR - CEILING;
      mirrored.push(shape([[left, low, z - 0.5], [right, low, z - 0.5], [right, low, z + 1.6], [left, low, z + 1.6]], { fill: "#5a666b", "fill-opacity": 0.05 * fade(z) }));
    }
    row += 1;
  }
  return { panels: node("g", {}, ...panels), glows: node("g", { filter: "url(#bloom)" }, ...glows), mirrored: node("g", { filter: "url(#smear)" }, ...mirrored) };
}

/** A tiny green status light high on the right wall, above the headline: the room's one sign of life. */
function statusLight() {
  const [x, y] = at(1.4, 1.0, 3.5);
  return node("g", { class: "status" },
    node("circle", { cx: x.toFixed(1), cy: y.toFixed(1), r: 7, fill: "#8fb89a", "fill-opacity": 0.35, filter: "url(#bloom)" }),
    node("circle", { cx: x.toFixed(1), cy: y.toFixed(1), r: 2.4, fill: "#8fb89a" }));
}

/** The one light left on after close: a drinks machine left humming, cold and dim, against the right wall, far down. */
function vendingMachine() {
  const z = 6.5;
  const left = 0.6;
  const right = 1.1;
  const back = 0.7;
  const top = 0.32;
  const face = shape([[left, FLOOR, z], [left, top, z], [right, top, z], [right, FLOOR, z]], { fill: "#1c2326" });
  const side = shape([[left, FLOOR, z], [left, top, z], [left, top, z + back], [left, FLOOR, z + back]], { fill: "#0f1416" });
  const window = shape([[left + 0.07, -0.05, z], [left + 0.07, top - 0.08, z], [right - 0.16, top - 0.08, z], [right - 0.16, -0.05, z]], { fill: "#b9c8cc", "fill-opacity": 0.5 });
  const buttons = shape([[right - 0.12, -0.3, z], [right - 0.12, top - 0.08, z], [right - 0.05, top - 0.08, z], [right - 0.05, -0.3, z]], { fill: "#6f7d82", "fill-opacity": 0.6 });
  const slot = shape([[left + 0.1, -0.85, z], [left + 0.1, -0.68, z], [right - 0.2, -0.68, z], [right - 0.2, -0.85, z]], { fill: "#070909" });
  const halo = shape([[left - 0.3, FLOOR, z], [left - 0.3, top + 0.35, z], [right + 0.3, top + 0.35, z], [right + 0.3, FLOOR, z]], { fill: "#9fb2ba", "fill-opacity": 0.08, filter: "url(#bloom)" });
  const pool = shape([[left - 0.2, 2 * FLOOR - top, z - 1.5], [right + 0.2, 2 * FLOOR - top, z - 1.5], [right, FLOOR, z], [left, FLOOR, z]], { fill: "#9fb2ba", "fill-opacity": 0.1, filter: "url(#smear)" });
  return node("g", { class: "machine" }, halo, pool, side, face, window, buttons, slot);
}

export function mallOf() {
  const { panels, glows, mirrored } = lights();
  const defs = node(
    "defs",
    {},
    gradient("ceiling", [["0", "#050505"], ["1", "#161a1c"]]),
    gradient("floor", [["0", "#1f2629"], ["0.35", "#111517"], ["1", "#060708"]]),
    gradient("wall-l", [["0", "#070707"], ["1", "#1b2023"]], { x2: 1, y2: 0 }),
    gradient("wall-r", [["0", "#1b2023"], ["1", "#070707"]], { x2: 1, y2: 0 }),
    node("radialGradient", { id: "haze", cx: 0.5, cy: HORIZON / HIGH, r: 0.32 }, node("stop", { offset: "0", "stop-color": "#9fb2ba", "stop-opacity": 0.05 }), node("stop", { offset: "1", "stop-color": "#9fb2ba", "stop-opacity": 0 })),
    node("radialGradient", { id: "dark-edges", cx: 0.5, cy: 0.5, r: 0.75 }, node("stop", { offset: "0.55", "stop-color": "#050607", "stop-opacity": 0 }), node("stop", { offset: "1", "stop-color": "#050505", "stop-opacity": 0.9 })),
    node("filter", { id: "bloom", x: "-50%", y: "-50%", width: "200%", height: "200%" }, node("feGaussianBlur", { stdDeviation: 7 })),
    node("filter", { id: "smear", x: "-30%", y: "-30%", width: "160%", height: "160%" }, node("feGaussianBlur", { stdDeviation: "3 10" })),
  );
  const far = at(0, 0, FAR);
  return node(
    "svg",
    { class: "mall", viewBox: `0 0 ${WIDE} ${HIGH}`, preserveAspectRatio: "xMidYMin slice", "aria-hidden": "true", focusable: "false" },
    defs,
    node("rect", { width: WIDE, height: HIGH, fill: "#0a0c0d" }),
    shape([[-HALF, CEILING, NEAR], [HALF, CEILING, NEAR], [HALF, CEILING, FAR], [-HALF, CEILING, FAR]], { fill: "url(#ceiling)" }),
    shape([[-HALF, FLOOR, NEAR], [HALF, FLOOR, NEAR], [HALF, FLOOR, FAR], [-HALF, FLOOR, FAR]], { fill: "url(#floor)" }),
    grid(FLOOR, 0.24, 18, "#111619", 0.55),
    grid(CEILING, 0.48, 20, "#0c0f10", 0.4),
    wall(-1),
    wall(1),
    shape([[-HALF, FLOOR, FAR], [-HALF, CEILING, FAR], [HALF, CEILING, FAR], [HALF, FLOOR, FAR]], { fill: "#15191b" }),
    node("rect", { x: far[0] - 6, y: far[1] - 4, width: 12, height: 14, fill: "#2e3538", "fill-opacity": 0.6 }),
    mirrored,
    glows,
    panels,
    vendingMachine(),
    statusLight(),
    node("rect", { width: WIDE, height: HIGH, fill: "url(#haze)" }),
    node("rect", { width: WIDE, height: HIGH, fill: "url(#dark-edges)" }),
  );
}
