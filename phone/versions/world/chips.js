// Finished work floating around the glow as small dark pills with an orange
// check. A chip that arrives grows in; one that's done fades out; each one
// drifts on its own slow loop. Tap one to open what it's about.

import { make } from "./glass.js";

// Where chips sit, as their left and top in parts of the chip field. On a
// phone the field is the space under the button and chips stagger down it,
// so each one has room for its whole line; wide screens ring the glow.
const PHONE_SPOTS = [[0.02, 0.0], [0.1, 0.2], [0.04, 0.4], [0.12, 0.6], [0.0, 0.8]];
const WIDE_SPOTS = [
  [0.04, 0.1], [0.6, 0.04], [0.66, 0.34], [0.02, 0.4], [0.1, 0.7], [0.62, 0.66],
  [0.3, 0.9], [0.74, 0.86], [0.28, 0.0], [0.8, 0.18], [0.84, 0.52], [0.0, 0.88],
];
const LEAVING_MS = 600;

export function startChips(root) {
  const shown = new Map();
  const wide = window.matchMedia("(min-width: 900px)");

  function chipOf(chip) {
    const element = make(chip.onTap === null ? "p" : "button", `chip chip-${chip.kind}`);
    if (chip.onTap !== null) {
      element.type = "button";
      element.addEventListener("click", () => shown.get(chip.key)?.onTap?.());
    }
    const mark = make("span", "chip-mark");
    mark.setAttribute("aria-hidden", "true");
    element.append(mark, make("span", "chip-words", chip.words));
    element.style.setProperty("--drift", `${14 + (shown.size % 5) * 3}s`);
    element.style.setProperty("--delay", `${-((shown.size * 2.3) % 9)}s`);
    return element;
  }

  /** `chips` is the whole set to show now: [{ key, words, kind, onTap|null }], most wanted first. */
  function show(chips) {
    const spots = wide.matches ? WIDE_SPOTS : PHONE_SPOTS;
    const room = spots.length;
    const wanted = chips.slice(0, room);
    const keys = new Set(wanted.map((chip) => chip.key));
    for (const [key, entry] of shown) {
      if (keys.has(key)) continue;
      shown.delete(key);
      entry.element.dataset.leaving = "yes";
      setTimeout(() => entry.element.remove(), LEAVING_MS);
    }
    const taken = new Set([...shown.values()].map((entry) => entry.spot));
    for (const chip of wanted) {
      const entry = shown.get(chip.key);
      if (entry !== undefined) {
        entry.onTap = chip.onTap;
        continue;
      }
      const spot = [...Array(room).keys()].find((index) => !taken.has(index));
      if (spot === undefined) continue;
      taken.add(spot);
      const element = chipOf(chip);
      element.style.left = `${spots[spot][0] * 100}%`;
      element.style.top = `${spots[spot][1] * 100}%`;
      shown.set(chip.key, { element, spot, onTap: chip.onTap });
      root.append(element);
    }
  }

  return { show };
}
