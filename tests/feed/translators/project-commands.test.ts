import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { houses, mainStreet, type MainStreetEntry, type WakeableHouseEntry } from "../../../config/houses";
import { decideAtTheDesk, type DecisionDesk } from "../../../lib/decisions/decide";
import { deskDoors } from "../../../lib/decisions/desk-doors";
import { answerableProjects } from "../../../lib/decisions/read";
import {
  HUB_PROJECT_COMMANDS_VARIABLE,
  configuredRealFeeds,
  housesWithCommands,
  projectCommandsFeed,
  projectsWithCommands,
  readVillageOfHub,
  refreshRealFeeds,
  type RealFeed,
  type RealFeedReport,
} from "../../../lib/hub/real-feeds";
import { deskItemsFrom } from "../../../lib/desk/waiting";
import { choiceNeedsNote } from "../../../lib/feed/format";
import { openRequestsFrom } from "../../../lib/feed/requests";
import { runProjectCommand, type ProjectCommandRunner } from "../../../lib/feed/translators/project-commands";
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
    commands: { folder: FIXTURES, asks: ["node", "asks.mjs", asks], decide: ["node", "decide.mjs", decide] },
  };
}

const DRAFT = {
  id: "lead-1",
  title: "Cover letter for a bakery job",
  what: "The draft is ready for your eyes",
  choices: [{ id: "approve", label: "Approve" }],
};
const REDRAFTED = { ...DRAFT, what: "The draft was rewritten" };
const SECOND = { id: "lead-2", title: "Thank-you note", what: "Ready to send", choices: [{ id: "approve", label: "Approve" }] };

