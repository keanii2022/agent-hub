import { dirname, join } from "node:path";
import { jsonLinesOf } from "./capped-log";
import { ownerLogOf, ownerUsageOf, type OwnerUsage } from "./owner-log";

// The hub's training log (step 113): how each run went, so the crew can see
// what the hub is good and bad at. Asks, answers, waits and run starts are
// already in the diary (data/hub-events.jsonl, scripts/hub/hub-events.ts), so
// they aren't written twice: data/hub-log.jsonl only adds how each run ended
// (written by the carrier, scripts/hub/carry-chat.mjs), and the reader here
// weaves both files into one log.

const DAY_MS = 24 * 60 * 60 * 1000;
export const REPORT_LOOKS_BACK_MS = 30 * DAY_MS;

export type RunOutcome = "ok" | "failed" | "timed_out" | "stopped";

export type HubLogEntry = {
  at: string;
  kind: string;
  project?: string;
  words?: string;
  job?: string;
  outcome?: RunOutcome;
  durationMs?: number;
  waitedMs?: number;
  /** The run's own cost. Lines without `sessionCostUsd` were written before step P1 and hold the session's running total here instead. */
  costUsd?: number;
  /** claude's total for the whole session so far, kept so the next resumed run's own cost can be worked out. */
  sessionCostUsd?: number;
  sessionId?: string;
  error?: string;
};

/** What the carrier needs to log a run's end: the log file, and the run's project and kind of job. */
export type HubLogPlace = { file: string; project: string; job: string };

/** The hub's data folder, where its chat notes (`chatsFolder`) live. */
export function hubDataFolderOf(chatsFolder: string): string {
  return dirname(chatsFolder);
}

export function hubLogFileOf(dataFolder: string): string {
  return join(dataFolder, "hub-log.jsonl");
}

export function hubLogPlaceOf(chatsFolder: string, project: string, job: string): HubLogPlace {
  return { file: hubLogFileOf(hubDataFolderOf(chatsFolder)), project, job };
}

/** Jobs that start a new session every run, so their total was always their own. */
const FRESH_SESSION_JOBS = new Set(["improve round", "report fix"]);

/**
 * Old run ends logged claude's session total as the run's cost, so a resumed
 * session counted everything before it again. Their own cost is the rise
 * since the last run of the same project and job; a total that dropped means
 * a new session began, so it counts whole. Newer lines are already per run.
 */
export function perRunCostsOf(entries: readonly HubLogEntry[]): HubLogEntry[] {
  const lastTotal = new Map<string, number>();
  return entries.map((entry) => {
    if (entry.kind !== "run_finished" || typeof entry.costUsd !== "number" || typeof entry.sessionCostUsd === "number") return entry;
    if (FRESH_SESSION_JOBS.has(entry.job ?? "")) return entry;
    const key = `${entry.project ?? ""}\n${entry.job ?? ""}`;
    const before = lastTotal.get(key);
    lastTotal.set(key, entry.costUsd);
    return before === undefined || entry.costUsd < before ? entry : { ...entry, costUsd: entry.costUsd - before };
  });
}

/** The diary and the run ends since `since`, oldest first, each run with its own cost. */
export function hubLogOf(dataFolder: string, since: Date): HubLogEntry[] {
  const runEnds = perRunCostsOf(jsonLinesOf<HubLogEntry>(hubLogFileOf(dataFolder), new Date(0)).sort((one, other) => one.at.localeCompare(other.at))).filter((entry) => Date.parse(entry.at) > since.getTime());
  return [...jsonLinesOf<HubLogEntry>(join(dataFolder, "hub-events.jsonl"), since), ...runEnds].sort((one, other) => one.at.localeCompare(other.at));
}

export type JobRecord = { job: string; runs: number; ok: number; failed: number; timedOut: number; stopped: number; successRate: number | null; averageMs: number; costUsd: number };
export type Counted = { words: string; count: number; lastAt: string };
export type Wait = { project: string; words: string; waitedMs: number; at: string };
export type HubHealth = { jobs: JobRecord[]; failures: Counted[]; longestWaits: Wait[]; approvals: { asked: number; answered: number; timedOut: number }; costUsd: number };

const FAILURES_LISTED = 5;
const WAITS_LISTED = 5;

/** Numbers and ids differ run to run; without them the same failure counts as one. */
const failureKeyOf = (words: string) => words.split("\n")[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, "…").replace(/\d+/g, "#").trim().slice(0, 120);

export function countedOf(pairs: readonly { words: string; at: string }[], most: number): Counted[] {
  const counts = new Map<string, Counted>();
  for (const { words, at } of pairs) {
    const seen = counts.get(words);
    counts.set(words, { words, count: (seen?.count ?? 0) + 1, lastAt: seen === undefined || at > seen.lastAt ? at : seen.lastAt });
  }
  return [...counts.values()].sort((one, other) => other.count - one.count || other.lastAt.localeCompare(one.lastAt)).slice(0, most);
}

