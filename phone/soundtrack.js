// The build soundtrack (step 76a): music so the owner can hear the crew working. Village is the widget's own
// ambient loop; every other mode is original music made live with Web Audio. It builds up while houses are busy
// and strips back to a bed when they go quiet, with one-off hits for edits, runs, tests, commits and asks. The
// crew's news comes as "crew-activity" events (phone/crew-activity.js); without them the groove plays one layer
// short of full.

export const MODES = ["off", "village", "chill", "rain", "focus", "noir", "ultra"];
export const MODE_NAMES = { off: "Off", village: "Village", chill: "Chill", rain: "Night Rain", focus: "Focus", noir: "Cyber Noir", ultra: "ULTRA BUILD" };
const MODE_LINES = {
  off: "silence",
  village: "the original",
  chill: "lo-fi drift",
  rain: "rain on the glass",
  focus: "dark synthwave",
  noir: "slow neon trip-hop",
  ultra: "versus stage",
};
export const SOUNDTRACK_KEY = "agent-hub-soundtrack";

export const TOP_LAYER = 3;
export const UNHEARD_LAYER = 2;
/** After the last busy house goes quiet, the groove keeps one layer this long before it drops to the bed. */
export const IDLE_HOLD_MS = 30_000;
export const HIT_GAP_MS = 150;
export const STEPS = 16;

const TEMPO_RANGE = { chill: [72, 80], rain: [68, 72], focus: [100, 110], noir: [85, 90], ultra: [128, 140] };
// The limiter keeps the loud ones from clipping. Village sits where the old loop did at the default volume,
// so its hits come in quietly too.
const MODE_LEVEL = { off: 0, village: 0.3, chill: 0.55, rain: 0.55, focus: 0.75, noir: 0.7, ultra: 0.9 };

const HITS = {
  edit: "zap",
  read: null,
  run: "whir",
  "test-pass": "coin",
  "test-fail": "buzz",
  commit: "fanfare",
  push: "fanfare",
  ask: "siren",
  reply: "resolve",
  save: "blip",
};
const ULTRA_HITS = { commit: "finisher", push: "finisher", ask: "round-alarm", "test-fail": "thud-glitch" };

export function loadMode(storage, fallback = "off") {
  try {
    const kept = storage.getItem(SOUNDTRACK_KEY);
    return MODES.includes(kept) ? kept : fallback;
  } catch {
    return fallback;
  }
}

export function saveMode(storage, mode) {
  try {
    storage.setItem(SOUNDTRACK_KEY, mode);
  } catch {
    // Private browsing can refuse storage; the pick still holds for this visit.
  }
}

