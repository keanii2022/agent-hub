import { describe, expect, it } from "vitest";
import { houses } from "../../../config/houses";
import { translateCrewFile } from "../../../lib/feed/translators/build-board-crew";
import { CREW_PACE, crewGoalOf, signBoardOf } from "../../../lib/village/crew";
import {
  deliveryDrawables,
  deliveryFollowing,
  deliverySceneOf,
  deliveryStartingAt,
  describeDelivery,
} from "../../../lib/village/delivery";
import { createSurface } from "../../../lib/village/engine";
import { drawVillage, villageHouses, type HouseEntry } from "../../../lib/village/houses";
import { plazaLayout, plazaStateAt, type Cottage, type MainStreetPlace, type Rect } from "../../../lib/village/plaza";
import { canBeWalkedOn, msToWalk, routeBetween } from "../../../lib/village/routes";
import { projectsOf, villageStateAt, type VillageState } from "../../../lib/village/state";
import { areaOf, mailFlagOf, pagerHasNews, pagerScreenOf, placeBoardOf, placesInUse } from "../../../lib/village/street";
import { coloursIn, contains, overlap, wholeScreen } from "../houses/helpers";

// Work that isn't coding: a crew job in a project without a house sends the
// crew member to a place on Main Street. Every run, id and time is invented.

const NOW = new Date("2026-12-08T12:00:00.000Z");
const secondsAgo = (seconds: number) => Math.floor(NOW.getTime() / 1000) - seconds;
const INBOX = "an-inbox-with-no-house";

const run = (id: string, who: string, project: string) => ({ id, who, project, status: "working", started: secondsAgo(60) });

/** The crew file's runs as the village sees them. */
function villageOf(runs: object[], street: readonly HouseEntry[] = houses): VillageState {
  const file = { updated: secondsAgo(5), open: Object.fromEntries(runs.map((found, index) => [`run-${index}`, found])), agents: {} };
  return villageStateAt({ projects: projectsOf(street), lines: translateCrewFile(file).lines, now: NOW });
}

/** The street after the owner moved big-bro-pager's house out: its work goes back to the post office. */
const streetWithoutThePager = houses.filter((entry) => !("project" in entry) || entry.project !== "big-bro-pager");

const placeNamed = (name: string): MainStreetPlace => plazaLayout.mainStreet.find((place) => place.place === name)!;
const cottageOf = (name: string): Cottage => plazaLayout.cottages.find((cottage) => cottage.name === name)!;
const postOffice = placeNamed("post office");

describe("Main Street", () => {
  it("has a post office, a notice board, a library and a bank, each with its board", () => {
    expect(plazaLayout.mainStreet.map((place) => place.place)).toEqual(["post office", "notice board", "library", "bank"]);
    expect(plazaLayout.mainStreet.map((place) => place.sign)).toEqual(["Post office", "Notices", "Library", "Bank"]);
  });

  it("stands below the cottages, each place opening onto ground that can be walked on, nothing touching", () => {
    const crewLaneBottom = Math.max(...plazaLayout.cottages.map((cottage) => cottage.doorstep.y)) + plazaLayout.pathWidth - 1;
    const taken: Rect[] = plazaLayout.cottages.map((cottage) => signBoardOf(cottage));
    for (const place of plazaLayout.mainStreet) {
      expect(canBeWalkedOn(place.doorstep.x, place.doorstep.y)).toBe(true);
      for (const area of [areaOf(place), placeBoardOf(place)]) {
        expect(contains(wholeScreen, area)).toBe(true);
        expect(area.y).toBeGreaterThan(crewLaneBottom);
        for (const other of taken) expect(overlap(area, other)).toBe(false);
        taken.push(area);
      }
    }
  });

  it("hangs every board in one row, above the tallest roof", () => {
    const tops = new Set(plazaLayout.mainStreet.map((place) => placeBoardOf(place).y));
    expect(tops.size).toBe(1);
    for (const place of plazaLayout.mainStreet) {
      const board = placeBoardOf(place);
      expect(board.y + board.height).toBeLessThan(areaOf(place).y);
    }
  });

  it("is drawn in the plaza, a shade dim while nobody uses it: its boards in sand, not cream", () => {
    const surface = createSurface(wholeScreen.width, wholeScreen.height);
    drawVillage(surface, plazaStateAt(4200));
    for (const place of plazaLayout.mainStreet) {
      expect(coloursIn(surface, placeBoardOf(place)).has("sand"), place.place).toBe(true);
      expect(coloursIn(surface, placeBoardOf(place)).has("cream"), place.place).toBe(false);
    }
  });
});

