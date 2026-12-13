// The build soundtrack (step 76a): original music made live with Web Audio, so the owner can hear the crew
// working. Off / Chill / Focus / ULTRA BUILD. It builds up while houses are busy and strips back to a bed when
// they go quiet, with one-off hits for edits, runs, tests, commits and asks. The crew's news comes as
// "crew-activity" events (phone/crew-activity.js); without them it simply plays the groove one layer short of full.

export const MODES = ["off", "chill", "focus", "ultra"];
export const MODE_NAMES = { off: "Off", chill: "Chill", focus: "Focus", ultra: "ULTRA BUILD" };
const MODE_LINES = { off: "silence", chill: "lo-fi drift", focus: "dark synthwave", ultra: "full arcade riot" };
export const SOUNDTRACK_KEY = "agent-hub-soundtrack";

export const TOP_LAYER = 3;
export const UNHEARD_LAYER = 2;
/** After the last busy house goes quiet, the groove keeps one layer this long before it drops to the bed. */
export const IDLE_HOLD_MS = 30_000;
export const HIT_GAP_MS = 150;
export const STEPS = 16;

const TEMPO_RANGE = { chill: [72, 80], focus: [100, 110], ultra: [160, 180] };
// Ultra rides loudest; the limiter keeps it from clipping.
const MODE_LEVEL = { off: 0, chill: 0.55, focus: 0.75, ultra: 0.95 };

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

/** Beats per minute: the busier the crew, the faster, inside each mode's range. */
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

export function hitOf(detail) {
  if (detail?.event !== undefined) return HITS[detail.event] ?? null;
  return detail?.kind === "done" ? "resolve" : null;
}

export function hitAllowed(lastAt, now) {
  return lastAt === undefined || now - lastAt >= HIT_GAP_MS;
}

// ---- the tracks: each bar is 16 steps; a step says what plays on it

const emptyStep = () => ({ kick: false, snare: false, hat: 0, crash: false, bass: null, lead: null, pad: null });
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

// E phrygian, the flat second is the menace: E, E, G, F.
const ULTRA_ROOTS = [40, 40, 43, 41];
const ULTRA_RIFF = [0, 0, 12, 0, null, 0, 10, 0, 0, 12, 0, 7, null, 6, 5, 1];
const ULTRA_LEAD = [0, null, null, 3, null, null, 5, null, 7, null, null, 5, null, null, 3, 1];

function ultraBar(layer, bar) {
  const root = ULTRA_ROOTS[bar % ULTRA_ROOTS.length];
  const fill = bar % 4 === 3;
  const steps = emptyBar();
  steps.forEach((step, at) => {
    if (layer >= 1) step.bass = ULTRA_RIFF[at] === null ? null : root + ULTRA_RIFF[at];
    else if (at % 8 === 0) step.bass = root;
    step.hat = layer >= 2 ? (at % 8 === 6 ? 2 : 1) : at % 2 === 0 ? 1 : 0;
  });
  if (layer >= 1) for (const at of [0, 4, 8, 12]) steps[at].kick = true;
  if (layer >= 2) {
    for (const at of fill ? [4, 12, 13, 14, 15] : [4, 12]) steps[at].snare = true;
    steps[0].lead = root + 24;
    steps[8].lead = root + 24;
  }
  if (layer >= TOP_LAYER) {
    for (const at of [2, 10, 14]) steps[at].kick = true;
    steps.forEach((step, at) => {
      step.lead = ULTRA_LEAD[at] === null ? null : root + 24 + ULTRA_LEAD[at];
    });
    steps[0].crash = bar % 4 === 0;
  }
  return steps;
}

