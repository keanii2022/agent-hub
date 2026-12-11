import { describe, expect, it } from "vitest";
import { houseStateAt, villageHouses } from "../../../lib/village/houses";
import { houseStatusFrom, statusOfVillage } from "../../../lib/village/state";
import { frozenVillage, withProject } from "./frozen-village";

// The frozen village: boxcutter has builder and planner working and checker between jobs.
const teamHouse = villageHouses.find((house) => house.project === "boxcutter")!;
const houseForSale = villageHouses.find((house) => house.isForSale)!;
const TEAM = teamHouse.project as string;

describe("a house whose agent has walked out to the desk", () => {
  it("shows exactly what it always did while everyone at home is in", () => {
    for (const house of villageHouses) {
      expect(houseStatusFrom(house, frozenVillage, [])).toEqual(houseStatusFrom(house, frozenVillage));
      expect(statusOfVillage(frozenVillage, () => [])(house)).toEqual(statusOfVillage(frozenVillage)(house));
      expect(houseStatusFrom(house, frozenVillage)).not.toHaveProperty("agentsAway");
    }
  });

  it("turns off the window of each agent who is out: a bright one for a working agent, a soft one for one between jobs", () => {
    expect(houseStatusFrom(teamHouse, frozenVillage)).toMatchObject({ litWindows: 2, softWindows: 1 });
    expect(houseStatusFrom(teamHouse, frozenVillage, ["builder"])).toMatchObject({
      litWindows: 1,
      softWindows: 1,
      agentsAway: 1,
    });
    expect(houseStatusFrom(teamHouse, frozenVillage, ["checker"])).toMatchObject({
      litWindows: 2,
      softWindows: 0,
      agentsAway: 1,
    });
    expect(houseStatusFrom(teamHouse, frozenVillage, ["builder", "checker", "planner"])).toMatchObject({
      litWindows: 0,
      softWindows: 0,
      isDark: false,
      note: null,
      agentsAway: 3,
    });
  });

  it("stays a house with news while its only agent is out: sign on, tag on, no note, no window", () => {
    const builder = frozenVillage.projects.find((project) => project.project === TEAM)!.agents.filter((agent) => agent.name === "builder");
    const builderAlone = withProject(TEAM, { agents: builder, workingCount: builder.length });
    const status = houseStatusFrom(teamHouse, builderAlone, ["builder"]);
    expect(status).toEqual({ ...houseStatusFrom(teamHouse, builderAlone), litWindows: 0, softWindows: 0, agentsAway: 1, workingAway: 1 });
    expect(houseStateAt(teamHouse, 0, status).sign).not.toBeNull();
    expect(houseStateAt(teamHouse, 0, status)).toMatchObject({ isDark: false, litWindows: 0, softWindows: 0 });
  });

  it("only counts agents who live there: a name the house does not know changes nothing", () => {
    expect(houseStatusFrom(teamHouse, frozenVillage, ["nobody-by-that-name"])).toEqual(
      houseStatusFrom(teamHouse, frozenVillage),
    );
  });

  it("asks who is out house by house, by the house's own project", () => {
    const asked: string[] = [];
    const statusOf = statusOfVillage(frozenVillage, (project) => {
      asked.push(project);
      return project === TEAM ? ["planner"] : [];
    });
    expect(statusOf(teamHouse)).toMatchObject({ litWindows: 1, softWindows: 1, agentsAway: 1 });
    expect(statusOf(houseForSale)).toMatchObject({ isDark: true, litWindows: 0 });
    expect(asked).toEqual([TEAM]);
  });

  it("H9: a dark house and a village with no news show nobody away: nothing is known of who is in", () => {
    const dark = withProject(TEAM, { isDark: true, whyDark: "feed_failed", agents: [], workingCount: 0 });
    for (const news of [dark, "loading", "unreachable"] as const) {
      expect(houseStatusFrom(teamHouse, news, ["builder"])).toEqual(houseStatusFrom(teamHouse, news));
    }
  });
});