describe("where life work goes", () => {
  it("sends each crew member working in a project without a house to their own place", () => {
    const village = villageOf([run("a", "big-bro", INBOX), run("b", "mars", INBOX), run("c", "maya", INBOX), run("d", "benjamin", INBOX)]);
    expect(crewGoalOf("big-bro", village)).toEqual({ kind: "life work", project: INBOX, place: "post office" });
    expect(crewGoalOf("mars", village)).toEqual({ kind: "life work", project: INBOX, place: "notice board" });
    expect(crewGoalOf("maya", village)).toEqual({ kind: "life work", project: INBOX, place: "library" });
    expect(crewGoalOf("benjamin", village)).toEqual({ kind: "life work", project: INBOX, place: "bank" });
  });

  it("sends anyone working on big-bro-pager to the post office's back room while it has no house", () => {
    expect(crewGoalOf("hexx", villageOf([run("a", "hexx", "big-bro-pager")], streetWithoutThePager))).toEqual({
      kind: "life work",
      project: "big-bro-pager",
      place: "post office",
    });
  });

  it("sends them to big-bro-pager's own house while it stands on the street", () => {
    expect(crewGoalOf("hexx", villageOf([run("a", "hexx", "big-bro-pager")]))).toEqual({ kind: "at work", project: "big-bro-pager" });
  });

  it("still sends coding work in a project with a house to that house, Maya's too", () => {
    const village = villageOf([run("a", "maya", "boxcutter"), run("b", "maya", INBOX)]);
    expect(crewGoalOf("maya", village)).toEqual({ kind: "at work", project: "boxcutter" });
  });

  it("leaves home a crew member with no place on Main Street", () => {
    expect(crewGoalOf("mello", villageOf([run("a", "mello", INBOX)]))).toEqual({ kind: "home" });
  });

  it("keeps a village with no such work as it was", () => {
    expect(villageOf([run("a", "hexx", "boxcutter")])).not.toHaveProperty("withoutHouse");
  });
});

describe("the walk to Main Street", () => {
  const firstNewsAt = 1000;
  const newsAt = 5000;
  const nobody = villageOf([]);
  const lifeWork = villageOf([run("a", "big-bro", INBOX), run("b", "mars", INBOX)]);
  const settled = deliveryFollowing(deliveryStartingAt(0), firstNewsAt, nobody);
  const toWork = deliveryFollowing(settled, newsAt, lifeWork);
  const walkMs = (name: string, place: string) =>
    msToWalk(routeBetween(cottageOf(name).doorstep, placeNamed(place).doorstep), CREW_PACE);
  const longestWalkMs = Math.max(walkMs("big-bro", "post office"), walkMs("mars", "notice board"));

  it("walks Big Bro from his cottage into the post office", () => {
    const halfway = deliveryFollowing(toWork, newsAt + walkMs("big-bro", "post office") / 2, lifeWork);
    expect(deliverySceneOf(halfway).crewOut.map((figure) => figure.name)).toContain("big-bro");
    expect(describeDelivery(halfway)).toContain("Big Bro the chief of staff is walking to the post office.");

    const arrived = deliveryFollowing(halfway, newsAt + longestWalkMs + 1, lifeWork);
    expect(deliverySceneOf(arrived).crewOut.map((figure) => figure.name)).not.toContain("big-bro");
    expect(describeDelivery(arrived)).toContain("Big Bro the chief of staff is at work in the post office.");
  });

  it("has Mars stand at the notice board, facing it, where he can be seen", () => {
    const arrived = deliveryFollowing(toWork, newsAt + longestWalkMs + 1, lifeWork);
    const mars = deliverySceneOf(arrived).crewOut.find((figure) => figure.name === "mars");
    expect(mars).toMatchObject({ at: placeNamed("notice board").doorstep, facing: "up", stride: null });
    expect(describeDelivery(arrived)).toContain("Mars the publicist is at work at the notice board.");
  });

  it("walks them home again when the work ends", () => {
    const arrived = deliveryFollowing(toWork, newsAt + longestWalkMs + 1, lifeWork);
    const goingHome = deliveryFollowing(arrived, newsAt + longestWalkMs + 2, nobody);
    expect(describeDelivery(goingHome)).toContain("Big Bro the chief of staff is walking home.");
  });
});

