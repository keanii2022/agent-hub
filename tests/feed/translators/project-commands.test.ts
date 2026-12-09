import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { houses, mainStreet, type MainStreetEntry, type WakeableHouseEntry } from "../../../config/houses";
import { decideAtTheDesk, type DecisionDesk } from "../../../lib/decisions/decide";
import { deskDoors } from "../../../lib/decisions/desk-doors";
import { readDeskDecisions } from "../../../lib/decisions/read";
import {
  configuredRealFeeds,
  housesWithCommands,
  projectCommandsFeed,
  projectsWithCommands,
  readVillageOfHub,
  type RealFeedReport,
} from "../../../lib/demo/real-feeds";
import { deskItemsFrom } from "../../../lib/desk/waiting";
import { choiceNeedsNote } from "../../../lib/feed/format";
import { openRequestsFrom } from "../../../lib/feed/requests";
import type { ProjectCommandRunner } from "../../../lib/feed/translators/project-commands";
import { catchUpHub, lookAtRealFeeds } from "../../../lib/hub";
import { IN_MEMORY_DATABASE, openHubStore, type HubStore } from "../../../lib/store";
import { pagerHasNews } from "../../../lib/village/street/places";

// Step 38: a house that names its own commands brings its asks to the desk.
// The commands here are tiny stand-in scripts in tests/fixtures; no real
// project is ever run.

const FIXTURES = resolve("tests/fixtures/project-commands");
const NOW = new Date("2026-12-09T10:00:00Z");
const NO_SETTINGS = { HUB_CREW_FILE: "" };

function house(project: string, asks: string, decide = "yes"): WakeableHouseEntry {
  return {
    project,
    lot: "left of the lower street",
    build: "plaster cottage",
    sign: "pink star",
    props: [],
    data: "real",
    commands: { folder: FIXTURES, asks: `node asks.mjs ${asks}`, decide: `node decide.mjs ${decide} --` },
  };
}

const stores: HubStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
});

function emptyStore(): HubStore {
  const store = openHubStore(IN_MEMORY_DATABASE);
  stores.push(store);
  return store;
}

function catchUp(store: HubStore, list: readonly WakeableHouseEntry[], at: Date = NOW): RealFeedReport[] {
  const feeds = configuredRealFeeds(NO_SETTINGS, { houses: list, now: () => at });
  return catchUpHub({ store, now: () => at, scripts: [], realFeeds: feeds }).realFeeds;
}

const linesOf = (store: HubStore, project: string) => store.readLines({ project }).map((stored) => stored.line);
const openOf = (store: HubStore, project: string) => openRequestsFrom(linesOf(store, project));

function deskOf(store: HubStore, list: readonly WakeableHouseEntry[]): DecisionDesk {
  return { store, doors: deskDoors({}, list), realProjects: list.map((entry) => ("project" in entry ? entry.project : "")), now: NOW };
}

function pick(store: HubStore, list: readonly WakeableHouseEntry[], request: string, choice: string, note?: string) {
  const [ask] = openOf(store, "pager").filter((open) => open.request === request);
  return decideAtTheDesk(deskOf(store, list), {
    project: "pager",
    lineId: ask.id,
    choice,
    ...(note !== undefined && { note }),
  });
}

