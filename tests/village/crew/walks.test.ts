import { describe, expect, it } from "vitest";
import { houses } from "../../../config/houses";
import { translateCrewFile } from "../../../lib/feed/translators/build-board-crew";
import { CREW_PACE, crewPlaceAt, signBoardOf, type CrewMember } from "../../../lib/village/crew";
import {
  agentsAwayFrom,
  deliveryFollowing,
  deliveryMarksOf,
  deliverySceneOf,
  deliveryStartingAt,
  describeDelivery,
  type DeliveryState,
} from "../../../lib/village/delivery";
import { villageHouses } from "../../../lib/village/houses";
import { plazaLayout, type Cottage, type Rect } from "../../../lib/village/plaza";
import { canBeWalkedOn, msToWalk, routeBetween } from "../../../lib/village/routes";
import { projectsOf, villageStateAt, type VillageState } from "../../../lib/village/state";

// A crew file shaped like the one build-board writes. Every run, id and time
// in it is invented; crew names and project names are the only real words.

const NOW = new Date("2026-12-08T12:00:00.000Z");
const secondsAgo = (seconds: number) => Math.floor(NOW.getTime() / 1000) - seconds;
const JIGS_HOUSE = "boxcutter";

const hexxAtWork = { id: "run-1", who: "hexx", project: "boxcutter", status: "working", started: secondsAgo(60) };
const hexxDone = { ...hexxAtWork, status: "done", ended: secondsAgo(10) };
const jigStuck = { id: "run-2", who: "jig", project: JIGS_HOUSE, status: "stuck", started: secondsAgo(90) };
const melloElsewhere = { id: "run-3", who: "mello", project: "a-project-with-no-house", status: "working", started: secondsAgo(30) };

function crewFile(open: object[], history: Record<string, object[]> = {}) {
  return {
    updated: secondsAgo(5),
    open: Object.fromEntries(open.map((run) => [(run as { id: string }).id, run])),
    agents: Object.fromEntries(Object.entries(history).map(([who, runs]) => [who, { history: runs }])),
  };
}

function villageFrom(file: object): VillageState {
  return villageStateAt({ projects: projectsOf(houses), lines: translateCrewFile(file).lines, now: NOW });
}

const nobodyAtWork = villageFrom(crewFile([]));
const hexxGoesToWork = villageFrom(crewFile([hexxAtWork, jigStuck, melloElsewhere]));
const hexxFinishes = villageFrom(crewFile([jigStuck, melloElsewhere], { hexx: [hexxDone] }));

const cottageOf = (name: string): Cottage => plazaLayout.cottages.find((cottage) => cottage.name === name)!;
const memberOf = (state: DeliveryState, name: string): CrewMember => state.crew.find((member) => member.name === name)!;
const houseOf = (project: string) => villageHouses.find((house) => house.project === project)!;
const placeOf = (state: DeliveryState, name: string) => crewPlaceAt(memberOf(state, name), state.atMs, cottageOf(name), villageHouses);

describe("the crew's cottages", () => {
  it("stand ten in a row, in the crew list's order, each with its name on a sign", () => {
    expect(plazaLayout.cottages.map((cottage) => cottage.sign)).toEqual([
      "Hexx",
      "C",
      "Mello",
      "Jig",
      "Maya",
      "Sora",
      "Mars",
      "Neo",
      "Big Bro",
      "Benjamin",
    ]);
    const rowY = plazaLayout.cottages[0].foot.y;
    for (const cottage of plazaLayout.cottages) expect(cottage.foot.y).toBe(rowY);
  });

  it("open onto ground that can be walked on, and their signs fit the plaza without touching", () => {
    const boards = plazaLayout.cottages.map(signBoardOf);
    for (const cottage of plazaLayout.cottages) expect(canBeWalkedOn(cottage.doorstep.x, cottage.doorstep.y)).toBe(true);
    for (const board of boards) {
      expect(board.x).toBeGreaterThanOrEqual(0);
      expect(board.x + board.width).toBeLessThanOrEqual(plazaLayout.width);
    }
    const apart = (a: Rect, b: Rect) => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
    boards.forEach((board, index) => boards.slice(index + 1).forEach((other) => expect(apart(board, other)).toBe(true)));
  });

  it("show each crew member's role under their name", () => {
    expect(plazaLayout.cottages.map((cottage) => `${cottage.sign} ${cottage.role}`)).toEqual([
      "Hexx Builder", "C Tester", "Mello Reviewer", "Jig Skeptic", "Maya Researcher",
      "Sora Designer", "Mars Publicist", "Neo Sensei", "Big Bro Chief of Staff", "Benjamin Accountant",
    ]);
  });
});

