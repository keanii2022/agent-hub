// Voice chat in the community hall (step 78), all on the Mac and free:
// Kokoro gives each crew member a voice, Whisper turns the owner's speech
// into text, and a voiceprint tells the owner's voice from anyone else's.
// The models live in data/voice-models (gitignored); the choices and the
// voiceprint live in data/voice.json, and never leave the Mac.
// Step 112: the crew can talk in the owner's own voice instead. Chatterbox
// clones it from short clips in data/voice-models/owner (one per mood or
// accent), run by scripts/hub/voice_clone.py; Kokoro stays as the fallback.

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { logCallEvent } from "../../lib/hub/call-log";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { ChatDesk } from "./talk-to-house";
import { hallRosterOf, isTalking, sendToHall, stopHall, type HallOptions } from "./hall";

export const HEAR_SAMPLE_RATE = 16_000;
export const HEAR_SECONDS_AT_MOST = 30;
export const HEAR_BYTES_AT_MOST = HEAR_SAMPLE_RATE * 2 * HEAR_SECONDS_AT_MOST;
export const PRINTS_NEEDED = 3;
const PRINTS_KEPT_AT_MOST = 6;
/** Real-mic clips of the same person score ~0.5-0.8 on this model; other people sit near 0. */
export const OWNER_SCORE_AT_LEAST = 0.45;
const SPEECH_SECONDS_AT_LEAST = 0.4;
const ENROLL_SECONDS_AT_LEAST = 1.5;
const SAY_LETTERS_AT_MOST = 700;
/** The models take ~600 MB; the hub lets them go after a quiet spell. */
const IDLE_UNLOAD_MS = 10 * 60 * 1000;

export const ENROLL_PHRASES = [
  "Yo crew, it's me. Let's get to work on something good today.",
  "I've got an idea for the store, tell me what you think about it.",
  "What did we land on last time, and what's the next move?",
];

type VoiceChoice = { id: string; sid: number; label: string; clip?: string; style?: CloneStyle };
/** Chatterbox's knobs: exaggeration is how much emotion, cfgWeight how tightly it follows the clip's pace. */
type CloneStyle = { exaggeration: number; cfgWeight: number; temperature: number };
const PUNCHY: CloneStyle = { exaggeration: 0.8, cfgWeight: 0.3, temperature: 0.8 };
const CALM: CloneStyle = { exaggeration: 0.3, cfgWeight: 0.5, temperature: 0.6 };
const PLAIN: CloneStyle = { exaggeration: 0.5, cfgWeight: 0.5, temperature: 0.8 };

// Kokoro v1.0's English speakers, by the id the model was built with.
const CHOICES: VoiceChoice[] = [
  ["af_heart", 3, "Heart: warm, US"], ["af_bella", 2, "Bella: bright, US"], ["af_nicole", 6, "Nicole: soft, US"],
  ["af_aoede", 1, "Aoede: easy, US"], ["af_kore", 5, "Kore: clear, US"], ["af_sarah", 9, "Sarah: calm, US"],
  ["af_nova", 7, "Nova: crisp, US"], ["af_sky", 10, "Sky: light, US"], ["af_jessica", 4, "Jessica: chatty, US"],
  ["af_river", 8, "River: steady, US"], ["af_alloy", 0, "Alloy: even, US"],
  ["bf_emma", 21, "Emma: polished, UK"], ["bf_isabella", 22, "Isabella: smooth, UK"], ["bf_alice", 20, "Alice: dry, UK"], ["bf_lily", 23, "Lily: soft, UK"],
  ["am_fenrir", 14, "Fenrir: deep, US"], ["am_onyx", 17, "Onyx: low, US"], ["am_puck", 18, "Puck: playful, US"],
  ["am_michael", 16, "Michael: easy, US"], ["am_liam", 15, "Liam: young, US"], ["am_echo", 12, "Echo: plain, US"],
  ["am_eric", 13, "Eric: firm, US"], ["am_adam", 11, "Adam: rough, US"],
  ["bm_george", 26, "George: wise, UK"], ["bm_fable", 25, "Fable: storyteller, UK"], ["bm_daniel", 24, "Daniel: calm, UK"], ["bm_lewis", 27, "Lewis: gravel, UK"],
].map(([id, sid, label]) => ({ id: id as string, sid: sid as number, label: label as string }));

/** The owner's own voices: each is a clip in data/voice-models/owner/<clip>-full.wav. */
// Each style is the take the owner picked by ear (step 112).
const OWN_CHOICES: VoiceChoice[] = (
  [
    ["you_actual", "actual", "You: your real voice", PLAIN],
    ["you_excited", "excited", "You: excited", PUNCHY],
    ["you_boss", "boss", "You: boss", CALM],
    ["you_chill", "chill", "You: chill", CALM],
    ["you_serious", "serious", "You: serious", PUNCHY],
  ] as const
).map(([id, clip, label, style]) => ({ id, clip, label, style, sid: -1 }));

const OWN_STARTING_VOICES: Record<string, string> = {
  hexx: "you_excited",
  "big-bro": "you_boss",
  jig: "you_actual",
  neo: "you_chill",
  mello: "you_serious",
  benjamin: "you_actual",
  mars: "you_actual",
  sora: "you_actual",
  maya: "you_actual",
  carmina: "you_actual",
  claude: "you_actual",
};

