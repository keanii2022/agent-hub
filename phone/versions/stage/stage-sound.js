// The stage's sound: the hub's own ambient loop, a soft tick on taps, and the hub's open and close
// sounds as panels come and go; all on unless the owner turns them off in Settings.
// iPhone Safari keeps a page silent until a tap, so it all starts on the first tap anywhere,
// and the loop pauses while the app is in the background.

export const SOUND_KEY = "agent-hub-stage-sound";
export const AMBIENT_FILE = "/widget/sounds/ambient.m4a";
export const cueFile = (name) => `/widget/sounds/${name}.wav`;
export const LEVEL = 0.5;
export const EFFECTS_LEVEL = 0.6;
export const PANELS = "section, dialog, [role=dialog]";
const TICK_S = 0.05;
const TICK_LEVEL = 0.25;
const FADE_IN_S = 2.5;
const FADE_OUT_S = 0.4;
// WebKit only lets audio start from a finished tap or a key, not from a touch that's still down.
const GESTURES = ["click", "touchend", "keydown"];

export function soundOnIn(storage) {
  try {
    return storage.getItem(SOUND_KEY) !== "off";
  } catch {
    return true;
  }
}

function fetchBytes(url) {
  return fetch(url).then((response) => {
    if (!response.ok) throw new Error(`sound ${response.status}`);
    return response.arrayBuffer();
  });
}

// Web Audio follows the iPhone's silent switch by default, so a phone on silent heard nothing.
// "playback" lets the stage be heard like a music app; older Safari has no audioSession.
function playEvenOnSilent(nav) {
  try {
    if (nav?.audioSession) nav.audioSession.type = "playback";
  } catch {
    // Not allowed here: the switch decides.
  }
}

/**
 * @param {{ storage: Pick<Storage, "getItem" | "setItem">, page?: Document, makeAudio?: () => AudioContext,
 *   load?: (url: string) => Promise<ArrayBuffer>, observe?: ((onChange: (opened: boolean) => void) => void) | null,
 *   nav?: Navigator }} options
 */
export function startStageSound({ storage, page = document, makeAudio = () => new AudioContext(), load = fetchBytes, observe = null, nav = globalThis.navigator }) {
  let on = soundOnIn(storage);
  let heardTap = false;
  let audio = null;
  let gain = null;
  let effects = null;
  const cues = {};
  let track = null;
  let source = null;
  let starting = false;

  const shouldPlay = () => on && heardTap && page.visibilityState !== "hidden";

  function glideTo(level, seconds) {
    const now = audio.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(gain.gain.value, now);
    gain.gain.linearRampToValueAtTime(level, now + seconds);
  }

  // The context is made and resumed before the first await, so it still counts as part of the tap.
  async function play() {
    if (!shouldPlay() || source !== null || starting) return;
    starting = true;
    try {
      if (audio === null) {
        playEvenOnSilent(nav);
        audio = makeAudio();
        gain = audio.createGain();
        gain.gain.value = 0;
        gain.connect(audio.destination);
        effects = audio.createGain();
        effects.gain.value = EFFECTS_LEVEL;
        effects.connect(audio.destination);
      }
      const resumed = audio.resume?.();
      track ??= load(AMBIENT_FILE).then((bytes) => audio.decodeAudioData(bytes));
      await resumed;
      const buffer = await track;
      if (!shouldPlay()) return;
      source = audio.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.connect(gain);
      source.start();
      glideTo(LEVEL, FADE_IN_S);
    } catch {
      // A file that didn't load is tried again on the next tap.
      track = null;
    } finally {
      starting = false;
    }
  }

  function stop() {
    if (source === null) return;
    const ending = source;
    source = null;
    glideTo(0, FADE_OUT_S);
    ending.stop(audio.currentTime + FADE_OUT_S);
  }

  function cueBytes(name) {
    cues[name] ??= load(cueFile(name))
      .then((bytes) => audio.decodeAudioData(bytes))
      .catch(() => {
        delete cues[name];
        return null;
      });
    return cues[name];
  }

  async function cue(name) {
    if (!on || audio === null || page.visibilityState === "hidden") return;
    const buffer = await cueBytes(name);
    if (buffer === null || !on) return;
    const one = audio.createBufferSource();
    one.buffer = buffer;
    one.connect(effects);
    one.start();
  }

  // A short soft tick made on the spot, for taps that don't open or close anything.
  function tick() {
    if (!on || audio === null || page.visibilityState === "hidden") return;
    const now = audio.currentTime;
    const tone = audio.createOscillator();
    const level = audio.createGain();
    tone.type = "sine";
    tone.frequency.setValueAtTime(1400, now);
    tone.frequency.exponentialRampToValueAtTime(900, now + TICK_S);
    level.gain.setValueAtTime(TICK_LEVEL, now);
    level.gain.exponentialRampToValueAtTime(0.001, now + TICK_S);
    tone.connect(level).connect(effects);
    tone.start(now);
    tone.stop(now + TICK_S);
  }

  // A tap that opens or closes a panel plays that panel's sound instead of the tick; the panel
  // change is seen first, since observers run before the timer.
  let tapTimer = 0;
  let movedThisTap = false;
  const onGesture = (event) => {
    heardTap = true;
    play();
    if (event?.type !== "click" || !event.target?.closest?.("button, a, [role=button], [role=switch], [role=tab]")) return;
    movedThisTap = false;
    clearTimeout(tapTimer);
    tapTimer = setTimeout(() => {
      if (!movedThisTap) tick();
    }, 0);
  };
  for (const name of GESTURES) page.addEventListener(name, onGesture, { capture: true, passive: true });
  page.addEventListener("submit", () => cue("send"), { capture: true });

  const watch = observe ?? ((onChange) => {
    if (typeof MutationObserver === "undefined" || !page.body) return;
    new MutationObserver((changes) => {
      for (const change of changes) {
        // Setting hidden to what it already was still counts as a change here.
        const wasHidden = change.oldValue !== null;
        if (change.target.matches?.(PANELS) && wasHidden !== change.target.hidden) onChange(!change.target.hidden);
      }
    }).observe(page.body, { subtree: true, attributes: true, attributeFilter: ["hidden"], attributeOldValue: true });
  });
  watch((opened) => {
    movedThisTap = true;
    cue(opened ? "open" : "close");
  });
  page.addEventListener("visibilitychange", () => (page.visibilityState === "hidden" ? stop() : play()));

  return {
    get on() {
      return on;
    },
    get playing() {
      return source !== null;
    },
    setOn(value) {
      on = value;
      try {
        storage.setItem(SOUND_KEY, value ? "on" : "off");
      } catch {
        // Private mode: the switch still works for this visit.
      }
      if (value) {
        heardTap = true;
        play();
      } else stop();
    },
  };
}
