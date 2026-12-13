// The build soundtrack (step 76a): music so the owner can hear the crew working, set with one intensity bar.
// Far left is silence; dragging right goes calm to intense through the stops, crossfading the two neighbours
// between them. Village is the widget's own ambient loop; every other stop is original music made live with Web
// Audio. Each builds up while houses are busy and strips back to a bed when they go quiet, with one-off hits for
// edits, runs, tests, commits and asks. The crew's news comes as "crew-activity" events (phone/crew-activity.js);
// without them the groove plays one layer short of full.

export const STOPS = ["off", "village", "rain", "chill", "noir", "focus", "ultra"];
export const MODE_NAMES = { off: "Off", village: "Village", chill: "Chill", rain: "Night Rain", focus: "Focus", noir: "Cyber Noir", ultra: "ULTRA BUILD" };
export const MODE_LINES = {
  off: "silence",
  village: "the original",
  chill: "lo-fi drift",
  rain: "rain on the glass",
  focus: "dark synthwave",
  noir: "slow neon trip-hop",
  ultra: "versus stage",
};
export const LEVEL_KEY = "agent-hub-soundtrack-level";
/** Round 1 and 2 kept a picked mode here; it is read once to place the bar on that mode's stop. */
export const OLD_MODE_KEY = "agent-hub-soundtrack";

export const TOP_LAYER = 3;
export const UNHEARD_LAYER = 2;
/** After the last busy house goes quiet, the groove keeps one layer this long before it drops to the bed. */
export const IDLE_HOLD_MS = 30_000;
export const HIT_GAP_MS = 150;
export const STEPS = 16;
/** Let go within this share of a gap from a stop and the bar settles on the stop; further out it stays blended. */
export const SNAP_RADIUS = 0.25;

const GAPS = STOPS.length - 1;
const TEMPO_RANGE = { chill: [72, 80], rain: [68, 72], focus: [100, 110], noir: [85, 90], ultra: [128, 140] };
// The limiter keeps the loud ones from clipping. Village sits where the old loop did at the default volume,
// so its hits come in quietly too.
export const MODE_LEVEL = { off: 0, village: 0.3, chill: 0.55, rain: 0.55, focus: 0.75, noir: 0.7, ultra: 0.9 };

// No hit for a reply or a finished turn: the hub's own done chime already rings for those.
const HITS = {
  edit: "zap",
  read: null,
  run: "whir",
  "test-pass": "coin",
  "test-fail": "buzz",
  commit: "fanfare",
  push: "fanfare",
  ask: "siren",
  reply: null,
  save: "blip",
};
const ULTRA_HITS = { commit: "finisher", push: "finisher", ask: "round-alarm", "test-fail": "thud-glitch" };

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export function stopPosition(mode) {
  return Math.max(0, STOPS.indexOf(mode)) / GAPS;
}

export function loadPosition(storage, fallback = "village") {
  try {
    const kept = storage.getItem(LEVEL_KEY);
    if (kept !== null && kept !== "" && Number.isFinite(Number(kept))) return clamp(Number(kept), 0, 1);
    const old = storage.getItem(OLD_MODE_KEY);
    if (STOPS.includes(old)) return stopPosition(old);
  } catch {
    // Private browsing can refuse storage; the fallback stands in.
  }
  return stopPosition(fallback);
}

export function savePosition(storage, position) {
  try {
    storage.setItem(LEVEL_KEY, position.toFixed(3));
  } catch {
    // Private browsing can refuse storage; the bar still holds for this visit.
  }
}

/**
 * What a bar position plays: its two neighbouring stops, crossfaded with equal power so the blend never dips,
 * and `mode`, whichever of the two is nearer.
 */
export function mixOf(position) {
  const x = clamp(position, 0, 1) * GAPS;
  const index = Math.min(Math.floor(x), GAPS - 1);
  const between = x - index;
  const left = STOPS[index];
  const right = STOPS[index + 1];
  return {
    weights: { [left]: Math.cos((between * Math.PI) / 2), [right]: Math.sin((between * Math.PI) / 2) },
    mode: between < 0.5 ? left : right,
  };
}

/** How far right of a mode's own stop the bar sits, 0 to 1: it pushes that mode a little harder. */
export function boostOf(mode, position) {
  return clamp(clamp(position, 0, 1) * GAPS - STOPS.indexOf(mode), 0, 1);
}

export function snapOf(position) {
  const x = clamp(position, 0, 1) * GAPS;
  const nearest = Math.round(x);
  return Math.abs(x - nearest) <= SNAP_RADIUS ? nearest / GAPS : position;
}

export function crossesStop(from, to) {
  // A hair added so floating point lands exactly-on-a-stop on the stop's side.
  return Math.floor(from * GAPS + 1e-9) !== Math.floor(to * GAPS + 1e-9);
}

/** Beats per minute: the busier the crew and the further right, the faster, inside each mode's range. 0 for modes with no beat. */
export function tempoOf(mode, layer, boost = 0) {
  const range = TEMPO_RANGE[mode];
  if (range === undefined) return 0;
  const [slow, fast] = range;
  return Math.round(slow + (fast - slow) * (layer / TOP_LAYER + boost / 2));
}

