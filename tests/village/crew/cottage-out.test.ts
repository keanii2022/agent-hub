import { describe, expect, it } from "vitest";
import {
  crewAtWork,
  crewDrawables,
  drawCottage,
  lanternOf,
  signBoardOf,
  smallTextWidth,
  type CrewMember,
} from "../../../lib/village/crew";
import { colourAt, createSurface } from "../../../lib/village/engine";
import { plazaLayout } from "../../../lib/village/plaza";

// A cottage tells from across the room whether its owner is out working: a
// lantern lit by the door. Its board carries the name only.

const home: CrewMember = { name: "hexx", goal: { kind: "home" }, walk: null, workers: [], leaving: [], workHouse: null };
const atWork: CrewMember = { ...home, name: "jig", goal: { kind: "at work", project: "boxcutter" } };
const stuck: CrewMember = { ...home, name: "mello", goal: { kind: "stuck", project: "boxcutter" } };
const lifeWork: CrewMember = { ...home, name: "maya", goal: { kind: "life work", project: "taxes", place: "library" } };

const cottageOf = (name: string) => plazaLayout.cottages.find((cottage) => cottage.name === name)!;

describe("the cottage-out flag", () => {
  it("flags whoever isn't headed home: at work on a house, waiting outside one, or on Main Street", () => {
    expect(crewAtWork([home, atWork, stuck, lifeWork])).toEqual(["jig", "mello", "maya"]);
    expect(crewAtWork([home])).toEqual([]);
  });

  it("lights the lantern by the flagged cottage's door, and no other", () => {
    const surface = createSurface();
    for (const cottage of plazaLayout.cottages) drawCottage(surface, cottage);
    for (const drawable of crewDrawables([], [], ["jig"])) drawable.draw(surface);
    const lampIn = (name: string): boolean => {
      const lantern = lanternOf(cottageOf(name));
      for (let y = lantern.y; y < lantern.y + lantern.height; y += 1) {
        for (let x = lantern.x; x < lantern.x + lantern.width; x += 1) if (colourAt(surface, x, y) === "lamp") return true;
      }
      return false;
    };
    expect(lampIn("jig")).toBe(true);
    expect(lampIn("hexx")).toBe(false);
  });
});

describe("a cottage's board", () => {
  it("is one line, just wide enough for the name", () => {
    for (const cottage of plazaLayout.cottages) {
      const board = signBoardOf(cottage);
      expect(board.width, cottage.name).toBe(smallTextWidth(cottage.sign) + 4);
      expect(board.height, cottage.name).toBe(9);
    }
  });

  it("paints no role words: no peach letters on it", () => {
    const surface = createSurface();
    const cottage = cottageOf("big-bro");
    drawCottage(surface, cottage);
    const board = signBoardOf(cottage);
    for (let y = board.y; y < board.y + board.height; y += 1) {
      for (let x = board.x; x < board.x + board.width; x += 1) expect(colourAt(surface, x, y)).not.toBe("peach");
    }
  });
});
