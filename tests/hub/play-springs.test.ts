import { describe, expect, it } from "vitest";
import { atRest, clamp, clockWords, flickerAt, followFinger, inNotch, isFlick, notchOf, reachTwo, rubber, sliceOf, slicesIn, snapToRest, springOf, stepSpring, unwrap } from "../../phone/versions/stage/play-springs.js";

type Spring = ReturnType<typeof springOf>;

/** Runs a spring for `seconds`, cut into frames of `frame` seconds the way play.js does, and returns every value it passed. */
function run(spring: Spring, seconds: number, frame = 1 / 60, calm = false): number[] {
  const seen: number[] = [];
  for (let left = Math.round(seconds / frame); left > 0; left -= 1) {
    const slices = slicesIn(frame);
    const slice = sliceOf(frame, slices);
    for (let index = 0; index < slices; index += 1) {
      stepSpring(spring, slice, calm);
      seen.push(spring.value);
    }
  }
  return seen;
}

describe("the toys' springs", () => {
  it("overshoots, wobbles and still comes to rest when it's loose", () => {
    const spring = springOf(0.3, 0.16, 1);
    spring.target = 0;
    const seen = run(spring, 3);
    expect(Math.min(...seen)).toBeLessThan(-0.4);
    expect(atRest(spring)).toBe(true);
  });

  it("never passes its target in reduced motion, however loose it is", () => {
    const spring = springOf(0.3, 0.16, 1);
    spring.target = 0;
    const seen = run(spring, 3, 1 / 60, true);
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(-0.0001);
    expect(atRest(spring)).toBe(true);
  });

  it("stays in bounds on a very slow phone and after a long pause", () => {
    for (const frame of [0.25, 1, 30]) {
      const spring = springOf(0.1, 0.16, 1);
      spring.target = 0;
      const seen = run(spring, frame * 40, frame);
      expect(Math.max(...seen.map(Math.abs))).toBeLessThan(1.05);
    }
  });

  it("lands in nearly the same place at 60 and 120 frames a second", () => {
    const [slow, fast] = [springOf(0.3, 0.2, 1), springOf(0.3, 0.2, 1)];
    slow.target = fast.target = 0;
    run(slow, 0.4, 1 / 60);
    run(fast, 0.4, 1 / 120);
    expect(Math.abs(slow.value - fast.value)).toBeLessThan(0.03);
  });

  it("does nothing with a frame that took no time, and a clock that ran backwards", () => {
    expect(sliceOf(0, slicesIn(0))).toBe(0);
    expect(sliceOf(-1, slicesIn(-1))).toBe(0);
  });

  it("snaps onto its target", () => {
    const spring = springOf(0.3, 0.2, 1);
    spring.target = 4;
    spring.speed = 9;
    snapToRest(spring);
    expect(spring).toMatchObject({ value: 4, speed: 0 });
  });
});

describe("how far things give", () => {
  it("gives less the further it's pulled and never reaches its limit", () => {
    let before = 0;
    let gain = Infinity;
    for (const pulled of [0.1, 0.5, 1, 5, 1000]) {
      const given = rubber(pulled, 0.9);
      expect(given).toBeGreaterThan(before);
      expect(given).toBeLessThan(0.9);
      expect(given / pulled).toBeLessThan(gain);
      gain = given / pulled;
      before = given;
    }
    expect(rubber(-1, 0.9)).toBeCloseTo(-rubber(1, 0.9));
    expect(rubber(0, 0.9)).toBe(0);
  });

  it("clamps to both ends", () => {
    expect([clamp(-3, 0, 1), clamp(0.4, 0, 1), clamp(9, 0, 1)]).toEqual([0, 0.4, 1]);
  });
});

describe("the dial", () => {
  const NOTCH = Math.PI / 20;

  it("doesn't jump a whole turn when the finger goes over the top", () => {
    expect(unwrap(-Math.PI + 0.1, Math.PI - 0.1)).toBeCloseTo(Math.PI + 0.1);
    expect(unwrap(Math.PI - 0.1, -Math.PI + 0.1)).toBeCloseTo(-Math.PI - 0.1);
    expect(unwrap(0.2, 6 * Math.PI)).toBeCloseTo(6 * Math.PI + 0.2);
  });

  it("counts notches both ways", () => {
    expect(notchOf(NOTCH * 3.4, NOTCH)).toBe(3);
    expect(notchOf(NOTCH * -3.6, NOTCH)).toBe(-4);
  });

  it("rests exactly on a notch, hangs back just past it, and only ever moves forward", () => {
    expect(inNotch(NOTCH * 5, NOTCH)).toBeCloseTo(NOTCH * 5);
    expect(inNotch(NOTCH * 5.2, NOTCH)).toBeLessThan(NOTCH * 5.2);
    for (let angle = 0; angle < NOTCH * 2; angle += NOTCH / 50) expect(inNotch(angle + NOTCH / 50, NOTCH)).toBeGreaterThan(inNotch(angle, NOTCH));
  });
});