/** One shared beat for a blend: the tempos weighted by how loud each part plays. */
export function blendTempo(parts) {
  const beating = parts.filter((part) => part.tempo > 0 && part.weight > 0);
  const total = beating.reduce((sum, part) => sum + part.weight, 0);
  return total === 0 ? 0 : beating.reduce((sum, part) => sum + part.tempo * part.weight, 0) / total;
}

export const QUIET_CREW = { heard: false, busy: [], lastBusyAt: -Infinity };

/** The crew as the music sees it, after one crew-activity event. */
export function crewAfter(crew, detail, now) {
  const wasBusy = crew.busy.includes(detail.house);
  const others = crew.busy.filter((house) => house !== detail.house);
  return {
    heard: true,
    busy: detail.busy ? [...others, detail.house] : others,
    lastBusyAt: detail.busy || wasBusy ? now : crew.lastBusyAt,
  };
}

/** 0 is the bed, TOP_LAYER is everything playing. */
export function layerOf(crew, now) {
  if (!crew.heard) return UNHEARD_LAYER;
  if (crew.busy.length > 0) return Math.min(TOP_LAYER, crew.busy.length + 1);
  return now - crew.lastBusyAt < IDLE_HOLD_MS ? 1 : 0;
}

/** The crew's layer, one up once the bar is past halfway to the next stop. */
export function layerFor(crewLayer, boost) {
  return Math.min(TOP_LAYER, crewLayer + (boost >= 0.5 ? 1 : 0));
}

export function hitOf(detail, mode) {
  if (detail?.event === undefined) return null;
  if (mode === "ultra" && ULTRA_HITS[detail.event] !== undefined) return ULTRA_HITS[detail.event];
  return HITS[detail.event] ?? null;
}

export function hitAllowed(lastAt, now) {
  return lastAt === undefined || now - lastAt >= HIT_GAP_MS;
}

// ---- the tracks: each bar is 16 steps; a step says what plays on it

const emptyStep = () => ({ kick: false, snare: false, hat: 0, crash: false, bass: null, lead: null, hold: 1, pad: null, keys: null, stab: null });
const emptyBar = () => Array.from({ length: STEPS }, emptyStep);

// D dorian, drifting: Dm, Bb, Gm, Am.
const CHILL_CHORDS = [
  [50, 57, 60, 64],
  [46, 53, 57, 62],
  [43, 50, 53, 58],
  [45, 52, 55, 60],
];

function chillBar(layer, bar) {
  const chord = CHILL_CHORDS[bar % CHILL_CHORDS.length];
  const steps = emptyBar();
  steps[0].pad = chord;
  if (layer >= 1) {
    steps[0].bass = chord[0] - 12;
    steps[10].bass = chord[0] - 12;
    const arpSteps = layer >= TOP_LAYER ? [0, 2, 4, 6, 8, 10, 12, 14] : [2, 6, 10, 14];
    arpSteps.forEach((at, index) => {
      steps[at].lead = chord[(index + bar) % chord.length] + 12;
    });
  }
  if (layer >= 2) {
    for (const at of [0, 7, 10]) steps[at].kick = true;
    for (const at of [4, 12]) steps[at].snare = true;
    for (const at of [2, 6, 10, 14]) steps[at].hat = 1;
  }
  return steps;
}

// F major, late and calm: Fmaj7, Em7, Dm7, Bbmaj7.
const RAIN_CHORDS = [
  [53, 57, 60, 64],
  [52, 55, 59, 62],
  [50, 53, 57, 60],
  [46, 53, 57, 62],
];

function rainBar(layer, bar) {
  const chord = RAIN_CHORDS[bar % RAIN_CHORDS.length];
  const steps = emptyBar();
  steps[0].keys = chord;
  if (layer >= 1) steps[0].bass = chord[0] - 12;
  if (layer >= 2) {
    steps[10].keys = chord;
    steps[0].kick = true;
    for (const at of [4, 12]) steps[at].hat = 1;
  }
  if (layer >= TOP_LAYER) {
    steps[6].lead = chord[3] + 12;
    steps[6].hold = 6;
    steps[14].lead = chord[2] + 12;
    steps[14].hold = 4;
  }
  return steps;
}

// A minor, night drive: Am, F, Dm, E.
const FOCUS_CHORDS = [
  [57, 60, 64],
  [53, 57, 60],
  [50, 53, 57],
  [52, 56, 59],
];
const FOCUS_ARP = [0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 2, 1, 3, 2, 1, 0];

function focusBar(layer, bar) {
  const chord = FOCUS_CHORDS[bar % FOCUS_CHORDS.length];
  const root = chord[0] - 24;
  const steps = emptyBar();
  steps[0].pad = chord;
  steps.forEach((step, at) => {
    if (layer >= 1) step.bass = at % 2 === 0 ? root : root + 12;
    else if (at % 4 === 0) step.bass = root;
  });
  if (layer >= 1) for (const at of [0, 4, 8, 12]) steps[at].kick = true;
  if (layer >= 2) {
    for (const at of [4, 12]) steps[at].snare = true;
    for (const at of [2, 6, 10, 14]) steps[at].hat = layer >= TOP_LAYER && at === 14 ? 2 : 1;
  }
  if (layer >= TOP_LAYER) {
    const tones = [...chord, chord[0] + 12];
    steps.forEach((step, at) => {
      step.lead = tones[FOCUS_ARP[at]] + 12;
    });
  }
  return steps;
}

