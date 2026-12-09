import { describe, expect, it } from "vitest";
import { houses } from "../../../config/houses";
import { layoutInside, lookOf, type HouseLook } from "../../../lib/village/interiors";
import { WORKBENCH } from "../../../lib/village/interiors/props";
import type { Rect } from "../../../lib/village/plaza";
import { coloursIn, findWords, pixelsThatDiffer, wholeScreen } from "../houses/helpers";
import { approvalDeskHouse, insideWith, inventedAgents, pictureOfInside, teamHouse } from "./helpers";

const room: Rect = { x: 0, y: 15, width: wholeScreen.width, height: wholeScreen.height - 15 };

const everyProp: HouseLook = {
  vibe: "warm workshop",
  furniture: "long workbench",
  props: [
    "window",
    "wall lamps",
    "inbox",
    "gate",
    "trays",
    "scoreboard",
    "lead cards",
    "neon sign",
    "kraft boxes",
    "box cutter",
    "tape rolls",
    "desk phone",
  ],
};

describe("each house's own inside, from its look sheet", () => {
  it("approval-desk and boxcutter have their own look; a house for sale has none", () => {
    expect(lookOf(approvalDeskHouse.project)?.vibe).toBe("village office");
    expect(lookOf(teamHouse.project)?.furniture).toBe("long workbench");
    expect(lookOf(null)).toBeNull();
    expect(lookOf("a project with no house")).toBeNull();
  });

  it("a new look is one entry: any vibe, furniture and props draw from the list alone", () => {
    const agents = inventedAgents(3);
    const plain = pictureOfInside(insideWith(agents));
    for (const look of [everyProp, { ...everyProp, vibe: "village office", furniture: "nothing" } as const]) {
      const looked = pictureOfInside(insideWith(agents, { look }));
      expect(pixelsThatDiffer(plain, looked, room).length).toBeGreaterThan(1000);
    }
    for (const entry of houses) {
      if ("forSale" in entry || entry.look === undefined) continue;
      expect(() => pictureOfInside(insideWith(agents, { look: entry.look }))).not.toThrow();
    }
  });

  it("the workbench takes the beds' place, and the stations stay where they were", () => {
    const agents = inventedAgents(3);
    const withBeds = layoutInside(agents);
    const withBench = layoutInside(agents, "long workbench");
    expect(withBeds.beds).toHaveLength(2);
    expect(withBench.beds).toHaveLength(0);
    expect(withBench.stations).toEqual(withBeds.stations);
    for (const lamp of withBench.wallLamps) expect(lamp.x).toBeLessThan(WORKBENCH.x);
    expect(layoutInside(agents, "nothing").beds).toHaveLength(0);
  });

  it("approval-desk's flow is labelled in plain words: inbox, gate and its three trays", () => {
    const picture = pictureOfInside(insideWith(inventedAgents(1), { look: lookOf(approvalDeskHouse.project)! }));
    for (const words of ["Inbox", "Gate"]) expect(findWords(picture, words, "lamp", room), words).not.toBeNull();
    expect(findWords(picture, "Paid", "cream", room)).not.toBeNull();
    expect(findWords(picture, "Your desk", "ink", room)).not.toBeNull();
    expect(findWords(picture, "Refused", "cream", room)).not.toBeNull();
  });

  it("H9: with the lights out, a looked room keeps its shape but no lamp, neon or screen shines", () => {
    const dark = pictureOfInside(insideWith([], { kind: "no news", look: everyProp }));
    const colours = coloursIn(dark, room);
    for (const lit of ["lamp", "pink", "lime"] as const) expect(colours, lit).not.toContain(lit);
  });
});
