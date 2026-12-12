import { isCrewLine } from "../../feed/crew-line";
import type { Mailbox } from "../mail";
import { feedTimeOf, LEAVE_STEP, SYSTEM_AGENT, type FeedLine } from "../../feed/format";
import { inOrderHappened, openRequestsFrom, readyResultsFrom } from "../../feed/requests";
import type { HouseWhiteboard } from "../clipboard";
import { isForSale, type HouseEntry } from "../houses/list";

// What the village believes is happening, worked out from feed lines and one
// moment and from nothing else: no clock is read and nothing is fetched here.
// The same lines and the same moment always give the same state.

/**
 * How long after its newest line a house counts as quiet: nobody home, and
 * nothing claimed about who might be. Real work comes in bursts with a person
 * in between, so silence is never a fault; only a feed that can't be read
 * darkens a house. An agent's `leave` line sends it home sooner.
 */
export const QUIET_AFTER_MS = 60 * 60 * 1000;

export type VillageProject = {
  readonly project: string;
};

export type AgentAtHome = {
  name: string;
  /** Its newest line says `working`. */
  isWorking: boolean;
  /** When it came in: the time of its first line since it last left. */
  homeSince: string;
  /** Its newest line: the step it is on and what it is doing, or the last thing it did. */
  latest: FeedLine;
};

export type WaitingItem = {
  /** "decision": the owner has to choose. "result": worth the owner's eyes, nothing to choose. */
  kind: "decision" | "result";
  /** The `needs_human` or `result_ready` line itself: who sent it, what it says, its choices. */
  line: FeedLine;
  /** How long it has waited, from the line's own time to the state's moment. */
  waitedMs: number;
  isUrgent: boolean;
};

/** Its lines could not be read or made no sense. Silence alone never darkens a house. */
export type WhyDark = "feed_failed";

export type ProjectState = {
  project: string;
  isDark: boolean;
  /** Why the house is dark; null while it is lit. */
  whyDark: WhyDark | null;
  /** The time of its newest line; null when it has none. */
  lastNewsAt: string | null;
  /**
   * Who is home, by name. An agent is home from its first line until its
   * `leave` line, or until the house has been quiet for `QUIET_AFTER_MS`
   * (a crew run the crew file still calls working stays).
   * Empty while the house is dark: without news, nobody is known to be home.
   */
  agents: AgentAtHome[];
  /** How many of the agents at home are working. */
  workingCount: number;
  /** Requests waiting for the owner's decision, longest-waiting first. They stay open while the house is dark. */
  waiting: WaitingItem[];
  /** Results ready for the owner's eyes, oldest first. */
  ready: WaitingItem[];
};

export type VillageState = {
  /** The moment this state is true for, written like a feed time. */
  asOf: string;
  /** One per project of the house list, in list order. */
  projects: ProjectState[];
  /** Everything waiting for the owner across the village, as the desk shows it: decisions and ready results, Main Street's too. */
  waitingCount: number;
  /**
   * Projects without a house that the lines speak of, in the order first
   * heard: work that isn't coding, done on Main Street. Left out when there
   * are none. Never dark for silence: a crew job there sends one line when it
   * starts and one when it ends. A back room's asks wait here too, and go to
   * the desk, and count in `waitingCount`.
   */
  withoutHouse?: ProjectState[];
  /** What each house's whiteboard shows, read from its plan by the hub. Left out by a hub that reads no plans. */
  whiteboards?: HouseWhiteboard[];
  /** Each house's mailbox: the crew's latest letter, and whether the bots are out writing a new one. Left out by a hub that keeps no mail. */
  mailboxes?: Mailbox[];
  /** Projects whose chat has an approval waiting for the owner (lib/feed/translators/chat-approvals.ts). Left out by a hub that doesn't read them. */
  approvalsWaiting?: string[];
};

export type VillageInput = {
  projects: readonly VillageProject[];
  /** Lines of any projects, in any order. Lines of a project that isn't listed go to `withoutHouse`. */
  lines: readonly FeedLine[];
  /** Projects whose lines could not be read at all. */
  unreadable?: readonly string[];
  now: Date;
  quietAfterMs?: number;
};

/** The projects that have a house, in list order. */
export function projectsOf(houseList: readonly HouseEntry[]): VillageProject[] {
  return houseList.flatMap((entry) =>
    isForSale(entry) ? [] : [{ project: entry.project }],
  );
}