/** Each member's Kokoro voice: their voice when the owner's isn't set up, and what an own voice falls back to. */
const STARTING_VOICES: Record<string, string> = {
  maya: "af_heart",
  carmina: "af_bella",
  mars: "bf_emma",
  hexx: "am_fenrir",
  jig: "am_puck",
  mello: "am_michael",
  neo: "bm_george",
  sora: "am_liam",
  "big-bro": "am_onyx",
  benjamin: "bm_fable",
  claude: "am_echo",
};

const SPEEDS: Record<string, number> = { jig: 1.08, "big-bro": 0.95, neo: 0.95, mars: 1.05 };

/** How fast a line is said: each member's own pace, a bit quicker for quick reactions and hype, so lines don't all land at one reading speed. */
export function speedOf(agent: string, words: string): number {
  const base = SPEEDS[agent] ?? 1;
  const count = words.split(/\s+/).filter(Boolean).length;
  const lift = count <= 4 ? 1.08 : /!\s*$/.test(words) ? 1.04 : 1;
  return Math.round(base * lift * 100) / 100;
}

const QUIET_AT_MOST = 0.01;
const EDGE_KEPT_SECONDS = 0.03;

/** The line without the silence the voice leaves before and after it: that dead air between speakers is what made the call sound like clips read one by one. */
export function trimmedOf(spoken: Spoken): Spoken {
  const { samples, sampleRate } = spoken;
  let start = 0;
  while (start < samples.length && Math.abs(samples[start]) < QUIET_AT_MOST) start += 1;
  let end = samples.length;
  while (end > start && Math.abs(samples[end - 1]) < QUIET_AT_MOST) end -= 1;
  if (start >= end) return spoken;
  const edge = Math.round(EDGE_KEPT_SECONDS * sampleRate);
  return { samples: samples.subarray(Math.max(0, start - edge), Math.min(samples.length, end + edge)), sampleRate };
}

// A stranger gets one round: two or three of these, then a closer. All original lines.
const ROASTS: Record<string, string[]> = {
  maya: ["Ummm, who are you?", "I looked it up. You're not on the list.", "Source? Because you are not Yani."],
  hexx: ["Nope. Not building anything for you.", "Access denied, buddy.", "Who let this one in?"],
  carmina: ["I tested that voice. It failed.", "Yeah, that's not a match. Not even close.", "Ran it twice. Still a stranger."],
  mello: ["Review says: blocked.", "Hard pass on this one.", "Block. Next."],
  jig: ["Get a load of this guy.", "Bold of you to walk in here.", "I've got questions, and none of them are for you."],
  mars: ["Ayooo, who's mans?", "Who invited the opening act?", "Not on the guest list, sweetie."],
  sora: ["That voice does not match the vibe in here.", "Wrong room, my guy.", "Bad energy. Door's that way."],
  neo: ["Lesson one: this isn't your hall.", "You've got the wrong teacher.", "Class is closed for you."],
  "big-bro": ["Where Yani at? Get Yani back in here.", "Yeah, no. I'm calling the boss.", "We don't know you like that."],
  benjamin: ["You're not in the budget.", "This one costs us. Shutting it down.", "Not spending a second on you, sorry."],
};
// Said the moment a call turn lands, so the line isn't dead air while the crew thinks.
// A held line, so the wait after it sounds like thinking, not a dropped call.
// Every word is in the voice's dictionary as said; slang like "aight" comes out as "ite".
export const FILLERS = ["Hmm, let me think.", "Okay, one sec.", "Ooh, hold up, thinking.", "Yeah yeah, give me a sec.", "Mm, okay, one sec.", "Bet, let me think."];
const SAID_KEPT_AT_MOST = 64;

const CLOSERS = ["We not talking to you. We shutting down.", "Aight, we going quiet. Bye.", "Nah. Lights out."];

export type VoiceStatus = {
  ready: boolean;
  missing: string | null;
  voices: Record<string, string>;
  choices: { id: string; label: string }[];
  enrolled: number;
  needed: number;
  phrases: string[];
};

export type RoastLine = { agent: string; name: string; line: string };
/** talk: one message. call: a turn on a live call, where cutting in stops the crew. watch: is it still the owner. enroll: a voiceprint clip. */
export type HearRound = "talk" | "call" | "watch" | "enroll";
export type HearAnswer =
  | { heard: string; nothing: true }
  | { heard: string; owner: true; sent: boolean; reason?: string; filler?: RoastLine }
  | { heard: string; owner: false; roast: RoastLine[] }
  | { heard: string; owner: false; lock: true }
  | { enrolled: number; needed: number }
  | { reason: string };

export type Spoken = { samples: Float32Array; sampleRate: number };

/** What voice needs from the models: swapped for a fake in tests. */
export type VoiceEngine = {
  speak(text: string, sid: number, speed: number): Promise<Spoken>;
  /** 16 kHz mono samples in, words out. */
  transcribe(samples: Float32Array): Promise<string>;
  /** 16 kHz mono samples in, a voiceprint out. */
  voiceprint(samples: Float32Array): Float32Array;
  /** Whether the voice's dictionary has the word: one it doesn't have is skipped, not spoken. */
  knows(word: string): boolean;
};

