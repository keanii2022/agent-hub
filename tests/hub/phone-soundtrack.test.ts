import { describe, expect, it } from "vitest";
import {
  IDLE_HOLD_MS,
  LEVEL_KEY,
  OLD_MODE_KEY,
  QUIET_CREW,
  STEPS,
  STOPS,
  TOP_LAYER,
  UNHEARD_LAYER,
  barOf,
  blendTempo,
  boostOf,
  crewAfter,
  crossesStop,
  hitAllowed,
  hitOf,
  layerFor,
  layerOf,
  loadPosition,
  mixOf,
  savePosition,
  snapOf,
  stopPosition,
  tempoOf,
} from "../../phone/soundtrack.js";

// Step 76a: the build soundtrack's pure parts. The Web Audio side is heard, not tested.
const memory = () => {
  const kept = new Map<string, string>();
  return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
};
const count = (steps: Array<Record<string, unknown>>, part: "kick" | "snare" | "lead" | "stab") => steps.filter((step) => step[part]).length;

const GAP = 1 / (STOPS.length - 1);

describe("soundtrack intensity bar storage", () => {
  it("starts new owners on the Village stop and keeps where the bar was left", () => {
    const storage = memory();
    expect(loadPosition(storage)).toBe(stopPosition("village"));
    expect(loadPosition(storage, "off")).toBe(0);
    savePosition(storage, 0.4567);
    expect(loadPosition(storage)).toBeCloseTo(0.457, 3);
    storage.setItem(LEVEL_KEY, "7");
    expect(loadPosition(storage)).toBe(1);
  });

  it("moves an old saved mode onto its stop", () => {
    const storage = memory();
    storage.setItem(OLD_MODE_KEY, "focus");
    expect(loadPosition(storage)).toBe(stopPosition("focus"));
    storage.setItem(OLD_MODE_KEY, "polka");
    expect(loadPosition(storage)).toBe(stopPosition("village"));
    storage.setItem(LEVEL_KEY, "0.2");
    storage.setItem(OLD_MODE_KEY, "ultra");
    expect(loadPosition(storage)).toBe(0.2);
  });

  it("survives storage that throws", () => {
    const broken = { getItem: () => { throw new Error("private"); }, setItem: () => { throw new Error("private"); } };
    expect(loadPosition(broken, "chill")).toBe(stopPosition("chill"));
    expect(() => savePosition(broken, 0.5)).not.toThrow();
  });
});

describe("soundtrack intensity bar mix", () => {
  it("runs calm to intense, silence at the far left and Ultra at the far right", () => {
    expect(STOPS[0]).toBe("off");
    expect(STOPS.at(-1)).toBe("ultra");
    expect(mixOf(0).mode).toBe("off");
    expect(mixOf(1)).toMatchObject({ mode: "ultra" });
    expect(mixOf(1).weights.ultra).toBeCloseTo(1);
    expect(mixOf(stopPosition("chill")).weights.chill).toBeCloseTo(1);
  });

  it("crossfades the two neighbours with equal power between stops", () => {
    const halfway = mixOf(stopPosition("noir") + GAP / 2);
    expect(Object.keys(halfway.weights).sort()).toEqual(["focus", "noir"]);
    expect(halfway.weights.noir).toBeCloseTo(Math.SQRT1_2);
    expect(halfway.weights.focus).toBeCloseTo(Math.SQRT1_2);
    const nearer = mixOf(stopPosition("noir") + GAP * 0.8);
    expect(nearer.mode).toBe("focus");
    expect(nearer.weights.focus).toBeGreaterThan(nearer.weights.noir);
    expect(nearer.weights.focus ** 2 + nearer.weights.noir ** 2).toBeCloseTo(1);
  });

  it("pushes a mode harder the further right of its stop the bar sits", () => {
    const chill = stopPosition("chill");
    expect(boostOf("chill", chill)).toBe(0);
    expect(boostOf("chill", chill + GAP / 2)).toBeCloseTo(0.5);
    expect(boostOf("chill", chill - GAP / 2)).toBe(0);
    expect(boostOf("chill", 1)).toBe(1);
    expect(layerFor(1, 0.4)).toBe(1);
    expect(layerFor(1, 0.6)).toBe(2);
    expect(layerFor(TOP_LAYER, 1)).toBe(TOP_LAYER);
    expect(tempoOf("focus", 1, 0.5)).toBeGreaterThan(tempoOf("focus", 1));
  });

  it("shares one beat between two blended modes, ignoring the ones without a beat", () => {
    expect(blendTempo([{ weight: 1, tempo: 90 }, { weight: 1, tempo: 110 }])).toBe(100);
    expect(blendTempo([{ weight: 1, tempo: 0 }, { weight: 0.5, tempo: 70 }])).toBe(70);
    expect(blendTempo([])).toBe(0);
  });

  it("settles gently onto a stop only when let go close to one", () => {
    const rain = stopPosition("rain");
    expect(snapOf(rain + GAP * 0.2)).toBeCloseTo(rain);
    expect(snapOf(rain - GAP * 0.2)).toBeCloseTo(rain);
    expect(snapOf(rain + GAP * 0.5)).toBeCloseTo(rain + GAP * 0.5);
  });

  it("ticks when the thumb crosses a stop, either way", () => {
    const chill = stopPosition("chill");
    expect(crossesStop(chill - 0.01, chill + 0.01)).toBe(true);
    expect(crossesStop(chill + 0.01, chill - 0.01)).toBe(true);
    expect(crossesStop(chill + 0.01, chill + 0.02)).toBe(false);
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
    for (const mode of STOPS) expect(barOf(mode, 2, 0)).toHaveLength(STEPS);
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
    expect(hit("reply")).toBeNull();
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

  it("leaves finished turns to the hub's own done chime, and is silent for plain state changes", () => {
    expect(hitOf({ house: "a", kind: "done", busy: false })).toBeNull();
    expect(hitOf({ house: "a", kind: "typing", busy: true })).toBeNull();
    expect(hitOf(undefined)).toBeNull();
  });

  it("spaces out a burst of the same hit", () => {
    expect(hitAllowed(undefined, 0)).toBe(true);
    expect(hitAllowed(1000, 1050)).toBe(false);
    expect(hitAllowed(1000, 1200)).toBe(true);
  });
});
