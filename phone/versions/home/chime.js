// Soft sounds made on the spot with Web Audio, no files: a rising two-note
// chime when someone signs on, a lighter blip when an IM arrives, one low
// warm note when the crew answers in an open chat. Off until
// Keani turns it on; the choice is remembered on this device.

const SOUND_KEY = "home-sound";
const NOTES = {
  signOn: [
    [523.25, 0],
    [783.99, 0.12],
  ],
  message: [
    [880, 0],
    [1174.66, 0.09],
  ],
  reply: [[392, 0]],
};
const LOUDNESS = { signOn: 0.08, message: 0.08, reply: 0.05 };

let audio = null;

export const soundIsOn = () => localStorage.getItem(SOUND_KEY) === "on";

export function setSound(on) {
  localStorage.setItem(SOUND_KEY, on ? "on" : "off");
  if (on) play("signOn");
}

/** Plays `kind` when sound is on. Browsers only allow it after a tap, so a blocked one stays silent. */
export function play(kind) {
  if (!soundIsOn()) return;
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") audio.resume();
    const start = audio.currentTime + 0.02;
    for (const [pitch, after] of NOTES[kind]) {
      const tone = audio.createOscillator();
      const level = audio.createGain();
      tone.type = kind === "reply" ? "triangle" : "sine";
      tone.frequency.value = pitch;
      level.gain.setValueAtTime(0, start + after);
      level.gain.linearRampToValueAtTime(LOUDNESS[kind], start + after + 0.02);
      level.gain.exponentialRampToValueAtTime(0.0001, start + after + 0.6);
      tone.connect(level).connect(audio.destination);
      tone.start(start + after);
      tone.stop(start + after + 0.65);
    }
  } catch {
    // No audio on this device: the glow still shows.
  }
}