type VoiceFile = { voices: Record<string, string>; prints: number[][]; ownerScoreAtLeast?: number };

export type VoiceOptions = HallOptions & {
  /** The hub's own folder: models in data/voice-models, choices in data/voice.json. */
  voiceFolder?: string;
  loadEngine?: (modelsFolder: string) => VoiceEngine;
  /** The owner's-voice engine; only started when an own voice is picked and its clip is on the Mac. */
  loadCloner?: (modelsFolder: string) => Cloner;
  random?: () => number;
};

/** Speaks in a voice cloned from a clip. */
export type Cloner = {
  speak(text: string, clipFile: string, style: CloneStyle): Promise<Spoken>;
  stop(): void;
};

export type Voice = {
  status(desk: ChatDesk): VoiceStatus;
  pick(desk: ChatDesk, agent: string, voice: string): VoiceStatus | null;
  say(agent: string, text: string): Promise<Buffer>;
  hear(desk: ChatDesk, round: HearRound, pcm: Buffer): Promise<HearAnswer>;
  forget(): { enrolled: number };
};

export class VoiceNotReady extends Error {}

const MODEL_FILES = [
  "kokoro-multi-lang-v1_0/model.onnx",
  "kokoro-multi-lang-v1_0/voices.bin",
  "sherpa-onnx-whisper-base.en/base.en-encoder.int8.onnx",
  "sherpa-onnx-whisper-base.en/base.en-decoder.int8.onnx",
  "speaker.onnx",
];

