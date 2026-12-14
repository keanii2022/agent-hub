/* The hub's colour themes (step 76i): each swaps the accent and the sliding rainbow; status colours (magenta needs-you, amber, green wins) never change. */

export const THEME_KEY = "agent-hub-theme";

export const THEMES = {
  rainbow: { name: "Rainbow", accent: "#2de2e6", stops: ["#ff2bd6", "#9b5cff", "#3d7bff", "#2de2e6", "#39ff88", "#ffe14d"] },
  matrix: { name: "Matrix", accent: "#39ff88", stops: ["#0f7a3a", "#1fd16a", "#9dffc4", "#39ff88", "#13a34e", "#5dff9f"] },
  synthwave: { name: "Synthwave", accent: "#c77dff", stops: ["#7b2cff", "#c77dff", "#ff6ec7", "#ff9e5e", "#ff6ec7", "#9b5cff"] },
  ice: { name: "Ice", accent: "#8ef6ff", stops: ["#2de2e6", "#bff8ff", "#ffffff", "#7fd8ff", "#3d7bff", "#8ef6ff"] },
  ember: { name: "Ember", accent: "#ffb020", stops: ["#ff3b1f", "#ff7a1a", "#ffb020", "#ffd166", "#ff7a1a", "#d62828"] },
  mono: { name: "Mono", accent: "#e8e8e8", stops: ["#5a5a5a", "#9a9a9a", "#e8e8e8", "#ffffff", "#bdbdbd", "#7a7a7a"] },
};

export const DEFAULT_THEME = "rainbow";

/** A saved value we don't know (old, typed by hand, broken) falls back to the default. */
export function themeOf(saved) {
  return typeof saved === "string" && Object.hasOwn(THEMES, saved) ? saved : DEFAULT_THEME;
}

/** One loop that ends where it starts, so the slide never jumps. */
export function rainbowOf(theme) {
  const { stops } = THEMES[themeOf(theme)];
  return `linear-gradient(90deg, ${[...stops, stops[0]].join(", ")})`;
}

function savedTheme() {
  try {
    return themeOf(localStorage.getItem(THEME_KEY));
  } catch {
    return DEFAULT_THEME;
  }
}

/** Paints the page in `theme`: CSS variables for edges and bars, and the SVG stops that fill the house titles. */
export function applyTheme(theme) {
  const chosen = themeOf(theme);
  const { accent, stops } = THEMES[chosen];
  const root = document.documentElement;
  root.dataset.theme = chosen;
  root.style.setProperty("--rainbow", rainbowOf(chosen));
  root.style.setProperty("--theme-accent", accent);
  const loop = [...stops, stops[0]];
  for (const gradient of document.querySelectorAll(".rainbow-defs linearGradient")) {
    gradient.querySelectorAll("stop").forEach((stop, index) => stop.setAttribute("stop-color", loop[index] ?? loop[loop.length - 1]));
  }
  return chosen;
}

/** The swatch row in the street's "⋯" menu. Tapping one switches at once and remembers it. */
export function startThemePicker(menu) {
  let current = applyTheme(savedTheme());
  const row = document.createElement("div");
  row.className = "theme-row";
  const label = document.createElement("p");
  label.className = "theme-label";
  const swatches = document.createElement("div");
  swatches.className = "theme-swatches";
  swatches.setAttribute("role", "radiogroup");
  swatches.setAttribute("aria-label", "Theme");

  const buttons = Object.entries(THEMES).map(([id, theme]) => {
    const swatch = document.createElement("button");
    swatch.type = "button";
    swatch.className = "theme-swatch";
    swatch.dataset.theme = id;
    swatch.setAttribute("role", "radio");
    swatch.setAttribute("aria-label", theme.name);
    swatch.title = theme.name;
    swatch.style.setProperty("--swatch", rainbowOf(id));
    const tile = document.createElement("span");
    tile.className = "theme-tile";
    tile.setAttribute("aria-hidden", "true");
    const name = document.createElement("span");
    name.className = "theme-name";
    name.textContent = theme.name;
    name.setAttribute("aria-hidden", "true");
    swatch.append(tile, name);
    swatch.addEventListener("click", () => choose(id));
    return swatch;
  });

  function show() {
    label.textContent = `Theme · ${THEMES[current].name}`;
    for (const swatch of buttons) swatch.setAttribute("aria-checked", String(swatch.dataset.theme === current));
  }

  function choose(id) {
    current = applyTheme(id);
    try {
      localStorage.setItem(THEME_KEY, current);
    } catch {
      // Private mode can refuse storage; the theme still applies for this visit.
    }
    show();
  }

  swatches.append(...buttons);
  row.append(label, swatches);
  menu.append(row);
  show();
  return { choose, get current() { return current; } };
}
