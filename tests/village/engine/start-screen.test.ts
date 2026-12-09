import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClock, startScreen } from "../../../lib/village/engine";

// Just enough of a browser for the screen: canvases that draw nowhere, and hand-cranked frames.
const anyCall = (): unknown => new Proxy(() => undefined, { get: () => anyCall(), apply: () => undefined });
function fakeCanvas(): HTMLCanvasElement {
  return { width: 0, height: 0, style: {}, dataset: {}, parentElement: null, getContext: () => anyCall() } as unknown as HTMLCanvasElement;
}

let waiting: Map<number, (nowMs: number) => void>;
let nextHandle: number;

function showFrameAt(nowMs: number): void {
  const callbacks = [...waiting.values()];
  waiting.clear();
  for (const callback of callbacks) callback(nowMs);
}

beforeEach(() => {
  waiting = new Map();
  nextHandle = 1;
  vi.stubGlobal("document", { createElement: fakeCanvas });
  vi.stubGlobal("window", { devicePixelRatio: 1 });
  vi.stubGlobal("ImageData", class {
    constructor(readonly data: Uint8ClampedArray, readonly width: number) {}
  });
  vi.stubGlobal("requestAnimationFrame", (callback: (nowMs: number) => void) => {
    waiting.set(nextHandle, callback);
    return nextHandle++;
  });
  vi.stubGlobal("cancelAnimationFrame", (handle: number) => waiting.delete(handle));
});

afterEach(() => vi.unstubAllGlobals());

describe("pausing the screen", () => {
  it("draws no frames and holds the clock while paused, and picks up without a jump", () => {
    const drawnAt: number[] = [];
    const screen = startScreen(fakeCanvas(), { pixelScale: 1, clock: createClock(), draw: (_, timeMs) => drawnAt.push(timeMs) });
    showFrameAt(1000);
    showFrameAt(1050);
    expect(screen.clock.timeMs).toBe(50);

    screen.pause();
    expect(screen.isPaused).toBe(true);
    expect(waiting.size).toBe(0);
    const drawsWhenPaused = drawnAt.length;

    screen.resume();
    expect(screen.isPaused).toBe(false);
    showFrameAt(60_000);
    showFrameAt(60_016);
    expect(screen.clock.timeMs).toBe(66);
    expect(drawnAt.length).toBe(drawsWhenPaused + 2);
    screen.stop();
  });

  it("can be paused from inside a frame's drawing", () => {
    let screen: ReturnType<typeof startScreen> | null = null;
    screen = startScreen(fakeCanvas(), { pixelScale: 1, draw: () => screen?.pause() });
    showFrameAt(1000);
    expect(screen.isPaused).toBe(true);
    expect(waiting.size).toBe(0);
  });

  it("stays stopped after stop, even if resumed", () => {
    const screen = startScreen(fakeCanvas(), { pixelScale: 1, draw: () => undefined });
    screen.stop();
    screen.resume();
    expect(waiting.size).toBe(0);
  });
});
