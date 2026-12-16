// Step 78: voice in the hall. The mic (an AudioWorklet gathers samples, the
// page turns them into the 16 kHz 16-bit sound the Mac hears) and the crew's
// voices (the Mac's sound, played one line after another). The pure pieces up
// top are tested alone; the Mac decides who spoke and what to do with it.

export const HEAR_RATE = 16000;
export const MOST_HEAR_MS = 30000;
export const NOT_SET_UP_WORDS = "Voice isn't set up on the Mac yet.";
const MISHEARD_WORDS = "The Mac couldn't make that out.";
const MOST_HEAR_BYTES = (HEAR_RATE * MOST_HEAR_MS) / 1000 * 2;
export const SPEECH_LEVEL = 0.02;
const SPEECH_START_MS = 120;
const QUIET_AFTER_MS = 1200;
// People pause mid-sentence for a second or more; shorter than this cut Keani off.
const CALL_QUIET_AFTER_MS = 2000;
// While the crew talks, their own sound comes back in through the mic: only louder, longer speech cuts in.
const BARGE_LEVEL = SPEECH_LEVEL * 3;
const BARGE_START_MS = 350;
/** After Keani's turn lands, how long the call waits for the crew to start before listening again. */
export const CREW_START_GRACE_MS = 5000;
/** How much sound from before speech starts is kept, so the first word isn't clipped. */
const PRE_ROLL_MS = 500;
const NOTHING_AFTER_MS = 8000;
const CAPTURE_MODULE = "/phone/voice-capture.js";

/** The mic's samples at `fromRate`, averaged down to 16 kHz. */
export function downsampleTo16k(samples, fromRate) {
  if (fromRate === HEAR_RATE) return Float32Array.from(samples);
  const step = fromRate / HEAR_RATE;
  const out = new Float32Array(Math.floor(samples.length / step));
  for (let at = 0; at < out.length; at += 1) {
    const from = Math.floor(at * step);
    const to = Math.min(samples.length, Math.max(from + 1, Math.floor((at + 1) * step)));
    let sum = 0;
    for (let each = from; each < to; each += 1) sum += samples[each];
    out[at] = sum / (to - from);
  }
  return out;
}

/** Samples from -1..1 as 16-bit little-endian bytes, clipped. */
export function int16LittleEndianOf(samples) {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let at = 0; at < samples.length; at += 1) {
    const sample = Math.max(-1, Math.min(1, samples[at]));
    view.setInt16(at * 2, Math.round(sample < 0 ? sample * 0x8000 : sample * 0x7fff), true);
  }
  return bytes;
}

/** How loud a chunk is (its root mean square). */
export function levelOf(samples) {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.sqrt(sum / samples.length);
}

/**
 * Listens to chunk levels and says when to stop: "listening" (no speech yet),
 * "speaking", "done" (speech then a quiet spell), "nothing" (no speech in
 * time) or "full" (the most it may hear, with speech in it).
 */
export function speechGate({ quietAfterMs = QUIET_AFTER_MS, nothingAfterMs = NOTHING_AFTER_MS, mostMs = MOST_HEAR_MS, speechLevel = SPEECH_LEVEL, speechStartMs = SPEECH_START_MS } = {}) {
  let elapsed = 0;
  let loudFor = 0;
  let quietFor = 0;
  let spoke = false;
  return {
    get heardSpeech() {
      return spoke;
    },
    feed(level, ms) {
      elapsed += ms;
      if (level >= speechLevel) {
        loudFor += ms;
        quietFor = 0;
        if (loudFor >= speechStartMs) spoke = true;
      } else {
        loudFor = 0;
        quietFor += ms;
      }
      if (elapsed >= mostMs) return spoke ? "full" : "nothing";
      if (spoke && quietFor >= quietAfterMs) return "done";
      if (!spoke && elapsed >= nothingAfterMs) return "nothing";
      return spoke ? "speaking" : "listening";
    },
  };
}

