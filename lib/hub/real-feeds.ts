import type { FeedLine, FeedProblem } from "../feed";
import { CREW_FEED_NAME, crewFilePath, isCrewLine, readCrewFeed, type RefusedCrewRun } from "../feed/translators/build-board-crew";
import {
  askProject,
  asksAsLines,
  type AsksReading,
  type ProjectAsksSetup,
  type RefusedAsk,
} from "../feed/translators/project-commands";
import {
  houses as houseList,
  mainStreet as mainStreetList,
  type HouseCommands,
  type MainStreetEntry,
  type WakeableHouseEntry,
} from "../../config/houses";
import type { HubStore } from "../store";
import { readVillageState, VILLAGE_LOOKS_BACK_MS } from "../village/state/read";
import { villageStateAt, waitingCountOf, type VillageProject, type VillageState } from "../village/state/village-state";
import { everyInterval, type HubTimer } from "./clock";

// Where the village's activity comes from: the projects' own asks commands and
// build-board's crew file. Nothing is invented: a house with no news is quiet.

type Environment = Record<string, string | undefined>;

/** Set to "off", no project's own asks or decide command ever runs: a test hub must not reach the owner's real projects. */
export const HUB_PROJECT_COMMANDS_VARIABLE = "HUB_PROJECT_COMMANDS";

export type RealFeedReading = {
  lines: FeedLine[];
  refused: (RefusedCrewRun | RefusedAsk)[];
  /** How far this reading got in the project's records; handed back on the next ask. */
  newestRow: number | null;
};

export type RealFeed = {
  project: string;
  /**
   * The first ask (`afterRow` null) gives the project's newest lines; a later
   * one gives everything after the row the last ask got to. Throws when the
   * project's records can't be read. `record` is what the hub already keeps;
   * without it, a feed that needs it only checks it can be read and gives no lines.
   */
  read(afterRow: number | null, record?: Pick<HubStore, "readLines">): RealFeedReading;
  /**
   * For a feed that reads its project in the background: reads it now, and
   * settles once the answer is in, so the next `read` has it. Never rejects.
   */
  refresh?(): Promise<void>;
};

/** Every feed's fresh answer, for a one-shot run that reads each feed once and stops. */
export async function refreshRealFeeds(feeds: readonly RealFeed[]): Promise<void> {
  await Promise.all(feeds.map((feed) => feed.refresh?.()));
}

/**
 * build-board's crew runs, spread over the houses of the projects they work
 * in. Its name is no house's, so it never turns a house real, and a crew file
 * that can't be read darkens nothing.
 */
export function crewFeed(path: string): RealFeed {
  return { project: CREW_FEED_NAME, read: () => readCrewFeed(path) };
}

/**
 * How often a project's asks command is run at most. The running hub asks
 * every feed every few seconds, and starting npm each time would keep the
 * computer busy; in between, the last answer is read again.
 */
export const PROJECT_ASKS_RUN_EVERY_MS = 20_000;

type AsksAnswer = (AsksReading & { printedBefore: ReadonlySet<string> | null }) | { problem: unknown };

/**
 * A project's own asks, from the `asks` command its house names. The command
 * runs in the background and `read` serves its last answer, so a slow or hung
 * project never holds up the hub. Before the first answer is in, it has no
 * lines and closes nothing.
 */