// C minor, wet streets: Cm, Ab, Fm, Gm.
const NOIR_CHORDS = [
  [48, 55, 60, 63],
  [44, 51, 56, 60],
  [41, 48, 53, 56],
  [43, 50, 53, 58],
];

function noirBar(layer, bar) {
  const chord = NOIR_CHORDS[bar % NOIR_CHORDS.length];
  const steps = emptyBar();
  steps[0].pad = chord;
  steps[0].bass = chord[0] - 12;
  if (layer >= 1) {
    steps[10].bass = chord[0] - 12;
    for (const at of [0, 7, 10]) steps[at].kick = true;
    for (const at of [4, 12]) steps[at].snare = true;
  }
  if (layer >= 2) for (let at = 0; at < STEPS; at += 2) steps[at].hat = at === 14 ? 2 : 1;
  if (layer >= TOP_LAYER) {
    for (const [at, note, hold] of [[2, chord[3] + 12, 4], [8, chord[2] + 12, 3], [12, chord[1] + 12, 4]]) {
      steps[at].lead = note;
      steps[at].hold = hold;
    }
  }
  return steps;
}

// D minor versus stage, 8 bars with a turnaround on A: Dm, Bb, C, Dm, Dm, Bb, C, A.
const ULTRA_ROOTS = [38, 34, 36, 38, 38, 34, 36, 33];
const ULTRA_TURNAROUND = 7;
// The hero's theme: [step, note, steps held] per bar.
const ULTRA_THEME = [
  [[0, 69, 3], [3, 74, 3], [6, 72, 2], [8, 74, 6], [14, 76, 2]],
  [[0, 77, 6], [6, 74, 2], [8, 70, 4], [12, 72, 4]],
  [[0, 76, 3], [3, 72, 3], [6, 67, 2], [8, 72, 4], [12, 74, 2], [14, 76, 2]],
  [[0, 74, 10], [12, 69, 2], [14, 72, 2]],
  [[0, 74, 3], [3, 77, 3], [6, 81, 6], [12, 79, 2], [14, 77, 2]],
  [[0, 82, 6], [6, 81, 2], [8, 77, 4], [12, 74, 4]],
  [[0, 79, 3], [3, 76, 3], [6, 72, 2], [8, 76, 3], [11, 79, 3], [14, 81, 2]],
  [[0, 81, 4], [4, 73, 4], [8, 76, 4], [12, 79, 2], [14, 81, 2]],
];
const powerChord = (root) => [root + 12, root + 19, root + 24];

function ultraBar(layer, bar) {
  const phrase = bar % ULTRA_ROOTS.length;
  const root = ULTRA_ROOTS[phrase];
  const turnaround = phrase === ULTRA_TURNAROUND;
  const steps = emptyBar();
  for (let at = 0; at < STEPS; at += 2) {
    steps[at].bass = at % 4 === 0 ? root : root + 12;
    steps[at].hat = 1;
  }
  for (const at of [0, 8, 10]) steps[at].kick = true;
  for (const at of turnaround && layer >= 1 ? [4, 10, 12, 13, 14, 15] : [4, 12]) steps[at].snare = true;
  steps[14].hat = 2;
  if (layer >= 1) {
    steps[6].hat = 2;
    for (const at of turnaround ? [0, 3, 6, 10] : [6, 14]) steps[at].stab = powerChord(root);
  }
  if (layer >= 2) {
    for (const [at, note, hold] of ULTRA_THEME[phrase]) {
      steps[at].lead = note;
      steps[at].hold = hold;
    }
    steps[0].crash = phrase === 0;
  }
  if (layer >= TOP_LAYER) {
    steps[3].kick = true;
    steps[0].crash = phrase === 0 || phrase === 4;
  }
  return steps;
}

const BARS = { chill: chillBar, rain: rainBar, focus: focusBar, noir: noirBar, ultra: ultraBar };

export function barOf(mode, layer, bar) {
  return BARS[mode]?.(layer, bar) ?? emptyBar();
}

// ---- the engine: one shared beat, a gain per mode set by the bar's crossfade

// Exponential ramps can't reach 0, so every envelope starts and ends just above it.
const SILENT = 0.0001;
const TICK_MS = 25;
const LOOKAHEAD_S = 0.12;
const FADE_IN_S = 1.2;
const FADE_OUT_S = 0.5;
const MIX_GLIDE_S = 0.06;
// Quieter than this, a mode in the blend isn't worth its notes.
const HEARD_WEIGHT = 0.02;
const ECHO_SEND = 0.3;
const VILLAGE_FILE = "/widget/sounds/ambient.m4a";
const VILLAGE_FADE_IN_S = 2.5;
const VILLAGE_FADE_OUT_S = 0.6;
// The noise under some modes: tape hiss, rain on the glass, record dust.
const BEDS = {
  chill: { filter: "lowpass", hz: 1200, level: 0.012 },
  rain: { filter: "bandpass", hz: 1800, level: 0.07 },
  noir: { filter: "bandpass", hz: 1000, level: 0.008 },
};

