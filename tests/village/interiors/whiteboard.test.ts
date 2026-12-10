import { describe, expect, it } from "vitest";
import type { WhiteboardLine } from "../../../lib/village/clipboard";
import {
  STATIONS_AT_MOST,
  describeInside,
  insideOf,
  layoutInside,
  whiteboardWords,
} from "../../../lib/village/interiors";
import type { VillageState } from "../../../lib/village/state";
import { coloursIn, findWords, overlap } from "../houses/helpers";
import {
  approvalDeskHouse,
  frozenVillage,
  houseForSale,
  insideWith,
  inventedAgents,
  pictureOfInside,
  teamHouse,
  withProject,
} from "./helpers";

// Invented steps, never a real project's plan.
const inventedLines: WhiteboardLine[] = [
  { number: "3", name: "Sorting trays", isCurrent: true },
  { number: "4", name: "Weekly scoreboard", isCurrent: false },
];

function withWhiteboards(village: VillageState): VillageState {
  return {
    ...village,
    whiteboards: [
      { project: approvalDeskHouse.project!, lines: inventedLines },
      { project: teamHouse.project!, lines: null },
    ],
  };
}

/** The board on the back wall, with its marker tray along the bottom. */
function boardWithTray(agentCount: number) {
  const board = layoutInside(inventedAgents(agentCount)).whiteboard;
  return { ...board, height: board.height + 3 };
}

describe("the whiteboard inside each house", () => {
  it("takes each house's own lines from the hub's answer, in every state the room can be in", () => {
    const village = withWhiteboards(frozenVillage);
    expect(insideOf(approvalDeskHouse, village).whiteboard).toEqual(inventedLines);
    expect(insideOf(teamHouse, village).whiteboard).toBeNull();
    const dark = withWhiteboards(withProject(approvalDeskHouse.project!, { isDark: true, whyDark: "no_news" }));
    expect(insideOf(approvalDeskHouse, dark).whiteboard).toEqual(inventedLines);
  });

  it("has none before the hub has said, in a house for sale, or from a hub that reads no plans", () => {
    expect(insideOf(approvalDeskHouse, "loading").whiteboard).toBeUndefined();
    expect(insideOf(approvalDeskHouse, "unreachable").whiteboard).toBeUndefined();
    expect(insideOf(houseForSale, withWhiteboards(frozenVillage)).whiteboard).toBeUndefined();
    expect(insideOf(approvalDeskHouse, frozenVillage).whiteboard).toBeUndefined();
  });

  it("is read out: the steps to do with the current one marked, or no plan yet", () => {
    const village = withWhiteboards(frozenVillage);
    expect(describeInside(insideOf(approvalDeskHouse, village))).toContain(
      "The whiteboard lists what is still to do: step 3, Sorting trays (now); step 4, Weekly scoreboard.",
    );
    expect(describeInside(insideOf(teamHouse, village))).toContain("The whiteboard says: No plan yet.");
    expect(describeInside(insideWith([], { whiteboard: [] }))).toContain("The whiteboard says: Every step is done.");
    expect(describeInside(insideOf(approvalDeskHouse, frozenVillage))).not.toContain("whiteboard");
  });

  it("shows its lines on the board, the current one in red, with a mark where the board is roomy", () => {
    const picture = pictureOfInside(insideWith(inventedAgents(10), { whiteboard: inventedLines }));
    const board = boardWithTray(10);
    expect(findWords(picture, whiteboardWords.title, "teal", board)).not.toBeNull();
    expect(findWords(picture, "> 3 Sorting trays", "ember", board)).not.toBeNull();
    expect(findWords(picture, "4 Weekly scoreboard", "night", board)).not.toBeNull();
  });

  it("a small close-up board still reads: at most three lines, the current one in red, long ones cut short", () => {
    for (const count of [1, 3]) {
      const picture = pictureOfInside(insideWith(inventedAgents(count), { whiteboard: inventedLines }));
      const board = boardWithTray(count);
      expect(findWords(picture, whiteboardWords.title, "teal", board)).not.toBeNull();
      expect(findWords(picture, "3 Sorting trays", "ember", board)).not.toBeNull();
      expect(findWords(picture, "4 Weekly sco...", "night", board)).not.toBeNull();
    }
  });

  it("says no plan yet when there is none", () => {
    const picture = pictureOfInside(insideWith([], { whiteboard: null }));
    expect(findWords(picture, whiteboardWords.noPlan, "slate", boardWithTray(0))).not.toBeNull();
  });

  it("is not drawn when the room has no lines for it", () => {
    const picture = pictureOfInside(insideWith(inventedAgents(3)));
    expect(coloursIn(picture, boardWithTray(3)).has("cloud")).toBe(false);
  });

  it("hangs on the wall, clear of every station, however many agents are home", () => {
    for (let count = 1; count <= STATIONS_AT_MOST; count += 1) {
      const board = boardWithTray(count);
      for (const place of layoutInside(inventedAgents(count)).stations) {
        expect(overlap(place.station, board), `${count} agents, station ${place.agentIndex}`).toBe(false);
      }
    }
  });
});
