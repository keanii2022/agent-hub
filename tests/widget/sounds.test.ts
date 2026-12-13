import { describe, expect, it } from "vitest";
import { DEFAULT_VOLUME, OLD_MUTE_KEY, VOLUME_KEY, afplayCommand, afplayPlayer, loadVolume, newSounds, startSounds, startStepChime, volumeGain, mailArrived, startAmbient, ambientStartCommand, startVillageSounds, AMBIENT_KEY, AMBIENT_LEVEL } from "../../widget/sounds.js";

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
    items,
  };
}

function fakePlayer() {
  const played: string[] = [];
  const gains: number[] = [];
  return { played, gains, unlock: () => {}, play: (name: string) => void played.push(name), setGain: (gain: number) => void gains.push(gain) };
}

const you = (text: string) => ({ who: "you", text });
const agent = (text: string) => ({ who: "agent", label: "Hexx · builder", text });

function answer(turns: object[], { running = false, approvals = [] as { id: string }[] } = {}) {
  return { turns, running, approvals };
}

describe("what's new for the chat's sounds", () => {
  it("is silent on the first answer after the panel opens, however much is already there", () => {
    const first = newSounds(null, answer([you("hi"), agent("hello")], { running: true, approvals: [{ id: "a1" }] }));
    expect(first.sounds).toEqual([]);
  });

  it("chimes once when a reply finishes, not while it streams or when it is seen again", () => {
    const player = fakePlayer();
    const chat = startSounds({ storage: memoryStorage(), player });
    chat.hear(answer([]));
    chat.hear(answer([you("build it"), agent("Thinking")], { running: true }));
    chat.hear(answer([you("build it"), agent("On it")], { running: true }));
    expect(player.played).toEqual([]);
    chat.hear(answer([you("build it"), agent("Done.")]));
    chat.hear(answer([you("build it"), agent("Done.")]));
    expect(player.played).toEqual(["reply"]);
    chat.hear(answer([you("build it"), agent("Done."), you("again"), agent("Done again.")]));
    expect(player.played).toEqual(["reply", "reply"]);
  });

  it("knocks once per new approval, even when it stays waiting over many answers", () => {
    const player = fakePlayer();
    const chat = startSounds({ storage: memoryStorage(), player });
    const turns = [you("read the plan"), agent("Thinking")];
    chat.hear(answer(turns, { running: true }));
    chat.hear(answer(turns, { running: true, approvals: [{ id: "a1" }] }));
    chat.hear(answer(turns, { running: true, approvals: [{ id: "a1" }] }));
    expect(player.played).toEqual(["approval"]);
    chat.hear(answer(turns, { running: true, approvals: [{ id: "a1" }, { id: "a2" }] }));
    expect(player.played).toEqual(["approval", "approval"]);
  });

  it("is silent again after the panel is reopened, with nothing new since", () => {
    const player = fakePlayer();
    const chat = startSounds({ storage: memoryStorage(), player });
    chat.hear(answer([you("hi")], { running: true }));
    chat.forget();
    chat.hear(answer([you("hi"), agent("hello")], { running: true, approvals: [{ id: "a1" }] }));
    expect(player.played).toEqual([]);
  });

  it("plays nothing at volume 0, and doesn't catch up on what it missed when turned up", () => {
    const player = fakePlayer();
    const chat = startSounds({ storage: memoryStorage(), player });
    chat.setVolume(0);
    chat.hear(answer([]));
    chat.sent();
    chat.preview();
    chat.hear(answer([you("hi"), agent("hello")], { running: false }));
    chat.hear(answer([you("go"), agent("Thinking")], { running: true, approvals: [{ id: "a1" }] }));
    expect(player.played).toEqual([]);
    chat.setVolume(40);
    chat.hear(answer([you("go"), agent("Thinking")], { running: true, approvals: [{ id: "a1" }] }));
    expect(player.played).toEqual([]);
    chat.sent();
    chat.preview();
    expect(player.played).toEqual(["send", "reply"]);
  });
});