describe("a project's asks command", () => {
  it("brings each ask in as a real waiting line with the project's own choices", () => {
    const store = emptyStore();
    const [report] = catchUp(store, [house("pager", "two")]);

    expect(report).toMatchObject({ project: "pager", added: 2, refused: [], problem: null });
    const [first, second] = openOf(store, "pager");
    expect(first).toMatchObject({
      request: "lead-1",
      what: "Cover letter for a bakery job: The draft is ready for your eyes",
      status: "needs_human",
      when: "2026-12-09T10:00:00Z",
      demo: false,
      choices: [
        { id: "approve", label: "Approve" },
        { id: "changes", label: "Make changes" },
        { id: "reject", label: "Reject" },
      ],
      details: { link: "https://example.com/drafts/lead-1", notesNeededFor: ["changes"] },
    });
    expect(second.request).toBe("lead-2");
  });

  it("adds nothing twice, and the ask keeps the time it was first seen", () => {
    const store = emptyStore();
    catchUp(store, [house("pager", "two")]);
    const [again] = catchUp(store, [house("pager", "two")], new Date("2026-12-09T10:05:00Z"));

    expect(again).toMatchObject({ added: 0, refused: [] });
    expect(openOf(store, "pager").map((open) => open.when)).toEqual(["2026-12-09T10:00:00Z", "2026-12-09T10:00:00Z"]);
  });

  it("closes an ask the project no longer prints, and asks again when the project changes it", () => {
    const store = emptyStore();
    catchUp(store, [house("pager", "two")]);
    catchUp(store, [house("pager", "redrafted")], new Date("2026-12-09T10:01:00Z"));
    expect(openOf(store, "pager").find((open) => open.request === "lead-1")?.what).toContain("rewritten");

    catchUp(store, [house("pager", "one")], new Date("2026-12-09T10:02:00Z"));
    expect(openOf(store, "pager").map((open) => open.request)).toEqual(["lead-2"]);
    expect(linesOf(store, "pager").at(-1)).toMatchObject({ what: "No longer waiting in pager", status: "done" });
  });

  it("H8: refuses junk lines with a reason, keeps the good ones, and closes nothing that round", () => {
    const store = emptyStore();
    catchUp(store, [house("pager", "two")]);
    const [report] = catchUp(store, [house("pager", "some-junk")]);

    expect(report.problem).toBeNull();
    expect(report.refused.flat().map((problem) => problem.reason)).toEqual([
      "This line isn't written as an ask.",
      "This ask has a part the hub doesn't know: colour.",
    ]);
    expect(openOf(store, "pager").map((open) => open.request)).toEqual(["lead-1", "lead-2"]);
  });

  it.each([
    ["fails", "fail"],
    ["prints only junk", "only-junk"],
  ])("H9: a command that %s is that house's problem only", (_, asks) => {
    const store = emptyStore();
    const list = [house("pager", asks), house("post", "two")];
    const reports = catchUp(store, list);

    expect(reports.map((report) => [report.project, report.problem === null])).toEqual([
      ["pager", false],
      ["post", true],
    ]);
    const village = readVillageOfHub({
      store,
      projects: [
        { project: "pager", data: "real" },
        { project: "post", data: "real" },
      ],
      now: NOW,
      realFeeds: lookAtRealFeeds(configuredRealFeeds(NO_SETTINGS, { houses: list })),
    });
    expect(village.projects.map((state) => [state.project, state.whyDark])).toEqual([
      ["pager", "feed_failed"],
      ["post", null],
    ]);
  });

  it("H9: a command that runs too long is stopped and counts as down", () => {
    const feed = projectCommandsFeed({
      project: "pager",
      commands: house("pager", "sleep").commands!,
      now: () => NOW,
      timeoutMs: 300,
    });
    expect(() => feed.read(null)).toThrow("pager's asks command didn't finish.");
  });

  it("H10: a house with commands is real, with its asks waiting in its room and on the desk", () => {
    const store = emptyStore();
    const list = [house("pager", "two")];
    catchUp(store, list);
    const village = readVillageOfHub({
      store,
      // Listed demo on purpose: having its own commands is what makes it real.
      projects: [{ project: "pager", data: "demo" }],
      now: NOW,
      realFeeds: lookAtRealFeeds(configuredRealFeeds(NO_SETTINGS, { houses: list })),
    });

    expect(village.projects[0]).toMatchObject({ isDemo: false, isDark: false });
    expect(village.projects[0].waiting.map((item) => item.line.request)).toEqual(["lead-1", "lead-2"]);
    expect(readDeskDecisions({ ...deskOf(store, list), store }).canAnswerReal).toEqual(["pager"]);
  });

  it("runs the command at most every so often, and reads its last answer in between", () => {
    let runs = 0;
    let clock = 0;
    const run: ProjectCommandRunner = () => {
      runs += 1;
      return { stdout: "" };
    };
    const feed = projectCommandsFeed({
      project: "pager",
      commands: house("pager", "none").commands!,
      now: () => NOW,
      run,
      runEveryMs: 1000,
      clockMs: () => clock,
    });
    feed.read(null);
    clock = 999;
    feed.read(null);
    expect(runs).toBe(1);
    clock = 1000;
    feed.read(null);
    expect(runs).toBe(2);
  });
});