describe("the walk to work", () => {
  const firstNewsAt = 1000;
  const crewNewsAt = 5000;
  const settled = deliveryFollowing(deliveryStartingAt(0), firstNewsAt, nobodyAtWork);
  const toWork = deliveryFollowing(settled, crewNewsAt, hexxGoesToWork);
  const walkToWorkMs = msToWalk(routeBetween(cottageOf("hexx").doorstep, houseOf("boxcutter").doorstep), CREW_PACE);

  it("leaves everyone home, lamps on, while nobody on the crew is working", () => {
    expect(deliverySceneOf(settled).crewAtHome).toEqual(plazaLayout.cottages.map((cottage) => cottage.name));
    expect(deliverySceneOf(settled).crewOut).toEqual([]);
    expect(deliveryMarksOf(settled).crewOut).toBe("");
  });

  it("sends a crew member working in a project from their cottage door to that project's house", () => {
    expect(placeOf(toWork, "hexx").at).toEqual(cottageOf("hexx").doorstep);
    expect(memberOf(toWork, "hexx").goal).toEqual({ kind: "at work", project: "boxcutter" });
    expect(deliverySceneOf(toWork).crewAtHome).not.toContain("hexx");

    const halfway = deliveryFollowing(toWork, crewNewsAt + walkToWorkMs / 2, hexxGoesToWork);
    expect(deliverySceneOf(halfway).crewOut.map((figure) => figure.name)).toContain("hexx");
    expect(agentsAwayFrom(halfway, "boxcutter")).toContain("hexx");
    expect(describeDelivery(halfway)).toContain(`Hexx the builder is walking to ${houseOf("boxcutter").name}.`);

    const arrived = deliveryFollowing(halfway, crewNewsAt + walkToWorkMs + 1, hexxGoesToWork);
    expect(placeOf(arrived, "hexx").at).toEqual(houseOf("boxcutter").doorstep);
    // At the house they stay out in the open, working on it, and nobody sits at a station inside.
    expect(deliverySceneOf(arrived).crewOut.map((figure) => figure.name)).toContain("hexx");
    expect(agentsAwayFrom(arrived, "boxcutter")).toContain("hexx");
    expect(describeDelivery(arrived)).toContain(`Hexx the builder is at work in ${houseOf("boxcutter").name}.`);
  });

  it("walks them home from the house when the job ends, and puts their lamps back on", () => {
    const atWork = deliveryFollowing(toWork, crewNewsAt + walkToWorkMs + 1, hexxGoesToWork);
    const doneAt = atWork.atMs + 2000;
    const workingAt = deliverySceneOf(deliveryFollowing(atWork, doneAt, hexxGoesToWork)).crewOut.find((figure) => figure.name === "hexx")!.at;
    const goingHome = deliveryFollowing(atWork, doneAt, hexxFinishes);
    expect(memberOf(goingHome, "hexx").goal).toEqual({ kind: "home" });
    // From wherever the job had them, not from inside.
    expect(placeOf(goingHome, "hexx").at).toEqual({ x: Math.round(workingAt.x), y: Math.round(workingAt.y) });
    expect(describeDelivery(goingHome)).toContain("Hexx the builder is walking home.");

    const walkHomeMs = msToWalk(memberOf(goingHome, "hexx").walk!.route, CREW_PACE);
    const home = deliveryFollowing(goingHome, doneAt + walkHomeMs + 1, hexxFinishes);
    expect(placeOf(home, "hexx").at).toEqual(cottageOf("hexx").doorstep);
    expect(deliverySceneOf(home).crewAtHome).toContain("hexx");
    expect(describeDelivery(home)).not.toContain("Hexx");
  });

  it("has a stuck one wait outside the house, worn out, and away from its station", () => {
    const outside = deliveryFollowing(toWork, crewNewsAt + 60_000, hexxGoesToWork);
    const jig = deliverySceneOf(outside).crewOut.find((figure) => figure.name === "jig");
    const door = houseOf(JIGS_HOUSE).doorstep;
    expect(jig?.at).toEqual({ x: door.x - 24, y: door.y + 5 });
    expect(jig?.stride).toBeNull();
    expect(jig?.look.isWornOut).toBe(true);
    expect(agentsAwayFrom(outside, JIGS_HOUSE)).toContain("jig");
    expect(describeDelivery(outside)).toContain(`Jig the skeptic is waiting outside ${houseOf(JIGS_HOUSE).name}.`);
  });

  it("leaves a crew member home when their job is in a project with no house", () => {
    for (const atMs of [crewNewsAt, crewNewsAt + 5000, crewNewsAt + 60_000]) {
      const state = deliveryFollowing(toWork, atMs, hexxGoesToWork);
      expect(memberOf(state, "mello").goal).toEqual({ kind: "home" });
      expect(deliverySceneOf(state).crewAtHome).toContain("mello");
      expect(deliverySceneOf(state).crewOut.map((figure) => figure.name)).not.toContain("mello");
    }
  });

  it("puts whoever is already at work when the page opens straight at the house: nobody saw them walk", () => {
    const opened = deliveryFollowing(deliveryStartingAt(0), firstNewsAt, hexxGoesToWork);
    expect(memberOf(opened, "hexx").walk).toBeNull();
    expect(placeOf(opened, "hexx").at).toEqual(houseOf("boxcutter").doorstep);
    expect(deliverySceneOf(opened).crewOut.map((figure) => figure.name)).toEqual(["hexx", "jig"]);
  });
});
