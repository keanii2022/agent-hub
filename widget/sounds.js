// The chat's sounds (steps 58, 59 and 61k): a bloop on send, a two-note ding when a
// reply lands, a double buzz when an approval is waiting. The village itself rings a
// small rising chime when a project's steps-done count goes up in the ledger. They are WAV files
// rendered from the note recipes below and played with macOS's afplay. Only what
// changed since the last answer the box saw makes a sound, so opening the panel
// or loading the widget is silent. The owner's volume is kept in localStorage.

export const VOLUME_KEY = "agent-hub-chat-volume";
/** Step 58's mute, "on" or "off"; read once to carry a mute over as volume 0. */
export const OLD_MUTE_KEY = "agent-hub-chat-sounds";
/** The volume, in percent, the slider moves by. */
export const VOLUME_STEP = 10;
/** The volume until the owner picks one: half way, which plays at afplay's -v 0.35. */
export const DEFAULT_VOLUME = 50;

/**
 * afplay's -v for a volume in percent. A power curve, because ears hear
 * loudness that way, but 1.5 rather than squared: squared left 50% at 0.25,
 * too quiet through afplay. 100% is 1.0, the files as made (0.9 peak), so it
 * never clips.
 */
export function volumeGain(volume) {
  return (volume / 100) ** 1.5;
}

function snappedVolume(volume) {
  return Math.min(100, Math.max(0, Math.round(volume / VOLUME_STEP) * VOLUME_STEP));
}

function finishedReplies(answer) {
  const turns = Array.isArray(answer.turns) ? answer.turns : [];
  const agentTurns = turns.filter((turn) => turn.who === "agent").length;
  // While the reply runs, the last agent turn is still streaming in.
  const streaming = answer.running === true && turns.at(-1)?.who === "agent";
  return streaming ? agentTurns - 1 : agentTurns;
}

function waitingIds(answer) {
  return answer.running === true && Array.isArray(answer.approvals) ? answer.approvals.map((request) => request.id) : [];
}

/**
 * The sounds one chat answer earns, given what was `seen` before it (null on the
 * first answer after the panel opens, which only sets the baseline). Returns the
 * sounds to play, "reply" and/or "approval", at most one of each, and the new `seen`.
 */
export function newSounds(seen, answer) {
  const replies = finishedReplies(answer);
  const ids = waitingIds(answer);
  if (seen === null) return { seen: { replies, approvals: new Set(ids) }, sounds: [] };
  const sounds = [];
  if (replies > seen.replies) sounds.push("reply");
  if (ids.some((id) => !seen.approvals.has(id))) sounds.push("approval");
  return { seen: { replies, approvals: new Set([...seen.approvals, ...ids]) }, sounds };
}

/**
 * The owner's volume in percent, a step of 10. Storage can refuse, and then it
 * is the default and the choice is forgotten. Step 58's mute becomes 0 and is
 * moved over to the volume.
 */
export function loadVolume(storage) {
  try {
    const saved = storage.getItem(VOLUME_KEY);
    if (saved !== null && saved.trim() !== "" && Number.isFinite(Number(saved))) return snappedVolume(Number(saved));
    const muted = storage.getItem(OLD_MUTE_KEY) === "off";
    storage.removeItem(OLD_MUTE_KEY);
    if (!muted) return DEFAULT_VOLUME;
    storage.setItem(VOLUME_KEY, "0");
    return 0;
  } catch {
    return DEFAULT_VOLUME;
  }
}

function saveVolume(storage, volume) {
  try {
    storage.setItem(VOLUME_KEY, String(volume));
  } catch {
    // See loadVolume.
  }
}

/**
 * The chat's sounds. `player.unlock()` is called on the owner's gestures in the
 * panel (afplay needs none), `player.play(name)` plays "send", "reply" or "approval", and
 * `player.setGain(gain)` sets how loud. `hear(answer)` takes each answer the box
 * shows; `forget()` makes the next one the baseline again.
 */
export function startSounds({ storage, player }) {
  let volume = loadVolume(storage);
  let seen = null;
  player.setGain(volumeGain(volume));
  const play = (name) => {
    if (volume > 0) player.play(name);
  };
  return {
    get volume() {
      return volume;
    },
    /** Sets and keeps the volume, snapped to a step of 10. */
    setVolume(next) {
      volume = snappedVolume(next);
      saveVolume(storage, volume);
      player.setGain(volumeGain(volume));
    },
    /** The reply chime once, at the volume now: the slider's preview. */
    preview: () => play("reply"),
    unlock: () => player.unlock(),
    sent: () => play("send"),
    /** `quiet` names sounds this answer earns but shouldn't play: the phone rings "done" instead of "reply" when a turn ends. */
    hear(answer, quiet = []) {
      const heard = newSounds(seen, answer);
      seen = heard.seen;
      for (const name of heard.sounds) if (!quiet.includes(name)) play(name);
    },
    forget() {
      seen = null;
    },
  };
}