/** Seconds of quiet before a line: a short, slightly uneven beat when the speaker changes, a breath when the same one keeps going. */
export function turnGapOf(before, agent, random = Math.random) {
  if (before === null) return 0;
  if (before === agent) return 0.15;
  return 0.7 + random() * 0.2;
}

/** A spoken line split into sentences; pieces with no words (a lone "...") are dropped. */
export function sentencesOf(text) {
  return text
    .split(/(?<=[.!?…])\s+/)
    .map((piece) => piece.trim())
    .filter((piece) => /[\p{L}\p{N}]/u.test(piece));
}

/** The own voice babbles on a line of a word or two, so the first chunk holds at least this many. */
const FIRST_CHUNK_WORDS_AT_LEAST = 4;

/**
 * A line cut into what the Mac makes in one go: the opening sentence alone, so
 * the first sound comes soon, then the rest as one run. The Mac's voice makes
 * lines one at a time and a cloned voice is slower than real time, so one
 * request per sentence left a silence between every one of them.
 */
export function speechChunksOf(text) {
  const sentences = sentencesOf(text);
  let first = 0;
  let words = 0;
  while (first < sentences.length && words < FIRST_CHUNK_WORDS_AT_LEAST) words += sentences[first++].split(/\s+/).length;
  return [sentences.slice(0, first).join(" "), sentences.slice(first).join(" ")].filter((chunk) => chunk !== "");
}

/** A hand-off said out loud by the member who spoke just before it, so a call always hears that it waits on the owner's yes. */
function handoffLineOf(turns, at) {
  const speaker = turns.slice(0, at).findLast((turn) => turn.who === "agent");
  if (speaker === undefined) return null;
  const text = turns[at].state === "refused" ? turns[at].reason : `Waiting on your yes. Tap it on the phone and it goes to ${turns[at].project}.`;
  return { who: "agent", agent: speaker.agent, name: speaker.name, text, at: turns[at].at };
}

/**
 * The crew words to say out loud, given how far they were already said:
 * `from` is the first turn not said in full and `said` how many of its
 * letters were. Finished turns (a later turn exists, or the crew stopped
 * answering) are said whole; the one still coming is said up to its last
 * finished sentence, so the first words start while the rest is written.
 * Only agent turns and hand-offs are said. `upTo` and `said` are the next mark.
 */
export function turnsToSpeak(turns, answering, from, said = 0) {
  if (from > turns.length) return { speak: [], upTo: turns.length, said: 0 };
  const finished = answering ? Math.max(0, turns.length - 1) : turns.length;
  const speak = [];
  const say = (turn, text) => {
    if (turn.who === "agent" && /[\p{L}\p{N}]/u.test(text)) speak.push(text === turn.text ? turn : { ...turn, text: text.trim() });
  };
  let upTo = from;
  let letters = said;
  for (; upTo < finished; upTo += 1, letters = 0) {
    const turn = turns[upTo];
    if (turn.who === "handoff") {
      const line = handoffLineOf(turns, upTo);
      if (line !== null) speak.push(line);
    } else say(turn, turn.text.slice(letters));
  }
  const coming = turns[upTo];
  if (answering && coming?.who === "agent") {
    const lastEnd = [...coming.text.slice(letters).matchAll(/[.!?…]+(?=\s)/gu)].at(-1);
    if (lastEnd !== undefined) {
      const to = letters + lastEnd.index + lastEnd[0].length;
      say(coming, coming.text.slice(letters, to));
      letters = to;
    }
  }
  return { speak, upTo, said: letters };
}

/** The call's ears for a phase: while the crew talks, only a clear cut-in counts; otherwise a short pause ends Keani's turn. Silence never ends a call. */
export function callGateFor(phase) {
  if (phase === "crew") return { speechLevel: BARGE_LEVEL, speechStartMs: BARGE_START_MS, nothingAfterMs: Infinity };
  return { quietAfterMs: CALL_QUIET_AFTER_MS, nothingAfterMs: Infinity };
}

export const CALL_START = { phase: "listening", muted: false, sawAnswering: false, sentAt: 0 };

