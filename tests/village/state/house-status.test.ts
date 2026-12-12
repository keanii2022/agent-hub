import { describe, expect, it } from "vitest";
import type { ColourName, Surface } from "../../../lib/village/engine";
import {
  glassOfWindow,
  houseStateAt,
  signStyles,
  villageHouses,
  type PlacedHouse,
} from "../../../lib/village/houses";
import type { Rect } from "../../../lib/village/plaza";
import {
  NO_NEWS_NOTE,
  describeVillageNews,
  houseStatusFrom,
  statusOfVillage,
  villageStateAt,
  type ProjectState,
  type VillageNews,
  type VillageState,
} from "../../../lib/village/state";
import { feedLine, momentAt } from "../../feed/lines";
import { SCREENSHOT_MS, coloursIn, findWords, villageAt } from "../houses/helpers";

const boxcutterHouse = villageHouses.find((house) => house.project === "boxcutter")!;
const forSale = villageHouses.filter((house) => house.isForSale);
const projectHouses = [boxcutterHouse];

const BRIGHT: ColourName = "lamp";
const SOFT: ColourName = "sunset";
const NEON: ColourName[] = ["lime", "cyan", "pink", "violet"];

// Invented lines: three agents home in boxcutter, two working and one asking.
const inBoxcutter = (line: Parameters<typeof feedLine>[0]) => feedLine({ project: "boxcutter", ...line });
const village: VillageState = villageStateAt({
  projects: [{ project: "boxcutter" }],
  lines: [
    inBoxcutter({ at: "01:00", agent: "builder", what: "Fixing the date" }),
    inBoxcutter({ at: "02:00", agent: "checker", step: "ask", what: "OK to send it?", status: "needs_human" }),
    inBoxcutter({ at: "03:00", agent: "planner", what: "Writing a to-do list", request: "TASK-2" }),
  ],
  now: momentAt("04:00"),
});

function withProject(project: string, change: Partial<ProjectState>): VillageState {
  return {
    ...village,
    projects: village.projects.map((state) => (state.project === project ? { ...state, ...change } : state)),
  };
}

function pictureOf(news: VillageNews, placed: readonly PlacedHouse[] = villageHouses): Surface {
  return villageAt(SCREENSHOT_MS, placed, statusOfVillage(news));
}

type WindowLight = "bright" | "soft" | "off";

function windowLights(picture: Surface, house: PlacedHouse): WindowLight[] {
  return house.windows.map((window) => {
    const colours = coloursIn(picture, glassOfWindow(house.build, window));
    return colours.has(BRIGHT) ? "bright" : colours.has(SOFT) ? "soft" : "off";
  });
}

function underTheSign(house: PlacedHouse): Rect {
  return { ...house.body, height: house.door.y - house.body.y };
}

