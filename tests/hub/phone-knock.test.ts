import { describe, expect, it } from "vitest";
import { ARRIVE_MS, KNOCK_EVERY_MS, beatAt, knocksBetween, moodAt, queueOf, swipeChoiceOf } from "../../phone/knock-beats.js";

// Step 61f, part K: the knock's pure parts.
describe("a swipe on the request card", () => {
  const card = { width: 300, risk: "change", locked: false };

  it("answers only past 40% of the card's width: right allows, left denies", () => {
    expect(swipeChoiceOf({ ...card, dx: 120 })).toBe("allow");
    expect(swipeChoiceOf({ ...card, dx: -120 })).toBe("deny");
    expect(swipeChoiceOf({ ...card, dx: 119 })).toBe("spring");
    expect(swipeChoiceOf({ ...card, dx: -40 })).toBe("spring");
    expect(swipeChoiceOf({ ...card, dx: 0 })).toBe("spring");
  });

  it("is ignored on a risky request, however far it goes", () => {
    expect(swipeChoiceOf({ ...card, risk: "risky", dx: 290 })).toBe("ignore");
    expect(swipeChoiceOf({ ...card, risk: "risky", dx: -290 })).toBe("ignore");
  });

  it("can't answer a truncated request nobody opened, either way", () => {
    expect(swipeChoiceOf({ ...card, locked: true, dx: 200 })).toBe("locked");
    expect(swipeChoiceOf({ ...card, locked: true, dx: -200 })).toBe("locked");
    expect(swipeChoiceOf({ ...card, locked: true, dx: 20 })).toBe("spring");
  });

  it("springs back on a card with no width", () => {
    expect(swipeChoiceOf({ ...card, width: 0, dx: 50 })).toBe("spring");
  });
});

describe("the queue at the glass", () => {
  it("puts whoever waited longest at the front, ties by house name", () => {
    const since = new Map([["b", 100], ["a", 100], ["c", 50], ["d", 300]]);
    const order = queueOf([{ project: "d" }, { project: "b" }, { project: "a" }, { project: "c" }], since).map((house) => house.project);
    expect(order).toEqual(["c", "a", "b", "d"]);
  });

  it("puts a house it hasn't timed yet at the back", () => {
    expect(queueOf([{ project: "new" }, { project: "old" }], new Map([["old", 1]])).map((house) => house.project)).toEqual(["old", "new"]);
  });
});

describe("the knock's timing", () => {
  it("knocks at once on arriving, then every 8 seconds", () => {
    expect(knocksBetween(-ARRIVE_MS, 0)).toBe(1);
    expect(knocksBetween(0, KNOCK_EVERY_MS - 1)).toBe(0);
    expect(knocksBetween(KNOCK_EVERY_MS - 1, KNOCK_EVERY_MS)).toBe(1);
    expect(knocksBetween(0, 3 * KNOCK_EVERY_MS)).toBe(3);
    expect(knocksBetween(500, 500)).toBe(0);
  });

  it("raps on the glass with a jolt as each knock starts, then waits", () => {
    expect(beatAt(0)).toMatchObject({ pose: "rap", shake: 2 });
    expect(beatAt(150).pose).toBe("fist");
    expect(beatAt(260).pose).toBe("rap");
    expect(beatAt(1000)).toMatchObject({ pose: "look", shake: 0 });
    expect(beatAt(KNOCK_EVERY_MS).pose).toBe("rap");
  });

  it("grows impatient in beats: calm drags, the watch, chain-smoking, then knocking harder", () => {
    expect([0, 23999, 24000, 48000, 80000].map(moodAt)).toEqual(["calm", "calm", "glancing", "chain", "hard"]);
    expect(beatAt(2000)).toMatchObject({ mood: "calm", pose: "drag", hasCig: true });
    expect(beatAt(24000 + 3500)).toMatchObject({ mood: "glancing", pose: "watch" });
    expect(beatAt(48000 + 3000)).toMatchObject({ mood: "chain", pose: "flick", hasCig: false });
    expect(beatAt(48000 + 3000).flight).toBeCloseTo(1 / 3);
    expect(beatAt(48000 + 3400)).toMatchObject({ pose: "light", flame: true, hasCig: true });
    expect(beatAt(80000)).toMatchObject({ mood: "hard", pose: "rap", shake: 4 });
    expect(beatAt(80000 + 340).pose).toBe("rap");
    expect(beatAt(240).pose).toBe("fist");
  });

  it("taps a foot up and down while it waits", () => {
    const feet = [4300, 4300 + 320, 4300 + 640].map((at) => beatAt(at));
    expect(feet.map((beat) => beat.pose)).toEqual(["tap", "tap", "tap"]);
    expect(feet.map((beat) => beat.footUp)).toEqual([true, false, true]);
  });
});