/** Beats per minute: the busier the crew, the faster, inside each mode's range. 0 for modes with no beat. */
export function tempoOf(mode, layer) {
  const range = TEMPO_RANGE[mode];
  if (range === undefined) return 0;
  const [slow, fast] = range;
  return Math.round(slow + ((fast - slow) * layer) / TOP_LAYER);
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

export function hitOf(detail, mode) {
  if (detail?.event !== undefined) {
    if (mode === "ultra" && ULTRA_HITS[detail.event] !== undefined) return ULTRA_HITS[detail.event];
    return HITS[detail.event] ?? null;
  }
  return detail?.kind === "done" ? "resolve" : null;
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

// ---- the engine

// Exponential ramps can't reach 0, so every envelope starts and ends just above it.
const SILENT = 0.0001;
const TICK_MS = 25;
const LOOKAHEAD_S = 0.12;
const FADE_IN_S = 1.2;
const FADE_OUT_S = 0.5;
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

export function startSoundtrack({ storage, fallback = "off", target = window }) {
  let mode = loadMode(storage, fallback);
  let gain = 0;
  let visible = true;
  let crew = QUIET_CREW;
  const lastHitAt = {};
  const watchers = new Set();

  let audio = null;
  let master = null;
  let music = null;
  let echoIn = null;
  let echoDelay = null;
  let noise = null;
  let grit = null;
  let bed = null;
  let village = null;
  let villageTrack = null;
  let clock = null;
  let step = 0;
  let bar = 0;
  let layer = 0;
  let nextAt = 0;
  let stepS = 0.1;
  let pattern = emptyBar();

  const playing = () => audio !== null && mode !== "off" && visible && gain > 0;

  function build() {
    audio = new AudioContext();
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

    echoIn = audio.createGain();
    echoIn.gain.value = 0.3;
    echoDelay = audio.createDelay(1);
    const feedback = audio.createGain();
    const tone = audio.createBiquadFilter();
    feedback.gain.value = 0.35;
    tone.type = "lowpass";
    tone.frequency.value = 2500;
    echoIn.connect(echoDelay).connect(tone).connect(feedback).connect(echoDelay);
    tone.connect(music);

    noise = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
    const samples = noise.getChannelData(0);
    for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;

    grit = new Float32Array(1024);
    for (let i = 0; i < grit.length; i += 1) grit[i] = Math.tanh(((i / (grit.length - 1)) * 2 - 1) * 6);
  }

  /** One note. `sweep` opens the filter that many times wider at the start and closes it fast: a slap or a pluck. */
  function voice(t, { type, hz, toHz, length, peak, attack = 0.004, cutoff, sweep, distort = false, echo = false, detune = 0, out = music }) {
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
    if (echo) level.connect(echoIn);
    level.gain.setValueAtTime(SILENT, t);
    level.gain.exponentialRampToValueAtTime(peak, t + attack);
    level.gain.exponentialRampToValueAtTime(SILENT, t + length);
    osc.start(t);
    osc.stop(t + length + 0.02);
  }

  function burst(t, { length, peak, filter, hz, out = music }) {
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

  function kick(t) {
    if (mode === "ultra") {
      voice(t, { type: "sine", hz: 120, toHz: 45, length: 0.35, peak: 1 });
      burst(t, { length: 0.01, peak: 0.25, filter: "highpass", hz: 2500 });
    } else if (mode === "noir") voice(t, { type: "sine", hz: 110, toHz: 40, length: 0.4, peak: 0.8, cutoff: 400 });
    else if (mode === "rain") voice(t, { type: "sine", hz: 100, toHz: 45, length: 0.3, peak: 0.3 });
    else voice(t, { type: "sine", hz: 150, toHz: 42, length: 0.3, peak: mode === "chill" ? 0.45 : 0.9 });
  }

  function snare(t) {
    if (mode === "chill") {
      burst(t, { length: 0.1, peak: 0.12, filter: "bandpass", hz: 1400 });
    } else if (mode === "ultra") {
      burst(t, { length: 0.2, peak: 0.6, filter: "bandpass", hz: 2200 });
      burst(t, { length: 0.06, peak: 0.3, filter: "highpass", hz: 5000 });
      voice(t, { type: "triangle", hz: 230, toHz: 170, length: 0.1, peak: 0.35 });
    } else if (mode === "noir") {
      burst(t, { length: 0.22, peak: 0.45, filter: "bandpass", hz: 1300 });
    } else {
      burst(t, { length: 0.18, peak: 0.5, filter: "bandpass", hz: 1900 });
      voice(t, { type: "triangle", hz: 200, toHz: 150, length: 0.08, peak: 0.3 });
    }
  }

  function hat(t, open) {
    if (mode === "rain") {
      burst(t, { length: 0.08, peak: 0.03, filter: "bandpass", hz: 3000 });
      return;
    }
    const peak = { chill: 0.05, noir: 0.05 }[mode] ?? 0.1;
    const openLength = mode === "ultra" ? 0.25 : 0.2;
    burst(t, { length: open ? openLength : 0.03, peak, filter: "highpass", hz: mode === "noir" ? 7000 : 8000 });
  }

  function bass(t, note) {
    const hz = hzOf(note);
    if (mode === "ultra") {
      voice(t, { type: "sawtooth", hz, length: stepS * 1.8, peak: 0.32, cutoff: 700, sweep: 5 });
      voice(t, { type: "sine", hz, length: stepS * 1.8, peak: 0.2 });
    } else if (mode === "focus") voice(t, { type: "sawtooth", hz, length: stepS * 0.9, peak: 0.3, cutoff: 520 });
    else if (mode === "noir") voice(t, { type: "sine", hz, length: stepS * 8, peak: 0.4, attack: 0.02 });
    else voice(t, { type: "sine", hz, length: stepS * 6, peak: 0.3, attack: 0.02 });
  }

  function lead(t, note, hold) {
    const hz = hzOf(note);
    if (mode === "ultra") {
      const length = stepS * hold * 0.95;
      voice(t, { type: "sawtooth", hz, length, peak: 0.075, attack: 0.012, cutoff: 3800, echo: true });
      voice(t, { type: "square", hz, length, peak: 0.075, attack: 0.012, cutoff: 3800, detune: 6 });
      if (layer >= TOP_LAYER) voice(t, { type: "triangle", hz: hz / 2, length, peak: 0.06, attack: 0.012 });
    } else if (mode === "focus") voice(t, { type: "sawtooth", hz, length: stepS * 0.8, peak: 0.08, cutoff: 2200, echo: true });
    else if (mode === "chill") voice(t, { type: "triangle", hz, length: 0.6, peak: 0.1, attack: 0.01, echo: true });
    else voice(t, { type: mode === "rain" ? "sine" : "triangle", hz, length: stepS * hold, peak: 0.08, attack: 0.01, echo: true });
  }

  function pad(t, chord) {
    const length = stepS * STEPS * 1.05;
    const cutoff = { chill: 900, focus: 650, noir: 500 }[mode];
    for (const note of chord) {
      for (const detune of [-7, 7]) voice(t, { type: "sawtooth", hz: hzOf(note), length, peak: 0.035, attack: length * 0.35, cutoff, detune });
    }
  }

  /** An electric-piano-ish chord: a soft sine body and a short bell an octave up, rolled a little. */
  function keys(t, chord) {
    chord.forEach((note, index) => {
      const at = t + index * 0.015;
      voice(at, { type: "sine", hz: hzOf(note), length: stepS * 14, peak: 0.07 });
      voice(at, { type: "triangle", hz: hzOf(note + 12), length: 0.3, peak: 0.025 });
    });
  }

  /** Brass-ish power-chord stab. */
  function stab(t, chord, length = 0.2, peak = 0.06, out = music) {
    for (const note of chord) {
      for (const detune of [-8, 8]) voice(t, { type: "sawtooth", hz: hzOf(note), length, peak, attack: 0.01, cutoff: 2600, sweep: 2, detune, out });
    }
  }

  function playStep(at, t) {
    if (at.kick) kick(t);
    if (at.snare) snare(t);
    if (at.hat > 0) hat(t, at.hat === 2);
    if (at.crash) burst(t, { length: 1.2, peak: 0.22, filter: "highpass", hz: 5000 });
    if (at.bass !== null) bass(t, at.bass);
    if (at.lead !== null) lead(t, at.lead, at.hold);
    if (at.pad !== null) pad(t, at.pad);
    if (at.keys !== null) keys(t, at.keys);
    if (at.stab !== null) stab(t, at.stab);
    // Raindrops and record crackle land at random, so they never loop.
    if (mode === "rain" && Math.random() < 0.25) burst(t + Math.random() * stepS, { length: 0.015, peak: 0.01 + Math.random() * 0.03, filter: "highpass", hz: 5000 });
    if (mode === "noir" && Math.random() < 0.3) burst(t + Math.random() * stepS, { length: 0.004, peak: 0.05, filter: "highpass", hz: 3000 });
  }

  function tick() {
    // A throttled timer can fall behind; skip ahead rather than pile notes into the past.
    if (nextAt < audio.currentTime - 0.2) nextAt = audio.currentTime + 0.02;
    const horizon = audio.currentTime + LOOKAHEAD_S;
    while (nextAt < horizon) {
      if (step === 0) {
        layer = layerOf(crew, Date.now());
        pattern = barOf(mode, layer, bar);
        stepS = 60 / tempoOf(mode, layer) / 4;
        echoDelay.delayTime.setValueAtTime(stepS * 3, nextAt);
      }
      playStep(pattern[step], nextAt);
      nextAt += stepS;
      step = (step + 1) % STEPS;
      if (step === 0) bar += 1;
    }
  }

  function loopInto(buffer, level, fadeS, shape) {
    const source = audio.createBufferSource();
    const volume = audio.createGain();
    source.buffer = buffer;
    source.loop = true;
    const now = audio.currentTime;
    volume.gain.setValueAtTime(0, now);
    volume.gain.linearRampToValueAtTime(level, now + fadeS);
    (shape === undefined ? source : source.connect(shape)).connect(volume).connect(music);
    source.start();
    return { source, volume, mode };
  }

  function fadeAway(loop, seconds) {
    const now = audio.currentTime;
    loop.volume.gain.cancelScheduledValues(now);
    loop.volume.gain.setValueAtTime(loop.volume.gain.value, now);
    loop.volume.gain.linearRampToValueAtTime(0, now + seconds);
    loop.source.stop(now + seconds + 0.05);
  }

  function startBed() {
    if (bed?.mode === mode) return;
    stopBed();
    const recipe = BEDS[mode];
    if (recipe === undefined) return;
    const shape = audio.createBiquadFilter();
    shape.type = recipe.filter;
    shape.frequency.value = recipe.hz;
    bed = loopInto(noise, recipe.level, FADE_IN_S, shape);
  }

  function stopBed() {
    if (bed === null) return;
    fadeAway(bed, FADE_OUT_S);
    bed = null;
  }

  async function startVillage() {
    if (village !== null) return;
    villageTrack ??= fetch(VILLAGE_FILE)
      .then((response) => response.arrayBuffer())
      .then((bytes) => audio.decodeAudioData(bytes))
      .catch(() => {
        villageTrack = null;
        return null;
      });
    const track = await villageTrack;
    if (track === null || village !== null || !playing() || mode !== "village") return;
    village = loopInto(track, 1, VILLAGE_FADE_IN_S);
  }

  function stopVillage() {
    if (village === null) return;
    fadeAway(village, VILLAGE_FADE_OUT_S);
    village = null;
  }

  function refresh() {
    if (audio === null) return;
    const on = playing();
    const now = audio.currentTime;
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(master.gain.value, now);
    master.gain.linearRampToValueAtTime(on ? gain * MODE_LEVEL[mode] : 0, now + (on ? FADE_IN_S : FADE_OUT_S));
    if (on) {
      if (audio.state === "suspended") audio.resume();
      if (mode === "village") startVillage();
      else stopVillage();
      startBed();
      if (BARS[mode] === undefined) {
        clearInterval(clock);
        clock = null;
      } else if (clock === null) {
        nextAt = audio.currentTime + 0.06;
        clock = setInterval(tick, TICK_MS);
      }
      return;
    }
    clearInterval(clock);
    clock = null;
    stopBed();
    stopVillage();
    // Hidden, the context sleeps after the fade so a locked phone spends nothing on it.
    if (!visible) setTimeout(() => !visible && audio.suspend(), (VILLAGE_FADE_OUT_S + 0.1) * 1000);
  }

  const HIT_SOUNDS = {
    zap(t) {
      voice(t, { type: "square", hz: 2400, toHz: 180, length: 0.09, peak: 0.16, out: master });
      for (const after of [0.1, 0.14]) voice(t + after, { type: "square", hz: 1200 + Math.random() * 800, length: 0.025, peak: 0.07, out: master });
    },
    blip(t) {
      voice(t, { type: "square", hz: 1568, length: 0.05, peak: 0.1, out: master });
    },
    whir(t) {
      voice(t, { type: "sawtooth", hz: 70, toHz: 420, length: 0.55, peak: 0.16, attack: 0.15, cutoff: 900, out: master });
    },
    coin(t) {
      [1047, 1568, 2093].forEach((hz, index) => voice(t + index * 0.06, { type: "square", hz, length: index === 2 ? 0.35 : 0.06, peak: 0.14, out: master }));
    },
    buzz(t) {
      const gate = audio.createGain();
      gate.connect(master);
      for (let at = 0; at < 0.4; at += 0.035) gate.gain.setValueAtTime(Math.round(at / 0.035) % 2 === 0 ? 1 : 0.15, t + at);
      voice(t, { type: "sawtooth", hz: 98, length: 0.4, peak: 0.22, distort: true, out: gate });
      voice(t, { type: "square", hz: 104, length: 0.4, peak: 0.12, distort: true, out: gate });
    },
    fanfare(t) {
      [72, 76, 79, 84].forEach((note, index) => voice(t + index * 0.07, { type: "square", hz: hzOf(note), length: index === 3 ? 0.45 : 0.09, peak: 0.14, out: master }));
      voice(t + 0.21, { type: "triangle", hz: hzOf(60), length: 0.45, peak: 0.16, out: master });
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
      osc.connect(filter).connect(level).connect(master);
      osc.start(t);
      osc.stop(t + 1.02);
    },
    resolve(t) {
      voice(t, { type: "triangle", hz: hzOf(77), length: 0.18, peak: 0.13, out: master });
      for (const note of [76, 84]) voice(t + 0.16, { type: "triangle", hz: hzOf(note), length: 0.6, peak: 0.12, out: master });
    },
    // Ultra's own: landing a finisher, the round alarm, a hit that went wrong.
    finisher(t) {
      voice(t, { type: "sine", hz: 110, toHz: 30, length: 0.7, peak: 1, distort: true, out: master });
      burst(t, { length: 0.5, peak: 0.6, filter: "lowpass", hz: 900, out: master });
      [38, 41, 45].forEach((root, index) => stab(t + 0.12 + index * 0.08, powerChord(root), 0.1, 0.07, master));
      stab(t + 0.36, [62, 66, 69, 74], 0.6, 0.06, master);
    },
    "round-alarm"(t) {
      [69, 75, 69, 75, 69, 75].forEach((note, index) => {
        const at = t + index * 0.11;
        voice(at, { type: "square", hz: hzOf(note), length: 0.1, peak: 0.1, cutoff: 2500, out: master });
        if (index % 2 === 0) voice(at, { type: "sine", hz: 45, length: 0.2, peak: 0.4, out: master });
      });
    },
    "thud-glitch"(t) {
      voice(t, { type: "sine", hz: 70, toHz: 32, length: 0.45, peak: 0.9, out: master });
      for (let index = 0; index < 6; index += 1) {
        voice(t + 0.08 + index * 0.025, { type: "square", hz: 200 + Math.random() * 2800, length: 0.02, peak: 0.08, out: master });
      }
      voice(t + 0.08, { type: "sawtooth", hz: 98, length: 0.15, peak: 0.15, distort: true, out: master });
    },
  };

  function hear(detail) {
    if (detail?.house === undefined) return;
    const now = Date.now();
    crew = crewAfter(crew, detail, now);
    const hit = hitOf(detail, mode);
    if (hit === null || !playing() || !hitAllowed(lastHitAt[hit], now)) return;
    lastHitAt[hit] = now;
    HIT_SOUNDS[hit](audio.currentTime + 0.01);
  }

  target.addEventListener("crew-activity", (event) => hear(event.detail));

  return {
    get mode() {
      return mode;
    },
    setMode(next) {
      if (!MODES.includes(next)) return;
      mode = next;
      saveMode(storage, mode);
      step = 0;
      bar = 0;
      refresh();
      for (const watcher of watchers) watcher(mode);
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

// ---- the picker: one sheet, opened from the street's music button and the chat's

export function startPicker({ sheet, openers, soundtrack }) {
  const list = document.createElement("div");
  list.className = "tune-list";
  const buttons = MODES.map((mode) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `tune-mode tune-${mode}`;
    button.dataset.mode = mode;
    const name = document.createElement("span");
    name.className = "tune-name";
    name.textContent = MODE_NAMES[mode];
    name.dataset.text = MODE_NAMES[mode];
    const line = document.createElement("span");
    line.className = "tune-line";
    line.textContent = MODE_LINES[mode];
    button.append(name, line);
    button.addEventListener("click", () => {
      soundtrack.unlock();
      soundtrack.setMode(mode);
      close();
    });
    return button;
  });
  list.append(...buttons);
  sheet.querySelector(".tune-card").append(list);

  const show = () => {
    for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.mode === soundtrack.mode));
  };
  let opener = null;
  function close() {
    if (sheet.hidden) return;
    sheet.hidden = true;
    opener?.focus();
  }
  for (const button of openers) {
    button.setAttribute("aria-haspopup", "dialog");
    button.addEventListener("click", () => {
      opener = button;
      show();
      sheet.hidden = false;
      buttons.find((each) => each.dataset.mode === soundtrack.mode)?.focus();
    });
  }
  sheet.addEventListener("click", (event) => {
    if (event.target === sheet) close();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") close();
  });
}