/** One feed that lives across catch-ups, like the running hub's, with a stand-in command whose answer the test sets. */
function projectPrinting(...asks: object[]) {
  let answer: { stdout: string } | "failed" = { stdout: "" };
  const project: { clock: Date; prints(...printed: object[]): void; fails(): void; feed: RealFeed } = {
    clock: NOW,
    prints(...printed: object[]) {
      answer = { stdout: printed.map((ask) => `${JSON.stringify(ask)}\n`).join("") };
    },
    fails() {
      answer = "failed";
    },
    feed: projectCommandsFeed({
      project: "pager",
      commands: { folder: FIXTURES, asks: ["stand-in"], decide: ["stand-in"] },
      now: () => project.clock,
      run: async () => answer,
    }),
  };
  project.prints(...asks);
  return project;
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

/** One catch-up with fresh feeds, as the widget's refresh does it: every asks command is run to the end first. */
async function catchUp(store: HubStore, list: readonly WakeableHouseEntry[], at: Date = NOW): Promise<RealFeedReport[]> {
  return catchUpWith(store, configuredRealFeeds(NO_SETTINGS, { houses: list, places: [], now: () => at }), at);
}

async function catchUpWith(store: HubStore, feeds: readonly RealFeed[], at: Date = NOW): Promise<RealFeedReport[]> {
  await refreshRealFeeds(feeds);
  return catchUpHub({ store, realFeeds: feeds }).realFeeds;
}

async function freshLook(feeds: readonly RealFeed[]) {
  await refreshRealFeeds(feeds);
  return lookAtRealFeeds(feeds);
}

const linesOf = (store: HubStore, project: string) => store.readLines({ project }).map((stored) => stored.line);
const openOf = (store: HubStore, project: string) => openRequestsFrom(linesOf(store, project));

function deskOf(store: HubStore, list: readonly WakeableHouseEntry[]): DecisionDesk {
  return { store, doors: deskDoors(list, []), now: NOW };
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
  it("brings each ask in as a real waiting line with the project's own choices", async () => {
    const store = emptyStore();
    const [report] = await catchUp(store, [house("pager", "two")]);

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

  it("adds nothing twice, and the ask keeps the time it was first seen", async () => {
    const store = emptyStore();
    await catchUp(store, [house("pager", "two")]);
    const [again] = await catchUp(store, [house("pager", "two")], new Date("2026-12-09T10:05:00Z"));

    expect(again).toMatchObject({ added: 0, refused: [] });
    expect(openOf(store, "pager").map((open) => open.when)).toEqual(["2026-12-09T10:00:00Z", "2026-12-09T10:00:00Z"]);
  });

  it("closes an ask only once two answers in a row leave it out, and asks again when the project changes it", async () => {
    const store = emptyStore();
    const project = projectPrinting(DRAFT, SECOND);
    await catchUpWith(store, [project.feed]);
    project.prints(REDRAFTED, SECOND);
    await catchUpWith(store, [project.feed]);
    expect(openOf(store, "pager").find((open) => open.request === "lead-1")?.what).toContain("rewritten");

    project.prints(SECOND);
    await catchUpWith(store, [project.feed]);
    expect(openOf(store, "pager").map((open) => open.request)).toEqual(["lead-2", "lead-1"]);
    await catchUpWith(store, [project.feed]);
    expect(openOf(store, "pager").map((open) => open.request)).toEqual(["lead-2"]);
    expect(linesOf(store, "pager").at(-1)).toMatchObject({ what: "No longer waiting in pager", status: "done" });
  });

  it("one blank answer closes nothing, and neither does a failed run in between", async () => {
    const store = emptyStore();
    const project = projectPrinting(DRAFT, SECOND);
    await catchUpWith(store, [project.feed]);
    project.prints();
    await catchUpWith(store, [project.feed]);
    project.fails();
    await catchUpWith(store, [project.feed]);
    project.prints();
    await catchUpWith(store, [project.feed]);
    expect(openOf(store, "pager").map((open) => open.request)).toEqual(["lead-1", "lead-2"]);
  });

  it("an ask the hub took off the desk comes back when the project prints it again", async () => {
    const store = emptyStore();
    const project = projectPrinting(DRAFT, SECOND);
    await catchUpWith(store, [project.feed]);
    project.prints(SECOND);
    await catchUpWith(store, [project.feed]);
    await catchUpWith(store, [project.feed]);
    expect(openOf(store, "pager").map((open) => open.request)).toEqual(["lead-2"]);

    project.prints(DRAFT, SECOND);
    project.clock = new Date("2026-12-09T10:09:00Z");
    await catchUpWith(store, [project.feed]);
    const back = openOf(store, "pager").find((open) => open.request === "lead-1");
    expect(back).toMatchObject({ status: "needs_human", when: "2026-12-09T10:09:00Z" });
    expect(back?.id).toMatch(/-again-2026-12-09T10:09:00Z$/);
  });

  it("H6: an ask answered at the desk never comes back, even when the project prints it again", async () => {
    const store = emptyStore();
    const list = [house("pager", "two", "yes")];
    const project = projectPrinting(DRAFT, SECOND);
    await catchUpWith(store, [project.feed]);
    await pick(store, list, "lead-1", "approve");
    project.prints(SECOND);
    await catchUpWith(store, [project.feed]);
    project.prints(DRAFT, SECOND);
    await catchUpWith(store, [project.feed]);
    expect(openOf(store, "pager").map((open) => open.request)).toEqual(["lead-2"]);
  });

  it.each([
    ["an edit", "changes"],
    ["a no", "reject"],
  ])("step 136: %s with a note sends the ask back for rework, so the same ask printed again is a fresh one", async (_, choice) => {
    const store = emptyStore();
    const list = [house("pager", "two", "yes")];
    const draft = { ...DRAFT, choices: [...DRAFT.choices, { id: "changes", label: "Make changes", needsNote: true }, { id: "reject", label: "Reject" }] };
    const project = projectPrinting(draft, SECOND);
    await catchUpWith(store, [project.feed]);
    await pick(store, list, "lead-1", choice, "Sounds too AI generated.");
    const answered = linesOf(store, "pager").find((line) => line.id.endsWith("-answered"));
    expect(answered?.details).toMatchObject({ note: "Sounds too AI generated.", sent_back_for_rework: true });
    project.prints(SECOND);
    await catchUpWith(store, [project.feed]);
    project.prints(draft, SECOND);
    project.clock = new Date("2026-12-09T10:09:00Z");
    await catchUpWith(store, [project.feed]);
    expect(openOf(store, "pager").find((open) => open.request === "lead-1")?.id).toMatch(/-again-2026-12-09T10:09:00Z$/);
  });

  it("H8: refuses junk lines with a reason, keeps the good ones, and closes nothing that round", async () => {
    const store = emptyStore();
    await catchUp(store, [house("pager", "two")]);
    const [report] = await catchUp(store, [house("pager", "some-junk")]);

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
  ])("H9: a command that %s is that house's problem only", async (_, asks) => {
    const store = emptyStore();
    const list = [house("pager", asks), house("post", "two")];
    const reports = await catchUp(store, list);

    expect(reports.map((report) => [report.project, report.problem === null])).toEqual([
      ["pager", false],
      ["post", true],
    ]);
    const village = readVillageOfHub({
      store,
      projects: [
        { project: "pager" },
        { project: "post" },
      ],
      now: NOW,
      realFeeds: await freshLook(configuredRealFeeds(NO_SETTINGS, { houses: list, places: [] })),
    });
    expect(village.projects.map((state) => [state.project, state.whyDark])).toEqual([
      ["pager", "feed_failed"],
      ["post", null],
    ]);
  });

  it("H9: a command that runs too long is stopped and counts as down", async () => {
    const feed = projectCommandsFeed({
      project: "pager",
      commands: house("pager", "sleep").commands!,
      now: () => NOW,
      timeoutMs: 300,
    });
    await feed.refresh?.();
    expect(() => feed.read(null)).toThrow("pager's asks command didn't finish.");
  });

  it("H10: a house with commands is real, with its asks waiting in its room and on the desk", async () => {
    const store = emptyStore();
    const list = [house("pager", "two")];
    await catchUp(store, list);
    const village = readVillageOfHub({
      store,
      projects: [{ project: "pager" }],
      now: NOW,
      realFeeds: await freshLook(configuredRealFeeds(NO_SETTINGS, { houses: list, places: [] })),
    });

    expect(village.projects[0]).toMatchObject({ isDark: false });
    expect(village.projects[0].waiting.map((item) => item.line.request)).toEqual(["lead-1", "lead-2"]);
    expect(answerableProjects(deskOf(store, list).doors).canAnswer).toEqual(["pager"]);
  });

  it("H9: a command that runs too long is stopped with everything it started", async () => {
    const folder = mkdtempSync(join(tmpdir(), "agent-hub-orphan-"));
    const pidFile = join(folder, "helper.pid");
    try {
      const ran = await runProjectCommand({ folder: FIXTURES, args: ["node", "asks.mjs", "orphan", pidFile], timeoutMs: 1500 });
      expect(ran).toBe("failed");
      const helper = Number(readFileSync(pidFile, "utf8"));
      await new Promise((done) => setTimeout(done, 200));
      expect(() => process.kill(helper, 0)).toThrow();
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it("never holds up the hub: reading while the command runs gives the last answer at once", async () => {
    const store = emptyStore();
    const feed = projectCommandsFeed({ project: "pager", commands: house("pager", "sleep").commands!, now: () => NOW, timeoutMs: 300 });
    const started = Date.now();
    expect(feed.read(null, store)).toEqual({ lines: [], refused: [], newestRow: null });
    expect(Date.now() - started).toBeLessThan(500);
    await feed.refresh?.();
  });

  it("runs the command at most every so often, in the background, and reads its last answer in between", async () => {
    let runs = 0;
    let clock = 0;
    const run: ProjectCommandRunner = async () => {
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
    feed.read(null);
    expect(runs).toBe(1);
    await feed.refresh?.();
    clock = 999;
    feed.read(null);
    expect(runs).toBe(1);
    clock = 1000;
    feed.read(null);
    expect(runs).toBe(2);
  });
});

describe("a project's decide command", () => {
  it("H2: carries the pick, and the project's yes closes the ask", async () => {
    const store = emptyStore();
    const list = [house("pager", "two", "yes")];
    await catchUp(store, list);

    const outcome = await pick(store, list, "lead-1", "approve");

    expect(outcome).toMatchObject({ outcome: "accepted", words: "pager took your answer: Approve." });
    expect(openOf(store, "pager").map((open) => open.request)).toEqual(["lead-2"]);
  });

  it("H6: an ask the hub answered stays answered even while the project still prints it", async () => {
    const store = emptyStore();
    const list = [house("pager", "two", "yes")];
    await catchUp(store, list);
    await pick(store, list, "lead-1", "approve");

    await catchUp(store, list, new Date("2026-12-09T10:03:00Z"));
    expect(openOf(store, "pager").map((open) => open.request)).toEqual(["lead-2"]);
  });

  it("H2: shows the project's no in its own words, with the pick handed over on its input and no shell", async () => {
    const store = emptyStore();
    const list = [house("pager", "two", "no")];
    await catchUp(store, list);
    const note = `Too "late" $(touch nope) \`ls\``;

    const outcome = await pick(store, list, "lead-1", "reject", note);

    expect(outcome.outcome).toBe("refused_by_project");
    expect(outcome.words).toContain(`Can't take reject on lead-1 with note ${JSON.stringify(note)}`);
    expect(openOf(store, "pager").map((open) => open.request)).toEqual(["lead-1", "lead-2"]);
  });

  it("passes the pick on its input only, never as an argument", async () => {
    const store = emptyStore();
    const list = [house("pager", "two", "args")];
    await catchUp(store, list);
    expect((await pick(store, list, "lead-1", "approve")).words).toContain("Arguments: []");
  });

  it("H13: a project command sees only the few settings it needs, never the hub's own", async () => {
    const store = emptyStore();
    const list = [house("pager", "two", "env")];
    await catchUp(store, list);
    process.env.HUB_TEST_SECRET = "not for projects";
    try {
      const { words } = await pick(store, list, "lead-1", "approve");
      const seen = /Settings: ([\w,]*)/.exec(words)?.[1].split(",") ?? [];
      expect(seen).toContain("PATH");
      for (const name of seen) expect(["PATH", "HOME", "USER", "LANG", "TMPDIR", "__CF_USER_TEXT_ENCODING"]).toContain(name);
    } finally {
      delete process.env.HUB_TEST_SECRET;
    }
  });

  it.each(["fail", "junk"])("H6: a decide command that answers %s leaves the door down, and the pick is not sent again", async (decide) => {
    const store = emptyStore();
    const list = [house("pager", "two", decide)];
    await catchUp(store, list);

    expect((await pick(store, list, "lead-1", "approve")).outcome).toBe("door_down");
    expect((await pick(store, list, "lead-1", "approve")).outcome).toBe("already_decided");
  });
});

describe("a choice that needs a note (step 39)", () => {
  it("H7: is refused without one, like a reject", async () => {
    const store = emptyStore();
    const list = [house("pager", "two", "no")];
    await catchUp(store, list);

    expect(await pick(store, list, "lead-1", "changes")).toMatchObject({ outcome: "note_needed" });
    expect(await pick(store, list, "lead-1", "changes", "   ")).toMatchObject({ outcome: "note_needed" });
    expect(openOf(store, "pager").map((open) => open.request)).toEqual(["lead-1", "lead-2"]);
  });

  it("H2: carries the owner's note to the door", async () => {
    const store = emptyStore();
    const list = [house("pager", "two", "no")];
    await catchUp(store, list);

    const outcome = await pick(store, list, "lead-1", "changes", "  Shorter, please.  ");

    expect(outcome.words).toContain(`Can't take changes on lead-1 with note "Shorter, please."`);
  });

  it("refuses a note on a choice that doesn't take one, since no button sends it", async () => {
    const store = emptyStore();
    const list = [house("pager", "two", "yes")];
    await catchUp(store, list);

    expect(await pick(store, list, "lead-1", "approve", "Nice.")).toMatchObject({ outcome: "not_understood" });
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
      commands: { folder: FIXTURES, asks: ["node", "asks.mjs", asks], decide: ["node", "decide.mjs", decide] },
    };
  }

  async function catchUpPlaces(store: HubStore, places: readonly MainStreetEntry[]) {
    const feeds = configuredRealFeeds(NO_SETTINGS, { houses: [], places, now: () => NOW });
    await catchUpWith(store, feeds);
    return feeds;
  }

  it("brings its back room's asks to the desk and lights the pager, with no house", async () => {
    const store = emptyStore();
    const places = [postOffice("two")];
    const feeds = await catchUpPlaces(store, places);
    const village = readVillageOfHub({ store, projects: [], now: NOW, realFeeds: lookAtRealFeeds(feeds) });

    expect(village.projects).toEqual([]);
    expect(village.withoutHouse?.map((state) => [state.project, state.waiting.length])).toEqual([[BACK_ROOM, 2]]);
    expect(pagerHasNews(village)).toBe(true);
    const items = deskItemsFrom(village);
    expect(items.map((item) => item.line.request)).toEqual(["lead-1", "lead-2"]);
  });

  it("H2: carries a pick, with its note, through the place's own door", async () => {
    const store = emptyStore();
    const places = [postOffice("two", "yes")];
    await catchUpPlaces(store, places);
    const [ask] = openOf(store, BACK_ROOM);
    const desk: DecisionDesk = { store, doors: deskDoors([], places), now: NOW };

    expect(answerableProjects(desk.doors).canAnswer).toEqual([BACK_ROOM]);
    const outcome = await decideAtTheDesk(desk, { project: BACK_ROOM, lineId: ask.id, choice: "changes", note: "Shorter." });
    expect(outcome).toMatchObject({ outcome: "accepted", answer: { choice: "changes", note: "Shorter." } });
    expect(openOf(store, BACK_ROOM).map((open) => open.request)).toEqual(["lead-2"]);
  });

  it("H9: a place whose command fails shows nothing of it, and the rest stays", async () => {
    const store = emptyStore();
    const places = [postOffice("only-junk")];
    const feeds = await catchUpPlaces(store, places);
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
  it("H10: every house that names its own commands runs them in one of its own folders", () => {
    for (const entry of housesWithCommands(houses)) expect(entry.folders, entry.project).toContain(entry.commands.folder);
  });

  it("the post office brings Big Bro's job drafts to the desk", () => {
    expect(projectsWithCommands([], mainStreet).map((each) => each.project)).toEqual(["big-bro-pager"]);
  });

  it("H10: a test hub with project commands off never names a real project's command", () => {
    expect(projectsWithCommands(houses, mainStreet, {})).not.toEqual([]);
    expect(projectsWithCommands(houses, mainStreet, { [HUB_PROJECT_COMMANDS_VARIABLE]: "off" })).toEqual([]);
  });
});