/** What went well and what didn't: success per kind of job (an owner's Stop isn't a failure), the commonest failures, the longest waits on the owner. */
export function hubHealthOf(entries: readonly HubLogEntry[]): HubHealth {
  const jobs = new Map<string, JobRecord & { totalMs: number }>();
  for (const entry of entries) {
    if (entry.kind !== "run_finished" || entry.outcome === undefined) continue;
    const job = entry.job ?? "run";
    const record = jobs.get(job) ?? { job, runs: 0, ok: 0, failed: 0, timedOut: 0, stopped: 0, successRate: null, averageMs: 0, costUsd: 0, totalMs: 0 };
    record.runs += 1;
    if (entry.outcome === "ok") record.ok += 1;
    else if (entry.outcome === "failed") record.failed += 1;
    else if (entry.outcome === "timed_out") record.timedOut += 1;
    else record.stopped += 1;
    record.totalMs += entry.durationMs ?? 0;
    record.costUsd += entry.costUsd ?? 0;
    jobs.set(job, record);
  }
  const failures = entries.flatMap((entry) => {
    if (entry.kind === "run_finished" && entry.outcome === "failed") return [{ words: `${entry.job ?? "run"}: ${failureKeyOf(entry.error ?? "ended with an error")}`, at: entry.at }];
    if (entry.kind === "run_finished" && entry.outcome === "timed_out") return [{ words: `${entry.job ?? "run"}: ran out of time`, at: entry.at }];
    if (entry.kind === "timed_out") return [{ words: `approval timed out: ${failureKeyOf(entry.words ?? "")}`, at: entry.at }];
    return [];
  });
  const waits = entries
    .filter((entry) => entry.kind === "answered" && typeof entry.waitedMs === "number")
    .map((entry) => ({ project: entry.project ?? "?", words: (entry.words ?? "").slice(0, 120), waitedMs: entry.waitedMs as number, at: entry.at }))
    .sort((one, other) => other.waitedMs - one.waitedMs)
    .slice(0, WAITS_LISTED);
  const records = [...jobs.values()].map(({ totalMs, ...record }) => {
    const finished = record.runs - record.stopped;
    return { ...record, successRate: finished === 0 ? null : record.ok / finished, averageMs: Math.round(totalMs / record.runs) };
  });
  const count = (kind: string) => entries.filter((entry) => entry.kind === kind).length;
  return {
    jobs: records.sort((one, other) => other.runs - one.runs),
    failures: countedOf(failures, FAILURES_LISTED),
    longestWaits: waits,
    approvals: { asked: count("asked"), answered: count("answered"), timedOut: count("timed_out") },
    costUsd: records.reduce((sum, record) => sum + record.costUsd, 0),
  };
}

export type HubReport = { since: string; health: HubHealth; usage: OwnerUsage };

/** The whole report the phone shows and the crew reads: the hub's health and how the owner uses the phone. */
export function hubReportOf(dataFolder: string, phoneFolder: string, now: Date = new Date()): HubReport {
  const since = new Date(now.getTime() - REPORT_LOOKS_BACK_MS);
  return { since: since.toISOString(), health: hubHealthOf(hubLogOf(dataFolder, since)), usage: ownerUsageOf(ownerLogOf(dataFolder, since), phoneFolder) };
}

const DIGEST_LETTERS_AT_MOST = 3000;
const percent = (rate: number) => `${Math.round(rate * 100)}%`;
const minutes = (ms: number) => (ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.round(ms / 60_000)} min`);

/** The report as a few plain lines for a crew prompt; empty when nothing was logged yet. */
export function hubDigestOf(report: HubReport): string {
  const { health, usage } = report;
  const strong = health.jobs.filter((job) => job.successRate !== null && job.successRate >= 0.9 && job.runs - job.stopped >= 3);
  const weak = health.jobs.filter((job) => job.successRate !== null && job.successRate < 0.7 && job.runs - job.stopped >= 2);
  const lines = [
    ...(health.jobs.length === 0 ? [] : ["Runs by kind (success, average time):", ...health.jobs.map((job) => `- ${job.job}: ${job.runs} runs, ${job.successRate === null ? "none finished" : percent(job.successRate)} ok, ${minutes(job.averageMs)}`)]),
    ...(strong.length === 0 ? [] : [`Strong: ${strong.map((job) => job.job).join(", ")}.`]),
    ...(weak.length === 0 ? [] : [`Weak: ${weak.map((job) => job.job).join(", ")}.`]),
    ...(health.failures.length === 0 ? [] : ["Commonest failures:", ...health.failures.map((failure) => `- ${failure.count}× ${failure.words}`)]),
    ...(health.longestWaits.length === 0 ? [] : ["Longest waits on the owner:", ...health.longestWaits.map((wait) => `- ${minutes(wait.waitedMs)} ${wait.project}: ${wait.words}`)]),
    ...(usage.used.length === 0 ? [] : ["Phone buttons used most:", ...usage.used.slice(0, 8).map((button) => `- ${button.count}× ${button.label}`)]),
    ...(usage.neverUsed.length === 0 || usage.used.length === 0 ? [] : [`Phone buttons never used: ${usage.neverUsed.map((button) => button.label).join(", ")}.`]),
    ...(usage.typedOften.length === 0 ? [] : ["Things the owner keeps typing (could be a button):", ...usage.typedOften.map((phrase) => `- ${phrase.count}× "${phrase.words}"`)]),
  ];
  if (lines.length === 0) return "";
  return ["How the hub is doing and how the owner uses it (last 30 days, data/hub-log.jsonl and data/owner-log.jsonl). Fix the weak spots, make the strong ones cheaper, and turn what the owner keeps typing into buttons:", ...lines].join("\n").slice(0, DIGEST_LETTERS_AT_MOST);
}
