import { describe, expect, it } from "vitest";
import {
  IDLE_HOLD_MS,
  MODES,
  QUIET_CREW,
  SOUNDTRACK_KEY,
  STEPS,
  TOP_LAYER,
  UNHEARD_LAYER,
  barOf,
  crewAfter,
  hitAllowed,
  hitOf,
  layerOf,
  loadMode,
  saveMode,
  tempoOf,
} from "../../phone/soundtrack.js";

// Step 76a: the build soundtrack's pure parts. The Web Audio side is heard, not tested.
const memory = () => {
  const kept = new Map<string, string>();
  return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
};
const count = (steps: Array<Record<string, unknown>>, part: "kick" | "snare" | "lead" | "stab") => steps.filter((step) => step[part]).length;

describe("soundtrack mode storage", () => {
  it("keeps the pick and falls back when nothing valid is kept", () => {
    const storage = memory();
    expect(loadMode(storage, "chill")).toBe("chill");
    saveMode(storage, "ultra");
    expect(loadMode(storage, "chill")).toBe("ultra");
    storage.setItem(SOUNDTRACK_KEY, "polka");
    expect(loadMode(storage)).toBe("off");
  });

  it("survives storage that throws", () => {
    const broken = { getItem: () => { throw new Error("private"); }, setItem: () => { throw new Error("private"); } };
    expect(loadMode(broken, "focus")).toBe("focus");
    expect(() => saveMode(broken, "ultra")).not.toThrow();
  });
});

describe("soundtrack tempo", () => {
  it("stays inside each mode's range and speeds up with the crew", () => {
    expect(tempoOf("focus", 0)).toBe(100);
    expect(tempoOf("focus", TOP_LAYER)).toBe(110);
    expect(tempoOf("ultra", 0)).toBe(128);
    expect(tempoOf("ultra", TOP_LAYER)).toBe(140);
    expect(tempoOf("rain", TOP_LAYER)).toBeLessThanOrEqual(72);
    expect(tempoOf("noir", 0)).toBe(85);
    expect(tempoOf("noir", TOP_LAYER)).toBe(90);
    expect(tempoOf("village", 2)).toBe(0);
    expect(tempoOf("chill", 1)).toBeGreaterThan(tempoOf("chill", 0));
    expect(tempoOf("off", 2)).toBe(0);
  });
});

describe("soundtrack layers follow the crew", () => {
  it("plays one short of full when the crew is never heard", () => {
    expect(layerOf(QUIET_CREW, 0)).toBe(UNHEARD_LAYER);
  });

  it("builds up with busy houses and strips back to the bed after a quiet while", () => {
    let crew = crewAfter(QUIET_CREW, { house: "a", kind: "typing", busy: true }, 1000);
    expect(layerOf(crew, 1000)).toBe(2);
    crew = crewAfter(crew, { house: "b", kind: "running", busy: true }, 2000);
    expect(layerOf(crew, 2000)).toBe(TOP_LAYER);
    crew = crewAfter(crew, { house: "a", kind: "running", busy: true }, 2500);
    expect(crew.busy).toEqual(["b", "a"]);
    crew = crewAfter(crew, { house: "a", kind: "done", busy: false }, 3000);
    crew = crewAfter(crew, { house: "b", kind: "idle", busy: false }, 4000);
    expect(layerOf(crew, 4000)).toBe(1);
    expect(layerOf(crew, 4000 + IDLE_HOLD_MS)).toBe(0);
  });

  it("does not reset the quiet clock for a house that was already idle", () => {
    const crew = crewAfter(QUIET_CREW, { house: "a", kind: "idle", busy: false }, 5000);
    expect(layerOf(crew, 5000)).toBe(0);
  });
});

