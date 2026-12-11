import { readFileSync } from "node:fs";
import { CREW_FILE_DEFAULT, CREW_FILE_VARIABLE, houses, type WakeableHouseEntry } from "../../../config/houses";
import { checkFeedLine, type FeedProblem } from "../checker";
import { CREW_LINE_DETAILS } from "../crew-line";
import { LEAVE_STEP, type FeedLine, type FeedStatus, type JsonValue } from "../format";
import { houseOfFolder } from "./house-folders";

// The crew file that scripts/hub/crew-hook.mjs keeps (once build-board's),
// read and never written here (H3), turned into feed
// lines. Each crew run becomes a resident of the house named like its
// project: at work while the run is working, gone once it is done or failed.
// A run whose folder a house lists in `folders` belongs to that house, whatever
// build-board named its project.
// A run in a project without a house becomes lines too, under that project's
// name: the village sends its crew member to Main Street (`withoutHouse`). A run that doesn't say
// enough is refused, never guessed (H8). The run's task text is never copied:
// it can say anything, and the hub's answers end up on screens.

export { CREW_FEED_NAME, CREW_LINE_DETAILS, isCrewLine } from "../crew-line";

type Environment = Record<string, string | undefined>;

/** Where the crew file is: the setting, the hub's data/crew.json when unset, or null when set empty. */
export function crewFilePath(environment: Environment = process.env): string | null {
  const chosen = environment[CREW_FILE_VARIABLE];
  if (chosen === undefined) return CREW_FILE_DEFAULT;
  return chosen.trim() === "" ? null : chosen.trim();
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

// The last second of year 9999, the last a feed time can be written in. Past
// it the checker refuses the line, and far past it a date can't be written at all.
const LATEST_SECONDS = 253_402_300_799;

const isSeconds = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) > 0 && (value as number) <= LATEST_SECONDS;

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

  const residentOf = residentsOf(runs);
  const stillWorking = new Set(runs.filter((run) => run.status === "working").map(residentOf));
  const stillThere = new Set(runs.filter((run) => run.ended === null).map(residentOf));

  for (const run of runs) {
    // A run can't have started after the file was last written; a skewed clock would date it in the future, where the village can't see it.
    const started = updated === null ? run.started : Math.min(run.started, updated);
    const base = {
      project: run.project,
      agent: residentNameOf(residentOf(run)),
      request: `crew-${run.id}`,
      details: CREW_LINE_DETAILS,
      demo: false,
    };
    add(feed, {
      ...base,
      step: "crew_at_work",
      what: `${nameOf(run.who)} is at work here`,
      status: "working",
      when: timeOf(started),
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

/** How many copies of one crew member a house shows at once. */
export const MOST_COPIES_IN_A_HOUSE = 3;

/** The resident name of a crew member's copy, counted from 0: "hexx", "hexx 2", "hexx 3". */
export function copyName(who: string, copy: number): string {
  return copy === 0 ? who : `${who} ${copy + 1}`;
}

const residentNameOf = (resident: string) => resident.slice(resident.indexOf("\n") + 1);

/**
 * Which resident each run is, as "project\nresident name". Each copy of a
 * crew member working in one house at once is its own resident, up to
 * `MOST_COPIES_IN_A_HOUSE`. A run takes the first copy that is free when it
 * starts and keeps it until it ends, so a resident never changes name while
 * the village watches. More copies than that at once share the last one.
 */
function residentsOf(runs: readonly Run[]): (run: Run) => string {
  const byResident = new Map<Run, string>();
  const busyUntilByGroup = new Map<string, number[]>();
  const inStartOrder = [...runs].sort((first, second) => first.started - second.started || first.id.localeCompare(second.id));
  for (const run of inStartOrder) {
    const group = `${run.project}\n${run.who}`;
    const busyUntil = busyUntilByGroup.get(group) ?? [];
    busyUntilByGroup.set(group, busyUntil);
    const free = busyUntil.findIndex((until) => until <= run.started);
    const copy = free >= 0 ? free : Math.min(busyUntil.length, MOST_COPIES_IN_A_HOUSE - 1);
    const until = run.ended ?? Number.POSITIVE_INFINITY;
    busyUntil[copy] = free >= 0 || copy === busyUntil.length ? until : Math.max(busyUntil[copy], until);
    byResident.set(run, `${run.project}\n${copyName(run.who, copy)}`);
  }
  return (run) => byResident.get(run)!;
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
    throw new CrewFileError("The hub couldn't read the crew file.", cause);
  }
  return translateCrewFile(file, claims);
}
