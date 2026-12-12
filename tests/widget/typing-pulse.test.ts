import { describe, expect, it, vi } from "vitest";
import { palette } from "../../lib/village/engine";
import { RAINBOW_WPM, SETTLE_MS, SWEEP_MS, bandColourOf, beatOf, liveWpmOf, startTypingPulse } from "../../widget/typing-pulse.js";

describe("live words per minute", () => {
  it("counts five letters a word over the last three seconds and drops older keys", () => {
    const now = 10_000;
    const times = [now - 5000, ...Array.from({ length: 25 }, (_, at) => now - at * 100)];
    const { wpm, recent } = liveWpmOf(times, now);
    expect(recent).toHaveLength(25);
    expect(wpm).toBe(100);
    expect(liveWpmOf([], now).wpm).toBe(0);
  });
});

describe("the pulse's band", () => {
  it("starts on the sign cyan, blends between stops and wraps", () => {
    const hex = (rgb: number[]) => `#${rgb.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
    expect(hex(bandColourOf(palette, 0))).toBe(palette.cyan);
    expect(hex(bandColourOf(palette, 0.25))).toBe(palette.pink);
    expect(hex(bandColourOf(palette, 1))).toBe(palette.cyan);
    expect(hex(bandColourOf(palette, -0.25))).toBe(palette.grass);
  });
});

describe("the pulse's rhythm", () => {
  it("beats tighter and brighter the faster the typing", () => {
    const slow = beatOf({ key: "a", wpm: 10, shiftHeld: false });
    const fast = beatOf({ key: "a", wpm: 90, shiftHeld: false });
    expect(fast.releaseMs).toBeLessThan(slow.releaseMs);
    expect(fast.strength).toBeGreaterThan(slow.strength);
  });

  it("lands a bigger beat on Space and steps the hue on further", () => {
    const letter = beatOf({ key: "a", wpm: 40, shiftHeld: false });
    const space = beatOf({ key: " ", wpm: 40, shiftHeld: false });
    expect(space.glow).toBeGreaterThan(letter.glow);
    expect(space.strength).toBeGreaterThan(letter.strength);
    expect(space.drift).toBeGreaterThan(letter.drift);
  });

  it("breathes longer and softer while Shift is held", () => {
    const plain = beatOf({ key: "a", wpm: 40, shiftHeld: false });
    const held = beatOf({ key: "a", wpm: 40, shiftHeld: true });
    expect(held.releaseMs).toBeGreaterThan(plain.releaseMs * 2);
    expect(held.strength).toBeLessThan(plain.strength);
  });

  it("dips cool and dim on Backspace", () => {
    const back = beatOf({ key: "Backspace", wpm: 40, shiftHeld: false });
    expect(back.cool).toBe(true);
    expect(back.strength).toBeLessThan(beatOf({ key: "a", wpm: 0, shiftHeld: false }).strength);
  });
});

/** A text box and panel with just what the pulse touches. */
function fakes() {
  const listeners: Record<string, (event: object) => void> = {};
  const field = { ownerDocument: { defaultView: { matchMedia: () => ({ matches: false }) } }, addEventListener: (name: string, listener: (event: object) => void) => (listeners[name] = listener), removeEventListener() {} };
  const style = new Map<string, string>();
  const panel = { dataset: {} as Record<string, string>, style: { setProperty: (name: string, value: string) => style.set(name, value) } };
  const press = (key: string, more = {}) => listeners.keydown({ key, repeat: false, isComposing: false, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...more });
  return { field, panel, style, press, listeners };
}

describe("the pulse on a text box", () => {
  it("reads a phone keyboard's Unidentified keys from the input that follows", () => {
    vi.useFakeTimers();
    const { field, panel, style, press, listeners } = fakes();
    startTypingPulse({ field, panel, palette, now: () => 0, timers: globalThis });
    listeners.input({ inputType: "insertText", data: "x" });
    expect(panel.dataset.typing).toBeUndefined();
    press("Unidentified");
    listeners.input({ inputType: "insertText", data: " " });
    expect(panel.dataset).toMatchObject({ typing: "yes", beat: "yes" });
    const spaceGlow = style.get("--pulse-glow");
    vi.advanceTimersByTime(SETTLE_MS + 1);
    press("Unidentified");
    listeners.input({ inputType: "deleteContentBackward", data: null });
    expect(panel.dataset.typing).toBe("yes");
    expect(Number.parseInt(style.get("--pulse-glow") ?? "0")).toBeLessThan(Number.parseInt(spaceGlow ?? "0"));
    vi.useRealTimers();
  });

  it("beats on a key, spins the band past the fast mark, and settles back to plain glass", () => {
    vi.useFakeTimers();
    let clock = 0;
    const { field, panel, style, press } = fakes();
    startTypingPulse({ field, panel, palette, now: () => clock, timers: globalThis });
    press("h");
    expect(panel.dataset).toMatchObject({ typing: "yes", beat: "yes" });
    expect(panel.dataset.rainbow).toBeUndefined();
    expect(style.get("--pulse-edge")).not.toBe("transparent");
    // Fast enough for the spinning band.
    for (let key = 0; key < 25; key += 1) {
      clock += 100;
      press("a");
    }
    expect(RAINBOW_WPM).toBeLessThan(100);
    expect(panel.dataset.rainbow).toBe("yes");
    vi.advanceTimersByTime(SETTLE_MS + 1);
    expect(panel.dataset).toEqual({});
    expect(style.get("--pulse-edge")).toBe("transparent");
    vi.useRealTimers();
  });

  it("holds a breath while Shift is down, sweeps once on a send, and stays off for reduced motion", () => {
    vi.useFakeTimers();
    const { field, panel, press, listeners } = fakes();
    const pulse = startTypingPulse({ field, panel, palette, timers: globalThis });
    press("Shift");
    expect(panel.dataset.held).toBe("yes");
    listeners.keyup({ key: "Shift" });
    expect(panel.dataset.held).toBeUndefined();
    pulse.sweep();
    expect(panel.dataset.sweep).toBe("yes");
    vi.advanceTimersByTime(SWEEP_MS + 1);
    expect(panel.dataset).toEqual({});

    field.ownerDocument.defaultView.matchMedia = () => ({ matches: true });
    press("a");
    pulse.sweep();
    expect(panel.dataset).toEqual({});
    vi.useRealTimers();
  });
});