describe("a project's decide command", () => {
  it("H2: carries the pick, and the project's yes closes the ask", () => {
    const store = emptyStore();
    const list = [house("pager", "two", "yes")];
    catchUp(store, list);

    const outcome = pick(store, list, "lead-1", "approve");

    expect(outcome).toMatchObject({ outcome: "accepted", words: "pager took your answer: Approve." });
    expect(openOf(store, "pager").map((open) => open.request)).toEqual(["lead-2"]);
  });

  it("H6: an ask the hub answered stays answered even while the project still prints it", () => {
    const store = emptyStore();
    const list = [house("pager", "two", "yes")];
    catchUp(store, list);
    pick(store, list, "lead-1", "approve");

    catchUp(store, list, new Date("2026-12-09T10:03:00Z"));
    expect(openOf(store, "pager").map((open) => open.request)).toEqual(["lead-2"]);
  });

  it("H2: shows the project's no in its own words, with the pick handed over as one JSON argument and no shell", () => {
    const store = emptyStore();
    const list = [house("pager", "two", "no")];
    catchUp(store, list);
    const note = `Too "late" $(touch nope) \`ls\``;

    const outcome = pick(store, list, "lead-1", "reject", note);

    expect(outcome.outcome).toBe("refused_by_project");
    expect(outcome.words).toContain(`Can't take reject on lead-1 with note ${JSON.stringify(note)}`);
    expect(openOf(store, "pager").map((open) => open.request)).toEqual(["lead-1", "lead-2"]);
  });

  it.each(["fail", "junk"])("H6: a decide command that answers %s leaves the door down, and the pick is not sent again", (decide) => {
    const store = emptyStore();
    const list = [house("pager", "two", decide)];
    catchUp(store, list);

    expect(pick(store, list, "lead-1", "approve").outcome).toBe("door_down");
    expect(pick(store, list, "lead-1", "approve").outcome).toBe("already_decided");
  });
});

describe("a choice that needs a note (step 39)", () => {
  it("H7: is refused without one, like a reject", () => {
    const store = emptyStore();
    const list = [house("pager", "two", "no")];
    catchUp(store, list);

    expect(pick(store, list, "lead-1", "changes")).toMatchObject({ outcome: "note_needed" });
    expect(pick(store, list, "lead-1", "changes", "   ")).toMatchObject({ outcome: "note_needed" });
    expect(openOf(store, "pager").map((open) => open.request)).toEqual(["lead-1", "lead-2"]);
  });

  it("H2: carries the owner's note to the door", () => {
    const store = emptyStore();
    const list = [house("pager", "two", "no")];
    catchUp(store, list);

    const outcome = pick(store, list, "lead-1", "changes", "  Shorter, please.  ");

    expect(outcome.words).toContain(`Can't take changes on lead-1 with note "Shorter, please."`);
  });

  it("refuses a note on a choice that doesn't take one, since no button sends it", () => {
    const store = emptyStore();
    const list = [house("pager", "two", "yes")];
    catchUp(store, list);

    expect(pick(store, list, "lead-1", "approve", "Nice.")).toMatchObject({ outcome: "not_understood" });
  });

  it("is told from the line's own details, and a reject always needs one", () => {
    const line = { details: { notesNeededFor: ["changes"] } };
    expect(choiceNeedsNote(line, "changes")).toBe(true);
    expect(choiceNeedsNote(line, "approve")).toBe(false);
    expect(choiceNeedsNote({}, "reject")).toBe(true);
    expect(choiceNeedsNote({ details: { notesNeededFor: "changes" } }, "changes")).toBe(false);
    expect(choiceNeedsNote({ details: ["changes"] }, "changes")).toBe(false);
  });
});

