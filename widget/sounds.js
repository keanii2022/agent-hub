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
  // Opening a house: a woody "pop-bloop" up a fifth, like a little door swinging open.
  open: [
    { type: "sine", from: 523, to: 540, at: 0, attack: 0.003, length: 0.09, peak: 0.8 },
    { type: "triangle", from: 1046, at: 0, attack: 0.002, length: 0.04, peak: 0.2 },
    { type: "sine", from: 700, to: 784, at: 0.07, attack: 0.004, length: 0.16, peak: 0.9 },
    { type: "triangle", from: 1568, at: 0.07, attack: 0.002, length: 0.05, peak: 0.12 },
  ],
  // Closing it: the same pop, falling, softer.
  close: [
    { type: "sine", from: 784, to: 700, at: 0, attack: 0.003, length: 0.08, peak: 0.6 },
    { type: "sine", from: 540, to: 470, at: 0.06, attack: 0.004, length: 0.14, peak: 0.7 },
  ],
  // Opening a letter: a quick paper rustle, then a tiny music-box note.
  letter: [
    { type: "noise", from: 0, at: 0, attack: 0.004, length: 0.05, peak: 0.35, cutoff: 5000 },
    { type: "noise", from: 0, at: 0.06, attack: 0.004, length: 0.07, peak: 0.3, cutoff: 3500 },
    { type: "sine", from: 1397, at: 0.1, attack: 0.002, length: 0.35, peak: 0.7 },
    { type: "sine", from: 2794, at: 0.1, attack: 0.002, length: 0.12, peak: 0.15 },
  ],
  // New mail: a little three-note music box, up the chord, like a postie's bicycle bell.
  mail: [[1319, 0], [1568, 0.09], [2093, 0.18]].flatMap(([from, at]) => [
    { type: "sine", from, at, attack: 0.002, length: 0.3, peak: 0.75 },
    { type: "sine", from: from * 2.01, at, attack: 0.002, length: 0.1, peak: 0.18 },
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

/**
 * The village's own little sounds ("open", "close", "letter", "mail"), at the
 * chat's volume, read from storage each time since the chat's slider sets it.
 */
export function startVillageSounds({ storage, player }) {
  return {
    play(name) {
      const volume = loadVolume(storage);
      if (volume === 0) return;
      player.setGain(volumeGain(volume));
      player.play(name);
    },
  };
}

/** Whether the background music plays, "on" or "off"; on until the owner turns it off. */
export const AMBIENT_KEY = "agent-hub-ambient";
/** The music sits well under the chat's sounds: this share of their gain at the default volume. */
export const AMBIENT_SHARE = 0.3;
/**
 * The music's own fixed, quiet level. It has its own switch and doesn't follow
 * the sounds' volume, so muting the blips and chimes leaves the music on, and back.
 */
export const AMBIENT_LEVEL = Number((volumeGain(DEFAULT_VOLUME) * AMBIENT_SHARE).toFixed(2));
const AMBIENT_TAG = "agent-hub-ambient-loop";

export function loadAmbient(storage) {
  try {
    return storage.getItem(AMBIENT_KEY) !== "off";
  } catch {
    return true;
  }
}

export function saveAmbient(storage, on) {
  try {
    storage.setItem(AMBIENT_KEY, on ? "on" : "off");
  } catch {
    // Without storage the music just starts on again next load.
  }
}

/** Stops the music loop and the afplay it is playing. */
// The patterns are bracketed ("[a]gent…") so they never match the shell running this
// very command, whose own text holds them: plain words made pkill kill that shell
// first, so the playing afplay lived on, and pgrep always thought the music was up.
export function ambientStopCommand() {
  return `/usr/bin/pkill -f '[a]${AMBIENT_TAG.slice(1)}' >/dev/null 2>&1; /usr/bin/pkill -f '[/]sounds/ambient.m4a' >/dev/null 2>&1; true`;
}

/**
 * Starts the music: afplay on ambient.m4a again and again, for as long as
 * Übersicht runs, so quitting it ends the music too. The loop is named after
 * its gain, so a reload at the same volume leaves the music playing on
 * without a cut; at another volume (or when none runs) it starts afresh.
 * Null when the gain is 0.
 */
export function ambientStartCommand(soundsFolder, level = AMBIENT_LEVEL) {
  if (level <= 0) return null;
  const tag = `${AMBIENT_TAG}-${Math.round(level * 100)}`;
  const file = shellQuoted(`${soundsFolder}/ambient.m4a`);
  const loop = `while /usr/bin/pgrep -qf bersicht.app/Contents/MacOS/; do ${AFPLAY} -v ${level} ${file}; done`;
  return `/usr/bin/pgrep -qf '[a]${tag.slice(1)}$' || { ${ambientStopCommand()}; /usr/bin/nohup /bin/sh -c ${shellQuoted(loop)} ${tag} >/dev/null 2>&1 & }`;
}

/**
 * The background music, switched by `toggle()` and kept on or off in storage,
 * apart from the sounds' volume. `start(door)` begins it once a door is there to run commands.
 */
export function startAmbient({ storage }) {
  let door = null;
  let on = loadAmbient(storage);
  let played = false;
  const run = (command) => {
    if (door !== null && command !== null) Promise.resolve(door.run(command)).catch(() => {});
  };
  const play = () => {
    if (door === null || !door.soundsFolder) return;
    played = true;
    run(on ? ambientStartCommand(door.soundsFolder) : ambientStopCommand());
  };
  return {
    get on() {
      return on;
    },
    /** Takes the newest door; starts the music the first time there is one. */
    start(nextDoor) {
      door = nextDoor ?? door;
      if (door !== null && !played) play();
    },
    refresh: () => play(),
    toggle() {
      on = !on;
      saveAmbient(storage, on);
      play();
      return on;
    },
  };
}

/**
 * Whether a new letter landed in any mailbox since `seen` (null on the first
 * news, which only sets the baseline). Returns the new `seen`: each house's letter time.
 */
export function mailArrived(seen, boxes) {
  const times = new Map(boxes.filter((box) => typeof box.letter?.writtenAt === "string").map((box) => [box.project, box.letter.writtenAt]));
  if (seen === null) return { seen: times, arrived: false };
  const arrived = [...times].some(([project, at]) => seen.get(project) !== at);
  return { seen: times, arrived };
}