const hzOf = (note) => 440 * 2 ** ((note - 69) / 12);

export function startSoundtrack({ storage, fallback = "village", target = window, makeAudio = () => new AudioContext() }) {
  let position = loadPosition(storage, fallback);
  let mix = mixOf(position);
  let gain = 0;
  let visible = true;
  let crew = QUIET_CREW;
  const lastHitAt = {};
  const watchers = new Set();

  let audio = null;
  let master = null;
  let music = null;
  let hits = null;
  let echoIn = null;
  let echoDelay = null;
  let noise = null;
  let grit = null;
  const parts = {};
  const loops = {};
  let villageTrack = null;
  let clock = null;
  let step = 0;
  let bar = 0;
  let nextAt = 0;
  let stepS = 0.1;
  let playingBar = new Map();

  const weightOf = (mode) => mix.weights[mode] ?? 0;
  const heard = (mode) => mode !== "off" && weightOf(mode) > HEARD_WEIGHT;
  const playing = () => audio !== null && position > 0 && visible && gain > 0;

  function build() {
    audio = makeAudio();
    const limiter = audio.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.knee.value = 4;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.15;
    master = audio.createGain();
    master.gain.value = 0;
    master.connect(limiter).connect(audio.destination);
    music = audio.createGain();
    music.connect(master);
    hits = audio.createGain();
    hits.connect(master);

    echoIn = audio.createGain();
    echoDelay = audio.createDelay(1);
    const feedback = audio.createGain();
    const tone = audio.createBiquadFilter();
    feedback.gain.value = 0.35;
    tone.type = "lowpass";
    tone.frequency.value = 2500;
    echoIn.connect(echoDelay).connect(tone).connect(feedback).connect(echoDelay);
    tone.connect(music);

    // Each mode plays into its own bus; the echo send is scaled too, so a faded-out mode leaves no echo behind.
    for (const mode of STOPS) {
      const bus = audio.createGain();
      const echo = audio.createGain();
      bus.gain.value = 0;
      echo.gain.value = 0;
      bus.connect(music);
      echo.connect(echoIn);
      parts[mode] = { mode, bus, echo, layer: 0 };
    }

    noise = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
    const samples = noise.getChannelData(0);
    for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;

    grit = new Float32Array(1024);
    for (let i = 0; i < grit.length; i += 1) grit[i] = Math.tanh(((i / (grit.length - 1)) * 2 - 1) * 6);
  }

  /** One note. `sweep` opens the filter that many times wider at the start and closes it fast: a slap or a pluck. */
  function voice(t, { type, hz, toHz, length, peak, attack = 0.004, cutoff, sweep, distort = false, echo, detune = 0, out }) {
    const osc = audio.createOscillator();
    const level = audio.createGain();
    osc.type = type;
    osc.detune.value = detune;
    osc.frequency.setValueAtTime(hz, t);
    if (toHz !== undefined) osc.frequency.exponentialRampToValueAtTime(toHz, t + length);
    let head = osc;
    if (distort) {
      const shaper = audio.createWaveShaper();
      shaper.curve = grit;
      head = head.connect(shaper);
    }
    if (cutoff !== undefined) {
      const filter = audio.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = cutoff;
      if (sweep !== undefined) {
        filter.frequency.setValueAtTime(cutoff * sweep, t);
        filter.frequency.exponentialRampToValueAtTime(cutoff, t + 0.09);
      }
      head = head.connect(filter);
    }
    head.connect(level).connect(out);
    if (echo !== undefined) level.connect(echo);
    level.gain.setValueAtTime(SILENT, t);
    level.gain.exponentialRampToValueAtTime(peak, t + attack);
    level.gain.exponentialRampToValueAtTime(SILENT, t + length);
    osc.start(t);
    osc.stop(t + length + 0.02);
  }

  function burst(t, { length, peak, filter, hz, out }) {
    const source = audio.createBufferSource();
    const shape = audio.createBiquadFilter();
    const level = audio.createGain();
    source.buffer = noise;
    shape.type = filter;
    shape.frequency.value = hz;
    source.connect(shape).connect(level).connect(out);
    level.gain.setValueAtTime(SILENT, t);
    level.gain.exponentialRampToValueAtTime(peak, t + 0.002);
    level.gain.exponentialRampToValueAtTime(SILENT, t + length);
    source.start(t, Math.random() * 0.5);
    source.stop(t + length + 0.02);
  }

  function kick({ mode, bus: out }, t) {
    if (mode === "ultra") {
      voice(t, { type: "sine", hz: 120, toHz: 45, length: 0.35, peak: 1, out });
      burst(t, { length: 0.01, peak: 0.25, filter: "highpass", hz: 2500, out });
    } else if (mode === "noir") voice(t, { type: "sine", hz: 110, toHz: 40, length: 0.4, peak: 0.8, cutoff: 400, out });
    else if (mode === "rain") voice(t, { type: "sine", hz: 100, toHz: 45, length: 0.3, peak: 0.3, out });
    else voice(t, { type: "sine", hz: 150, toHz: 42, length: 0.3, peak: mode === "chill" ? 0.45 : 0.9, out });
  }

  function snare({ mode, bus: out }, t) {
    if (mode === "chill") {
      burst(t, { length: 0.1, peak: 0.12, filter: "bandpass", hz: 1400, out });
    } else if (mode === "ultra") {
      burst(t, { length: 0.2, peak: 0.6, filter: "bandpass", hz: 2200, out });
      burst(t, { length: 0.06, peak: 0.3, filter: "highpass", hz: 5000, out });
      voice(t, { type: "triangle", hz: 230, toHz: 170, length: 0.1, peak: 0.35, out });
    } else if (mode === "noir") {
      burst(t, { length: 0.22, peak: 0.45, filter: "bandpass", hz: 1300, out });
    } else {
      burst(t, { length: 0.18, peak: 0.5, filter: "bandpass", hz: 1900, out });
      voice(t, { type: "triangle", hz: 200, toHz: 150, length: 0.08, peak: 0.3, out });
    }
  }

  function hat({ mode, bus: out }, t, open) {
    if (mode === "rain") {
      burst(t, { length: 0.08, peak: 0.03, filter: "bandpass", hz: 3000, out });
      return;
    }
    const peak = { chill: 0.05, noir: 0.05 }[mode] ?? 0.1;
    const openLength = mode === "ultra" ? 0.25 : 0.2;
    burst(t, { length: open ? openLength : 0.03, peak, filter: "highpass", hz: mode === "noir" ? 7000 : 8000, out });
  }

  function bass({ mode, bus: out }, t, note) {
    const hz = hzOf(note);
    if (mode === "ultra") {
      voice(t, { type: "sawtooth", hz, length: stepS * 1.8, peak: 0.32, cutoff: 700, sweep: 5, out });
      voice(t, { type: "sine", hz, length: stepS * 1.8, peak: 0.2, out });
    } else if (mode === "focus") voice(t, { type: "sawtooth", hz, length: stepS * 0.9, peak: 0.3, cutoff: 520, out });
    else if (mode === "noir") voice(t, { type: "sine", hz, length: stepS * 8, peak: 0.4, attack: 0.02, out });
    else voice(t, { type: "sine", hz, length: stepS * 6, peak: 0.3, attack: 0.02, out });
  }

  function lead({ mode, bus: out, echo, layer }, t, note, hold) {
    const hz = hzOf(note);
    if (mode === "ultra") {
      const length = stepS * hold * 0.95;
      voice(t, { type: "sawtooth", hz, length, peak: 0.075, attack: 0.012, cutoff: 3800, echo, out });
      voice(t, { type: "square", hz, length, peak: 0.075, attack: 0.012, cutoff: 3800, detune: 6, out });
      if (layer >= TOP_LAYER) voice(t, { type: "triangle", hz: hz / 2, length, peak: 0.06, attack: 0.012, out });
    } else if (mode === "focus") voice(t, { type: "sawtooth", hz, length: stepS * 0.8, peak: 0.08, cutoff: 2200, echo, out });
    else if (mode === "chill") voice(t, { type: "triangle", hz, length: 0.6, peak: 0.1, attack: 0.01, echo, out });
    else voice(t, { type: mode === "rain" ? "sine" : "triangle", hz, length: stepS * hold, peak: 0.08, attack: 0.01, echo, out });
  }

  function pad({ mode, bus: out }, t, chord) {
    const length = stepS * STEPS * 1.05;
    const cutoff = { chill: 900, focus: 650, noir: 500 }[mode];
    for (const note of chord) {
      for (const detune of [-7, 7]) voice(t, { type: "sawtooth", hz: hzOf(note), length, peak: 0.035, attack: length * 0.35, cutoff, detune, out });
    }
  }

  /** An electric-piano-ish chord: a soft sine body and a short bell an octave up, rolled a little. */
  function keys({ bus: out }, t, chord) {
    chord.forEach((note, index) => {
      const at = t + index * 0.015;
      voice(at, { type: "sine", hz: hzOf(note), length: stepS * 14, peak: 0.07, out });
      voice(at, { type: "triangle", hz: hzOf(note + 12), length: 0.3, peak: 0.025, out });
    });
  }

  /** Brass-ish power-chord stab. */
  function stab(out, t, chord, length = 0.2, peak = 0.06) {
    for (const note of chord) {
      for (const detune of [-8, 8]) voice(t, { type: "sawtooth", hz: hzOf(note), length, peak, attack: 0.01, cutoff: 2600, sweep: 2, detune, out });
    }
  }

  function playStep(part, at, t) {
    const out = part.bus;
    if (at.kick) kick(part, t);
    if (at.snare) snare(part, t);
    if (at.hat > 0) hat(part, t, at.hat === 2);
    if (at.crash) burst(t, { length: 1.2, peak: 0.22, filter: "highpass", hz: 5000, out });
    if (at.bass !== null) bass(part, t, at.bass);
    if (at.lead !== null) lead(part, t, at.lead, at.hold);
    if (at.pad !== null) pad(part, t, at.pad);
    if (at.keys !== null) keys(part, t, at.keys);
    if (at.stab !== null) stab(out, t, at.stab);
    // Raindrops and record crackle land at random, so they never loop.
    if (part.mode === "rain" && Math.random() < 0.25) burst(t + Math.random() * stepS, { length: 0.015, peak: 0.01 + Math.random() * 0.03, filter: "highpass", hz: 5000, out });
    if (part.mode === "noir" && Math.random() < 0.3) burst(t + Math.random() * stepS, { length: 0.004, peak: 0.05, filter: "highpass", hz: 3000, out });
  }

  function startBar() {
    const crewLayer = layerOf(crew, Date.now());
    playingBar = new Map();
    const beats = [];
    for (const mode of STOPS) {
      if (BARS[mode] === undefined || !heard(mode)) continue;
      const boost = boostOf(mode, position);
      const part = parts[mode];
      part.layer = layerFor(crewLayer, boost);
      playingBar.set(mode, barOf(mode, part.layer, bar));
      beats.push({ weight: weightOf(mode), tempo: tempoOf(mode, part.layer, boost) });
    }
    const tempo = blendTempo(beats);
    if (tempo > 0) stepS = 60 / tempo / 4;
    echoDelay.delayTime.setValueAtTime(stepS * 3, nextAt);
  }

  function tick() {
    // A throttled timer can fall behind; skip ahead rather than pile notes into the past.
    if (nextAt < audio.currentTime - 0.2) nextAt = audio.currentTime + 0.02;
    const horizon = audio.currentTime + LOOKAHEAD_S;
    while (nextAt < horizon) {
      if (step === 0) startBar();
      for (const [mode, steps] of playingBar) playStep(parts[mode], steps[step], nextAt);
      nextAt += stepS;
      step = (step + 1) % STEPS;
      if (step === 0) bar += 1;
    }
  }

  function loopInto(mode, buffer, level, fadeS, shape) {
    const source = audio.createBufferSource();
    const volume = audio.createGain();
    source.buffer = buffer;
    source.loop = true;
    const now = audio.currentTime;
    volume.gain.setValueAtTime(0, now);
    volume.gain.linearRampToValueAtTime(level, now + fadeS);
    (shape === undefined ? source : source.connect(shape)).connect(volume).connect(parts[mode].bus);
    source.start();
    return { source, volume };
  }

  function stopLoop(mode, seconds) {
    const loop = loops[mode];
    if (loop === undefined) return;
    delete loops[mode];
    const now = audio.currentTime;
    loop.volume.gain.cancelScheduledValues(now);
    loop.volume.gain.setValueAtTime(loop.volume.gain.value, now);
    loop.volume.gain.linearRampToValueAtTime(0, now + seconds);
    loop.source.stop(now + seconds + 0.05);
  }

  async function startVillage() {
    loops.village = "loading";
    villageTrack ??= fetch(VILLAGE_FILE)
      .then((response) => response.arrayBuffer())
      .then((bytes) => audio.decodeAudioData(bytes))
      .catch(() => {
        villageTrack = null;
        return null;
      });
    const track = await villageTrack;
    if (loops.village !== "loading") return;
    delete loops.village;
    if (track !== null && playing() && heard("village")) loops.village = loopInto("village", track, 1, VILLAGE_FADE_IN_S);
  }

  /** The beds and the village loop run only while their mode is in the blend. */
  function syncLoops(on) {
    for (const mode of ["village", ...Object.keys(BEDS)]) {
      const wanted = on && heard(mode);
      if (!wanted) {
        if (loops[mode] === "loading") delete loops[mode];
        else stopLoop(mode, mode === "village" ? VILLAGE_FADE_OUT_S : FADE_OUT_S);
      } else if (loops[mode] === undefined) {
        if (mode === "village") {
          startVillage();
          continue;
        }
        const recipe = BEDS[mode];
        const shape = audio.createBiquadFilter();
        shape.type = recipe.filter;
        shape.frequency.value = recipe.hz;
        loops[mode] = loopInto(mode, noise, recipe.level, FADE_IN_S, shape);
      }
    }
  }

  function syncClock(on) {
    const beat = on && STOPS.some((mode) => BARS[mode] !== undefined && heard(mode));
    if (!beat) {
      clearInterval(clock);
      clock = null;
    } else if (clock === null) {
      step = 0;
      nextAt = audio.currentTime + 0.06;
      clock = setInterval(tick, TICK_MS);
    }
  }

  function applyMix() {
    const now = audio.currentTime;
    for (const mode of STOPS) {
      const level = weightOf(mode) * MODE_LEVEL[mode];
      parts[mode].bus.gain.setTargetAtTime(level, now, MIX_GLIDE_S);
      parts[mode].echo.gain.setTargetAtTime(level * ECHO_SEND, now, MIX_GLIDE_S);
    }
    const hitLevel = STOPS.reduce((sum, mode) => sum + weightOf(mode) * MODE_LEVEL[mode], 0);
    hits.gain.setTargetAtTime(hitLevel, now, MIX_GLIDE_S);
  }

  function follow() {
    const on = playing();
    applyMix();
    syncLoops(on);
    syncClock(on);
  }

  function refresh() {
    if (audio === null) return;
    const on = playing();
    const now = audio.currentTime;
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(master.gain.value, now);
    master.gain.linearRampToValueAtTime(on ? gain : 0, now + (on ? FADE_IN_S : FADE_OUT_S));
    if (on && audio.state === "suspended") audio.resume();
    follow();
    // Hidden, the context sleeps after the fade so a locked phone spends nothing on it.
    if (!visible) setTimeout(() => !visible && audio.suspend(), (VILLAGE_FADE_OUT_S + 0.1) * 1000);
  }

  const HIT_SOUNDS = {
    zap(t) {
      voice(t, { type: "square", hz: 2400, toHz: 180, length: 0.09, peak: 0.16, out: hits });
      for (const after of [0.1, 0.14]) voice(t + after, { type: "square", hz: 1200 + Math.random() * 800, length: 0.025, peak: 0.07, out: hits });
    },
    blip(t) {
      voice(t, { type: "square", hz: 1568, length: 0.05, peak: 0.1, out: hits });
    },
    whir(t) {
      voice(t, { type: "sawtooth", hz: 70, toHz: 420, length: 0.55, peak: 0.16, attack: 0.15, cutoff: 900, out: hits });
    },
    coin(t) {
      [1047, 1568, 2093].forEach((hz, index) => voice(t + index * 0.06, { type: "square", hz, length: index === 2 ? 0.35 : 0.06, peak: 0.14, out: hits }));
    },
    buzz(t) {
      const gate = audio.createGain();
      gate.connect(hits);
      for (let at = 0; at < 0.4; at += 0.035) gate.gain.setValueAtTime(Math.round(at / 0.035) % 2 === 0 ? 1 : 0.15, t + at);
      voice(t, { type: "sawtooth", hz: 98, length: 0.4, peak: 0.22, distort: true, out: gate });
      voice(t, { type: "square", hz: 104, length: 0.4, peak: 0.12, distort: true, out: gate });
    },
    fanfare(t) {
      [72, 76, 79, 84].forEach((note, index) => voice(t + index * 0.07, { type: "square", hz: hzOf(note), length: index === 3 ? 0.45 : 0.09, peak: 0.14, out: hits }));
      voice(t + 0.21, { type: "triangle", hz: hzOf(60), length: 0.45, peak: 0.16, out: hits });
    },
    siren(t) {
      const osc = audio.createOscillator();
      const filter = audio.createBiquadFilter();
      const level = audio.createGain();
      osc.type = "square";
      filter.type = "lowpass";
      filter.frequency.value = 3000;
      osc.frequency.setValueAtTime(620, t);
      for (const [hz, at] of [[1240, 0.25], [620, 0.5], [1240, 0.75], [620, 1]]) osc.frequency.linearRampToValueAtTime(hz, t + at);
      level.gain.setValueAtTime(SILENT, t);
      level.gain.exponentialRampToValueAtTime(0.12, t + 0.02);
      level.gain.setValueAtTime(0.12, t + 0.9);
      level.gain.exponentialRampToValueAtTime(SILENT, t + 1);
      osc.connect(filter).connect(level).connect(hits);
      osc.start(t);
      osc.stop(t + 1.02);
    },
    // Ultra's own: landing a finisher, the round alarm, a hit that went wrong.
    finisher(t) {
      voice(t, { type: "sine", hz: 110, toHz: 30, length: 0.7, peak: 1, distort: true, out: hits });
      burst(t, { length: 0.5, peak: 0.6, filter: "lowpass", hz: 900, out: hits });
      [38, 41, 45].forEach((root, index) => stab(hits, t + 0.12 + index * 0.08, powerChord(root), 0.1, 0.07));
      stab(hits, t + 0.36, [62, 66, 69, 74], 0.6, 0.06);
    },
    "round-alarm"(t) {
      [69, 75, 69, 75, 69, 75].forEach((note, index) => {
        const at = t + index * 0.11;
        voice(at, { type: "square", hz: hzOf(note), length: 0.1, peak: 0.1, cutoff: 2500, out: hits });
        if (index % 2 === 0) voice(at, { type: "sine", hz: 45, length: 0.2, peak: 0.4, out: hits });
      });
    },
    "thud-glitch"(t) {
      voice(t, { type: "sine", hz: 70, toHz: 32, length: 0.45, peak: 0.9, out: hits });
      for (let index = 0; index < 6; index += 1) {
        voice(t + 0.08 + index * 0.025, { type: "square", hz: 200 + Math.random() * 2800, length: 0.02, peak: 0.08, out: hits });
      }
      voice(t + 0.08, { type: "sawtooth", hz: 98, length: 0.15, peak: 0.15, distort: true, out: hits });
    },
  };

  function hear(detail) {
    if (detail?.house === undefined) return;
    const now = Date.now();
    crew = crewAfter(crew, detail, now);
    const hit = hitOf(detail, mix.mode);
    if (hit === null || !playing() || !hitAllowed(lastHitAt[hit], now)) return;
    lastHitAt[hit] = now;
    HIT_SOUNDS[hit](audio.currentTime + 0.01);
  }

  target.addEventListener("crew-activity", (event) => hear(event.detail));

  return {
    /** The stop nearest the bar. */
    get mode() {
      return mix.mode;
    },
    get position() {
      return position;
    },
    /** Moves the bar (0 silent to 1 full); `keep` stores it, left off while a finger is still dragging. */
    setPosition(next, { keep = true } = {}) {
      const before = mix.mode;
      const wasOn = playing();
      position = clamp(next, 0, 1);
      mix = mixOf(position);
      if (keep) savePosition(storage, position);
      if (audio !== null) {
        if (playing() === wasOn) follow();
        else refresh();
      }
      if (mix.mode !== before) for (const watcher of watchers) watcher(mix.mode);
    },
    /** The click as the bar crosses a stop, at the sounds' volume whatever the music is doing. */
    click() {
      if (audio === null || gain <= 0 || !visible) return;
      burst(audio.currentTime + 0.005, { length: 0.012, peak: 0.25 * gain, filter: "highpass", hz: 2500, out: audio.destination });
    },
    /** The sounds' volume as a gain (0 to 1): the music follows it, so 0 silences it too. */
    setGain(next) {
      gain = next;
      refresh();
    },
    setVisible(next) {
      visible = next;
      refresh();
    },
    /** Safari plays nothing before a tap, so the context is made on the first one. */
    unlock() {
      if (audio === null) build();
      if (audio.state === "suspended" && visible) audio.resume();
      refresh();
    },
    onChange(watcher) {
      watchers.add(watcher);
    },
  };
}

