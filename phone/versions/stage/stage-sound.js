// The stage's sound: the hub's own ambient loop, on unless the owner turns it off in Settings.
// iPhone Safari keeps a page silent until a tap, so the loop starts on the first tap anywhere,
// and it pauses while the app is in the background.

export const SOUND_KEY = "agent-hub-stage-sound";
export const AMBIENT_FILE = "/widget/sounds/ambient.m4a";
export const LEVEL = 0.5;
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

export function startStageSound({ storage, page = document, makeAudio = () => new AudioContext(), load = fetchBytes }) {
  let on = soundOnIn(storage);
  let heardTap = false;
  let audio = null;
  let gain = null;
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
        audio = makeAudio();
        gain = audio.createGain();
        gain.gain.value = 0;
        gain.connect(audio.destination);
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

  const onGesture = () => {
    heardTap = true;
    play();
  };
  for (const name of GESTURES) page.addEventListener(name, onGesture, { capture: true, passive: true });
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