export function voiceOf({ voiceFolder = process.cwd(), loadEngine = sherpaEngineOf, loadCloner = chatterboxClonerOf, random = Math.random, ...hall }: VoiceOptions = {}): Voice {
  const modelsFolder = join(voiceFolder, "data", "voice-models");
  const settingsFile = join(voiceFolder, "data", "voice.json");
  const dataFolder = join(voiceFolder, "data");
  let engine: VoiceEngine | null = null;
  let cloner: Cloner | null = null;
  let idleTimer: NodeJS.Timeout | undefined;
  let lastRoast: string[] = [];
  const said = new Map<string, Buffer>();

  function missing(): string | null {
    return MODEL_FILES.every((file) => existsSync(join(modelsFolder, file))) ? null : "The voice models aren't on the Mac yet.";
  }

  function engineNow(): VoiceEngine {
    if (missing() !== null) throw new VoiceNotReady();
    engine ??= loadEngine(modelsFolder);
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      engine = null;
      cloner?.stop();
      cloner = null;
    }, IDLE_UNLOAD_MS);
    idleTimer.unref();
    return engine;
  }

  function saved(): VoiceFile {
    try {
      const file = JSON.parse(readFileSync(settingsFile, "utf8")) as Partial<VoiceFile>;
      return { voices: file.voices ?? {}, prints: Array.isArray(file.prints) ? file.prints : [], ownerScoreAtLeast: file.ownerScoreAtLeast };
    } catch {
      return { voices: {}, prints: [] };
    }
  }

  function save(file: VoiceFile): void {
    mkdirSync(dirname(settingsFile), { recursive: true });
    const next = `${settingsFile}.next`;
    writeFileSync(next, JSON.stringify(file), { mode: 0o600 });
    renameSync(next, settingsFile);
  }

  function clipFileOf(choice: VoiceChoice): string {
    return join(modelsFolder, "owner", `${choice.clip}-full.wav`);
  }

  /** An own voice only counts once the cloner and that voice's clip are both on the Mac. */
  function usable(choice: VoiceChoice): boolean {
    return choice.clip === undefined || (existsSync(join(modelsFolder, CLONER_PYTHON)) && existsSync(clipFileOf(choice)));
  }

  function choicesNow(): VoiceChoice[] {
    return [...OWN_CHOICES.filter(usable), ...CHOICES];
  }

  function startingOf(agent: string, at: number): string {
    const own = OWN_CHOICES.find((choice) => choice.id === OWN_STARTING_VOICES[agent]);
    return own !== undefined && usable(own) ? own.id : startingVoiceOf(agent, at);
  }

  function voicesFor(desk: ChatDesk, file: VoiceFile): Record<string, string> {
    const voices: Record<string, string> = {};
    const choices = choicesNow();
    hallRosterOf(desk.claudeHome).forEach((member, at) => {
      const picked = file.voices[member.agent];
      voices[member.agent] = choices.some((choice) => choice.id === picked) ? picked : startingOf(member.agent, at);
    });
    return voices;
  }

  function voiceFor(agent: string): VoiceChoice {
    const choices = choicesNow();
    const picked = saved().voices[agent];
    return choices.find((choice) => choice.id === picked) ?? choices.find((choice) => choice.id === startingOf(agent, 0)) ?? CHOICES[0];
  }

  /** The Kokoro voice a member falls back to when their own-voice line can't be made. */
  function kokoroFor(agent: string): VoiceChoice {
    return CHOICES.find((choice) => choice.id === STARTING_VOICES[agent]) ?? CHOICES[0];
  }

  function status(desk: ChatDesk): VoiceStatus {
    const file = saved();
    return {
      ready: missing() === null,
      missing: missing(),
      voices: voicesFor(desk, file),
      choices: choicesNow().map(({ id, label }) => ({ id, label })),
      enrolled: Math.min(file.prints.length, PRINTS_NEEDED),
      needed: PRINTS_NEEDED,
      phrases: ENROLL_PHRASES,
    };
  }

  function fillerOf(desk: ChatDesk): RoastLine {
    const roster = hallRosterOf(desk.claudeHome);
    const member = roster[Math.floor(random() * roster.length)];
    return { agent: member?.agent ?? "claude", name: member?.name ?? "Claude", line: FILLERS[Math.floor(random() * FILLERS.length)] };
  }

  function roastRound(desk: ChatDesk): RoastLine[] {
    const roster = hallRosterOf(desk.claudeHome);
    const named = (agent: string) => roster.find((member) => member.agent === agent)?.name ?? agent;
    const pool = shuffled(roster.map((member) => member.agent).filter((agent) => ROASTS[agent] !== undefined), random);
    const lines: RoastLine[] = [];
    for (const agent of pool.slice(0, random() < 0.5 ? 2 : 3)) {
      const fresh = ROASTS[agent].filter((line) => !lastRoast.includes(line));
      const choices = fresh.length > 0 ? fresh : ROASTS[agent];
      lines.push({ agent, name: named(agent), line: choices[Math.floor(random() * choices.length)] });
    }
    const closer = pool.find((agent) => !lines.some((line) => line.agent === agent)) ?? pool[0] ?? "big-bro";
    lines.push({ agent: closer, name: named(closer), line: CLOSERS[Math.floor(random() * CLOSERS.length)] });
    lastRoast = lines.map((line) => line.line);
    return lines;
  }

  /**
   * The clone copies the tone of its clip, so in the owner's real voice a question, a hype line or a list
   * reads off a clip of the owner saying that kind of line. Moods keep their own clip,
   * since swapping it would drop the mood.
   */
  function toneClipFor(voice: VoiceChoice, tone: Tone | null): string {
    const own = clipFileOf(voice);
    if (voice.clip !== "actual" || tone === null) return own;
    const toneClip = join(modelsFolder, "owner", `${tone}-full.wav`);
    return existsSync(toneClip) ? toneClip : own;
  }

  /** Null when the cloner can't make the line, so the member still talks in their Kokoro voice. */
  async function ownVoiceLine(voice: VoiceChoice, text: string): Promise<Spoken | null> {
    const words = spokenTextOf(text);
    if (words === "") return null;
    try {
      cloner ??= loadCloner(modelsFolder);
      const parts: Float32Array[] = [];
      let sampleRate = 24_000;
      let loudness: number | null = null;
      for (const piece of piecesOf(words)) {
        const spoken = await cleanPieceOf(cloner, piece.text, toneClipFor(voice, piece.tone), voice.style ?? PLAIN);
        sampleRate = spoken.sampleRate;
        loudness ??= loudnessOf(spoken.samples);
        parts.push(faded(louderTo(spoken.samples, loudness), sampleRate), new Float32Array(Math.round(piece.pauseAfter * sampleRate)));
      }
      return { samples: joined(parts), sampleRate };
    } catch {
      cloner?.stop();
      cloner = null;
      return null;
    }
  }

  /**
   * One piece in the clone's voice, heard back with whisper: Chatterbox
   * sometimes runs past the end and says the last words again, so a take with
   * extra words is made again, and the closest of the takes is kept.
   */
  async function cleanPieceOf(voiceCloner: Cloner, text: string, clipFile: string, style: CloneStyle): Promise<Spoken> {
    const wanted = wordsOf(text).length;
    let best: { spoken: Spoken; extra: number } | null = null;
    for (let take = 1; take <= PIECE_TAKES_AT_MOST; take += 1) {
      const spoken = trimmedOf(await voiceCloner.speak(text, clipFile, style));
      const heard = await engineNow()
        .transcribe(at16k(spoken))
        .catch(() => null);
      if (heard === null) return spoken;
      // Not cleanHeard: its repeat folding would hide the very repeat being checked for.
      const extra = wordsOf(heard.replace(/\[[^\]]*\]|\([^)]*\)/g, " ")).length - wanted;
      if (extra < EXTRA_WORDS_MEAN_REPEAT) return spoken;
      logCallEvent(dataFolder, "say", "mac", "line-repeated", { words: text, heard, take });
      if (best === null || extra < best.extra) best = { spoken, extra };
    }
    return (best as { spoken: Spoken }).spoken;
  }

  async function kokoroLine(voiceEngine: VoiceEngine, voice: VoiceChoice, agent: string, text: string): Promise<Spoken> {
    const words = sayableOf(spokenTextOf(text), (word) => voiceEngine.knows(word));
    return voiceEngine.speak(words === "" ? "..." : words, voice.sid, speedOf(agent, words));
  }

  return {
    status,

    pick(desk, agent, voice) {
      if (!hallRosterOf(desk.claudeHome).some((member) => member.agent === agent)) return null;
      if (!choicesNow().some((choice) => choice.id === voice)) return null;
      const file = saved();
      save({ ...file, voices: { ...file.voices, [agent]: voice } });
      return status(desk);
    },

    async say(agent, text) {
      const voiceEngine = engineNow();
      const voice = voiceFor(agent);
      const key = `${agent}\n${voice.id}\n${text}`;
      const kept = said.get(key);
      if (kept !== undefined) return kept;
      const startedMs = Date.now();
      const own = voice.clip !== undefined ? await ownVoiceLine(voice, text) : null;
      const spoken = own || (await kokoroLine(voiceEngine, voice.clip === undefined ? voice : kokoroFor(agent), agent, text));
      logCallEvent(dataFolder, "say", "mac", "line-made", { agent, voice: voice.id, words: text, ms: Date.now() - startedMs, seconds: spoken.samples.length / spoken.sampleRate, fellBack: voice.clip !== undefined && !own });
      const wav = wavOf(trimmedOf(spoken));
      said.set(key, wav);
      if (said.size > SAID_KEPT_AT_MOST) said.delete(said.keys().next().value as string);
      return wav;
    },

    async hear(desk, round, pcm) {
      const samples = samplesOfPcm(pcm);
      const seconds = samples.length / HEAR_SAMPLE_RATE;
      const voiceEngine = engineNow();
      const file = saved();
      if (round === "enroll") {
        if (seconds < ENROLL_SECONDS_AT_LEAST) return { reason: "That was too short. Read the whole line." };
        const prints = [...file.prints, Array.from(voiceEngine.voiceprint(samples))].slice(-PRINTS_KEPT_AT_MOST);
        save({ ...file, prints });
        return { enrolled: Math.min(prints.length, PRINTS_NEEDED), needed: PRINTS_NEEDED };
      }
      const startedMs = Date.now();
      const note = (kind: string, details: Record<string, unknown>) => logCallEvent(dataFolder, round, "mac", kind, { seconds, ms: Date.now() - startedMs, ...details });
      if (seconds < SPEECH_SECONDS_AT_LEAST) {
        note("heard-too-short", {});
        return { heard: "", nothing: true };
      }
      const raw = await voiceEngine.transcribe(samples);
      const heard = cleanHeard(raw);
      if (heard === "") {
        note("heard-nothing", { raw });
        return { heard: "", nothing: true };
      }
      if (!isOwner(voiceEngine.voiceprint(samples), file)) {
        note("heard-stranger", { raw, heard });
        return round === "watch" ? { heard, owner: false, lock: true } : { heard, owner: false, roast: roastRound(desk) };
      }
      if (round === "call") await cutIn(desk);
      const outcome = sendToHall(desk, heard, { ...hall, onCall: round === "call" });
      note("heard", { raw, heard, sent: outcome.sent, reason: outcome.sent ? null : outcome.reason });
      if (!outcome.sent) return { heard, owner: true, sent: false, reason: outcome.reason };
      return round === "call" ? { heard, owner: true, sent: true, filler: fillerOf(desk) } : { heard, owner: true, sent: true };
    },

    forget() {
      save({ ...saved(), prints: [] });
      return { enrolled: 0 };
    },
  };
}