/**
 * A call's next state. Phases: "listening" (Keani's turn), "sending" (the
 * Mac is hearing it), "crew" (the crew answers out loud), "stranger" and
 * "ended". Events: speech-end, answer { heard, at }, read { answering,
 * speaking, at }, barge, mute, hangup.
 */
export function nextCallState(state, event) {
  if (state.phase === "ended" || event.type === "hangup") return { ...state, phase: "ended" };
  if (event.type === "mute") return { ...state, muted: !state.muted };
  if (event.type === "speech-end" && state.phase === "listening") return { ...state, phase: "sending" };
  if (event.type === "barge" && state.phase === "crew") return { ...state, phase: "listening" };
  if (event.type === "answer" && state.phase === "sending") {
    const heard = event.heard ?? {};
    if (heard.owner === false) return { ...state, phase: "stranger" };
    if (heard.owner === true && heard.sent === true) return { ...state, phase: "crew", sawAnswering: false, sentAt: event.at };
    return { ...state, phase: "listening" };
  }
  if (event.type === "read" && state.phase === "crew") {
    const sawAnswering = state.sawAnswering || event.answering;
    const crewDone = !event.answering && !event.speaking && (sawAnswering || event.at - state.sentAt >= CREW_START_GRACE_MS);
    return { ...state, sawAnswering, phase: crewDone ? "listening" : "crew" };
  }
  return state;
}

/**
 * What a call says out loud when the Mac heard Keani but no crew turn is
 * coming (crew resting, hall busy, voice not set up), or null when the crew
 * answers or it was a stranger. On a call nobody reads the screen, so a
 * refusal that is only written down sounds like dead air.
 */
export function callRefusalOf(heard, fallback) {
  if (heard === null || typeof heard !== "object") return fallback;
  if (heard.owner === false || heard.sent === true) return null;
  if (typeof heard.reason === "string" && heard.reason !== "") return heard.reason;
  return heard.owner === true ? fallback : null;
}

/** The Mac's voice setup in a known shape, or null when the answer isn't one. */
export function voiceStatusOf(answer) {
  if (answer === null || typeof answer !== "object" || typeof answer.ready !== "boolean") return null;
  return {
    ready: answer.ready,
    missing: typeof answer.missing === "string" && answer.missing !== "" ? answer.missing : null,
    voices: answer.voices !== null && typeof answer.voices === "object" ? answer.voices : {},
    choices: Array.isArray(answer.choices) ? answer.choices : [],
    enrolled: Number(answer.enrolled) || 0,
    needed: Number(answer.needed) || 3,
    phrases: Array.isArray(answer.phrases) ? answer.phrases : [],
  };
}

export const NOT_READY = { ready: false, missing: NOT_SET_UP_WORDS, voices: {}, choices: [], enrolled: 0, needed: 3, phrases: [] };

function pcmOf(chunks, rate) {
  return int16LittleEndianOf(downsampleTo16k(joined(chunks), rate)).slice(0, MOST_HEAR_BYTES);
}

function joined(chunks) {
  const all = new Float32Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.length;
  }
  return all;
}

// iOS mutes web sound under the ring/silent switch unless the page says it's
// playing on purpose, and the mic needs the session to record too.
function audioSessionFor(kind) {
  if (navigator.audioSession !== undefined) navigator.audioSession.type = kind;
}

/**
 * The phone's ears and mouth for the hall. `voiceApi(path, { body, bytes })`
 * answers { status, data, audio } and throws like the phone's api() does;
 * `onSpeaking(agent)` hears who starts talking out loud, null when nobody is.
 */
