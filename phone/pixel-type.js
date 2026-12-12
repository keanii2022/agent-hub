// Headings in the village's own pixel letters (step 61h), drawn as an SVG of
// rects in currentColor so CSS colour and filters still reach them. The real
// words stay in the element, visually hidden, for screen readers, find-in-page
// and anything that reads the text; they show instead when the font lacks a letter.

import { engine } from "/village/index.js";
import { fitPixelText, pixelRunsOf } from "/phone/pixel-look.js";

const SVG = "http://www.w3.org/2000/svg";

/** target -> { text, options, drawnFor }; drawnFor is what the SVG was last drawn for. */
const shown = new WeakMap();
/** The element whose width sets a heading's room -> that heading. */
const headingOf = new WeakMap();
const resized = new ResizeObserver((entries) => {
  for (const entry of entries) {
    const target = headingOf.get(entry.target);
    if (target === undefined || !target.isConnected) resized.unobserve(entry.target);
    else draw(target);
  }
});

/**
 * Shows `text` in `target` in pixel letters, at the biggest of `scales` (whole
 * numbers, biggest first) that fits the room, wrapped at the smallest when none
 * does. Redrawn when `watch` (the target by default) changes size.
 * - scales may be a function of the room, for headings that share a size.
 * - upper: draw it in capitals; the hidden words keep their own case.
 * - align: "start" or "center", for wrapped lines.
 * - label: also name the target with aria-label (for a heading).
 * - roomOf(watch): the CSS pixels across it may take; the watch's width by default.
 */
export function showPixelText(target, text, { scales, upper = false, align = "start", label = false, watch = target, roomOf = (element) => element.clientWidth }) {
  if (!shown.has(target)) {
    headingOf.set(watch, target);
    resized.observe(watch);
  }
  shown.set(target, { text, options: { scales, upper, align, watch, roomOf }, drawnFor: shown.get(target)?.drawnFor ?? null });
  if (label) target.setAttribute("aria-label", text);
  draw(target);
}

function draw(target) {
  const state = shown.get(target);
  const { text, options } = state;
  const room = Math.floor(options.roomOf(options.watch));
  const scales = typeof options.scales === "function" ? options.scales(room) : options.scales;
  const drawnFor = `${room}\n${scales}\n${text}`;
  if (state.drawnFor === drawnFor) return;
  state.drawnFor = drawnFor;
  const words = document.createElement("span");
  words.className = "pixel-words";
  words.textContent = text;
  const drawn = options.upper ? text.toUpperCase() : text;
  // The font has no CJK, Arabic, emoji and the like; rather than a row of hollow boxes, such a name shows as plain text in the heading's own font.
  if (![...drawn].every((letter) => /\s/.test(letter) || engine.hasGlyph(letter))) {
    words.classList.add("pixel-fallback");
    target.replaceChildren(words);
    return;
  }
  // A hidden screen has no width yet; the ResizeObserver draws it once shown.
  if (room <= 0) {
    target.replaceChildren(words);
    return;
  }
  const { scale, lines } = fitPixelText(engine, drawn, room, scales);
  target.replaceChildren(words, pixelSvgOf(pixelRunsOf(engine, lines, options.align), scale));
}

function pixelSvgOf({ width, height, runs }, scale) {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", "pixel-letters");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("width", String(width * scale));
  svg.setAttribute("height", String(height * scale));
  svg.setAttribute("shape-rendering", "crispEdges");
  svg.setAttribute("fill", "currentColor");
  for (const run of runs) {
    const rect = document.createElementNS(SVG, "rect");
    rect.setAttribute("x", String(run.x));
    rect.setAttribute("y", String(run.y));
    rect.setAttribute("width", String(run.width));
    rect.setAttribute("height", "1");
    svg.append(rect);
  }
  return svg;
}