// ---- the intensity bar: one sheet, opened from the street's music button and the chat's

const RANGE_MAX = 1000;
const SETTLE_MS = 180;

export function startPicker({ sheet, openers, soundtrack }) {
  const card = sheet.querySelector(".tune-card");
  const now = document.createElement("p");
  now.className = "tune-now";
  now.setAttribute("aria-live", "polite");
  const name = document.createElement("span");
  name.className = "tune-name";
  const line = document.createElement("span");
  line.className = "tune-line";
  now.append(name, line);

  const track = document.createElement("div");
  track.className = "tune-bar";
  const range = document.createElement("input");
  range.type = "range";
  range.min = "0";
  range.max = String(RANGE_MAX);
  range.step = "1";
  range.setAttribute("aria-label", "Music intensity");
  const marks = document.createElement("ol");
  marks.className = "tune-stops";
  marks.setAttribute("aria-hidden", "true");
  for (const mode of STOPS) {
    const mark = document.createElement("li");
    mark.style.setProperty("--at", String(stopPosition(mode)));
    marks.append(mark);
  }
  track.append(marks, range);
  card.append(now, track);

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let shown = soundtrack.position;
  let settling = 0;

  function show(position) {
    const mode = mixOf(position).mode;
    range.value = String(Math.round(position * RANGE_MAX));
    range.setAttribute("aria-valuetext", `${MODE_NAMES[mode]}, ${MODE_LINES[mode]}`);
    track.style.setProperty("--pos", String(position));
    card.dataset.mode = mode;
    name.textContent = MODE_NAMES[mode];
    name.dataset.text = MODE_NAMES[mode];
    line.textContent = MODE_LINES[mode];
  }

  function moveTo(position, keep) {
    if (crossesStop(shown, position)) {
      soundtrack.click();
      navigator.vibrate?.(8);
    }
    shown = position;
    soundtrack.setPosition(position, { keep });
    show(position);
  }

  function settle(target) {
    cancelAnimationFrame(settling);
    const from = shown;
    if (reducedMotion.matches || from === target) {
      moveTo(target, true);
      return;
    }
    const start = performance.now();
    const frame = (time) => {
      const done = Math.min(1, (time - start) / SETTLE_MS);
      const eased = 1 - (1 - done) ** 3;
      moveTo(from + (target - from) * eased, done === 1);
      if (done < 1) settling = requestAnimationFrame(frame);
    };
    settling = requestAnimationFrame(frame);
  }

  range.addEventListener("input", () => {
    cancelAnimationFrame(settling);
    soundtrack.unlock();
    moveTo(Number(range.value) / RANGE_MAX, false);
  });
  range.addEventListener("change", () => settle(snapOf(Number(range.value) / RANGE_MAX)));
  // Arrow keys hop stop to stop rather than a thousandth at a time.
  range.addEventListener("keydown", (event) => {
    const hop = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key];
    if (hop === undefined) return;
    event.preventDefault();
    soundtrack.unlock();
    const x = shown * (STOPS.length - 1);
    const next = hop > 0 ? Math.floor(x + 1e-9) + 1 : Math.ceil(x - 1e-9) - 1;
    settle(clamp(next, 0, STOPS.length - 1) / (STOPS.length - 1));
  });

  function close() {
    if (sheet.hidden) return;
    sheet.hidden = true;
    opener?.focus();
  }
  let opener = null;
  for (const button of openers) {
    button.setAttribute("aria-haspopup", "dialog");
    button.addEventListener("click", () => {
      opener = button;
      shown = soundtrack.position;
      show(shown);
      sheet.hidden = false;
      range.focus();
    });
  }
  sheet.addEventListener("click", (event) => {
    if (event.target === sheet) close();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") close();
  });
  show(shown);
}