export function createVoice({ voiceApi, onSpeaking = () => {} }) {
  let context = null;
  let captureLoaded = null;
  let queue = [];
  let current = null;
  let playRound = 0;

  /** Makes or wakes the one AudioContext. Call it inside a tap: iOS only lets sound start from one. */
  function wake() {
    if (context === null) context = new AudioContext();
    else if (context.state === "running") return;
    context.resume().catch(() => {});
    // A silent blip played inside the tap is what unlocks sound on older iOS.
    const blip = context.createBufferSource();
    blip.buffer = context.createBuffer(1, 1, context.sampleRate);
    blip.connect(context.destination);
    blip.start();
  }

  /**
   * Opens the mic and hands every chunk of samples to `onChunk(samples, rate)`.
   * Answers { close(), mute(on) }; throws "denied" or "no-mic" when it can't.
   */
  async function openMic(onChunk) {
    if (navigator.mediaDevices?.getUserMedia === undefined) throw new Error("no-mic");
    wake();
    let stream = null;
    let node = null;
    try {
      audioSessionFor("play-and-record");
      captureLoaded ??= context.audioWorklet.addModule(CAPTURE_MODULE).catch((problem) => {
        captureLoaded = null;
        throw problem;
      });
      await captureLoaded;
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      node = new AudioWorkletNode(context, "voice-capture", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
      node.port.onmessage = (event) => onChunk(event.data, context.sampleRate);
      // Safari only runs a worklet that leads to the speakers, so it feeds a muted gain into them.
      const muted = context.createGain();
      muted.gain.value = 0;
      context.createMediaStreamSource(stream).connect(node).connect(muted).connect(context.destination);
    } catch (problem) {
      for (const track of stream?.getTracks() ?? []) track.stop();
      audioSessionFor("playback");
      throw new Error(problem?.name === "NotAllowedError" ? "denied" : "no-mic");
    }
    let closed = false;
    return {
      close() {
        if (closed) return;
        closed = true;
        node.port.postMessage("stop");
        node.disconnect();
        // Stopping the tracks is what takes iOS's orange mic dot away.
        for (const track of stream.getTracks()) track.stop();
        audioSessionFor("playback");
      },
      mute(on) {
        for (const track of stream.getTracks()) track.enabled = !on;
      },
    };
  }

  /**
   * Listens once until the speech ends, nothing is said in time, `stop()` is
   * called, or the most it may hear. `done` answers { why, pcm } where pcm is
   * the 16 kHz bytes, or null when there's no speech.
   */
  function listen({ nothingAfterMs = NOTHING_AFTER_MS, mostMs = MOST_HEAR_MS } = {}) {
    const gate = speechGate({ nothingAfterMs, mostMs });
    const chunks = [];
    let rate = HEAR_RATE;
    let mic = null;
    let ended = false;
    let finish = () => {};
    const done = new Promise((resolve) => {
      finish = resolve;
    });
    function end(why) {
      if (ended) return;
      ended = true;
      mic?.close();
      finish({ why, pcm: gate.heardSpeech ? pcmOf(chunks, rate) : null });
    }
    openMic((samples, sampleRate) => {
      if (ended) return;
      rate = sampleRate;
      chunks.push(samples);
      const state = gate.feed(levelOf(samples), (samples.length / sampleRate) * 1000);
      if (state === "done" || state === "nothing" || state === "full") end(state);
    }).then(
      (opened) => {
        mic = opened;
        if (ended) opened.close();
      },
      (problem) => end(problem.message),
    );
    return { done, stop: () => end("stopped") };
  }

  /**
   * A call's ears: the mic stays open and each stretch of Keani's speech
   * comes out as pcm through `onTurn(pcm)`; `onSpeech()` hears it start.
   * `gateFor()` is asked for the gate's options at the start of each stretch.
   */
  async function openCall({ gateFor, onSpeech, onTurn }) {
    let gate = speechGate(gateFor());
    let chunks = [];
    let heard = false;
    let paused = false;
    const mic = await openMic((samples, rate) => {
      if (paused) return;
      chunks.push(samples);
      const state = gate.feed(levelOf(samples), (samples.length / rate) * 1000);
      if (!gate.heardSpeech) {
        const keep = Math.ceil((rate * PRE_ROLL_MS) / 1000 / samples.length);
        if (chunks.length > keep) chunks = chunks.slice(-keep);
      } else if (!heard) {
        heard = true;
        onSpeech();
      }
      if (state === "nothing") return restart();
      if (state === "done" || state === "full") {
        const pcm = pcmOf(chunks, rate);
        restart();
        onTurn(pcm, state === "done" ? "pause" : "full");
      }
    });
    function restart() {
      gate = speechGate(gateFor());
      chunks = [];
      heard = false;
    }
    return {
      close: () => mic.close(),
      /** Muting mid-sentence sends what was said so far: Keani taps Mute when they're done, like a walkie-talkie. */
      mute(on) {
        mic.mute(on);
        const said = on && !paused && gate.heardSpeech ? pcmOf(chunks, context?.sampleRate ?? HEAR_RATE) : null;
        paused = on;
        restart();
        if (said !== null) onTurn(said, "mute");
      },
      /** Starts a fresh stretch with the gate for the call's phase now, keeping the speech already heard. */
      regate() {
        const kept = chunks;
        restart();
        for (const chunk of kept) gate.feed(levelOf(chunk), (chunk.length / (context?.sampleRate ?? HEAR_RATE)) * 1000);
        chunks = kept;
        heard = gate.heardSpeech;
      },
    };
  }

  async function soundOf(agent, text) {
    try {
      const answer = await voiceApi("hall/voice/say", { body: { agent, text } });
      if (answer.audio === null || context === null) return null;
      return await context.decodeAudioData(answer.audio);
    } catch {
      return null;
    }
  }

  let spokeLast = null;

  function playNext() {
    const next = queue.shift();
    if (next === undefined) {
      current = null;
      onSpeaking(null);
      return;
    }
    const round = playRound;
    current = next;
    onSpeaking(next.agent);
    next.sound.then((buffer) => {
      if (round !== playRound) return;
      if (buffer === null || context === null) {
        next.done();
        playNext();
        return;
      }
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      next.source = source;
      source.onended = () => {
        next.done();
        if (round === playRound) playNext();
      };
      // A beat between speakers like people leave on a call: a new voice takes a moment, the same one keeps going.
      source.start(context.currentTime + turnGapOf(spokeLast, next.agent));
      spokeLast = next.agent;
    });
  }

  /** Says a line in the agent's voice after the ones already waiting; answers once it's said (or hushed). */
  function speak(agent, text) {
    return Promise.all(
      speechChunksOf(text).map(
        (chunk) =>
          new Promise((resolve) => {
            // Asked for now, so the rest is being made while the first chunk plays.
            queue.push({ agent, sound: soundOf(agent, chunk), done: resolve, source: null });
            if (current === null) playNext();
          }),
      ),
    ).then(() => undefined);
  }

  /** Stops the line being said and drops the ones waiting. */
  function hush() {
    playRound += 1;
    const dropped = [...queue, ...(current === null ? [] : [current])];
    queue = [];
    current = null;
    for (const line of dropped) {
      if (line.source !== null) {
        line.source.onended = null;
        line.source.stop();
      }
      line.done();
    }
    if (dropped.length > 0) onSpeaking(null);
  }

  return {
    wake,
    listen,
    openCall,
    speak,
    hush,
    get speaking() {
      return current !== null;
    },
    async status() {
      const answer = await voiceApi("hall/voice");
      return answer.status === 200 ? (voiceStatusOf(answer.data) ?? NOT_READY) : NOT_READY;
    },
    async pick(agent, voice) {
      const answer = await voiceApi("hall/voice/pick", { body: { agent, voice } });
      return voiceStatusOf(answer.data);
    },
    async forget() {
      return (await voiceApi("hall/voice/forget", { body: {} })).data;
    },
    /** Sends what the mic heard for a round (talk, call, watch, enroll); a hub without voice answers { reason }. */
    async hear(round, pcm) {
      const answer = await voiceApi(`hall/voice/hear/${round}`, { bytes: pcm });
      if (answer.status === 404) return { reason: NOT_SET_UP_WORDS };
      if (answer.status >= 400 || answer.data === null) return { reason: answer.data?.reason ?? MISHEARD_WORDS };
      return answer.data;
    },
  };
}
