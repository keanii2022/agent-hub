// Renders the chat's sounds (NOTES in widget/sounds.js) into widget/sounds/*.wav:
// 16-bit mono PCM at 44.1kHz, driven through a soft clip and normalized to a
// 0.98 peak (step 61k: hot, so 100% is really loud). The files are committed;
// run this again only when a recipe changes:
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/hub/make-sounds.ts

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NOTES } from "../../widget/sounds.js";

type Note = { type: "sine" | "triangle" | "square" | "sawtooth"; from: number; to?: number; at: number; attack: number; length: number; peak: number; wobble?: { rate: number; depth: number } };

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

function wave(type: Note["type"], phase: number): number {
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
    for (let at = Math.round(note.at * RATE); at < samples.length; at += 1) {
      const t = at / RATE - note.at;
      if (t > note.length + TAIL) break;
      samples[at] += envelope(note, t) * wave(note.type, phase);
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

function wavFile(samples: Float64Array): Buffer {
  const data = Buffer.alloc(samples.length * 2);
  mastered(samples).forEach((sample, at) => data.writeInt16LE(Math.round(sample * 32767), at * 2));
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
