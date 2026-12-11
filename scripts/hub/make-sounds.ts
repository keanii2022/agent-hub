// Renders the chat's sounds (NOTES in widget/sounds.js) into widget/sounds/*.wav:
// 16-bit mono PCM at 44.1kHz, normalized to a 0.9 peak. The files are committed;
// run this again only when a recipe changes:
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/hub/make-sounds.ts

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NOTES } from "../../widget/sounds.js";

type Note = { type: "sine" | "triangle"; from: number; to?: number; at: number; attack: number; length: number; peak: number };

const RATE = 44100;
const PEAK = 0.9;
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
      const frequency = t < glide ? exponentialRamp(note.from, to, t / glide) : to;
      phase += frequency / RATE;
    }
  }
  return samples;
}

function wavFile(samples: Float64Array): Buffer {
  const loudest = Math.max(...samples.map(Math.abs));
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((sample, at) => data.writeInt16LE(Math.round((sample / loudest) * PEAK * 32767), at * 2));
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