describe("a flick", () => {
  it("is quick, level and begun near the edge", () => {
    expect(isFlick(120, -1.4, 0.2, 0.8)).toBe(true);
    expect(isFlick(600, -1.4, 0.2, 0.8)).toBe(false);
    expect(isFlick(120, -1.4, 1.3, 0.8)).toBe(false);
    expect(isFlick(120, -1.4, 0.2, 0.1)).toBe(false);
    expect(isFlick(120, 0.1, 0, 0.8)).toBe(false);
  });
});

describe("the arm's reach", () => {
  const end = (answer: { first: number; second: number }, first: number, second: number) => ({ out: Math.sin(answer.first) * first + Math.sin(answer.second) * second, up: Math.cos(answer.first) * first + Math.cos(answer.second) * second });

  it("puts the hand on the spot, with the elbow on either side", () => {
    for (const side of [1, -1]) {
      for (const [out, up] of [[0.3, 0.4], [-0.2, 0.5], [0.5, -0.1], [0.05, 0.3]]) {
        const landed = end(reachTwo(out, up, 0.4, 0.35, side, { first: 0, second: 0 }), 0.4, 0.35);
        expect(landed.out).toBeCloseTo(out, 4);
        expect(landed.up).toBeCloseTo(up, 4);
      }
    }
  });

  it("points at a spot that's too far, and never gives a broken angle for one that's too near", () => {
    const far = reachTwo(3, 4, 0.4, 0.35, 1, { first: 0, second: 0 });
    const landed = end(far, 0.4, 0.35);
    expect(Math.atan2(landed.out, landed.up)).toBeCloseTo(Math.atan2(3, 4), 2);
    for (const near of [reachTwo(0, 0, 0.4, 0.35, 1, { first: 0, second: 0 }), reachTwo(0, 0, 0.4, 0.4, -1, { first: 0, second: 0 })]) {
      expect(Number.isFinite(near.first) && Number.isFinite(near.second)).toBe(true);
    }
  });
});

describe("a part that moves one way follows the finger", () => {
  const door = (angle: number, out: { x: number; y: number }) => {
    out.x = 200 + Math.cos(angle) * 120;
    out.y = 100 - Math.sin(angle) * 120;
  };

  it("brings the held spot under the finger", () => {
    let angle = 0.4;
    for (let move = 0; move < 6; move += 1) angle = followFinger(door, angle, 200 + Math.cos(1) * 120, 100 - Math.sin(1) * 120, 0, 2, 0.02);
    expect(angle).toBeCloseTo(1, 1);
  });

  it("stops at its ends", () => {
    let angle = 0.4;
    for (let move = 0; move < 20; move += 1) angle = followFinger(door, angle, 330, 400, 0, 2, 0.02);
    expect(angle).toBe(0);
  });

  it("stays put when it's seen edge-on and can't move on screen", () => {
    expect(followFinger((_value: number, out: { x: number; y: number }) => { out.x = 50; out.y = 50; }, 0.7, 400, 400, 0, 2, 0.02)).toBe(0.7);
  });
});

describe("small words and lights", () => {
  it("H10: writes the time the way the phone's own clock does", () => {
    expect(clockWords(0, 5, true)).toBe("12:05");
    expect(clockWords(13, 41, true)).toBe("1:41");
    expect(clockWords(13, 41, false)).toBe("13:41");
    expect(clockWords(9, 0, false)).toBe("09:00");
  });

  it("stutters a knocked lamp and leaves it exactly as bright as it was", () => {
    const seen = Array.from({ length: 60 }, (_, index) => flickerAt(index / 60, 1));
    expect(Math.min(...seen)).toBeLessThan(0.3);
    expect(Math.max(...seen)).toBeLessThanOrEqual(1);
    expect(flickerAt(1, 1)).toBe(1);
  });
});