export function villageStateAt(input: VillageInput): VillageState {
  const { projects, lines, unreadable = [], now, quietAfterMs = QUIET_AFTER_MS } = input;
  const linesOf = new Map<string, FeedLine[]>();
  for (const line of lines) {
    const ofProject = linesOf.get(line.project);
    if (ofProject) ofProject.push(line);
    else linesOf.set(line.project, [line]);
  }

  const states = projects.map((project) => {
    if (unreadable.includes(project.project)) return projectWithBrokenFeed(project);
    try {
      return projectStateAt(project, linesOf.get(project.project) ?? [], now, quietAfterMs);
    } catch {
      // H9: whatever is wrong with one project's lines stays in its own house.
      return projectWithBrokenFeed(project);
    }
  });

  const listed = new Set(projects.map((project) => project.project));
  const withoutHouse = [...linesOf].flatMap(([project, ofProject]) => {
    if (listed.has(project)) return [];
    try {
      return [projectStateAt({ project }, ofProject, now, Number.POSITIVE_INFINITY)];
    } catch {
      // H9: lines that make no sense about a project without a house leave the rest of the village as it is.
      return [];
    }
  });

  return {
    asOf: feedTimeOf(now),
    projects: states,
    waitingCount: waitingCountOf(states, withoutHouse),
    ...(withoutHouse.length > 0 ? { withoutHouse } : {}),
  };
}

/** What the desk shows from these projects: every decision and ready result, houses and Main Street alike. */
export function waitingCountOf(...groups: readonly (readonly ProjectState[] | undefined)[]): number {
  return groups
    .flatMap((group) => group ?? [])
    .reduce((total, state) => total + state.waiting.length + state.ready.length, 0);
}

export function projectStateOf(village: VillageState, project: string): ProjectState | null {
  return village.projects.find((state) => state.project === project) ?? null;
}

export class FeedMakesNoSenseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FeedMakesNoSenseError";
  }
}

/** Throws `FeedMakesNoSenseError` when a line isn't this project's or has no readable time. */
export function projectStateAt(
  project: VillageProject,
  lines: readonly FeedLine[],
  now: Date,
  quietAfterMs: number = QUIET_AFTER_MS,
): ProjectState {
  const nowMs = now.getTime();
  const happenedAtMs = (line: FeedLine): number => {
    const at = Date.parse(line.when);
    if (line.project !== project.project || Number.isNaN(at)) {
      throw new FeedMakesNoSenseError(
        `A line handed to ${project.project} isn't one of its own, or its time can't be read.`,
      );
    }
    return at;
  };
  // A line dated after `now` has not happened yet, as far as this moment knows.
  const happened = inOrderHappened(lines.filter((line) => happenedAtMs(line) <= nowMs));

  const newest = happened.at(-1);
  const isQuiet = newest === undefined || nowMs - happenedAtMs(newest) > quietAfterMs;

  const home = new Map<string, { homeSince: string; latest: FeedLine }>();
  for (const line of happened) {
    if (line.agent === SYSTEM_AGENT) continue;
    if (line.step === LEAVE_STEP) {
      home.delete(line.agent);
      continue;
    }
    home.set(line.agent, { homeSince: home.get(line.agent)?.homeSince ?? line.when, latest: line });
  }
  // A crew run's only line is dated when it started, and the crew file is read
  // afresh every time: while it still says working, the run is at work however
  // long ago it began, so the house going quiet doesn't send it home.
  const outlastsQuiet = (latest: FeedLine) => isCrewLine(latest) && latest.status === "working";
  const agents: AgentAtHome[] = [...home]
    .filter(([, stay]) => !isQuiet || outlastsQuiet(stay.latest))
    .map(([name, stay]) => ({ name, isWorking: stay.latest.status === "working", ...stay }))
    .sort((first, second) => (first.name < second.name ? -1 : first.name > second.name ? 1 : 0));

  const waitingItem =
    (kind: WaitingItem["kind"]) =>
    (line: FeedLine): WaitingItem => ({
      kind,
      line,
      waitedMs: nowMs - happenedAtMs(line),
      isUrgent: line.urgent === true,
    });

  return {
    project: project.project,
    isDark: false,
    whyDark: null,
    lastNewsAt: newest?.when ?? null,
    agents,
    workingCount: agents.filter((agent) => agent.isWorking).length,
    waiting: openRequestsFrom(happened).map(waitingItem("decision")),
    ready: readyResultsFrom(happened).map(waitingItem("result")),
  };
}

function projectWithBrokenFeed(project: VillageProject): ProjectState {
  return {
    project: project.project,
    isDark: true,
    whyDark: "feed_failed",
    lastNewsAt: null,
    agents: [],
    workingCount: 0,
    waiting: [],
    ready: [],
  };
}
