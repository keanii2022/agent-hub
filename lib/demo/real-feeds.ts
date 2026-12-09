import type { FeedLine, FeedProblem } from "../feed";
import {
  APPROVAL_DESK_PROJECT,
  readApprovalDeskFeed,
  type RefusedLogbookRow,
} from "../feed/translators/approval-desk";
import { CREW_FEED_NAME, crewFilePath, isCrewLine, readCrewFeed } from "../feed/translators/build-board-crew";
import type { HubStore } from "../store";
import { readVillageState, VILLAGE_LOOKS_BACK_MS } from "../village/state/read";
import { projectStateOf, villageStateAt, type VillageProject, type VillageState } from "../village/state/village-state";
import { everyInterval, type DemoTimer } from "./player";

// The houses that show a project's own activity instead of a scripted day.
// A project is real only while the hub is told where its records are; without
// that it stays on its scripted day, marked demo (H10).

export const APPROVAL_DESK_DATABASE_VARIABLE = "APPROVAL_DESK_DATABASE";

type Environment = Record<string, string | undefined>;

/** Where approval-desk's own database is, or null when the hub wasn't told. */
export function approvalDeskDatabasePath(environment: Environment = process.env): string | null {
  const chosen = environment[APPROVAL_DESK_DATABASE_VARIABLE];
  return chosen === undefined || chosen.trim() === "" ? null : chosen;
}

export type RealFeedReading = {
  lines: FeedLine[];
  refused: RefusedLogbookRow[];
  /** How far this reading got in the project's records; handed back on the next ask. */
  newestRow: number | null;
};

export type RealFeed = {
  project: string;
  /**
   * The first ask (`afterRow` null) gives the project's newest lines; a later
   * one gives everything after the row the last ask got to. Throws when the
   * project's records can't be read.
   */
  read(afterRow: number | null): RealFeedReading;
};

export function approvalDeskFeed(databasePath: string): RealFeed {
  return {
    project: APPROVAL_DESK_PROJECT,
    read: (afterRow) => readApprovalDeskFeed(databasePath, afterRow === null ? {} : { afterRow }),
  };
}

/**
 * build-board's crew runs, spread over the houses of the projects they work
 * in. Its name is no house's, so it never turns a house real, and a crew file
 * that can't be read darkens nothing.
 */
export function crewFeed(path: string): RealFeed {
  return { project: CREW_FEED_NAME, read: () => readCrewFeed(path) };
}

/** One feed per project the hub was told how to read, plus the crew feed unless it is turned off. */
export function configuredRealFeeds(environment: Environment = process.env): RealFeed[] {
  const approvalDesk = approvalDeskDatabasePath(environment);
  const crew = crewFilePath(environment);
  return [...(approvalDesk === null ? [] : [approvalDeskFeed(approvalDesk)]), ...(crew === null ? [] : [crewFeed(crew)])];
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
  /** The projects that are on their own data, not on a scripted day. */
  projects: readonly string[];
  /** The projects whose own records couldn't be read on the latest ask. */
  unreadable(): string[];
  latestReports(): RealFeedReport[];
  stop(): void;
};

export type RealFeedsOptions = {
  store: Pick<HubStore, "addLines">;
  feeds: readonly RealFeed[];
  timer?: DemoTimer;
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
      const reading = feed.read(gotTo.get(feed.project) ?? null);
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

/**
 * How long a real house may stay silent before it goes dark with the "no
 * news" note: one hour after its newest line. A scripted day never pauses for
 * more than a few minutes, but real work comes in bursts with a person in
 * between, and the line's own time is never moved to make it look newer.
 */
export const REAL_HOUSE_NO_NEWS_AFTER_MS = 60 * 60 * 1000;

export type HubVillageReading = {
  store: Pick<HubStore, "readLines">;
  projects: readonly VillageProject[];
  now: Date;
  realFeeds: Pick<RunningRealFeeds, "projects" | "unreadable">;
};

/**
 * Whether each house is read from its real lines or its scripted ones right
 * now: real with a feed of its own; listed real without one (its activity is
 * crew runs and session reports), real only while it has real lines from the
 * last day. The village and the desk's log both go by this. Only ever reads.
 */
export function projectsAsRead(reading: Omit<HubVillageReading, "realFeeds"> & {
  realFeeds: Pick<RunningRealFeeds, "projects">;
}): VillageProject[] {
  const { store, now, realFeeds } = reading;
  const hasRealLines = (project: string) => {
    try {
      return store
        .readLines({ project, happenedSince: new Date(now.getTime() - VILLAGE_LOOKS_BACK_MS) })
        .some((stored) => !stored.line.demo);
    } catch {
      // H9: the house goes dark either way; read as demo, it can't look real (H10).
      return false;
    }
  };
  return reading.projects.map((project): VillageProject => {
    if (realFeeds.projects.includes(project.project)) return { ...project, data: "real" };
    if (project.data === "real" && !hasRealLines(project.project)) return { ...project, data: "demo" };
    return project;
  });
}

/**
 * The village's state, with real and scripted lines kept apart. A real house
 * is read from its real lines only and a demo house from its scripted lines
 * only, so whatever an earlier run left in the record, no house shows a mix
 * of the two (H10). Crew runs in projects without a house come back as
 * `withoutHouse`, for Main Street: they never turn a house real and are no
 * house's residents. Which houses are real is `projectsAsRead`'s answer.
 * Only ever reads.
 */
export function readVillageOfHub(reading: HubVillageReading): VillageState {
  const { store, now, realFeeds } = reading;
  const projects = projectsAsRead(reading);
  const unreadable = realFeeds.unreadable();

  const onlyLinesMarked = (demo: boolean): Pick<HubStore, "readLines"> => ({
    readLines(filter) {
      // The record's older lines can still be read, but a house whose own
      // records can't be read right now has no news the hub can stand behind.
      if (!demo && filter?.project !== undefined && unreadable.includes(filter.project)) {
        throw new Error(`${filter.project}'s own records can't be read.`);
      }
      // A crew resident is real, but may live in a scripted house: the house still says demo.
      return store.readLines(filter).filter((stored) => stored.line.demo === demo || (demo && isCrewLine(stored.line)));
    },
  });

  const demoVillage = readVillageState({
    store: onlyLinesMarked(true),
    projects: projects.filter((project) => project.data === "demo"),
    now,
  });
  const realVillage = readVillageState({
    store: onlyLinesMarked(false),
    projects: projects.filter((project) => project.data === "real"),
    now,
    noNewsAfterMs: REAL_HOUSE_NO_NEWS_AFTER_MS,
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
  const { withoutHouse } = villageStateAt({ projects: [], lines: crewLinesWithoutHouse, now });

  return {
    asOf: demoVillage.asOf,
    projects: projects.flatMap(
      (project) => projectStateOf(project.data === "real" ? realVillage : demoVillage, project.project) ?? [],
    ),
    waitingCount: demoVillage.waitingCount + realVillage.waitingCount,
    ...(withoutHouse ? { withoutHouse } : {}),
  };
}