// On a call, talking over the crew is how you cut in: stop the reply still coming, then send.
const CUT_IN_WAIT_MS = 3000;

async function cutIn(desk: ChatDesk): Promise<void> {
  if (!isTalking(desk.chatsFolder)) return;
  stopHall(desk);
  const until = Date.now() + CUT_IN_WAIT_MS;
  while (isTalking(desk.chatsFolder) && Date.now() < until) await new Promise((wake) => setTimeout(wake, 100));
}

/** No voiceprint yet means no filter: anyone's words go through, as typing does. */
function isOwner(print: Float32Array, file: VoiceFile): boolean {
  if (file.prints.length === 0) return true;
  return cosine(print, meanOf(file.prints)) >= (file.ownerScoreAtLeast ?? ownerScoreFor(file.prints));
}

/**
 * How alike a clip must be to count as the owner. A mic, a room or a voice can
 * make the owner's own clips agree less, so the bar sits a little under how
 * much the enrolled clips agree with each other, within sane bounds.
 */
export function ownerScoreFor(prints: number[][]): number {
  if (prints.length < 2) return OWNER_SCORE_AT_LEAST;
  const mean = meanOf(prints);
  const leastAlike = Math.min(...prints.map((print) => cosine(print, mean)));
  return Math.min(OWNER_SCORE_AT_LEAST + 0.05, Math.max(0.3, leastAlike - 0.2));
}

// Words the voice's dictionary doesn't have, said in words it does: crew names, slang, brands.
const SAY_AS: Record<string, string> = {
  hexx: "hex",
  mello: "mellow",
  neo: "nee oh",
  carmina: "car mee nah",
  keani: "kay ah nee",
  yani: "yah knee",
  fr: "for real",
  lowkey: "low key",
  highkey: "high key",
  ngl: "not gonna lie",
  tbh: "to be honest",
  idk: "I don't know",
  imo: "in my opinion",
  lol: "L O L",
  shopify: "shop if eye",
  etsy: "et see",
  "that's": "that is",
  "what's": "what is",
  "here's": "here is",
  "how's": "how is",
  "where's": "where is",
  "when's": "when is",
  "why's": "why is",
};