const BARS = { chill: chillBar, focus: focusBar, ultra: ultraBar };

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
  let hiss = null;
  let clock = null;
  let step = 0;
  let bar = 0;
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
    const delay = audio.createDelay(1);
    const feedback = audio.createGain();
    const tone = audio.createBiquadFilter();
    feedback.gain.value = 0.35;
    tone.type = "lowpass";
    tone.frequency.value = 2500;
    echoIn.connect(delay).connect(tone).connect(feedback).connect(delay);
    tone.connect(music);
    echoDelay = delay;

    noise = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
    const samples = noise.getChannelData(0);
    for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;

    grit = new Float32Array(1024);
    for (let i = 0; i < grit.length; i += 1) grit[i] = Math.tanh(((i / (grit.length - 1)) * 2 - 1) * 6);
  }

  function voice(t, { type, hz, toHz, length, peak, attack = 0.004, cutoff, distort = false, echo = false, detune = 0, out = music }) {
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
    const hard = mode === "ultra";
    voice(t, { type: "sine", hz: hard ? 190 : 150, toHz: 42, length: hard ? 0.24 : 0.3, peak: mode === "chill" ? 0.45 : 0.9, distort: hard });
    if (hard) burst(t, { length: 0.012, peak: 0.3, filter: "highpass", hz: 3000 });
  }

  function snare(t) {
    if (mode === "chill") {
      burst(t, { length: 0.1, peak: 0.12, filter: "bandpass", hz: 1400 });
      return;
    }
    burst(t, { length: mode === "ultra" ? 0.14 : 0.18, peak: 0.5, filter: "bandpass", hz: 1900 });
    voice(t, { type: "triangle", hz: 200, toHz: 150, length: 0.08, peak: 0.3, distort: mode === "ultra" });
  }

  function hat(t, open) {
    const peak = mode === "chill" ? 0.05 : mode === "ultra" ? 0.14 : 0.1;
    burst(t, { length: open ? 0.2 : 0.03, peak, filter: "highpass", hz: 8000 });
  }

  function bass(t, note) {
    if (mode === "ultra") voice(t, { type: "square", hz: hzOf(note), length: stepS * 0.95, peak: 0.28, distort: true, cutoff: 1400 });
    else if (mode === "focus") voice(t, { type: "sawtooth", hz: hzOf(note), length: stepS * 0.9, peak: 0.3, cutoff: 520 });
    else voice(t, { type: "sine", hz: hzOf(note), length: stepS * 6, peak: 0.3, attack: 0.02 });
  }

  function lead(t, note) {
    const hz = hzOf(note);
    if (mode === "ultra") voice(t, { type: "square", hz, length: stepS * 1.6, peak: 0.13, cutoff: 3200 });
    else if (mode === "focus") voice(t, { type: "sawtooth", hz, length: stepS * 0.8, peak: 0.08, cutoff: 2200, echo: true });
    else voice(t, { type: "triangle", hz, length: 0.6, peak: 0.1, attack: 0.01, echo: true });
  }

  function pad(t, chord) {
    const length = stepS * STEPS * 1.05;
    const cutoff = mode === "chill" ? 900 : 650;
    for (const note of chord) {
      for (const detune of [-7, 7]) voice(t, { type: "sawtooth", hz: hzOf(note), length, peak: 0.035, attack: length * 0.35, cutoff, detune });
    }
  }

  function playStep(at, t) {
    if (at.kick) kick(t);
    if (at.snare) snare(t);
    if (at.hat > 0) hat(t, at.hat === 2);
    if (at.crash) burst(t, { length: 1.2, peak: 0.22, filter: "highpass", hz: 5000 });
    if (at.bass !== null) bass(t, at.bass);
    if (at.lead !== null) lead(t, at.lead);
    if (at.pad !== null) pad(t, at.pad);
  }

  function tick() {
    // A throttled timer can fall behind; skip ahead rather than pile notes into the past.
    if (nextAt < audio.currentTime - 0.2) nextAt = audio.currentTime + 0.02;
    const horizon = audio.currentTime + LOOKAHEAD_S;
    while (nextAt < horizon) {
      if (step === 0) {
        const layer = layerOf(crew, Date.now());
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

  function startHiss() {
    if (hiss !== null) return;
    const shape = audio.createBiquadFilter();
    const level = audio.createGain();
    shape.type = "lowpass";
    shape.frequency.value = 1200;
    level.gain.value = 0.012;
    hiss = audio.createBufferSource();
    hiss.buffer = noise;
    hiss.loop = true;
    hiss.connect(shape).connect(level).connect(music);
    hiss.start();
  }

  function stopHiss() {
    if (hiss === null) return;
    hiss.stop(audio.currentTime + FADE_OUT_S);
    hiss = null;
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
      if (clock === null) {
        nextAt = audio.currentTime + 0.06;
        clock = setInterval(tick, TICK_MS);
      }
      if (mode === "chill") startHiss();
      else stopHiss();
      return;
    }
    clearInterval(clock);
    clock = null;
    stopHiss();
    // Hidden, the context sleeps after the fade so a locked phone spends nothing on it.
    if (!visible) setTimeout(() => !visible && audio.suspend(), (FADE_OUT_S + 0.1) * 1000);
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
  };

  function hear(detail) {
    if (detail?.house === undefined) return;
    const now = Date.now();
    crew = crewAfter(crew, detail, now);
    const hit = hitOf(detail);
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
