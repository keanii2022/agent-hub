// The typing pulse: the composer's border breathes in a narrow band of the village's neon
// (sign cyan, pink, lamp, crew green) while the owner types, and a little on the panel edge.
// Speed sets the tempo, Space lands a "word done" beat, a held Shift slows it to a long breath,
// Backspace dips cool, a send sweeps the band once round. Past RAINBOW_WPM the border spins the band.
// Plain JS with no framework, so the phone page can use it too: it only sets data attributes and
// CSS custom properties on the panel; each page styles them its own way. Nothing runs between keys
// except one settle timer, and prefers-reduced-motion turns it off.

export const WPM_WINDOW_MS = 3000;
export const RAINBOW_WPM = 75;
/** How long after the last key the border is back to plain glass. */
export const SETTLE_MS = 900;
export const SWEEP_MS = 800;
/** The band the hue drifts through, as palette names; it wraps from green back to cyan. */
export const PULSE_BAND = ["cyan", "pink", "lamp", "grass"];
const ATTACK_MS = 70;
const DRIFT_PER_KEY = 0.012;
const DRIFT_PER_WORD = 0.07;

/** Words per minute over the last few seconds (five letters a word), and the key times still inside that window. */
export function liveWpmOf(keyTimes, now) {
  const recent = keyTimes.filter((time) => now - time <= WPM_WINDOW_MS);
  return { wpm: Math.round(recent.length / 5 / (WPM_WINDOW_MS / 60000)), recent };
}

