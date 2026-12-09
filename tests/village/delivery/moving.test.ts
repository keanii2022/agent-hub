import { describe, expect, it } from "vitest";
import { managerRoundFor } from "../../../lib/village/characters/manager";
import { anythingIsMoving, deliveryAfter, deliveryStartingAt } from "../../../lib/village/delivery";
import { villageHouses } from "../../../lib/village/houses";
import { plazaLayout } from "../../../lib/village/plaza";
import { routeBetween } from "../../../lib/village/routes";
import { anOpenPageWithAnEmptyDesk, decisionNeeded, newsOf, playedTo } from "./helpers";

const THREE_ROUNDS_MS = 3 * managerRoundFor(villageHouses).lastsMs + 60_000;

describe("whether anything in the village is moving", () => {
  it("is still before any news, even with the manager on his round", () => {
    expect(anythingIsMoving(deliveryStartingAt(0))).toBe(false);
    expect(anythingIsMoving(anOpenPageWithAnEmptyDesk())).toBe(false);
  });

  it("moves while paperwork waits at a door, and is still once it lies on the desk", () => {
    const heard = deliveryAfter(anOpenPageWithAnEmptyDesk(), newsOf([decisionNeeded("01:00", "ask-1")], "01:01", 1000));
    expect(anythingIsMoving(heard)).toBe(true);
    const states = playedTo(heard, THREE_ROUNDS_MS);
    expect(states.some((state) => state.trips.length > 0 && anythingIsMoving(state))).toBe(true);
    expect(anythingIsMoving(states[states.length - 1])).toBe(false);
  });

  it("moves while a crew member walks, and is still once they arrive", () => {
    const [home, other] = plazaLayout.cottages;
    const route = routeBetween(other.doorstep, home.doorstep);
    const start = deliveryStartingAt(0);
    const walking = {
      ...start,
      crew: start.crew.map((member, index) =>
        index === 0 ? { ...member, walk: { route, setOffAtMs: 0 } } : member,
      ),
    };
    expect(anythingIsMoving(walking)).toBe(true);
    expect(anythingIsMoving(deliveryAfter(walking, { type: "time passed", atMs: 10 * 60_000 }))).toBe(false);
  });
});
