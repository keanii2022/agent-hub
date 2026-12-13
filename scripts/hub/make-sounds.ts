// Renders the chat's sounds (NOTES in widget/sounds.js) into widget/sounds/*.wav:
// 16-bit mono PCM at 44.1kHz, driven through a soft clip and normalized to a
// 0.98 peak (step 61k: hot, so 100% is really loud). The files are committed;
// run this again only when a recipe changes:
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/hub/make-sounds.ts

import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NOTES } from "../../widget/sounds.js";

type Note = { type: "sine" | "triangle" | "square" | "sawtooth" | "noise"; cutoff?: number; from: number; to?: number; at: number; attack: number; length: number; peak: number; wobble?: { rate: number; depth: number } };

const RATE = 44100;
const PEAK = 0.98;
/** How hard the soft clip is driven: tanh(DRIVE * x) lifts the quiet tail and rounds the loudest peaks instead of cutting them. */
const DRIVE = 3;
/** Web Audio's exponential ramps can't reach 0, so the notes start and end here, as they did there. */
const SILENT = 0.0001;
/** Each oscillator ran this long past its note, as in the Web Audio version. */
const TAIL = 0.02;

function exponentialRamp(from: number, to: number, progress: number): number {
  return from * (to / from) ** progress;
}

function envelope(note: Note, t: number): number {
  if (t < note.attack) return exponentialRamp(SILENT, note.peak, t / note.attack);
  if (t < note.length) return exponentialRamp(note.peak, SILENT, (t - note.attack) / (note.length - note.attack));
  return 0;
}

function wave(type: Exclude<Note["type"], "noise">, phase: number): number {
  if (type === "sine") return Math.sin(2 * Math.PI * phase);
  const cycle = phase - Math.floor(phase);
  if (type === "square") return cycle < 0.5 ? 1 : -1;
  if (type === "sawtooth") return 2 * cycle - 1;
  return 1 - 4 * Math.abs(cycle - 0.5);
}

function render(notes: Note[]): Float64Array {
  const seconds = Math.max(...notes.map((note) => note.at + note.length + TAIL));
  const samples = new Float64Array(Math.ceil(seconds * RATE));
  for (const note of notes) {
    const to = note.to ?? note.from;
    const glide = note.length * 0.75;
    let phase = 0;
    let smooth = 0;
    // A one-pole low-pass on the noise: the lower the cutoff, the softer the rustle.
    const pass = 1 - Math.exp((-2 * Math.PI * (note.cutoff ?? 8000)) / RATE);
    for (let at = Math.round(note.at * RATE); at < samples.length; at += 1) {
      const t = at / RATE - note.at;
      if (t > note.length + TAIL) break;
      if (note.type === "noise") smooth += pass * (Math.random() * 2 - 1 - smooth);
      samples[at] += envelope(note, t) * (note.type === "noise" ? smooth : wave(note.type, phase));
      const shake = note.wobble === undefined ? 0 : note.wobble.depth * Math.sin(2 * Math.PI * note.wobble.rate * t);
      const frequency = (t < glide ? exponentialRamp(note.from, to, t / glide) : to) + shake;
      phase += frequency / RATE;
    }
  }
  return samples;
}

/** Normalized, soft-clipped, then normalized again to PEAK: louder on the ear at the same peak, and never a hard clip. */
function mastered(samples: Float64Array): Float64Array {
  const loudest = Math.max(...samples.map(Math.abs));
  const clipped = samples.map((sample) => Math.tanh((DRIVE * sample) / loudest));
  const after = Math.max(...clipped.map(Math.abs));
  return clipped.map((sample) => (sample / after) * PEAK);
}

function wavFile(samples: Float64Array, master: (samples: Float64Array) => Float64Array = mastered): Buffer {
  const data = Buffer.alloc(samples.length * 2);
  master(samples).forEach((sample, at) => data.writeInt16LE(Math.round(sample * 32767), at * 2));
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

const folder = join(process.cwd(), "widget", "sounds");
mkdirSync(folder, { recursive: true });
for (const [name, notes] of Object.entries(NOTES as Record<string, Note[]>)) {
  writeFileSync(join(folder, `${name}.wav`), wavFile(render(notes)));
}

// The village's background music: a slow, warm night loop, made to sit under everything.
// Four soft chords (F maj7, D min9, B-flat maj7, C6), each eight seconds, swelling in and
// out under a sparse music box on a pentatonic scale and a faint breeze. Everything wraps
// around the end, so afplay can play it again and again without a seam.
const LOOP_SECONDS = 32;
const CHORDS = [
  [174.6, 261.6, 329.6, 440.0],
  [146.8, 220.0, 349.2, 523.3],
  [116.5, 233.1, 293.7, 440.0],
  [130.8, 261.6, 329.6, 392.0],
];
const MUSIC_BOX = [523.3, 587.3, 659.3, 784.0, 880.0, 1046.5, 1174.7];

function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

function ambientLoop(): Float64Array {
  const length = LOOP_SECONDS * RATE;
  const samples = new Float64Array(length);
  const add = (at: number, value: number) => {
    samples[((at % length) + length) % length] += value;
  };
  CHORDS.forEach((chord, index) => {
    const start = index * 8 - 1;
    for (const [voice, frequency] of chord.entries()) {
      const drift = 1 + (voice - 1.5) * 0.0015;
      for (let at = 0; at < 10 * RATE; at += 1) {
        const t = at / RATE;
        // A slow swell up and back down across ten seconds, so each chord melts into the next.
        const swell = Math.sin((Math.PI * t) / 10) ** 2;
        const shimmer = 1 + 0.15 * Math.sin(2 * Math.PI * 0.2 * t + voice);
        const tone = Math.sin(2 * Math.PI * frequency * t) + 0.5 * Math.sin(2 * Math.PI * frequency * drift * t) + 0.12 * Math.sin(4 * Math.PI * frequency * t);
        add(Math.round((start + t) * RATE), 0.09 * swell * shimmer * tone);
      }
    }
  });
  const random = seeded(7);
  for (let beat = 0; beat < LOOP_SECONDS / 0.75; beat += 1) {
    if (random() > 0.42) continue;
    const frequency = MUSIC_BOX[Math.floor(random() * MUSIC_BOX.length)]!;
    const begin = Math.round(beat * 0.75 * RATE);
    for (let at = 0; at < 1.6 * RATE; at += 1) {
      const t = at / RATE;
      const ring = Math.exp(-t * 3.2) * Math.min(1, t / 0.004);
      add(begin + at, 0.11 * ring * (Math.sin(2 * Math.PI * frequency * t) + 0.25 * Math.sin(2 * Math.PI * frequency * 3.01 * t) * Math.exp(-t * 8)));
    }
  }
  let breeze = 0;
  for (let at = 0; at < length; at += 1) {
    breeze += 0.02 * (Math.random() * 2 - 1 - breeze);
    const gust = 0.6 + 0.4 * Math.sin((2 * Math.PI * at) / length * 2);
    samples[at] += 0.05 * gust * breeze;
  }
  return samples;
}

/** The music stays soft: scaled to a 0.7 peak, with no soft clip pushing it louder. */
function gentle(samples: Float64Array): Float64Array {
  const loudest = samples.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);
  return samples.map((sample) => (sample / loudest) * 0.7);
}

const loopWav = join(folder, "ambient.wav");
writeFileSync(loopWav, wavFile(ambientLoop(), gentle));
execFileSync("/usr/bin/afconvert", ["-f", "m4af", "-d", "aac", "-b", "128000", loopWav, join(folder, "ambient.m4a")]);
rmSync(loopWav);
