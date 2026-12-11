import { describe, expect, it } from "vitest";
import { anythingIsMoving, deliveryStartingAt } from "../../../lib/village/delivery/state";

describe("a busy house and a still village", () => {
  const busy = { ...deliveryStartingAt(0), someHouseIsBusy: true };

  it("keeps drawing while a house is busy", () => {
    expect(anythingIsMoving(busy)).toBe(true);
  });

  it("lets the village rest when busy houses shouldn't move", () => {
    expect(anythingIsMoving(busy, { busyHousesMove: false })).toBe(false);
  });
});
