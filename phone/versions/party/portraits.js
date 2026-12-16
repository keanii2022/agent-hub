// Crew portraits as crisp SVG: each member gets their own silhouette, colours
// and chest emblem, so a card reads at a glance at any size. Built with DOM
// calls (no markup strings) because the page's CSP blocks inline styles.

const SVG = "http://www.w3.org/2000/svg";

/** How each crew member looks. `from`/`to` are their card colours. */
const LOOKS = {
  hexx: { hair: "#23232b", body: "#ff7a2f", from: "#ff8a3d", to: "#c2185b", hairStyle: "short", build: "broad", emblem: "hex" },
  sora: { hair: "#8a6fd1", body: "#1fb5a8", from: "#22d3c5", to: "#5b3bd6", hairStyle: "long", build: "narrow", emblem: "drop" },
  maya: { hair: "#3a241a", body: "#6aa338", from: "#9be15d", to: "#0f7a66", hairStyle: "bun", build: "narrow", emblem: "book" },
  carmina: { hair: "#c0392b", body: "#2f6fde", from: "#3fa9ff", to: "#3b2bd6", hairStyle: "spiky", build: "broad", emblem: "lens" },
  mello: { hair: "#e9c46a", body: "#9b59b6", from: "#d36fe0", to: "#3023ae", hairStyle: "long", build: "narrow", emblem: "feather" },
  jig: { hair: "#2d3340", body: "#4b5563", from: "#9aa5bd", to: "#2b2d42", hairStyle: "hood", build: "broad", emblem: "question" },
  mars: { hair: "#e74c3c", body: "#f39c12", from: "#ffb347", to: "#ff3d6e", hairStyle: "spiky", build: "broad", emblem: "bolt" },
  neo: { hair: "#f2f2f2", body: "#2c3e70", from: "#6f7dff", to: "#1a0f8f", hairStyle: "bun", build: "narrow", emblem: "star" },
  "big-bro": { hair: "#151515", body: "#12806a", from: "#1fd1a5", to: "#0b4f73", hairStyle: "cap", build: "broad", emblem: "shield" },
  benjamin: { hair: "#6b4a2b", body: "#2e8b57", from: "#f9d423", to: "#e65c00", hairStyle: "short", build: "broad", emblem: "coin" },
};
LOOKS.c = LOOKS.carmina;

const SPARE = [
  { from: "#ff5f9e", to: "#7b2ff7", body: "#7b2ff7" },
  { from: "#ffa45c", to: "#ff2e63", body: "#ff2e63" },
  { from: "#4facfe", to: "#00b894", body: "#0984e3" },
];
const HAIR_STYLES = ["short", "long", "bun", "spiky"];

function hashOf(text) {
  let hash = 7;
  for (const char of String(text)) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return hash;
}

/** The look for any agent id; members not in LOOKS get a steady look picked from their id. */
export function lookOf(agent) {
  if (LOOKS[agent]) return LOOKS[agent];
  const hash = hashOf(agent);
  const spare = SPARE[hash % SPARE.length];
  return { ...spare, hair: "#2a2030", hairStyle: HAIR_STYLES[(hash >>> 5) % HAIR_STYLES.length], build: hash % 2 ? "broad" : "narrow", emblem: "letter" };
}

function node(tag, attributes = {}, ...children) {
  const made = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) made.setAttribute(key, String(value));
  made.append(...children);
  return made;
}

const SHOULDERS = {
  broad: "M8 152 C8 114 28 100 60 100 C92 100 112 114 112 152Z",
  narrow: "M20 152 C20 117 36 104 60 104 C84 104 100 117 100 152Z",
};

/** Hair drawn behind the head. */
function hairBehind(style, look) {
  if (style === "long") return node("path", { d: "M34 62 C32 28 88 28 86 62 L90 112 L74 106 L76 72 L44 72 L46 106 L30 112Z", fill: look.hair });
  if (style === "hood") return node("path", { d: "M28 70 C26 30 94 30 92 70 L94 104 L26 104Z", fill: look.body, class: "hood" });
  return null;
}

