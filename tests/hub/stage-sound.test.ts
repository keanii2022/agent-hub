import { describe, expect, it } from "vitest";
import { AMBIENT_FILE, LEVEL, SOUND_KEY, soundOnIn, startStageSound } from "../../phone/versions/stage/stage-sound.js";

// The stage's sound, with a fake page, storage and audio graph: no browser, no network.

function fakeStorage(start: Record<string, string> = {}) {
  const values = new Map(Object.entries(start));
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), values };
}

function fakePage() {
  const listeners = new Map<string, (() => void)[]>();
  return {
    visibilityState: "visible",
    addEventListener(name: string, listener: () => void) {
      listeners.set(name, [...(listeners.get(name) ?? []), listener]);
    },
    fire(name: string) {
      for (const listener of listeners.get(name) ?? []) listener();
    },
  };
}

function fakeAudio() {
  const sources: { loop: boolean; started: boolean; stopped: boolean }[] = [];
  const ramps: number[] = [];
  const param = { value: 0, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime: (level: number) => void ramps.push(level) };
  let resumed = 0;
  const audio = {
    currentTime: 0,
    destination: {},
    resume: async () => void resumed++,
    createGain: () => ({ gain: param, connect() {} }),
    decodeAudioData: async (bytes: ArrayBuffer) => ({ bytes }),
    createBufferSource() {
      const source = { buffer: null, loop: false, started: false, stopped: false, connect() {}, start: () => void (source.started = true), stop: () => void (source.stopped = true) };
      sources.push(source);
      return source;
    },
  };
  return { audio, sources, ramps, resumes: () => resumed };
}

const settle = () => new Promise((done) => setTimeout(done, 0));

function setUp(stored: Record<string, string> = {}) {
  const storage = fakeStorage(stored);
  const page = fakePage();
  const fake = fakeAudio();
  const loaded: string[] = [];
  const sound = startStageSound({
    storage,
    page: page as unknown as Document,
    makeAudio: () => fake.audio as unknown as AudioContext,
    load: async (url: string) => {
      loaded.push(url);
      return new ArrayBuffer(8);
    },
  });
  return { storage, page, fake, loaded, sound };
}

describe("the stage's sound", () => {
  it("is on unless it was turned off", () => {
    expect(soundOnIn(fakeStorage())).toBe(true);
    expect(soundOnIn(fakeStorage({ [SOUND_KEY]: "off" }))).toBe(false);
    expect(soundOnIn({ getItem: () => { throw new Error("blocked"); } })).toBe(true);
  });

  it("stays silent until the first tap, then loops the ambient track", async () => {
    const { page, fake, loaded, sound } = setUp();
    await settle();
    expect(fake.sources).toHaveLength(0);
    page.fire("click");
    await settle();
    expect(fake.resumes()).toBe(1);
    expect(loaded).toEqual([AMBIENT_FILE]);
    expect(fake.sources).toHaveLength(1);
    expect(fake.sources[0]).toMatchObject({ loop: true, started: true });
    expect(fake.ramps.at(-1)).toBe(LEVEL);
    expect(sound.playing).toBe(true);
    page.fire("click");
    await settle();
    expect(fake.sources).toHaveLength(1);
  });

  it("stays silent when turned off, and the off is remembered", async () => {
    const { page, fake, sound, storage } = setUp({ [SOUND_KEY]: "off" });
    page.fire("click");
    await settle();
    expect(fake.sources).toHaveLength(0);
    sound.setOn(true);
    await settle();
    expect(sound.playing).toBe(true);
    sound.setOn(false);
    expect(fake.sources[0].stopped).toBe(true);
    expect(storage.values.get(SOUND_KEY)).toBe("off");
  });

  it("pauses in the background and comes back", async () => {
    const { page, fake, sound } = setUp();
    page.fire("touchend");
    await settle();
    page.visibilityState = "hidden";
    page.fire("visibilitychange");
    expect(sound.playing).toBe(false);
    page.visibilityState = "visible";
    page.fire("visibilitychange");
    await settle();
    expect(sound.playing).toBe(true);
    expect(fake.sources).toHaveLength(2);
  });
});