describe("the village's step chime", () => {
  const row = (project: string, done: number | null) => ({ project, steps: done === null ? null : { done, total: 5 }, commitsToday: 0 });

  it("is silent on the first news, then chimes once each time a project's steps-done count goes up", () => {
    const player = fakePlayer();
    const chime = startStepChime({ storage: memoryStorage(), player });
    chime.hear([row("kite-shop", 2), row("tide-tables", 4)]);
    expect(player.played).toEqual([]);
    chime.hear([row("kite-shop", 2), row("tide-tables", 4)]);
    expect(player.played).toEqual([]);
    chime.hear([row("kite-shop", 3), row("tide-tables", 5)]);
    expect(player.played).toEqual(["step"]);
    chime.hear([row("kite-shop", 3), row("tide-tables", 5)]);
    expect(player.played).toEqual(["step"]);
  });

  it("stays quiet for a project new to the ledger, one with no plan, or a count going down", () => {
    const player = fakePlayer();
    const chime = startStepChime({ storage: memoryStorage(), player });
    chime.hear([row("kite-shop", 2)]);
    chime.hear([row("kite-shop", 1), row("paper-boats", 4), row("tide-tables", null)]);
    chime.hear([row("kite-shop", 1), row("paper-boats", 4), row("tide-tables", null)]);
    expect(player.played).toEqual([]);
  });

  it("plays at the owner's volume, and not at all at 0", () => {
    const storage = memoryStorage();
    const player = fakePlayer();
    const chime = startStepChime({ storage, player });
    chime.hear([row("kite-shop", 1)]);
    storage.setItem(VOLUME_KEY, "0");
    chime.hear([row("kite-shop", 2)]);
    expect(player.played).toEqual([]);
    storage.setItem(VOLUME_KEY, "100");
    chime.hear([row("kite-shop", 3)]);
    expect(player.played).toEqual(["step"]);
    expect(player.gains.at(-1)).toBe(volumeGain(100));
  });
});

describe("the chat's volume", () => {
  it("plays at afplay's -v 0.35 by default, 1 at full, and climbs every step", () => {
    expect(DEFAULT_VOLUME).toBe(50);
    expect(volumeGain(DEFAULT_VOLUME)).toBeCloseTo(0.354, 3);
    expect(volumeGain(0)).toBe(0);
    expect(volumeGain(100)).toBe(1);
    const gains = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100].map(volumeGain);
    expect(gains.every((gain, at) => at === 0 || gain > gains[at - 1])).toBe(true);
  });

  it("hands the player the gain for the volume, at start and on every change", () => {
    const player = fakePlayer();
    const chat = startSounds({ storage: memoryStorage(), player });
    chat.setVolume(80);
    chat.setVolume(0);
    expect(player.gains).toEqual([volumeGain(50), volumeGain(80), 0]);
  });

  it("is kept in steps of 10 from 0 to 100, and remembered", () => {
    const storage = memoryStorage();
    const chat = startSounds({ storage, player: fakePlayer() });
    chat.setVolume(73);
    expect(chat.volume).toBe(70);
    expect(storage.items.get(VOLUME_KEY)).toBe("70");
    expect(startSounds({ storage, player: fakePlayer() }).volume).toBe(70);
    chat.setVolume(250);
    expect(chat.volume).toBe(100);
    chat.setVolume(-5);
    expect(chat.volume).toBe(0);
    storage.items.set(VOLUME_KEY, "loud");
    expect(loadVolume(storage)).toBe(DEFAULT_VOLUME);
  });

  it("turns step 58's mute into volume 0, and its unmuted or missing flag into the default", () => {
    const muted = memoryStorage();
    muted.items.set(OLD_MUTE_KEY, "off");
    expect(loadVolume(muted)).toBe(0);
    expect(muted.items.get(VOLUME_KEY)).toBe("0");
    expect(muted.items.has(OLD_MUTE_KEY)).toBe(false);
    expect(loadVolume(muted)).toBe(0);

    const unmuted = memoryStorage();
    unmuted.items.set(OLD_MUTE_KEY, "on");
    expect(loadVolume(unmuted)).toBe(DEFAULT_VOLUME);
    expect(unmuted.items.has(OLD_MUTE_KEY)).toBe(false);
    expect(loadVolume(memoryStorage())).toBe(DEFAULT_VOLUME);
  });

  it("falls back to the default when storage refuses, and setting it doesn't throw", () => {
    const refusing = { getItem: () => { throw new Error("no"); }, setItem: () => { throw new Error("no"); }, removeItem: () => { throw new Error("no"); } };
    expect(loadVolume(refusing)).toBe(DEFAULT_VOLUME);
    expect(() => startSounds({ storage: refusing, player: fakePlayer() }).setVolume(30)).not.toThrow();
  });
});

