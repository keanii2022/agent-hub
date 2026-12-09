import { describe, expect, it } from "vitest";
import { houses, mainStreet } from "../../../config/houses";
import { layoutInside, lookInWords, lookOf, lookOfPlace, type HouseLook, type LookPropName } from "../../../lib/village/interiors";
import type { Rect } from "../../../lib/village/plaza";
import { coloursIn, pixelsThatDiffer, wholeScreen } from "../houses/helpers";
import { approvalDeskHouse, comingSoonHouse, houseForSale, insideWith, inventedAgents, pictureOfInside, teamHouse } from "./helpers";

const room: Rect = { x: 0, y: 15, width: wholeScreen.width, height: wholeScreen.height - 15 };

const everyLook: readonly HouseLook[] = [
  ...houses.flatMap((entry) => (entry.look ? [entry.look] : [])),
  ...mainStreet.flatMap((entry) => (entry.look ? [entry.look] : [])),
];

describe("each place's own inside, from its look sheet", () => {
  it("approval-desk is the blue room, boxcutter the night room, the house coming soon the pink one", () => {
    expect(lookOf(approvalDeskHouse)?.vibe).toBe("blue daylight");
    expect(lookOf(approvalDeskHouse)?.furniture).toBe("beds");
    expect(lookOf(teamHouse)?.vibe).toBe("moonlit night");
    expect(lookOf(teamHouse)?.furniture).toBe("nothing");
    expect(lookOf(comingSoonHouse)?.vibe).toBe("warm sun");
    expect(lookOf(houseForSale)).toBeNull();
    expect(lookOf({ project: "a project with no house" })).toBeNull();
  });

  it("the post office is a mailroom, not a bedroom; a place without a door has no inside", () => {
    const mailroom = lookOfPlace("post office");
    expect(mailroom?.vibe).toBe("mailroom");
    expect(mailroom?.furniture).toBe("nothing");
    expect(mailroom?.props).toEqual(expect.arrayContaining<LookPropName>(["pigeonholes", "mail sacks", "parcels", "counter"]));
    expect(lookOfPlace("a place that is not there")).toBeNull();
  });

  it("every look on the list draws, and each is its own room", () => {
    const agents = inventedAgents(3);
    const pictures = everyLook.map((look) => pictureOfInside(insideWith(agents, { look })));
    const plain = pictureOfInside(insideWith(agents));
    for (const [index, picture] of pictures.entries()) {
      expect(pixelsThatDiffer(plain, picture, room).length, everyLook[index].vibe).toBeGreaterThan(5000);
      for (const other of pictures.slice(index + 1)) expect(pixelsThatDiffer(picture, other, room).length).toBeGreaterThan(5000);
    }
  });

  it("a look without beds leaves the stations where they were", () => {
    const agents = inventedAgents(3);
    const withBeds = layoutInside(agents);
    const without = layoutInside(agents, "nothing");
    expect(withBeds.beds).toHaveLength(2);
    expect(without.beds).toHaveLength(0);
    expect(without.stations).toEqual(withBeds.stations);
  });

  it("the room is told in plain words, prop by prop", () => {
    expect(lookInWords(lookOf(teamHouse)!)).toMatch(/^In the room: a window, band posters, .*an old TV with a games console.* and a boom box\.$/);
    expect(lookInWords({ vibe: "warm sun", furniture: "nothing", props: [] })).toBe("");
  });

  it("H9: with the lights out, a looked room keeps its shape but no lamp, sun or screen shines", () => {
    for (const look of everyLook) {
      const colours = coloursIn(pictureOfInside(insideWith([], { kind: "no news", look })), room);
      for (const lit of ["lamp", "lime", "cyan"] as const) expect(colours, `${look.vibe}: ${lit}`).not.toContain(lit);
    }
  });
});