function rgbOf(hex) {
  return [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
}

/** The band's colour at `drift` (0 to 1, wrapping), blended between its neighbouring stops, as [r, g, b]. */
export function bandColourOf(palette, drift) {
  const stops = PULSE_BAND.map((name) => rgbOf(palette[name]));
  const along = (((drift % 1) + 1) % 1) * stops.length;
  const from = Math.floor(along);
  const mix = along - from;
  const [a, b] = [stops[from % stops.length], stops[(from + 1) % stops.length]];
  return a.map((value, at) => Math.round(value + (b[at] - value) * mix));
}

/**
 * One key's beat. `glow` is the blur in px, `strength` how bright (0 to 1), `releaseMs` how long it
 * takes to fade, `drift` how far the hue moves on, `cool` a dip toward cyan.
 * Faster typing gives tighter, brighter beats; a held Shift a longer, softer one.
 */
export function beatOf({ key, wpm, shiftHeld }) {
  const pace = Math.min(wpm, 100) / 100;
  let beat = { glow: 10 + 8 * pace, strength: 0.4 + 0.35 * pace, releaseMs: Math.round(320 - 180 * pace), drift: DRIFT_PER_KEY, cool: false };
  if (key === " ") beat = { ...beat, glow: beat.glow + 6, strength: Math.min(1, beat.strength + 0.2), releaseMs: beat.releaseMs + 80, drift: DRIFT_PER_WORD };
  if (key === "Backspace" || key === "Delete") beat = { glow: 8, strength: 0.28, releaseMs: 160, drift: -DRIFT_PER_KEY, cool: true };
  if (shiftHeld) beat = { ...beat, glow: beat.glow + 8, strength: beat.strength * 0.65, releaseMs: Math.max(600, beat.releaseMs * 2.4) };
  return beat;
}

function reducedMotion(view) {
  return view?.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

/**
 * Wires the pulse to a text box. On `panel` it sets data-typing / data-beat / data-held /
 * data-rainbow / data-sweep and --pulse-colour, --pulse-glow, --pulse-glow-colour, --pulse-edge, --pulse-ms.
 * Returns `sweep()` for a send and `settle()` to calm it at once.
 */
export function startTypingPulse({ field, panel, palette, now = () => Date.now(), timers = globalThis }) {
  const view = field.ownerDocument?.defaultView ?? globalThis;
  let keyTimes = [];
  let drift = 0;
  let shiftHeld = false;
  let releaseTimer = null;
  let settleTimer = null;
  let sweepTimer = null;
  let softKeyPending = false;

  const set = (name, value) => panel.style.setProperty(name, value);
  const flag = (name, on) => {
    if (on) panel.dataset[name] = "yes";
    else delete panel.dataset[name];
  };

  function glowWith(rgb, { glow, strength, ms }) {
    set("--pulse-colour", `rgb(${rgb.join(", ")})`);
    set("--pulse-glow", `${Math.round(glow)}px`);
    set("--pulse-glow-colour", `rgba(${rgb.join(", ")}, ${strength.toFixed(2)})`);
    set("--pulse-edge", `rgba(${rgb.join(", ")}, ${(strength * 0.45).toFixed(2)})`);
    set("--pulse-ms", `${Math.round(ms)}ms`);
  }

  function settle() {
    for (const timer of [releaseTimer, settleTimer, sweepTimer]) timers.clearTimeout(timer);
    releaseTimer = settleTimer = sweepTimer = null;
    keyTimes = [];
    shiftHeld = false;
    for (const name of ["typing", "beat", "held", "rainbow", "sweep"]) flag(name, false);
    set("--pulse-ms", "400ms");
    set("--pulse-edge", "transparent");
  }

  function keepAlive() {
    timers.clearTimeout(settleTimer);
    settleTimer = timers.setTimeout(settle, SETTLE_MS);
  }

  function pulse(beat, wpm) {
    drift += beat.drift;
    const rgb = beat.cool ? bandColourOf(palette, 0).map((value, at) => Math.round(value * 0.7 + rgbOf(palette.night)[at] * 0.3)) : bandColourOf(palette, drift);
    flag("typing", true);
    flag("rainbow", wpm >= RAINBOW_WPM);
    flag("beat", true);
    glowWith(rgb, { glow: beat.glow, strength: beat.strength, ms: ATTACK_MS });
    timers.clearTimeout(releaseTimer);
    releaseTimer = timers.setTimeout(() => {
      flag("beat", false);
      // The rest between beats: the same colour, dimmer, fading over the beat's release.
      glowWith(rgb, { glow: beat.glow * 0.6, strength: beat.strength * 0.35, ms: beat.releaseMs });
    }, ATTACK_MS);
    keepAlive();
  }

  function onKeyDown(event) {
    if (reducedMotion(view) || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    // Android soft keyboards send "Unidentified" here; the input event that follows says what it was.
    if (event.key === "Unidentified") {
      softKeyPending = true;
      return;
    }
    if (event.key === "Shift") {
      if (event.repeat || shiftHeld) return;
      shiftHeld = true;
      flag("held", true);
      pulse(beatOf({ key: "Shift", wpm: liveWpmOf(keyTimes, now()).wpm, shiftHeld: true }), 0);
      return;
    }
    // A send sweeps instead (see sweep), from the form, so a click on Send does it too.
    if (event.key === "Enter" && !event.shiftKey) return;
    const counts = event.key.length === 1 || event.key === "Enter";
    if (!counts && event.key !== "Backspace" && event.key !== "Delete") return;
    beatFor(event.key, counts);
  }

  function beatFor(key, counts) {
    if (counts) keyTimes.push(now());
    const { wpm, recent } = liveWpmOf(keyTimes, now());
    keyTimes = recent;
    pulse(beatOf({ key, wpm, shiftHeld }), wpm);
  }

  function onInput(event) {
    if (!softKeyPending) return;
    softKeyPending = false;
    if (reducedMotion(view)) return;
    if (event.inputType?.startsWith("delete")) beatFor("Backspace", false);
    else if (typeof event.data === "string" && event.data !== "") beatFor(event.data.endsWith(" ") ? " " : event.data.slice(-1), true);
  }

  function onKeyUp(event) {
    if (event.key !== "Shift" || !shiftHeld) return;
    shiftHeld = false;
    flag("held", false);
  }

  function sweep() {
    if (reducedMotion(view)) return;
    settle();
    flag("sweep", true);
    glowWith(bandColourOf(palette, drift), { glow: 22, strength: 0.7, ms: ATTACK_MS });
    sweepTimer = timers.setTimeout(settle, SWEEP_MS);
  }

  field.addEventListener("keydown", onKeyDown);
  field.addEventListener("keyup", onKeyUp);
  field.addEventListener("input", onInput);
  field.addEventListener("blur", settle);
  settle();
  return {
    sweep,
    settle,
    stop() {
      settle();
      field.removeEventListener("keydown", onKeyDown);
      field.removeEventListener("keyup", onKeyUp);
      field.removeEventListener("input", onInput);
      field.removeEventListener("blur", settle);
    },
  };
}