export function projectCommandsFeed(
  setup: ProjectAsksSetup & { runEveryMs?: number; clockMs?: () => number },
): RealFeed {
  const { runEveryMs = PROJECT_ASKS_RUN_EVERY_MS, clockMs = Date.now } = setup;
  let last: { atMs: number; answer: AsksAnswer } | null = null;
  // What the last clean answer printed: an ask is closed only when two clean answers in a row leave it out.
  let lastPrinted: ReadonlySet<string> | null = null;
  let running: Promise<void> | null = null;

  const refresh = (): Promise<void> => {
    running ??= (async () => {
      let answer: AsksAnswer;
      try {
        const reading = await askProject(setup);
        answer = { ...reading, printedBefore: lastPrinted };
        lastPrinted = reading.refused.length === 0 ? reading.printedIds : null;
      } catch (problem) {
        answer = { problem };
        lastPrinted = null;
      }
      last = { atMs: clockMs(), answer };
    })().finally(() => {
      running = null;
    });
    return running;
  };

  return {
    project: setup.project,
    refresh,
    read(_afterRow, record) {
      if (running === null && (last === null || clockMs() - last.atMs >= runEveryMs)) void refresh();
      if (last === null) return { lines: [], refused: [], newestRow: null };
      if ("problem" in last.answer) throw last.answer.problem;
      if (record === undefined) return { lines: [], refused: last.answer.refused, newestRow: null };
      const kept = record.readLines({ project: setup.project }).map((stored) => stored.line);
      return asksAsLines(setup, last.answer, kept);
    },
  };
}

type HouseWithCommands = WakeableHouseEntry & { project: string; commands: HouseCommands };

/** The houses whose projects bring their own asks to the desk. */
export function housesWithCommands(houses: readonly WakeableHouseEntry[] = houseList): HouseWithCommands[] {
  return houses.filter((house): house is HouseWithCommands => !("forSale" in house) && house.commands !== undefined);
}

export type ProjectWithCommands = { project: string; commands: HouseCommands };

/** Every project that brings its own asks to the desk: the houses that name commands, then the Main Street places whose back room does. */
export function projectsWithCommands(
  houses: readonly WakeableHouseEntry[] = houseList,
  places: readonly MainStreetEntry[] = mainStreetList,
  environment: Environment = process.env,
): ProjectWithCommands[] {
  if (environment[HUB_PROJECT_COMMANDS_VARIABLE]?.trim() === "off") return [];
  return [
    ...housesWithCommands(houses).map(({ project, commands }) => ({ project, commands })),
    ...places.flatMap((place) =>
      place.backRoom !== undefined && place.commands !== undefined ? [{ project: place.backRoom, commands: place.commands }] : [],
    ),
  ];
}

/**
 * One feed per project the hub was told how to read, plus the crew feed
 * unless it is turned off. `now` dates the asks a project's command brings.
 */
export function configuredRealFeeds(
  environment: Environment = process.env,
  {
    houses = houseList,
    places = mainStreetList,
    now = () => new Date(),
  }: { houses?: readonly WakeableHouseEntry[]; places?: readonly MainStreetEntry[]; now?: () => Date } = {},
): RealFeed[] {
  const crew = crewFilePath(environment);
  return [
    ...projectsWithCommands(houses, places, environment).map(({ project, commands }) => projectCommandsFeed({ project, commands, now })),
    ...(crew === null ? [] : [crewFeed(crew)]),
  ];
}

export const REAL_FEEDS_ASKED_EVERY_MS = 5000;

export type RealFeedReport = {
  project: string;
  added: number;
  alreadyStored: number;
  /** Rows the translator refused and lines the record refused, each with why. */
  refused: FeedProblem[][];
  /** Why the project's records couldn't be read at all, or null when they could. */
  problem: unknown;
};

export type RunningRealFeeds = {
  /** The projects with a feed of their own, and the crew feed's name. */
  projects: readonly string[];
  /** The projects whose own records couldn't be read on the latest ask. */
  unreadable(): string[];
  latestReports(): RealFeedReport[];
  stop(): void;
};

export type RealFeedsOptions = {
  store: Pick<HubStore, "addLines" | "readLines">;
  feeds: readonly RealFeed[];
  timer?: HubTimer;
  everyMs?: number;
};

/**
 * Asks every feed now and again every few seconds, adding what is new to the
 * hub's record. Never throws: a feed that can't be read is reported and asked
 * again next time, and the others are still asked (H9).
 */