/**
 * Whether any project's steps-done count went up since `seen` (null on the first
 * news, which only sets the baseline). A project new to the ledger is a baseline too.
 * Returns the new `seen`: each project's done count.
 */
export function stepsFinished(seen, rows) {
  const done = new Map(rows.filter((row) => row.steps !== null).map((row) => [row.project, row.steps.done]));
  if (seen === null) return { seen: done, finished: false };
  const finished = [...done].some(([project, count]) => seen.has(project) && count > seen.get(project));
  return { seen: done, finished };
}

/**
 * The village's step chime: `hear(rows)` takes each news's ledger rows and plays
 * "step" once when a count went up. The volume is read from storage each time,
 * since the chat's slider is where it is set.
 */
export function startStepChime({ storage, player }) {
  let seen = null;
  return {
    hear(rows) {
      const heard = stepsFinished(seen, rows);
      seen = heard.seen;
      if (!heard.finished) return;
      const volume = loadVolume(storage);
      if (volume === 0) return;
      player.setGain(volumeGain(volume));
      player.play("step");
    },
  };
}

/**
 * The notes of each sound, the recipe scripts/hub/make-sounds.ts renders into
 * widget/sounds/<name>.wav. Each note ramps up from silence over `attack` and
 * back down by `length` (seconds), so it never clicks; `to` glides the pitch,
 * and `wobble` shakes it (`rate` times a second, `depth` Hz either way).
 * Step 61k: short and bright, in the spirit of early-2000s chat apps. Our own
 * recipes, made from scratch, with nothing sampled.
 */
export const NOTES = {
  // A bubbly "bloop": a tiny pop, then a sine swept up an octave and a half.
  send: [
    { type: "sine", from: 1900, to: 1100, at: 0, attack: 0.002, length: 0.022, peak: 0.45 },
    { type: "sine", from: 360, to: 1150, at: 0.006, attack: 0.006, length: 0.12, peak: 1 },
    { type: "triangle", from: 360, to: 1150, at: 0.006, attack: 0.006, length: 0.1, peak: 0.3 },
  ],
  // A plinky ding up a major third: a bell sine with a short square "plink" on each note.
  reply: [[988, 0], [1245, 0.09]].flatMap(([from, at]) => [
    { type: "sine", from, at, attack: 0.003, length: 0.24, peak: 0.85 },
    { type: "square", from, at, attack: 0.002, length: 0.06, peak: 0.16 },
    { type: "triangle", from: from * 2, at, attack: 0.002, length: 0.09, peak: 0.12 },
  ]),
  // A small rising chime, G5 then C6: rounder and slower than the reply's ding, so a finished step reads apart.
  step: [[784, 0], [1047, 0.13]].flatMap(([from, at]) => [
    { type: "sine", from, at, attack: 0.004, length: 0.32, peak: 0.9 },
    { type: "triangle", from: from * 2, at, attack: 0.003, length: 0.12, peak: 0.1 },
  ]),
  // A cute buzz, twice: a wobbling saw over a round square, low and short.
  approval: [0, 0.17].flatMap((at) => [
    { type: "sawtooth", from: 170, to: 150, at, attack: 0.006, length: 0.12, peak: 0.42, wobble: { rate: 32, depth: 22 } },
    { type: "square", from: 340, to: 300, at, attack: 0.006, length: 0.11, peak: 0.16, wobble: { rate: 32, depth: 30 } },
    { type: "sine", from: 170, to: 150, at, attack: 0.006, length: 0.12, peak: 0.6 },
  ]),
};

const AFPLAY = "/usr/bin/afplay";

/**
 * The shell command that plays one sound at `gain` without waiting for it, or
 * null when the gain is 0. Silenced and sent to the background, so Übersicht's
 * run() returns at once.
 */
export function afplayCommand(soundsFolder, name, gain) {
  const level = Number(gain.toFixed(2));
  if (level <= 0) return null;
  return `${AFPLAY} -v ${level} ${shellQuoted(`${soundsFolder}/${name}.wav`)} >/dev/null 2>&1 &`;
}

function shellQuoted(text) {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}

/**
 * Plays the sounds with macOS's afplay through the door's run(), since
 * Übersicht's WKWebView stayed silent with Web Audio. `doorNow()` gives the
 * chat's door (null while it is closed): its `run` and the installed widget's
 * `soundsFolder`.
 */
export function afplayPlayer(doorNow) {
  let gain = volumeGain(DEFAULT_VOLUME);
  return {
    setGain(next) {
      gain = next;
    },
    unlock() {},
    play(name) {
      const door = doorNow();
      if (!door?.soundsFolder) return;
      const command = afplayCommand(door.soundsFolder, name, gain);
      if (command !== null) Promise.resolve(door.run(command)).catch(() => {});
    },
  };
}