describe("playing a sound with afplay", () => {
  const folder = "/Users/me/Library/Application Support/Übersicht/widgets/agent-hub.widget/lib/fresh-abc/sounds";

  it("quotes the widget's path, spaces, Ü and all, and doesn't wait for the sound", () => {
    expect(afplayCommand(folder, "reply", volumeGain(50))).toBe(`/usr/bin/afplay -v 0.35 '${folder}/reply.wav' >/dev/null 2>&1 &`);
    expect(afplayCommand("/tmp/it's here", "send", 1)).toBe(`/usr/bin/afplay -v 1 '/tmp/it'\\''s here/send.wav' >/dev/null 2>&1 &`);
  });

  it("sets -v from the volume: 1 at 100%, nothing at all at 0", () => {
    expect(afplayCommand(folder, "approval", volumeGain(100))).toContain(" -v 1 ");
    expect(afplayCommand(folder, "approval", volumeGain(0))).toBeNull();
  });

  it("runs one command per sound through the door, and nothing while the chat has no door", () => {
    const commands: string[] = [];
    let door: { run: (command: string) => Promise<string>; soundsFolder: string } | null = null;
    const player = afplayPlayer(() => door);
    player.play("send");
    door = {
      run: async (command) => {
        commands.push(command);
        return "";
      },
      soundsFolder: folder,
    };
    player.setGain(volumeGain(100));
    player.play("approval");
    player.setGain(0);
    player.play("reply");
    expect(commands).toEqual([`/usr/bin/afplay -v 1 '${folder}/approval.wav' >/dev/null 2>&1 &`]);
  });
});

describe("the village's own sounds", () => {
  it("plays at the chat's volume and stays quiet at zero", () => {
    const played: string[] = [];
    const player = { setGain() {}, unlock() {}, play: (name: string) => played.push(name) };
    startVillageSounds({ storage: memoryStorage(), player }).play("open");
    const muted = memoryStorage();
    muted.setItem(VOLUME_KEY, "0");
    startVillageSounds({ storage: muted, player }).play("open");
    expect(played).toEqual(["open"]);
  });

  it("rings for new mail only after the first look", () => {
    const first = mailArrived(null, [{ project: "a", letter: { writtenAt: "1" } }]);
    expect(first.arrived).toBe(false);
    expect(mailArrived(first.seen, [{ project: "a", letter: { writtenAt: "1" } }]).arrived).toBe(false);
    expect(mailArrived(first.seen, [{ project: "a", letter: { writtenAt: "2" } }]).arrived).toBe(true);
  });
});

describe("the background music", () => {
  it("loops quietly under the other sounds, named for its level", () => {
    const command = ambientStartCommand("/s")!;
    expect(command).toContain(`-v ${AMBIENT_LEVEL} `);
    expect(command).toContain("/s/ambient.m4a");
    expect(command).toContain(`agent-hub-ambient-loop-${Math.round(AMBIENT_LEVEL * 100)}`);
    expect(ambientStartCommand("/s", 0)).toBeNull();
  });

  it("starts once, keeps playing whatever the sounds' volume, and remembers off", () => {
    const ran: string[] = [];
    const storage = memoryStorage();
    const door = { soundsFolder: "/s", run: (command: string) => ran.push(command) };
    const music = startAmbient({ storage });
    music.start(door);
    music.start(door);
    expect(ran).toHaveLength(1);
    storage.setItem(VOLUME_KEY, "0");
    music.start(door);
    expect(ran).toHaveLength(1);
    expect(music.toggle()).toBe(false);
    expect(ran.at(-1)).toContain("pkill");
    expect(storage.getItem(AMBIENT_KEY)).toBe("off");
  });
});
