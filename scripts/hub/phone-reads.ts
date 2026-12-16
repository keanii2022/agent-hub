// The phone's read-only sheets (step 73): the ledger (every house's plan
// progress and today's commits) and one house's whole plan. Answers only by
// project name, and only for houses on the street; nothing here sends a folder
// or a file path to the phone.

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { planFoldersOf, projectPlanOf } from "../../lib/hub/plans-on-disk";
import { plansFolderFrom, type PlanStep } from "../../lib/village/clipboard";
import { isForSale } from "../../lib/village/houses";
import { readLedger } from "./ledger";
import { phoneArtReadOf } from "./phone-art";
import { phoneShelfReadOf } from "./phone-shelf";
import { phonePulseReadOf } from "./pulse";
import type { ChatDesk } from "./talk-to-house";
import { crewWindowOf } from "./window-budget";

export const PLAN_STEPS_AT_MOST = 200;
export const STEP_TITLE_LETTERS_AT_MOST = 120;
const STEP_NUMBER_LETTERS_AT_MOST = 12;
export const COMMITS_LISTED_AT_MOST = 20;
export const COMMIT_LETTERS_AT_MOST = 80;
export const LEDGER_PROJECTS_AT_MOST = 50;
const GIT_WAITS_AT_MOST_MS = 2000;
/** Next is what the chat's plan card calls next: the first two steps not started. */
const NEXT_AT_MOST = 2;

export type PhoneStepStatus = "done" | "now" | "to try" | "next" | "not started";
export type PhoneStep = { number: string; title: string; status: PhoneStepStatus };
export type PhonePlan = { project: string; steps: PhoneStep[]; more: number };
export type PhoneLedgerRow = { project: string; steps: { done: number; total: number } | null; waiting: number; commitsToday: number | null; commits: string[] };

const isMergeSubject = (subject: string) => /^Merge (branch|remote-tracking branch|pull request) /.test(subject);

const trimmed = (words: string, most: number) => (words.length > most ? `${words.slice(0, most - 1).trimEnd()}…` : words);

/** Today's commit subjects in the repo at `folder`, newest first, like the ledger's count: null when it isn't a repo or git couldn't say. */
export function commitSubjectsToday(folder: string): string[] | null {
  if (!existsSync(join(folder, ".git"))) return null;
  try {
    const log = execFileSync("git", ["--no-pager", "-C", folder, "log", "--since=midnight", "--format=%s"], {
      encoding: "utf8",
      timeout: GIT_WAITS_AT_MOST_MS,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return log.split("\n").filter((line) => line.trim() !== "");
  } catch {
    return null;
  }
}

/** The ledger as the widget reads it, with each house's newest commit subjects for the phone. */
export function phoneLedgerOf(desk: ChatDesk, subjectsOf: (folder: string) => string[] | null = commitSubjectsToday): PhoneLedgerRow[] {
  const places = { plansFolder: plansFolderFrom(desk.environment), hubFolder: process.cwd(), houses: desk.houses };
  const subjectsIn = new Map<string, string[] | null>();
  const rows = readLedger(places, (folder) => {
    const subjects = subjectsOf(folder)?.filter((subject) => !isMergeSubject(subject)) ?? null;
    subjectsIn.set(folder, subjects);
    return subjects?.length ?? null;
  });
  return rows.slice(0, LEDGER_PROJECTS_AT_MOST).map((row) => {
    const house = desk.houses.find((each) => !isForSale(each) && each.project === row.project);
    // readLedger counts one folder per house; it is the first of the house's folders that got counted.
    const folder = house === undefined || isForSale(house) ? undefined : planFoldersOf(house, places).find((each) => subjectsIn.has(each));
    const subjects = folder === undefined ? [] : (subjectsIn.get(folder) ?? []);
    const streetHouse = desk.street.find((each) => each.project === row.project);
    const plan = streetHouse?.folder === undefined ? "missing" : projectPlanOf(row.project, streetHouse.folder).plan;
    return {
      project: row.project,
      steps: row.steps,
      waiting: typeof plan === "string" ? 0 : plan.steps.filter((step) => step.state === "waiting").length,
      commitsToday: row.commitsToday,
      commits: subjects.slice(0, COMMITS_LISTED_AT_MOST).map((subject) => trimmed(subject, COMMIT_LETTERS_AT_MOST)),
    };
  });
}

function statusesOf(steps: readonly PlanStep[]): PhoneStepStatus[] {
  let nextLeft = NEXT_AT_MOST;
  return steps.map(({ state }) => {
    if (state === "done") return "done";
    if (state === "current") return "now";
    if (state === "waiting") return "to try";
    if (nextLeft === 0) return "not started";
    nextLeft -= 1;
    return "next";
  });
}

/** Every step of a street house's plan, titles trimmed and at most PLAN_STEPS_AT_MOST; null when the house isn't on the street. */
export function phonePlanOf(desk: ChatDesk, project: string): PhonePlan | null {
  const house = desk.street.find((each) => each.project === project);
  if (house === undefined) return null;
  const { plan } = house.folder === undefined ? { plan: "missing" as const } : projectPlanOf(project, house.folder);
  const steps = typeof plan === "string" ? [] : plan.steps;
  const statuses = statusesOf(steps);
  return {
    project,
    steps: steps.slice(0, PLAN_STEPS_AT_MOST).map((step, at) => ({
      number: trimmed(step.number, STEP_NUMBER_LETTERS_AT_MOST),
      title: trimmed(step.name, STEP_TITLE_LETTERS_AT_MOST),
      status: statuses[at] ?? "not started",
    })),
    more: Math.max(0, steps.length - PLAN_STEPS_AT_MOST),
  };
}

/** The status and body for a read this file answers, or null when the call is someone else's. Call only after the pairing cookie is checked. */
export function phoneReadOf(method: string, path: string, desk: () => ChatDesk): [number, unknown] | null {
  if (method !== "GET") return null;
  if (path === "/api/ledger") {
    const now = desk();
    return [200, { projects: phoneLedgerOf(now), crewWindow: crewWindowOf(now.chatsFolder, now.now) }];
  }
  if (path === "/api/shelf") return phoneShelfReadOf(desk().environment);
  if (path === "/api/pulse") return phonePulseReadOf(desk().chatsFolder);
  if (path === "/api/art") return phoneArtReadOf(desk());
  const [, , houses, project, what, ...more] = path.split("/");
  if (houses !== "houses" || what !== "plan" || more.length > 0 || project === undefined || project === "") return null;
  const name = decodeURIComponent(project);
  const plan = phonePlanOf(desk(), name);
  return plan === null ? [404, { reason: "That house isn't on the street." }] : [200, plan];
}