describe("soundtrack patterns", () => {
  it("gives every mode a full bar of steps", () => {
    for (const mode of MODES) expect(barOf(mode, 2, 0)).toHaveLength(STEPS);
  });

  it("is only a bed at layer 0: no drums, no lead", () => {
    for (const mode of ["chill", "rain", "focus", "noir"]) {
      const bed = barOf(mode, 0, 0);
      expect(count(bed, "kick") + count(bed, "snare") + count(bed, "lead")).toBe(0);
    }
  });

  it("adds drums and lead as the layers rise", () => {
    for (const mode of ["chill", "rain", "focus", "noir", "ultra"]) {
      const full = barOf(mode, TOP_LAYER, 0);
      expect(count(full, "kick")).toBeGreaterThan(0);
      expect(count(full, "lead")).toBeGreaterThan(0);
    }
    expect(count(barOf("ultra", TOP_LAYER, 0), "kick")).toBeGreaterThan(count(barOf("ultra", 1, 0), "kick"));
  });

  it("keeps Ultra to drums and bass when the crew is quiet, the full band when it is busy", () => {
    const quiet = barOf("ultra", 0, 0);
    expect(count(quiet, "kick")).toBeGreaterThan(0);
    expect(count(quiet, "snare")).toBeGreaterThan(0);
    expect(quiet.some((step: { bass: number | null }) => step.bass !== null)).toBe(true);
    expect(count(quiet, "lead") + count(quiet, "stab")).toBe(0);
    const full = barOf("ultra", TOP_LAYER, 0);
    expect(count(full, "stab")).toBeGreaterThan(0);
    expect(count(full, "lead")).toBeGreaterThan(0);
  });

  it("loops Ultra's theme every 8 bars, with a fill and a turnaround on the eighth", () => {
    const leads = (bar: number) => barOf("ultra", TOP_LAYER, bar).map((step: { lead: number | null }) => step.lead);
    expect(leads(8)).toEqual(leads(0));
    expect(leads(1)).not.toEqual(leads(0));
    expect(count(barOf("ultra", 2, 7), "snare")).toBeGreaterThan(count(barOf("ultra", 2, 0), "snare"));
    expect(count(barOf("ultra", 2, 7), "stab")).toBeGreaterThan(count(barOf("ultra", 2, 0), "stab"));
    expect(barOf("ultra", TOP_LAYER, 0)[0].crash).toBe(true);
    expect(barOf("ultra", TOP_LAYER, 1)[0].crash).toBe(false);
  });

  it("plays Ultra's bass in octaves on the eighths", () => {
    const bass = barOf("ultra", 0, 0).map((step: { bass: number | null }) => step.bass);
    expect(bass.filter((note: number | null) => note !== null)).toHaveLength(8);
    expect(bass[2] - bass[0]).toBe(12);
  });

  it("gives Night Rain its piano chords even as a bed", () => {
    expect(barOf("rain", 0, 0)[0].keys).not.toBeNull();
  });

  it("moves through the chords bar by bar", () => {
    expect(barOf("focus", 1, 0)[0].bass).not.toBe(barOf("focus", 1, 1)[0].bass);
    expect(barOf("ultra", 1, 0)[0].bass).not.toBe(barOf("ultra", 1, 1)[0].bass);
    expect(barOf("noir", 1, 0)[0].bass).not.toBe(barOf("noir", 1, 1)[0].bass);
  });
});

describe("soundtrack hits", () => {
  it("maps crew events to one-off hits", () => {
    const hit = (event: string) => hitOf({ house: "a", kind: "typing", busy: true, event });
    expect(hit("edit")).toBe("zap");
    expect(hit("run")).toBe("whir");
    expect(hit("test-pass")).toBe("coin");
    expect(hit("test-fail")).toBe("buzz");
    expect(hit("commit")).toBe("fanfare");
    expect(hit("push")).toBe("fanfare");
    expect(hit("ask")).toBe("siren");
    expect(hit("reply")).toBe("resolve");
    expect(hit("read")).toBeNull();
    expect(hit("nonsense")).toBeNull();
  });

  it("swaps in Ultra's fight hits for commits, asks and failed tests", () => {
    const hit = (event: string) => hitOf({ house: "a", kind: "typing", busy: true, event }, "ultra");
    expect(hit("commit")).toBe("finisher");
    expect(hit("push")).toBe("finisher");
    expect(hit("ask")).toBe("round-alarm");
    expect(hit("test-fail")).toBe("thud-glitch");
    expect(hit("test-pass")).toBe("coin");
  });

  it("resolves when a house is done, and is silent for plain state changes", () => {
    expect(hitOf({ house: "a", kind: "done", busy: false })).toBe("resolve");
    expect(hitOf({ house: "a", kind: "typing", busy: true })).toBeNull();
    expect(hitOf(undefined)).toBeNull();
  });

  it("spaces out a burst of the same hit", () => {
    expect(hitAllowed(undefined, 0)).toBe(true);
    expect(hitAllowed(1000, 1050)).toBe(false);
    expect(hitAllowed(1000, 1200)).toBe(true);
  });
});
