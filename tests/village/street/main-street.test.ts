import { describe, expect, it } from "vitest";
import { houses } from "../../../config/houses";
import { TEAM_HOUSE_PROJECT } from "../../../lib/demo/scripts/team-house";
import { HOUSE_PROJECTS, translateCrewFile } from "../../../lib/feed/translators/build-board-crew";
import { CREW_PACE, crewGoalOf, signBoardOf } from "../../../lib/village/crew";
import {
  deliveryDrawables,
  deliveryFollowing,
  deliverySceneOf,
  deliveryStartingAt,
  describeDelivery,
} from "../../../lib/village/delivery";
import { createSurface } from "../../../lib/village/engine";
import { drawVillage, villageHouses } from "../../../lib/village/houses";
import { plazaLayout, plazaStateAt, type Cottage, type MainStreetPlace, type Rect } from "../../../lib/village/plaza";
import { canBeWalkedOn, msToWalk, routeBetween } from "../../../lib/village/routes";
import { projectsOf, villageStateAt, type VillageState } from "../../../lib/village/state";
import { areaOf, pagerHasNews, pagerScreenOf, placeBoardOf } from "../../../lib/village/street";
import { coloursIn, contains, overlap, wholeScreen } from "../houses/helpers";

// Work that isn't coding: a crew job in a project without a house sends the
// crew member to a place on Main Street. Every run, id and time is invented.

const NOW = new Date("2026-12-08T12:00:00.000Z");
const secondsAgo = (seconds: number) => Math.floor(NOW.getTime() / 1000) - seconds;
const INBOX = "an-inbox-with-no-house";

const run = (id: string, who: string, project: string) => ({ id, who, project, status: "working", started: secondsAgo(60) });

/** The crew file's runs as the village sees them, runs in projects without a house kept too. */
function villageOf(runs: object[]): VillageState {
  const file = { updated: secondsAgo(5), open: Object.fromEntries(runs.map((found, index) => [`run-${index}`, found])), agents: {} };
  const projects = [...new Set([...HOUSE_PROJECTS, ...runs.map((found) => (found as { project: string }).project)])];
  return villageStateAt({ projects: projectsOf(houses), lines: translateCrewFile(file, projects).lines, now: NOW });
}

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

  it("is drawn in the plaza", () => {
    const surface = createSurface(wholeScreen.width, wholeScreen.height);
    drawVillage(surface, plazaStateAt(4200));
    for (const place of plazaLayout.mainStreet) expect(coloursIn(surface, placeBoardOf(place)).has("cream")).toBe(true);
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

  it("sends anyone working on big-bro-pager to the post office's back room", () => {
    expect(crewGoalOf("hexx", villageOf([run("a", "hexx", "big-bro-pager")]))).toEqual({
      kind: "life work",
      project: "big-bro-pager",
      place: "post office",
    });
  });

  it("still sends coding work in a project with a house to that house, Maya's too", () => {
    const village = villageOf([run("a", "maya", TEAM_HOUSE_PROJECT), run("b", "maya", INBOX)]);
    expect(crewGoalOf("maya", village)).toEqual({ kind: "at work", project: TEAM_HOUSE_PROJECT });
  });

  it("leaves home a crew member with no place on Main Street", () => {
    expect(crewGoalOf("mello", villageOf([run("a", "mello", INBOX)]))).toEqual({ kind: "home" });
  });

  it("keeps a village with no such work as it was", () => {
    expect(villageOf([run("a", "hexx", TEAM_HOUSE_PROJECT)])).not.toHaveProperty("withoutHouse");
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
    expect(describeDelivery(halfway)).toContain("Big Bro is walking to the post office.");

    const arrived = deliveryFollowing(halfway, newsAt + longestWalkMs + 1, lifeWork);
    expect(deliverySceneOf(arrived).crewOut.map((figure) => figure.name)).not.toContain("big-bro");
    expect(describeDelivery(arrived)).toContain("Big Bro is at work in the post office.");
  });

  it("has Mars stand at the notice board, facing it, where he can be seen", () => {
    const arrived = deliveryFollowing(toWork, newsAt + longestWalkMs + 1, lifeWork);
    const mars = deliverySceneOf(arrived).crewOut.find((figure) => figure.name === "mars");
    expect(mars).toMatchObject({ at: placeNamed("notice board").doorstep, facing: "up", stride: null });
    expect(describeDelivery(arrived)).toContain("Mars is at work at the notice board.");
  });

  it("walks them home again when the work ends", () => {
    const arrived = deliveryFollowing(toWork, newsAt + longestWalkMs + 1, lifeWork);
    const goingHome = deliveryFollowing(arrived, newsAt + longestWalkMs + 2, nobody);
    expect(describeDelivery(goingHome)).toContain("Big Bro is walking home.");
  });
});

describe("the pager on the post office wall", () => {
  const nobody = villageOf([]);
  const found = (count: number): VillageState => ({
    ...nobody,
    withoutHouse: [
      {
        project: "big-bro-pager",
        isDemo: false,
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
});