/** Respells words the voice would skip: known respellings, then stretched letters, then two known halves, then letters for short caps. */
export function sayableOf(text: string, knows: (word: string) => boolean): string {
  return text.replace(/[A-Za-z][A-Za-z']*/g, (word) => {
    const lower = word.toLowerCase();
    if (SAY_AS[lower] !== undefined) return SAY_AS[lower];
    if (knows(lower)) return word;
    if (/^ay+o+$/.test(lower) || /^ay+$/.test(lower)) return "eye oh";
    const unstretched = lower.replace(/(.)\1{2,}/g, "$1");
    if (unstretched !== lower) return knows(unstretched) ? unstretched : sayableOf(unstretched, knows);
    if (lower.endsWith("'s")) {
      const base = word.slice(0, -2);
      return knows(base.toLowerCase()) || SAY_AS[base.toLowerCase()] !== undefined ? sayableOf(base, knows) : word;
    }
    for (let at = lower.length - 2; at >= 2; at--) if (knows(lower.slice(0, at)) && knows(lower.slice(at))) return `${lower.slice(0, at)} ${lower.slice(at)}`;
    if (/^[A-Z]{2,5}s?$/.test(word)) return word.replace(/s$/, "").split("").join(" ");
    return word;
  });
}

function startingVoiceOf(agent: string, at: number): string {
  return STARTING_VOICES[agent] ?? CHOICES[at % CHOICES.length].id;
}

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0;
  let aa = 0;
  let bb = 0;
  for (let at = 0; at < Math.min(a.length, b.length); at++) {
    dot += a[at] * b[at];
    aa += a[at] * a[at];
    bb += b[at] * b[at];
  }
  return aa === 0 || bb === 0 ? 0 : dot / Math.sqrt(aa * bb);
}

export function meanOf(prints: number[][]): number[] {
  const mean = new Array<number>(prints[0]?.length ?? 0).fill(0);
  for (const print of prints) print.forEach((value, at) => (mean[at] += value / prints.length));
  return mean;
}

function shuffled<T>(items: T[], random: () => number): T[] {
  const out = [...items];
  for (let at = out.length - 1; at > 0; at--) {
    const other = Math.floor(random() * (at + 1));
    [out[at], out[other]] = [out[other], out[at]];
  }
  return out;
}

/** 16-bit little-endian PCM from the phone into the -1..1 floats the models take. */
export function samplesOfPcm(pcm: Buffer): Float32Array {
  const count = Math.floor(pcm.length / 2);
  const samples = new Float32Array(count);
  for (let at = 0; at < count; at++) samples[at] = pcm.readInt16LE(at * 2) / 32768;
  return samples;
}

/** Whisper writes sounds it hears in brackets ("[BLANK_AUDIO]", "(music)"); those aren't words. */
/** Tries at one piece of an own-voice line before keeping the closest. */
const PIECE_TAKES_AT_MOST = 3;
/** Whisper hears a word or so off on a clean take; this many extra words is the clone saying the ending again. */
const EXTRA_WORDS_MEAN_REPEAT = 2;

function wordsOf(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
}

/** A line's sound at whisper's 16 kHz, by straight-line resampling. */
export function at16k(spoken: Spoken): Float32Array {
  if (spoken.sampleRate === HEAR_SAMPLE_RATE) return spoken.samples;
  const step = spoken.sampleRate / HEAR_SAMPLE_RATE;
  const out = new Float32Array(Math.floor(spoken.samples.length / step));
  for (let index = 0; index < out.length; index += 1) {
    const at = index * step;
    const before = Math.floor(at);
    const after = Math.min(before + 1, spoken.samples.length - 1);
    out[index] = spoken.samples[before] + (spoken.samples[after] - spoken.samples[before]) * (at - before);
  }
  return out;
}

export function cleanHeard(text: string): string {
  const plain = text.replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*/g, " ").replace(/\s+/g, " ").trim();
  // Whisper can get stuck on a short clip and write one word or phrase over and over ("Hello Hello Hello ..."): three or more in a row become one.
  return plain.replace(STUCK_REPEAT, "$1");
}

const STUCK_REPEAT = /\b((?:[\w'’]+[\s,.!?]+){0,5}?[\w'’]+)(?:[\s,.!?]+\1\b){2,}[.!?]?/giu;

/** What a reply sounds like: the words, without markdown, links, code or emoji, cut at a sentence. */
export function spokenTextOf(text: string): string {
  const plain = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/^\s*[-*>#]+\s*/gm, "")
    .replace(/[*_~#|]/g, "")
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= SAY_LETTERS_AT_MOST) return plain;
  const cut = plain.slice(0, SAY_LETTERS_AT_MOST);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  return end > SAY_LETTERS_AT_MOST / 2 ? cut.slice(0, end + 1) : cut;
}

/** A plain 16-bit mono WAV, which every browser plays. */
export function wavOf({ samples, sampleRate }: Spoken): Buffer {
  const wav = Buffer.alloc(44 + samples.length * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + samples.length * 2, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((sample, at) => wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sample)) * 32767), 44 + at * 2));
  return wav;
}

const HISSING_ENDS = new Set(["s", "z", "ʃ", "ʒ", "ʧ", "ʤ"]);
const VOICELESS_ENDS = new Set(["p", "t", "k", "f", "θ"]);

/**
 * Plurals and -s verbs the dictionary lacks ("agents", "questions"), built
 * from their base words. sherpa-onnx 2 ignores espeak, so a word missing
 * from every lexicon is dropped from the sentence without a sound.
 */
