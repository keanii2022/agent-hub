// The crew's bot: a rendered cube-head robot whose face screen shows the eyes
// of whoever is speaking through it. The eyes are an SVG laid onto the
// screen's four corners (bot/bot.json) with a matrix3d, so they sit in the
// render's perspective at any size. Nobody talking: Keani's own soft eyes.

import { make } from "./api.js";
import shape from "./bot-shape.js";
import { lookOf } from "./silhouette.js";

const SVG = "http://www.w3.org/2000/svg";
const SCREEN_W = 100;
const SCREEN_H = 80;
const FLICKER_MS = 260;
const KEANI = "keani";
const still = matchMedia("(prefers-reduced-motion: reduce)");

function svg(tag, attributes = {}, ...children) {
  const made = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) made.setAttribute(key, String(value));
  made.append(...children);
  return made;
}

const pair = (draw) => [svg("g", { class: "eye left" }, draw(32)), svg("g", { class: "eye right" }, draw(68))];

const blush = () => [svg("ellipse", { cx: 18, cy: 58, rx: 8, ry: 4, class: "blush" }), svg("ellipse", { cx: 82, cy: 58, rx: 8, ry: 4, class: "blush" })];

/** Each member's eyes, drawn on a 100x80 screen: soft, rounded and bold enough to read at 40px. */
const EYES = {
  [KEANI]: () => [...pair((x) => svg("ellipse", { cx: x, cy: 40, rx: 9, ry: 12 })), ...blush()],
  hexx: () => pair((x) => svg("g", {}, svg("rect", { x: x - 9, y: 31, width: 18, height: 18, rx: 4 }), svg("rect", { x: x + 2, y: 34, width: 5, height: 5, rx: 1.5, class: "shine" }))),
  jig: () => [svg("g", { class: "eye left" }, svg("rect", { x: 21, y: 37, width: 22, height: 8, rx: 4 })), svg("g", { class: "eye right" }, svg("path", { d: "M57 27 Q68 22 80 27", class: "brow" }), svg("circle", { cx: 68, cy: 43, r: 9 }))],
  mello: () => pair((x) => svg("rect", { x: x - 12, y: 37, width: 24, height: 7, rx: 3.5 })),
  sora: () => [...pair((x) => svg("path", { d: `M${x - 13} 42 Q${x} 26 ${x + 13} 42 Q${x} 52 ${x - 13} 42Z` })), ...blush()],
  neo: () => pair((x) => svg("g", {}, svg("circle", { cx: x, cy: 40, r: 12 }), svg("circle", { cx: x + 4, cy: 36, r: 3.5, class: "shine" }))),
  "big-bro": () => pair((x) => svg("rect", { x: x - 10, y: 31, width: 20, height: 17, rx: 6 })),
  carmina: () => pair((x) => svg("path", { d: `M${x - 12} 44 Q${x} 30 ${x + 12} 44 Q${x} 39 ${x - 12} 44Z` })),
  maya: () => pair((x) => svg("g", { class: "scan" }, svg("circle", { cx: x, cy: 40, r: 10 }), svg("circle", { cx: x + 3, cy: 37, r: 3, class: "shine" }))),
  mars: () => [...pair((x) => svg("g", {}, svg("circle", { cx: x, cy: 40, r: 14 }), svg("circle", { cx: x - 4, cy: 34, r: 4.5, class: "shine" }), svg("circle", { cx: x + 5, cy: 46, r: 2, class: "shine" }))), ...blush()],
  benjamin: () => pair((x) => svg("g", {}, svg("text", { x, y: 51, "text-anchor": "middle", "font-size": 32, "font-weight": 800 }, "$"), svg("circle", { cx: x + 8, cy: 28, r: 3, class: "glint" }))),
};

const colourOf = (who) => (who === KEANI ? "#fff4e8" : lookOf(who).from);

function eyesOf(who) {
  const draw = EYES[who] ?? EYES.neo;
  const eyes = svg("svg", { viewBox: `0 0 ${SCREEN_W} ${SCREEN_H}`, class: "eyes", "aria-hidden": "true", focusable: "false" }, ...draw());
  eyes.dataset.who = EYES[who] ? who : "crew";
  eyes.style.setProperty("--eye", colourOf(who));
  return eyes;
}