/** Hair drawn over the top of the head. */
function hairFront(style, look) {
  switch (style) {
    case "short":
      return node("path", { d: "M37 64 C33 36 87 34 83 62 C80 50 66 46 58 48 C48 50 40 54 37 64Z", fill: look.hair });
    case "long":
      return node("path", { d: "M37 66 C34 34 86 34 83 66 C78 52 70 44 60 44 C50 44 42 52 37 66Z", fill: look.hair });
    case "bun":
      return node("g", {}, node("circle", { cx: 60, cy: 33, r: 10, fill: look.hair }), node("path", { d: "M37 62 C35 38 85 38 83 62 C78 50 68 46 60 46 C52 46 42 50 37 62Z", fill: look.hair }));
    case "spiky":
      return node("polygon", { points: "36,64 37,44 44,49 45,30 54,42 60,24 66,42 75,30 76,49 83,44 84,64 77,52 43,52", fill: look.hair });
    case "cap":
      return node("g", {}, node("path", { d: "M36 58 C36 32 84 32 84 58Z", fill: look.body }), node("path", { d: "M58 52 L98 55 C98 59 94 61 90 61 L58 59Z", fill: look.hair }), node("circle", { cx: 60, cy: 35, r: 2.5, fill: look.hair }));
    case "hood":
      return node("path", { d: "M30 72 C28 34 92 34 90 72 C86 52 74 42 60 42 C46 42 34 52 30 72Z", fill: look.body, class: "hood-rim" });
    default:
      return null;
  }
}

const GLYPHS = {
  hex: () => [node("polygon", { points: "0,-7 6,-3.5 6,3.5 0,7 -6,3.5 -6,-3.5", fill: "currentColor" }), node("circle", { r: 2.4, fill: "#fff" })],
  drop: () => [node("path", { d: "M0 -7.5 C4 -2 6 1 6 3 A6 6 0 0 1 -6 3 C-6 1 -4 -2 0 -7.5Z", fill: "currentColor" })],
  book: () => [node("path", { d: "M-7 -5 L-1 -4 L-1 6 L-7 5Z M7 -5 L1 -4 L1 6 L7 5Z", fill: "currentColor" })],
  lens: () => [node("circle", { cx: -1.5, cy: -1.5, r: 4, fill: "none", stroke: "currentColor", "stroke-width": 2.4 }), node("path", { d: "M1.5 1.5 L6 6", stroke: "currentColor", "stroke-width": 2.6, "stroke-linecap": "round" })],
  feather: () => [node("path", { d: "M6 -7 C-4 -4 -6 3 -6 8 C-2 3 5 0 6 -7Z", fill: "currentColor" })],
  question: () => [node("text", { x: 0, y: 5.5, "text-anchor": "middle", "font-size": 16, "font-weight": 900, fill: "currentColor" }, "?")],
  bolt: () => [node("path", { d: "M1.5 -8 L-5 1 L0 1 L-2 8 L5 -2 L0 -2Z", fill: "currentColor" })],
  star: () => [node("polygon", { points: "0,-7.5 2.2,-2.4 7.5,-2.4 3.2,1 4.8,6.8 0,3.4 -4.8,6.8 -3.2,1 -7.5,-2.4 -2.2,-2.4", fill: "currentColor" })],
  shield: () => [node("path", { d: "M0 -7.5 L6.5 -4.8 L6.5 0.5 C6.5 4 3.5 6.8 0 8 C-3.5 6.8 -6.5 4 -6.5 0.5 L-6.5 -4.8Z", fill: "currentColor" }), node("path", { d: "M-3 0 L-0.8 2.4 L3.4 -2.4", fill: "none", stroke: "#fff", "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round" })],
  coin: () => [node("circle", { r: 7, fill: "currentColor" }), node("text", { x: 0, y: 4.5, "text-anchor": "middle", "font-size": 12, "font-weight": 900, fill: "#fff" }, "$")],
};

function emblemOf(look, name) {
  const glyph = GLYPHS[look.emblem]?.() ?? [node("text", { x: 0, y: 5.5, "text-anchor": "middle", "font-size": 15, "font-weight": 900, fill: "currentColor" }, String(name ?? "?").slice(0, 1).toUpperCase())];
  return node("g", { transform: "translate(60 128)", class: "emblem", color: look.body }, node("circle", { r: 12, fill: "#fff", "fill-opacity": 0.94 }), ...glyph);
}