export function pluralLexiconOf(lexicon: string): string {
  const known = new Map<string, string>();
  for (const line of lexicon.split("\n")) {
    const at = line.indexOf(" ");
    if (at > 0) known.set(line.slice(0, at), line.slice(at + 1).trim());
  }
  const added: string[] = [];
  for (const [word, sounds] of known) {
    if (!/^[a-z]{2,}$/.test(word)) continue;
    const last = sounds.split(" ").at(-1) ?? "";
    const hissing = HISSING_ENDS.has(last);
    const plural = /[^aeiou]y$/.test(word) ? `${word.slice(0, -1)}ies` : hissing && !word.endsWith("e") ? `${word}es` : `${word}s`;
    if (known.has(plural)) continue;
    added.push(`${plural} ${sounds} ${hissing ? "ᵻ z" : VOICELESS_ENDS.has(last) ? "s" : "z"}`);
  }
  return `${added.join("\n")}\n`;
}

/** Written once next to the main lexicon; sherpa takes lexicons as a comma list. */
function pluralLexiconFileOf(kokoro: string): string {
  const file = join(kokoro, "lexicon-us-en-plurals.txt");
  if (!existsSync(file)) writeFileSync(file, pluralLexiconOf(readFileSync(join(kokoro, "lexicon-us-en.txt"), "utf8")));
  return file;
}

type SherpaWave = { samples: Float32Array; sampleRate: number };
type SherpaStream = { acceptWaveform(wave: SherpaWave): void; inputFinished?(): void };

/** The real engine: sherpa-onnx's Node binding, loaded only when voice is first used. */
function sherpaEngineOf(modelsFolder: string): VoiceEngine {
  const sherpa = createRequire(import.meta.url)("sherpa-onnx-node");
  const kokoro = join(modelsFolder, "kokoro-multi-lang-v1_0");
  const whisper = join(modelsFolder, "sherpa-onnx-whisper-base.en");
  const plurals = pluralLexiconFileOf(kokoro);
  const tts = new sherpa.OfflineTts({
    model: {
      kokoro: { model: join(kokoro, "model.onnx"), voices: join(kokoro, "voices.bin"), tokens: join(kokoro, "tokens.txt"), dataDir: join(kokoro, "espeak-ng-data"), lexicon: `${join(kokoro, "lexicon-us-en.txt")},${plurals}` },
      numThreads: 2,
      provider: "cpu",
      debug: false,
    },
    maxNumSentences: 1,
  });
  const recognizer = new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: HEAR_SAMPLE_RATE, featureDim: 80 },
    modelConfig: {
      whisper: { encoder: join(whisper, "base.en-encoder.int8.onnx"), decoder: join(whisper, "base.en-decoder.int8.onnx") },
      tokens: join(whisper, "base.en-tokens.txt"),
      numThreads: 2,
      provider: "cpu",
      debug: false,
    },
  });
  const dictionary = new Set([readFileSync(join(kokoro, "lexicon-us-en.txt"), "utf8"), readFileSync(plurals, "utf8")].join("\n").split("\n").map((line) => line.slice(0, line.indexOf(" ")).toLowerCase()));
  const extractor = new sherpa.SpeakerEmbeddingExtractor({ model: join(modelsFolder, "speaker.onnx"), numThreads: 1, debug: false });
  return {
    async speak(text, sid, speed) {
      const audio = (await tts.generateAsync({ text, sid, speed })) as SherpaWave;
      return { samples: audio.samples, sampleRate: audio.sampleRate };
    },
    async transcribe(samples) {
      const stream = recognizer.createStream() as SherpaStream;
      stream.acceptWaveform({ samples, sampleRate: HEAR_SAMPLE_RATE });
      await recognizer.decodeAsync(stream);
      return String(recognizer.getResult(stream).text ?? "");
    },
    voiceprint(samples) {
      const stream = extractor.createStream() as SherpaStream;
      stream.acceptWaveform({ samples, sampleRate: HEAR_SAMPLE_RATE });
      stream.inputFinished?.();
      return extractor.compute(stream) as Float32Array;
    },
    knows(word) {
      return dictionary.has(word);
    },
  };
}

const CLONER_PYTHON = "chatterbox-env/bin/python";
/** A long line can take the cloner a while; past this the member falls back to Kokoro. */
const CLONE_WAIT_MS = 60_000;