describe("what each house shows for the village's state", () => {
  it("lights one window per agent at home: bright for each one working, soft for each one between jobs", () => {
    expect(village.projects.map((project) => [project.agents.length, project.workingCount])).toEqual([[3, 2]]);
    // The checker's question waits on the owner too.
    expect(houseStatusFrom(boxcutterHouse, village)).toEqual({ litWindows: 2, softWindows: 1, isDark: false, note: null, needsYou: true });
  });

  it("paints those windows in the picture: the state decides which glow, and how", () => {
    expect(windowLights(pictureOf(village), boxcutterHouse)).toEqual(["bright", "bright", "soft"]);
  });

  it("a soft window has no bright light in it, so it is never taken for someone working", () => {
    const everyoneBetweenJobs = withProject("boxcutter", {
      agents: village.projects[0].agents.map((agent) => ({ ...agent, isWorking: false })),
      workingCount: 0,
    });
    const picture = pictureOf(everyoneBetweenJobs);
    expect(windowLights(picture, boxcutterHouse)).toEqual(["soft", "soft", "soft"]);
    for (const window of boxcutterHouse.windows) {
      expect(coloursIn(picture, glassOfWindow(boxcutterHouse.build, window))).not.toContain(BRIGHT);
    }
  });

  it("with everyone gone home the windows are off, but the house is not dark: its sign stays on", () => {
    const nobodyHome = withProject("boxcutter", { agents: [], workingCount: 0 });
    expect(houseStatusFrom(boxcutterHouse, nobodyHome)).toMatchObject({ litWindows: 0, softWindows: 0, isDark: false, note: null });

    const picture = pictureOf(nobodyHome);
    expect(windowLights(picture, boxcutterHouse)).toEqual(["off", "off", "off"]);
    const sign = boxcutterHouse.sign!;
    expect(coloursIn(picture, sign.board)).toContain(signStyles[sign.style].letters);
    expect(findWords(picture, NO_NEWS_NOTE, "slate", underTheSign(boxcutterHouse))).toBeNull();
  });

  it("never shows more windows than the house has, bright ones first", () => {
    const crowded = withProject("boxcutter", {
      agents: Array.from({ length: 5 }, (_, index) => ({ ...village.projects[0].agents[0], name: `agent-${index}`, isWorking: index === 0 })),
      workingCount: 1,
    });
    expect(houseStatusFrom(boxcutterHouse, crowded)).toMatchObject({ litWindows: 1, softWindows: 4 });
    expect(houseStateAt(boxcutterHouse, 0, houseStatusFrom(boxcutterHouse, crowded))).toMatchObject({ litWindows: 1, softWindows: 2 });
    expect(windowLights(pictureOf(crowded), boxcutterHouse)).toEqual(["bright", "soft", "soft"]);
  });

  it("H9: a house whose feed failed is dark with a plain note", () => {
    const dark = withProject("boxcutter", { isDark: true, whyDark: "feed_failed", agents: [], workingCount: 0 });
    // A dark house's question stays open, so its "!" stays up.
    expect(houseStatusFrom(boxcutterHouse, dark)).toEqual({ litWindows: 0, softWindows: 0, isDark: true, note: "no news", needsYou: true });

    const picture = pictureOf(dark);
    expect(windowLights(picture, boxcutterHouse)).toEqual(["off", "off", "off"]);
    const signColours = coloursIn(picture, boxcutterHouse.sign!.bounds);
    for (const neon of NEON) expect(signColours, neon).not.toContain(neon);
    expect(findWords(picture, "no news", "slate", underTheSign(boxcutterHouse))).not.toBeNull();
  });

  it("H9: a house the state says nothing about is dark with the note", () => {
    expect(houseStatusFrom(boxcutterHouse, { ...village, projects: [] })).toMatchObject({ isDark: true, note: "no news" });
  });

  it("H9: when the hub cannot be reached, every house with a project is dark with the note", () => {
    const picture = pictureOf("unreachable");
    for (const house of projectHouses) {
      expect(houseStatusFrom(house, "unreachable")).toMatchObject({ isDark: true, note: "no news" });
      expect(windowLights(picture, house).every((light) => light === "off"), house.name).toBe(true);
      expect(findWords(picture, "no news", "slate", underTheSign(house)), house.name).not.toBeNull();
    }
  });

  it("before the hub's first answer nothing is claimed: no light, and no note either", () => {
    const picture = pictureOf("loading");
    for (const house of projectHouses) {
      expect(houseStatusFrom(house, "loading")).toEqual({
        litWindows: 0,
        softWindows: 0,
        isDark: true,
        note: null,
      });
      expect(findWords(picture, "no news", "slate", underTheSign(house)), house.name).toBeNull();
    }
  });

  it("a house for sale stays dark and bare whatever the news", () => {
    for (const news of [village, "loading", "unreachable"] as const) {
      for (const house of forSale) {
        expect(houseStatusFrom(house, news)).toEqual({
          litWindows: 0,
          softWindows: 0,
          isDark: true,
          note: null,
        });
      }
    }
  });
});

describe("the village's news in words", () => {
  it("says who is home and working in each house, and what waits for an answer", () => {
    expect(describeVillageNews(village)).toBe("boxcutter: 3 agents home, 2 working, 1 waiting for your answer.");
  });

  it("H9: says no news for a dark house, in the same words as its note", () => {
    const dark = withProject("boxcutter", { isDark: true, whyDark: "feed_failed", agents: [], workingCount: 0 });
    expect(describeVillageNews(dark)).toContain("boxcutter: no news.");
    expect(describeVillageNews("unreachable")).toBe("There is no news from any house.");
  });

  it("says nobody is home when everyone has left, and nothing before the first answer", () => {
    const empty = withProject("boxcutter", { agents: [], workingCount: 0, waiting: [] });
    expect(describeVillageNews(empty)).toContain("boxcutter: nobody home.");
    expect(describeVillageNews("loading")).toBe("");
  });

  it("H12: uses plain words, with no rule codes", () => {
    const dark = withProject("boxcutter", { isDark: true, whyDark: "feed_failed", agents: [], workingCount: 0 });
    for (const words of [NO_NEWS_NOTE, describeVillageNews(village), describeVillageNews(dark), describeVillageNews("unreachable")]) {
      expect(words).not.toMatch(/\b[HQ]\d{1,2}\b/);
      expect(words).not.toMatch(/no_news|feed_failed|needs_human/);
    }
  });
});