/** Mixes two #rrggbb colours: `share` of `other` into `base`. */
function mix(base, other, share) {
  const channels = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  const [one, two] = [channels(base), channels(other)];
  return `#${one.map((value, at) => Math.round(value + (two[at] - value) * share).toString(16).padStart(2, "0")).join("")}`;
}

/** The figure's shapes, all in two fills: one for hair or hat, one for the rest. */
function shapesOf(look, fill, hairFill) {
  const asHair = { ...look, hair: hairFill, body: fill };
  return [
    hairBehind(look.hairStyle, { ...asHair, body: hairFill }),
    node("path", { d: SHOULDERS[look.build] ?? SHOULDERS.broad, fill }),
    node("rect", { x: 51, y: 80, width: 18, height: 24, rx: 7, fill }),
    node("ellipse", { cx: 60, cy: 64, rx: 22, ry: 25, fill }),
    hairFront(look.hairStyle, look.hairStyle === "hood" ? { ...asHair, body: hairFill } : asHair),
  ].filter(Boolean);
}

let made = 0;

/**
 * One member's bust as an <svg>: a bold silhouette in a deep shade of their
 * card colour, hair or hat in their own tone, a rim light down one side and
 * their chest emblem. No face: the shape and emblem are who they are.
 */
export function portraitOf(agent, name) {
  const look = lookOf(agent);
  const id = `p${(made += 1)}`;
  const deep = mix(look.to, "#0d0414", 0.62);
  const hairTone = mix(look.hair, "#0d0414", 0.35);
  const fade = node(
    "linearGradient",
    { id: `${id}-fade`, x1: 0, y1: 0, x2: 0, y2: 1 },
    node("stop", { offset: "0", "stop-color": "#000000", "stop-opacity": 0 }),
    node("stop", { offset: "1", "stop-color": "#000000", "stop-opacity": 0.35 }),
  );
  const figure = node(
    "g",
    { class: "figure" },
    // The rim: the same shapes in light, nudged right and up, peeking out behind the figure.
    node("g", { transform: "translate(2.6 -1.4)", opacity: 0.85 }, ...shapesOf(look, mix(look.from, "#ffffff", 0.55), mix(look.from, "#ffffff", 0.55))),
    ...shapesOf(look, deep, hairTone),
    node("path", { d: SHOULDERS[look.build] ?? SHOULDERS.broad, fill: `url(#${id}-fade)` }),
    emblemOf(look, name),
  );
  return node("svg", { viewBox: "0 0 120 152", class: "portrait", "aria-hidden": "true", focusable: "false" }, node("defs", {}, fade), figure);
}

const ICONS = {
  money: () => [node("circle", { cx: 60, cy: 76, r: 44, fill: "#fff", "fill-opacity": 0.92 }), node("text", { x: 60, y: 98, "text-anchor": "middle", "font-size": 64, "font-weight": 900, fill: "#e65c00" }, "$")],
  fix: () => [
    node("circle", { cx: 60, cy: 76, r: 44, fill: "#fff", "fill-opacity": 0.92 }),
    node("path", { d: "M44 104 L74 74", stroke: "#c2185b", "stroke-width": 12, "stroke-linecap": "round" }),
    node("circle", { cx: 80, cy: 66, r: 16, fill: "#c2185b" }),
    node("circle", { cx: 88, cy: 58, r: 8, fill: "#fff" }),
  ],
  clear: () => [node("circle", { cx: 60, cy: 76, r: 44, fill: "#fff", "fill-opacity": 0.92 }), node("path", { d: "M38 78 L54 94 L84 60", fill: "none", stroke: "#0f7a66", "stroke-width": 12, "stroke-linecap": "round", "stroke-linejoin": "round" })],
};

/** A big round badge for needs that aren't one member's: money, a fix, all clear. */
export function iconOf(kind) {
  return node("svg", { viewBox: "0 0 120 152", class: "portrait icon", "aria-hidden": "true", focusable: "false" }, node("g", { class: "figure" }, ...(ICONS[kind] ?? ICONS.clear)()));
}