/** The real cloner: scripts/hub/voice_clone.py, started once and fed one line at a time. */
function chatterboxClonerOf(modelsFolder: string): Cloner {
  const child: ChildProcessWithoutNullStreams = spawn(join(modelsFolder, CLONER_PYTHON), [join(import.meta.dirname, "voice_clone.py")], {
    env: { ...process.env, HF_HOME: join(modelsFolder, "hf"), HF_HUB_OFFLINE: "1" },
  });
  const waiting: ((line: string) => void)[] = [];
  let buffered = "";
  let queue: Promise<unknown> = Promise.resolve();
  child.stderr.resume();
  child.stdout.on("data", (chunk: Buffer) => {
    buffered += chunk.toString("utf8");
    let end: number;
    while ((end = buffered.indexOf("\n")) >= 0) {
      const line = buffered.slice(0, end);
      buffered = buffered.slice(end + 1);
      // The model's own load messages share stdout; only JSON lines are answers.
      if (line.startsWith("{") && !line.includes('"ready"')) waiting.shift()?.(line);
    }
  });
  const ask = (text: string, clipFile: string, style: CloneStyle) =>
    new Promise<Spoken>((done, fail) => {
      const timer = setTimeout(() => fail(new Error("The cloned voice took too long.")), CLONE_WAIT_MS);
      waiting.push((line) => {
        clearTimeout(timer);
        const answer = JSON.parse(line) as { samples?: string; sampleRate?: number; error?: string };
        if (answer.samples === undefined || answer.sampleRate === undefined) return fail(new Error(answer.error ?? "No audio came back."));
        const bytes = Buffer.from(answer.samples, "base64");
        done({ samples: new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4).slice(), sampleRate: answer.sampleRate });
      });
      child.stdin.write(`${JSON.stringify({ text, clip: clipFile, exaggeration: style.exaggeration, cfg_weight: style.cfgWeight, temperature: style.temperature })}\n`);
    });
  return {
    speak(text, clipFile, style) {
      const line = queue.then(() => ask(text, clipFile, style));
      queue = line.catch(() => undefined);
      return line;
    },
    stop() {
      child.kill();
    },
  };
}

type Tone = "questions" | "hype" | "options";
type Piece = { text: string; tone: Tone | null; pauseAfter: number };

/** Seconds of silence after each kind of break; the clone runs sentences together without them. */
const PAUSES = { trail: 0.6, dash: 0.35, sentence: 0.25 };

/** Cuts a line at sentence ends, "..." and dashes, so each piece gets its own tone and a real pause after it. */
export function piecesOf(text: string): Piece[] {
  const pieces: (Piece & { joiner: string })[] = [];
  for (const [, body, mark] of text.matchAll(/(.+?)(\.{3}|…|\s*[—–]\s*|\s+-\s+|[.!?]+(?=\s|$)|$)/gs)) {
    const words = body.trim();
    if (words === "") continue;
    const trailing = mark === "..." || mark === "…";
    const dash = /[—–-]/.test(mark);
    const end = trailing || dash ? "." : mark.trim();
    pieces.push({ text: words + end, tone: toneOf(words, end), pauseAfter: trailing ? PAUSES.trail : dash ? PAUSES.dash : PAUSES.sentence, joiner: trailing ? "..." : dash ? "," : end });
  }
  // Chatterbox babbles or repeats words on a piece of a word or two, so short ones ride along with a neighbor.
  for (let at = 0; at < pieces.length && pieces.length > 1; ) {
    const piece = pieces[at];
    if (piece.text.split(/\s+/).length >= PIECE_WORDS_AT_LEAST) {
      at += 1;
      continue;
    }
    const next = pieces[at + 1];
    if (next !== undefined) pieces.splice(at, 2, { ...next, text: `${piece.text.slice(0, -1)}${piece.joiner} ${next.text}`, tone: next.tone ?? piece.tone });
    else pieces.splice(at - 1, 2, { ...pieces[at - 1], text: `${pieces[at - 1].text} ${piece.text}` });
  }
  // One run of the clone flows better than glued sentences, so only cut where the tone changes or a real pause sits.
  for (let at = 1; at < pieces.length; ) {
    const before = pieces[at - 1];
    if (before.tone === pieces[at].tone && before.pauseAfter === PAUSES.sentence) pieces.splice(at - 1, 2, { ...pieces[at], text: `${before.text} ${pieces[at].text}` });
    else at += 1;
  }
  if (pieces.length > 0) pieces[pieces.length - 1].pauseAfter = 0;
  return pieces.map(({ text, tone, pauseAfter }) => ({ text, tone, pauseAfter }));
}

const PIECE_WORDS_AT_LEAST = 4;

function toneOf(words: string, end: string): Tone | null {
  if (end.includes("?")) return "questions";
  if (end.includes("!")) return "hype";
  const listed = words.includes(",") && /\b(or|then)\b/i.test(words);
  return listed || /^either\b/i.test(words) ? "options" : null;
}

function joined(parts: Float32Array[]): Float32Array {
  const all = new Float32Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of parts) (all.set(part, at), (at += part.length));
  return all;
}

function loudnessOf(samples: Float32Array): number {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.sqrt(sum / Math.max(samples.length, 1));
}

/** Brings a piece to the first piece's loudness, so a line doesn't jump in volume where pieces meet. */
function louderTo(samples: Float32Array, target: number): Float32Array {
  const now = loudnessOf(samples);
  if (now === 0 || target === 0) return samples;
  const gain = Math.min(target / now, 3);
  return samples.map((sample) => Math.max(-1, Math.min(1, sample * gain)));
}

const FADE_SECONDS = 0.02;

/** A short fade at both ends, so a cut between pieces doesn't click. */
function faded(samples: Float32Array, sampleRate: number): Float32Array {
  const out = samples.slice();
  const fade = Math.min(Math.round(FADE_SECONDS * sampleRate), Math.floor(out.length / 2));
  for (let at = 0; at < fade; at++) {
    out[at] *= at / fade;
    out[out.length - 1 - at] *= at / fade;
  }
  return out;
}