export function startRealFeeds(options: RealFeedsOptions): RunningRealFeeds {
  const { store, feeds } = options;
  const gotTo = new Map<string, number>();
  let reports: RealFeedReport[] = [];

  function ask(feed: RealFeed): RealFeedReport {
    const report: RealFeedReport = { project: feed.project, added: 0, alreadyStored: 0, refused: [], problem: null };
    try {
      const reading = feed.read(gotTo.get(feed.project) ?? null, store);
      report.refused = reading.refused.map((row) => row.problems);
      for (const answer of store.addLines(reading.lines)) {
        if (!answer.ok) report.refused.push(answer.problems);
        else if (answer.added) report.added += 1;
        else report.alreadyStored += 1;
      }
      // Moved only once the record has taken the lines: if it couldn't, they are read again.
      if (reading.newestRow !== null) gotTo.set(feed.project, reading.newestRow);
    } catch (problem) {
      report.problem = problem;
    }
    return report;
  }

  const askAll = () => {
    reports = feeds.map(ask);
  };
  askAll();
  // Without a real feed there is nothing to ask, and so no timer either.
  const stop =
    feeds.length === 0
      ? () => {}
      : (options.timer ?? everyInterval)(options.everyMs ?? REAL_FEEDS_ASKED_EVERY_MS, askAll);

  return {
    projects: feeds.map((feed) => feed.project),
    unreadable: () => reports.filter((report) => report.problem !== null).map((report) => report.project),
    latestReports: () => reports,
    stop,
  };
}

export type HubVillageReading = {
  store: Pick<HubStore, "readLines">;
  projects: readonly VillageProject[];
  now: Date;
  realFeeds: Pick<RunningRealFeeds, "projects" | "unreadable">;
};

/**
 * The village's state from the hub's record. A house whose own feed can't be
 * read right now goes dark (H9). Crew runs in projects without a house come
 * back as `withoutHouse`, for Main Street: they are no house's residents. So
 * do the asks of a Main Street back room that names its own commands. Only
 * ever reads.
 */
export function readVillageOfHub(reading: HubVillageReading): VillageState {
  const { store, projects, now, realFeeds } = reading;
  const unreadable = realFeeds.unreadable();

  const village = readVillageState({
    store: {
      readLines(filter) {
        // The record's older lines can still be read, but a house whose own
        // records can't be read right now has no news the hub can stand behind.
        if (filter?.project !== undefined && unreadable.includes(filter.project)) {
          throw new Error(`${filter.project}'s own records can't be read.`);
        }
        return store.readLines(filter);
      },
    },
    projects,
    now,
  });

  const listed = new Set(projects.map((project) => project.project));
  let crewLinesWithoutHouse: FeedLine[] = [];
  try {
    crewLinesWithoutHouse = store
      .readLines({ happenedSince: new Date(now.getTime() - VILLAGE_LOOKS_BACK_MS) })
      .map((stored) => stored.line)
      .filter((line) => isCrewLine(line) && !listed.has(line.project));
  } catch {
    // H9: a record that can't be read leaves Main Street empty, and the houses go dark as they would anyway.
  }
  // A Main Street back room with its own feed keeps its asks there until they
  // are answered, however old, like a house does.
  const backRoomLines = realFeeds.projects
    .filter((project) => project !== CREW_FEED_NAME && !listed.has(project) && !unreadable.includes(project))
    .flatMap((project) => {
      try {
        return store
          .readLines({ project })
          .map((stored) => stored.line)
          .filter((line) => !isCrewLine(line));
      } catch {
        // H9: as with a house whose records can't be read, nothing of it is claimed.
        return [];
      }
    });
  const { withoutHouse } = villageStateAt({ projects: [], lines: [...crewLinesWithoutHouse, ...backRoomLines], now });

  return {
    ...village,
    waitingCount: waitingCountOf(village.projects, withoutHouse),
    ...(withoutHouse ? { withoutHouse } : {}),
  };
}
