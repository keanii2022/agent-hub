import { hubLogOf, REPORT_LOOKS_BACK_MS } from "./hub-log";
import { recentMoves } from "../money/lanes";

/** What a ring project's light shows: when the job going right now started, and when the last one ended well. */
export type RingActivity = { runningSince: string | null; doneAt: string | null };

/** A crew-clock job, as much of it as a project's light needs. */
export type RunningJob = { startedAt: string; job: { kind: string; project?: string; script?: string } };

export type RingActivityInput = {
  project: string;
  /** The clock's job, already checked to still be alive; null when none is. */
  running: RunningJob | null;
  /** When this project's own /parallel run started, if one is going. */
  parallelSince: string | null;
  /** Good endings only: a run that failed or was stopped never lights a project as done. */
  finishedAt: readonly string[];
  /** The clock script that is this project's whole job (the money crew's runs name no project). */
  ownScript: string | null;
};

const latestOf = (times: readonly string[]) => times.reduce<string | null>((latest, time) => (latest === null || time > latest ? time : latest), null);

export function ringActivityOf({ project, running, parallelSince, finishedAt, ownScript }: RingActivityInput): RingActivity {
  const job = running?.job;
  const clockIsOnIt = job !== undefined && (job.project === project || (job.kind === "script" && ownScript !== null && job.script === ownScript));
  return { runningSince: clockIsOnIt ? (running as RunningJob).startedAt : parallelSince, doneAt: latestOf(finishedAt) };
}

/** Every project's good endings of the last month, from the hub's own log. */
export function goodEndingsIn(dataFolder: string, now: Date): Map<string, string[]> {
  const endings = new Map<string, string[]>();
  for (const { kind, project, outcome, at } of hubLogOf(dataFolder, new Date(now.getTime() - REPORT_LOOKS_BACK_MS))) {
    if (kind !== "run_finished" || project === undefined || outcome !== "ok") continue;
    endings.set(project, [...(endings.get(project) ?? []), at]);
  }
  return endings;
}

const MOVES_LOOKED_AT = 30;

/** The money crew logs its runs in its own folder; a run that couldn't finish is in there too, marked not ok. */
export function goodMoneyEndingsIn(moneyFolder: string): string[] {
  return recentMoves(moneyFolder, MOVES_LOOKED_AT).filter((move) => move.ok).map((move) => move.at);
}