describe("the pager on the post office wall", () => {
  const nobody = villageOf([]);
  const found = (count: number): VillageState => ({
    ...nobody,
    withoutHouse: [
      {
        project: "big-bro-pager",
        isDark: false,
        whyDark: null,
        lastNewsAt: NOW.toISOString(),
        agents: [],
        workingCount: 0,
        waiting: [],
        ready: Array.from({ length: count }, () => ({ kind: "result" as const, line: {} as never, waitedMs: 0, isUrgent: false })),
      },
    ],
  });

  it("lights while the back room has found something, and not before", () => {
    expect(pagerHasNews(nobody)).toBe(false);
    expect(pagerHasNews(found(0))).toBe(false);
    expect(pagerHasNews(found(1))).toBe(true);
  });

  it("shows on its screen, lit even on a still frame", () => {
    const drawn = (village: VillageState) => {
      const state = deliveryFollowing(deliveryStartingAt(0), 1000, village);
      const surface = createSurface(wholeScreen.width, wholeScreen.height);
      drawVillage(surface, plazaStateAt(1000), villageHouses, undefined, deliveryDrawables(deliverySceneOf(state)));
      return coloursIn(surface, pagerScreenOf(postOffice));
    };
    expect(drawn(nobody).has("lime")).toBe(false);
    expect(drawn(found(1))).toEqual(new Set(["lime"]));
  });

  it("raises a red mail flag big enough to see from across the room, and brings the post office to full colour", () => {
    const drawn = (village: VillageState) => {
      const state = deliveryFollowing(deliveryStartingAt(0), 1000, village);
      const surface = createSurface(wholeScreen.width, wholeScreen.height);
      drawVillage(surface, plazaStateAt(1000), villageHouses, undefined, deliveryDrawables(deliverySceneOf(state)));
      return surface;
    };
    expect(coloursIn(drawn(nobody), mailFlagOf(postOffice)).has("ember")).toBe(false);
    expect(coloursIn(drawn(found(1)), mailFlagOf(postOffice)).has("ember")).toBe(true);
    expect(coloursIn(drawn(found(1)), placeBoardOf(postOffice)).has("cream")).toBe(true);
    expect(coloursIn(drawn(found(1)), placeBoardOf(placeNamed("bank"))).has("cream")).toBe(false);
  });
});

describe("which places are in use", () => {
  it("is wherever crew do life work, and the post office while its pager has news; nothing else", () => {
    expect(placesInUse([], false)).toEqual([]);
    expect(placesInUse([], true)).toEqual(["post office"]);
    expect(
      placesInUse(
        [
          { kind: "home" },
          { kind: "at work", project: "boxcutter" },
          { kind: "life work", project: INBOX, place: "library" },
          { kind: "life work", project: INBOX, place: "library" },
          { kind: "life work", project: INBOX, place: "bank" },
        ],
        false,
      ),
    ).toEqual(["library", "bank"]);
  });

  it("shows a place in full colour while its crew member works there", () => {
    const village = villageOf([run("a", "maya", INBOX)]);
    const state = deliveryFollowing(deliveryStartingAt(0), 1000, village);
    const scene = deliverySceneOf(state);
    expect(scene.placesInUse).toEqual(["library"]);
    const surface = createSurface(wholeScreen.width, wholeScreen.height);
    drawVillage(surface, plazaStateAt(1000), villageHouses, undefined, deliveryDrawables(scene));
    expect(coloursIn(surface, placeBoardOf(placeNamed("library"))).has("cream")).toBe(true);
    expect(coloursIn(surface, placeBoardOf(placeNamed("notice board"))).has("cream")).toBe(false);
  });
});