/**
 * The projective map from the screen element's own box onto the screen's four
 * corners (top-left, top-right, bottom-right, bottom-left), as a CSS matrix3d.
 */
function matrixOf(corners, width, height) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = corners;
  const dx1 = x1 - x2;
  const dx2 = x3 - x2;
  const dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2;
  const dy2 = y3 - y2;
  const dy3 = y0 - y1 + y2 - y3;
  const under = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / under;
  const h = (dx1 * dy3 - dx3 * dy1) / under;
  const a = x1 - x0 + g * x1;
  const b = x3 - x0 + h * x3;
  const d = y1 - y0 + g * y1;
  const e = y3 - y0 + h * y3;
  return `matrix3d(${[a / width, d / width, 0, g / width, b / height, e / height, 0, h / height, 0, 0, 1, 0, x0, y0, 0, 1].map((value) => +value.toFixed(6)).join(",")})`;
}

/**
 * Frames the picture under object-fit: cover so the face screen sits at
 * `screenAt` of the box's height (and centred across), then says where any
 * point of the picture lands in the box.
 */
function framing(box, image, screenAt) {
  const width = image.naturalWidth || shape.width;
  const height = image.naturalHeight || shape.height;
  // bot.json's corners are in its own pixel size; a render at another size scales with it.
  const unit = width / shape.width;
  const scale = Math.max(box.clientWidth / width, box.clientHeight / height);
  const spareX = box.clientWidth - width * scale;
  const spareY = box.clientHeight - height * scale;
  const middleX = (shape.screen.reduce((sum, [x]) => sum + x, 0) / 4) * unit * scale;
  const middleY = (shape.screen.reduce((sum, [, y]) => sum + y, 0) / 4) * unit * scale;
  const left = Math.min(0, Math.max(spareX, box.clientWidth / 2 - middleX));
  const top = Math.min(0, Math.max(spareY, box.clientHeight * screenAt - middleY));
  image.style.objectPosition = `${spareX === 0 ? 50 : (left / spareX) * 100}% ${spareY === 0 ? 50 : (top / spareY) * 100}%`;
  return (x, y) => [left + x * unit * scale, top + y * unit * scale];
}

/**
 * A bot in a box, its face screen framed at `screenAt` of the box height. Returns the element and `say(who)` to switch whose eyes show.
 */
export function botOf(className, { screenAt = 0.4 } = {}) {
  const box = make("div", `bot ${className}`);
  box.setAttribute("aria-hidden", "true");
  const image = make("img", "bot-picture");
  image.alt = "";
  image.src = new URL("./bot/bot.png", import.meta.url).href;
  const screen = make("div", "bot-screen");
  screen.style.width = `${SCREEN_W}px`;
  screen.style.height = `${SCREEN_H}px`;
  let showing = KEANI;
  screen.append(eyesOf(showing));
  box.append(image, screen);

  const place = () => {
    if (box.clientWidth === 0) return;
    const to = framing(box, image, screenAt);
    screen.style.transform = matrixOf(shape.screen.map(([x, y]) => to(x, y)), SCREEN_W, SCREEN_H);
    box.dataset.placed = "yes";
  };
  image.addEventListener("load", place);
  new ResizeObserver(place).observe(box);

  let flicker = 0;
  function say(who) {
    const next = who ?? KEANI;
    if (next === showing) return;
    showing = next;
    box.dataset.speaker = next;
    clearTimeout(flicker);
    if (still.matches) {
      screen.replaceChildren(eyesOf(next));
      return;
    }
    screen.dataset.flicker = "yes";
    flicker = setTimeout(() => {
      screen.replaceChildren(eyesOf(next));
      flicker = setTimeout(() => delete screen.dataset.flicker, FLICKER_MS / 2);
    }, FLICKER_MS / 2);
  }
  box.dataset.speaker = KEANI;
  return { element: box, say };
}
