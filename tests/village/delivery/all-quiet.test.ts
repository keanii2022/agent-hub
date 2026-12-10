import { describe, expect, it } from "vitest";
import {
  ALL_QUIET_WORDS,
  allQuietSignBounds,
  deliveryAfter,
  deliveryDrawables,
  deliveryMarksOf,
  deliverySceneOf,
  deliveryStartingAt,
  describeDelivery,
  drawAllQuietSign,
  isAllQuiet,
  type WaitingPaper,
} from "../../../lib/village/delivery";
import { createSurface } from "../../../lib/village/engine";
import { coloursIn, contains, findWords, pixelsThatDiffer, wholeScreen } from "../houses/helpers";
import { TEAM_PROJECT, anOpenPageWithAnEmptyDesk } from "./helpers";

const nothingWaiting: WaitingPaper[] = [];
const oneAsk: WaitingPaper = { key: `${TEAM_PROJECT}/ask-1`, project: TEAM_PROJECT, kind: "decision", isUrgent: false, from: "builder" };

describe("the all quiet sign", () => {
  it("H10: stands when the hub has answered and nobody is at work, nothing waits and nobody walks", () => {
    const quiet = anOpenPageWithAnEmptyDesk();
    expect(isAllQuiet(quiet)).toBe(true);
    expect(deliverySceneOf(quiet).isAllQuiet).toBe(true);
    expect(deliveryMarksOf(quiet).allQuiet).toBe("yes");
    expect(describeDelivery(quiet)).toContain(`A small sign by the desk says ${ALL_QUIET_WORDS}.`);
  });

  it("is not up before the hub has answered: nothing is known yet", () => {
    expect(isAllQuiet(deliveryStartingAt(0))).toBe(false);
  });

  it("goes as soon as something waits or an agent is home", () => {
    const asked = deliveryAfter(deliveryStartingAt(0), { type: "news", atMs: 0, waiting: [oneAsk] });
    expect(isAllQuiet(asked)).toBe(false);
    const someoneHome = deliveryAfter(deliveryStartingAt(0), {
      type: "news",
      atMs: 0,
      waiting: nothingWaiting,
      agentsAtHome: new Map([[TEAM_PROJECT, ["builder"]]]),
    });
    expect(isAllQuiet(someoneHome)).toBe(false);
    expect(deliveryMarksOf(someoneHome).allQuiet).toBe("no");
  });

  it("is a board saying all quiet on a post, inside its own bounds and on the screen", () => {
    const surface = createSurface();
    drawAllQuietSign(surface);
    const bounds = allQuietSignBounds();
    expect(contains(wholeScreen, bounds)).toBe(true);
    expect(findWords(surface, ALL_QUIET_WORDS, "cream", bounds)).not.toBeNull();
    expect(coloursIn(surface, bounds)).toContain("bark");
    const outside = pixelsThatDiffer(surface, createSurface()).filter(
      (pixel) => !contains(bounds, { ...pixel, width: 1, height: 1 }),
    );
    expect(outside).toEqual([]);
  });

  it("is drawn with the village only while it is all quiet", () => {
    const signs = (state: ReturnType<typeof anOpenPageWithAnEmptyDesk>) => {
      const surface = createSurface();
      for (const drawable of deliveryDrawables(deliverySceneOf(state))) drawable.draw(surface);
      return findWords(surface, ALL_QUIET_WORDS, "cream", allQuietSignBounds());
    };
    expect(signs(anOpenPageWithAnEmptyDesk())).not.toBeNull();
    expect(signs(deliveryAfter(deliveryStartingAt(0), { type: "news", atMs: 0, waiting: [oneAsk] }))).toBeNull();
  });
});