describe("a Main Street place that names commands (step 39)", () => {
  const BACK_ROOM = "big-bro-pager";

  function postOffice(asks: string, decide = "yes"): MainStreetEntry {
    return {
      place: "post office",
      sign: "Post office",
      crew: ["big-bro"],
      // The post office of the real layout, so its pager is the one that lights.
      backRoom: BACK_ROOM,
      commands: { folder: FIXTURES, asks: `node asks.mjs ${asks}`, decide: `node decide.mjs ${decide} --` },
    };
  }

  function catchUpPlaces(store: HubStore, places: readonly MainStreetEntry[]) {
    const feeds = configuredRealFeeds(NO_SETTINGS, { houses: [], places, now: () => NOW });
    catchUpHub({ store, now: () => NOW, scripts: [], realFeeds: feeds });
    return feeds;
  }

  it("H10: brings its back room's asks to the desk and lights the pager, real, with no house", () => {
    const store = emptyStore();
    const places = [postOffice("two")];
    const feeds = catchUpPlaces(store, places);
    const village = readVillageOfHub({ store, projects: [], now: NOW, realFeeds: lookAtRealFeeds(feeds) });

    expect(village.projects).toEqual([]);
    expect(village.withoutHouse?.map((state) => [state.project, state.waiting.length])).toEqual([[BACK_ROOM, 2]]);
    expect(pagerHasNews(village)).toBe(true);
    const items = deskItemsFrom(village);
    expect(items.map((item) => [item.line.request, item.isDemo])).toEqual([
      ["lead-1", false],
      ["lead-2", false],
    ]);
  });

  it("H2: carries a pick, with its note, through the place's own door", () => {
    const store = emptyStore();
    const places = [postOffice("two", "yes")];
    catchUpPlaces(store, places);
    const [ask] = openOf(store, BACK_ROOM);
    const desk: DecisionDesk = { store, doors: deskDoors({}, [], places), realProjects: [BACK_ROOM], now: NOW };

    expect(readDeskDecisions({ ...desk, store }).canAnswerReal).toEqual([BACK_ROOM]);
    const outcome = decideAtTheDesk(desk, { project: BACK_ROOM, lineId: ask.id, choice: "changes", note: "Shorter." });
    expect(outcome).toMatchObject({ outcome: "accepted", answer: { choice: "changes", note: "Shorter." } });
    expect(openOf(store, BACK_ROOM).map((open) => open.request)).toEqual(["lead-2"]);
  });

  it("H9: a place whose command fails shows nothing of it, and the rest stays", () => {
    const store = emptyStore();
    const places = [postOffice("only-junk")];
    const feeds = catchUpPlaces(store, places);
    const village = readVillageOfHub({ store, projects: [], now: NOW, realFeeds: lookAtRealFeeds(feeds) });

    expect(deskItemsFrom(village)).toEqual([]);
    expect(pagerHasNews(village)).toBe(false);
  });

  it("a place without a back room never names commands", () => {
    // @ts-expect-error commands belong to a back room's project
    const noBackRoom: MainStreetEntry = { place: "bank", sign: "Bank", crew: [], commands: postOffice("two").commands };
    expect(projectsWithCommands([], [noBackRoom])).toEqual([]);
  });
});

describe("the house list", () => {
  it("H10: every house that names its own commands says it is real", () => {
    for (const entry of housesWithCommands(houses)) expect(entry, entry.project).toMatchObject({ data: "real" });
  });

  it("no Main Street place names commands of its own yet", () => {
    expect(projectsWithCommands([], mainStreet)).toEqual([]);
  });
});
