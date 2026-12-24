import { describe, expect, it } from "vitest";
import { AMBIENT_FILE, LEVEL, SOUND_KEY, cueFile, soundOnIn, startStageSound } from "../../phone/versions/stage/stage-sound.js";

// The stage's sound, with a fake page, storage and audio graph: no browser, no network.

function fakeStorage(start: Record<string, string> = {}) {
  const values = new Map(Object.entries(start));
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), values };
}

function fakePage() {
  const listeners = new Map<string, ((event: unknown) => void)[]>();
  return {
    visibilityState: "visible",
    addEventListener(name: string, listener: (event: unknown) => void) {
      listeners.set(name, [...(listeners.get(name) ?? []), listener]);
    },
    fire(name: string, onButton = false) {
      const event = { type: name, target: { closest: () => (onButton ? {} : null) } };
      for (const listener of listeners.get(name) ?? []) listener(event);
    },
  };
}

function fakeAudio() {
  const sources: { buffer: { url: string } | null; loop: boolean; started: boolean; stopped: boolean }[] = [];
  const ramps: number[] = [];
  let ticks = 0;
  const param = () => ({ value: 0, cancelScheduledValues() {}, setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime: (level: number) => void ramps.push(level) });
  const music = param();
  let gains = 0;
  let resumed = 0;
  const audio = {
    currentTime: 0,
    destination: {},
    resume: async () => void resumed++,
    // The first gain is the loop's; the rest are the effects' and the tick's.
    createGain: () => ({ gain: gains++ === 0 ? music : param(), connect: (to: unknown) => to }),
    createOscillator: () => ({ type: "", frequency: param(), connect: (to: unknown) => to, start: () => void ticks++, stop() {} }),
    decodeAudioData: async (bytes: { url: string }) => bytes,
    createBufferSource() {
      const source = { buffer: null, loop: false, started: false, stopped: false, connect() {}, start: () => void (source.started = true), stop: () => void (source.stopped = true) };
      sources.push(source);
      return source;
    },
  };
  const played = () => sources.filter((source) => !source.loop && source.started).map((source) => source.buffer?.url);
  return { audio, sources, ramps, played, ticks: () => ticks, resumes: () => resumed };
}

const settle = () => new Promise((done) => setTimeout(done, 0));

function setUp(stored: Record<string, string> = {}) {
  const storage = fakeStorage(stored);
  const page = fakePage();
  const fake = fakeAudio();
  const loaded: string[] = [];
  const nav = { audioSession: { type: "auto" } };
  let panelMoved: (opened: boolean) => void = () => {};
  const sound = startStageSound({
    storage,
    page: page as unknown as Document,
    makeAudio: () => fake.audio as unknown as AudioContext,
    load: async (url: string) => {
      loaded.push(url);
      return { url } as unknown as ArrayBuffer;
    },
    observe: (onChange: (opened: boolean) => void) => void (panelMoved = onChange),
    nav: nav as unknown as Navigator,
  });
  return { storage, page, fake, loaded, sound, nav, panelMoved: (opened: boolean) => panelMoved(opened) };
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

  it("plays even with the iPhone on silent", async () => {
    const { page, nav } = setUp();
    page.fire("click");
    await settle();
    expect(nav.audioSession.type).toBe("playback");
  });

  it("ticks on a button tap, but not on a tap on empty stage", async () => {
    const { page, fake } = setUp();
    page.fire("click");
    await settle();
    expect(fake.ticks()).toBe(0);
    page.fire("click", true);
    await settle();
    expect(fake.ticks()).toBe(1);
  });

  it("a tap that opens or closes a panel plays the open or close sound instead of the tick", async () => {
    const { page, fake, panelMoved } = setUp();
    page.fire("click", true);
    panelMoved(true);
    await settle();
    page.fire("click", true);
    panelMoved(false);
    await settle();
    await settle();
    expect(fake.ticks()).toBe(0);
    expect(fake.played()).toEqual([cueFile("open"), cueFile("close")]);
  });

  it("sending a message plays the send sound", async () => {
    const { page, fake } = setUp();
    page.fire("click");
    page.fire("submit");
    await settle();
    expect(fake.played()).toEqual([cueFile("send")]);
  });

  it("turned off, no taps or transitions are heard either", async () => {
    const { page, fake, panelMoved } = setUp({ [SOUND_KEY]: "off" });
    page.fire("click", true);
    panelMoved(true);
    await settle();
    expect(fake.ticks()).toBe(0);
    expect(fake.played()).toEqual([]);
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
