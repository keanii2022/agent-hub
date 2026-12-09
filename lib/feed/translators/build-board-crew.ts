import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { CREW_FILE_IN_HOME, CREW_FILE_VARIABLE, houses, type WakeableHouseEntry } from "../../../config/houses";
import { LEAVE_STEP } from "../../demo/script";
import { checkFeedLine, type FeedProblem } from "../checker";
import type { FeedLine, FeedStatus, JsonValue } from "../format";
import { houseOfFolder } from "./house-folders";

// build-board's crew file, read and never written (H3), turned into feed
// lines. Each crew run becomes a resident of the house named like its
// project: at work while the run is working, gone once it is done or failed.
// A run whose folder a house lists in `folders` belongs to that house, whatever
// build-board named its project.
// A run in a project without a house becomes lines too, under that project's
// name: the village sends its crew member to Main Street (`withoutHouse`). A run that doesn't say
// enough is refused, never guessed (H8). The run's task text is never copied:
// it can say anything, and the hub's answers end up on screens.

/** The name the crew feed goes by among the hub's real feeds. No house has it. */
export const CREW_FEED_NAME = "build-board crew list";

/** Every crew line carries this in its details, so a scripted house can tell it apart. */
export const CREW_LINE_DETAILS = { from: CREW_FEED_NAME } as const;

type Environment = Record<string, string | undefined>;

/** Where the crew file is: the setting, its usual place when unset, or null when set empty. */
export function crewFilePath(environment: Environment = process.env): string | null {
  const chosen = environment[CREW_FILE_VARIABLE];
  if (chosen === undefined) return join(homedir(), CREW_FILE_IN_HOME);
  return chosen.trim() === "" ? null : chosen.trim();
}

export function isCrewLine(line: Pick<FeedLine, "details">): boolean {
  const details = line.details;
  return typeof details === "object" && details !== null && !Array.isArray(details) && details.from === CREW_FEED_NAME;
}

export type RefusedCrewRun = {
  /** Always null: a crew run has no row number. Kept so the crew feed reads like the others. */
  row: null;
  problems: FeedProblem[];
};

export type CrewFeed = {
  /** Oldest first. */
  lines: FeedLine[];
  refused: RefusedCrewRun[];
  /** The whole file is read every time; the record keeps each line once. */
  newestRow: null;
};

type Run = {
  id: string;
  who: string;
  project: string;
  status: "working" | "done" | "failed" | "stuck";
  started: number;
  ended: number | null;
};

const RUN_STATUSES = ["working", "done", "failed", "stuck"] as const;

type Fields = { [key: string]: unknown };

const asFields = (value: unknown): Fields | null =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Fields) : null;

const isName = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

const isSeconds = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;

// build-board writes its times as whole seconds since 1970.
const timeOf = (seconds: number) => new Date(seconds * 1000).toISOString();

const nameOf = (who: string) => who.charAt(0).toUpperCase() + who.slice(1);

/** Which houses claim which folders, and the home folder a "~" in them means. */
export type FolderClaims = { houses: readonly WakeableHouseEntry[]; home?: string };

function readRun(value: unknown, claims: FolderClaims): Run | FeedProblem {
  const run = asFields(value);
  if (run === null) return { field: "id", reason: "This crew entry isn't one the hub can read." };
  const { id, who, status, started, ended, cwd } = run;
  const project = (isName(cwd) ? houseOfFolder(cwd, claims.houses, claims.home) : null) ?? run.project;
  if (!isName(id)) return { field: "id", reason: "This crew entry has no id." };
  if (!isName(who)) return { field: "agent", reason: "This crew entry doesn't say who on the crew it is." };
  if (!isName(project)) return { field: "project", reason: "This crew entry doesn't say which project it is in." };
  if (!RUN_STATUSES.includes(status as Run["status"])) {
    return { field: "status", reason: "This crew entry doesn't say whether it is working, done, failed or stuck." };
  }
  if (!isSeconds(started)) return { field: "when", reason: "This crew entry doesn't say when it started." };
  if ((status === "done" || status === "failed") && !isSeconds(ended)) {
    return { field: "when", reason: "This crew entry is finished but doesn't say when it ended." };
  }
  return { id, who, project, status: status as Run["status"], started, ended: isSeconds(ended) ? ended : null };
}

type Ending = { status: FeedStatus; step: string; what: string; when: number };

function endingOf(run: Run, updated: number | null): Ending | FeedProblem | null {
  const name = nameOf(run.who);
  switch (run.status) {
    case "working":
      return null;
    case "done":
      return { status: "done", step: LEAVE_STEP, what: `${name} finished and left`, when: run.ended! };
    case "failed":
      return {
        status: "failed",
        step: LEAVE_STEP,
        what: `${name} stopped without finishing and left`,
        when: run.ended!,
      };
    case "stuck":
      // A stuck run has no time of its own: it was stuck as of the file's last write.
      if (updated === null)
        return { field: "when", reason: "This crew entry is stuck, but the crew file doesn't say since when." };
      return { status: "blocked", step: "crew_stuck", what: `${name} seems stuck`, when: updated };
  }
}

