// The tools' icons: thin-line SVGs on a 24-unit grid, drawn in currentColor so CSS
// colours them. The village keeps its pixel art; these are only for the controls.

const SVG = "http://www.w3.org/2000/svg";

const DOTS = (points) => points.map(([x, y]) => `M${x} ${y}h.01`).join("");

/** Each icon is a list of [tag, attributes]; a "dots" path is drawn with a fat round pen so it reads as dots. */
const ICONS = {
  back: [["path", { d: "M15 5l-7 7 7 7" }]],
  send: [["path", { d: "M12 19V5M6 11l6-6 6 6" }]],
  stop: [["rect", { x: 7, y: 7, width: 10, height: 10, rx: 2, class: "solid" }]],
  chevron: [["path", { d: "M9.5 6l6 6-6 6" }]],
  close: [["path", { d: "M6.5 6.5l11 11M17.5 6.5l-11 11" }]],
  allow: [["path", { d: "M5 12.5l4.5 4.5L19 7.5" }]],
  ask: [["circle", { cx: 12, cy: 12, r: 9 }], ["path", { d: "M12 7.5v5.5" }], ["path", { d: DOTS([[12, 16.5]]), class: "dots" }]],
  more: [["path", { d: DOTS([[5.5, 12], [12, 12], [18.5, 12]]), class: "dots" }]],
  next: [["path", { d: "M6 6.5v11l8.5-5.5z" }], ["path", { d: "M18 6v12" }]],
  left: [["path", { d: "M9.5 6.5H20M9.5 12H20M9.5 17.5H20" }], ["path", { d: DOTS([[4.5, 6.5], [4.5, 12], [4.5, 17.5]]), class: "dots" }]],
  commit: [["circle", { cx: 12, cy: 12, r: 3.5 }], ["path", { d: "M3 12h5.5M15.5 12H21" }]],
  phone: [["rect", { x: 6.5, y: 2.5, width: 11, height: 19, rx: 3 }], ["path", { d: "M10.5 18.5h3" }]],
  parallel: [["path", { d: "M3.5 12H9c3.5 0 4-5 9-5M9 12c3.5 0 4 5 9 5M15.5 4.5L18 7l-2.5 2.5M15.5 14.5L18 17l-2.5 2.5" }]],
  resume: [["path", { d: "M8 5.5v13l10.5-6.5z" }]],
  play: [["path", { d: "M8 5.5v13l10.5-6.5z" }]],
  mail: [["rect", { x: 3, y: 5.5, width: 18, height: 13, rx: 3 }], ["path", { d: "M3.5 7.5l8.5 6 8.5-6" }]],
  music: [["path", { d: "M9 17.5V6l10-2v11.5" }], ["circle", { cx: 6.5, cy: 17.5, r: 2.5 }], ["circle", { cx: 16.5, cy: 15.5, r: 2.5 }]],
  "speaker-off": [["path", { d: "M4 9.5h3.5L12 5.5v13l-4.5-4H4z" }], ["path", { d: "M16 9.5l5 5M21 9.5l-5 5" }]],
  "speaker-low": [["path", { d: "M4 9.5h3.5L12 5.5v13l-4.5-4H4z" }], ["path", { d: "M15.5 9.5a3.5 3.5 0 0 1 0 5" }]],
  "speaker-high": [["path", { d: "M4 9.5h3.5L12 5.5v13l-4.5-4H4z" }], ["path", { d: "M15.5 9.5a3.5 3.5 0 0 1 0 5M18 7a7 7 0 0 1 0 10" }]],
  bell: [["path", { d: "M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z" }], ["path", { d: "M10 20.5a2 2 0 0 0 4 0" }]],
  lock: [["rect", { x: 5, y: 10.5, width: 14, height: 10, rx: 2.5 }], ["path", { d: "M8 10.5V8a4 4 0 0 1 8 0v2.5" }]],
  space: [["path", { d: "M19.5 4.5L13 11" }], ["path", { d: "M13 11l-4-1.5-5.5 7.5 3.5 3.5 7.5-5.5z" }], ["path", { d: "M7.5 14l2.5 2.5" }]],
  mic: [["rect", { x: 9, y: 3, width: 6, height: 11, rx: 3 }], ["path", { d: "M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" }]],
  call: [["path", { d: "M6.6 3.5h2.8l1.5 4-2 1.3a11 11 0 0 0 6.3 6.3l1.3-2 4 1.5v2.8a2 2 0 0 1-2.2 2A17 17 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2z" }]],
  picture: [["rect", { x: 3, y: 4.5, width: 18, height: 15, rx: 3 }], ["circle", { cx: 8.5, cy: 9.5, r: 1.5 }], ["path", { d: "M20.5 15.5l-4.5-4.5-9 8.5" }]],
  ledger: [["path", { d: "M4 6h12M4 12h7M4 18h15" }]],
  terminal: [["path", { d: "M5 7l4.5 5L5 17M12.5 17H19" }]],
  book: [["path", { d: "M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5zM12 6.5v13" }]],
};

/** The speaker icon for a volume from 0 to 100. */
export const speakerIconAt = (volume) => (volume === 0 ? "speaker-off" : volume <= 50 ? "speaker-low" : "speaker-high");

/** One icon in a span.glyph, hidden from screen readers so the button's own name speaks. */
export function lineIcon(name) {
  const box = document.createElement("span");
  box.className = "glyph";
  box.dataset.icon = name;
  box.setAttribute("aria-hidden", "true");
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("focusable", "false");
  for (const [tag, attributes] of ICONS[name] ?? ICONS.more) {
    const shape = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attributes)) shape.setAttribute(key, String(value));
    svg.append(shape);
  }
  box.append(svg);
  return box;
}