/**
 * The crew file's contents as feed lines, each checked by the feed checker.
 * Every run becomes lines, whether its project has a house or not; all of
 * them are real (`demo: false`) and keep the run's own times.
 */
export function translateCrewFile(file: unknown, claims: FolderClaims = { houses }): CrewFeed {
  const feed: CrewFeed = { lines: [], refused: [], newestRow: null };
  const top = asFields(file);
  const open = asFields(top?.open);
  const agents = asFields(top?.agents);
  if (top === null || open === null || agents === null) {
    throw new CrewFileError("The crew file doesn't have the shape the hub reads.", null);
  }
  const updated = isSeconds(top.updated) ? top.updated : null;

  const runs: Run[] = [];
  const histories = Object.values(agents).map((agent) => asFields(agent)?.history);
  for (const value of [
    ...Object.values(open),
    ...histories.flatMap((history) => (Array.isArray(history) ? history : [])),
  ]) {
    const run = readRun(value, claims);
    if ("reason" in run) feed.refused.push({ row: null, problems: [run] });
    else runs.push(run);
  }

  // Several copies of one crew member can work in one house at once, and the
  // house shows one resident for them. While any copy is still working, the
  // others ending doesn't send the resident away.
  const residentOf = (run: Run) => `${run.who}\n${run.project}`;
  const stillWorking = new Set(runs.filter((run) => run.status === "working").map(residentOf));
  const stillThere = new Set(runs.filter((run) => run.ended === null).map(residentOf));

  for (const run of runs) {
    const base = {
      project: run.project,
      agent: run.who,
      request: `crew-${run.id}`,
      details: CREW_LINE_DETAILS,
      demo: false,
    };
    add(feed, {
      ...base,
      step: "crew_at_work",
      what: `${nameOf(run.who)} is at work here`,
      status: "working",
      when: timeOf(run.started),
      id: `crew-${run.id}-working`,
    });

    const ending = endingOf(run, updated);
    if (ending === null || stillWorking.has(residentOf(run))) continue;
    if ("reason" in ending) {
      feed.refused.push({ row: null, problems: [ending] });
      continue;
    }
    if (ending.step === LEAVE_STEP && stillThere.has(residentOf(run))) continue;
    add(feed, { ...base, ...ending, when: timeOf(ending.when), id: `crew-${run.id}-${run.status}` });
  }

  feed.lines.sort((first, second) => Date.parse(first.when) - Date.parse(second.when));
  return feed;
}

function add(feed: CrewFeed, candidate: { [key: string]: JsonValue }) {
  const checked = checkFeedLine(candidate);
  if (checked.ok) feed.lines.push(checked.line);
  else feed.refused.push({ row: null, problems: checked.problems });
}

export class CrewFileError extends Error {
  constructor(message: string, cause: unknown) {
    super(message, { cause });
    this.name = "CrewFileError";
  }
}

/**
 * Reads the crew file at `crewFilePath` and gives its runs back as feed
 * lines. Only ever reads (H3). Throws `CrewFileError` when the file is
 * missing or can't be read as a crew file.
 */
export function readCrewFeed(path: string, claims: FolderClaims = { houses }): CrewFeed {
  let file: unknown;
  try {
    file = JSON.parse(readFileSync(path, "utf8"));
  } catch (cause) {
    throw new CrewFileError("The hub couldn't read build-board's crew file.", cause);
  }
  return translateCrewFile(file, claims);
}

/**
 * The projects in the crew file that no house claims, each with the folder a
 * run of it worked in (open runs first, then the latest in each history).
 * Only ever reads (H3); a missing
 * or odd file names none.
 */
export function crewProjectFolders(path: string | null, claims: FolderClaims = { houses }): { project: string; folder: string }[] {
  if (path === null) return [];
  let top: Fields | null;
  try {
    top = asFields(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return [];
  }
  const runs = [
    ...Object.values(asFields(top?.open) ?? {}),
    ...Object.values(asFields(top?.agents) ?? {}).flatMap((agent) => {
      const history = asFields(agent)?.history;
      return Array.isArray(history) ? [...history].reverse() : [];
    }),
  ];
  const folders = new Map<string, string>();
  for (const value of runs) {
    const run = asFields(value);
    if (run === null || !isName(run.project) || !isName(run.cwd)) continue;
    if (folders.has(run.project) || houseOfFolder(run.cwd, claims.houses, claims.home) !== null) continue;
    folders.set(run.project, run.cwd);
  }
  return [...folders].map(([project, folder]) => ({ project, folder }));
}
