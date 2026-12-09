import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { LedgerRow } from "../../lib/village/ledger";
import {
  planFoldersOf,
  projectFoldersOf,
  projectPlanOf,
  type HousePlans,
  type ProjectPlan,
} from "../../app/api/clipboard/plans-on-disk";

// The ledger's rows: every project the hub knows of, with its step bar from
// the hub's plan reader and how many commits its repo got today. Projects come
// from the plans folder (or just this hub), the houses, the crew file's
// projects without a house, and any other project the village heard of.
// Only the widget's refresh reads it: the web hub's code never starts a process (H11).

export type LedgerPlaces = HousePlans & {
  /** Projects without a house that build-board's crew file names, with the folder each worked in. */
  crewProjects: readonly { project: string; folder: string }[];
  /** Any other project the village heard of; with no folder it gets a row with nothing on it. */
  otherProjects?: readonly string[];
};

export type CommitCounter = (folder: string) => number | null;

const GIT_WAITS_AT_MOST_MS = 2000;

/**
 * Today's commits in the repo at `folder`, counted like `git log --since=midnight --oneline`.
 * Read only, run without a shell. A folder that isn't a repo's own top, a slow
 * git or any failure counts as null: the row shows no count, never an error.
 */
export function commitsToday(folder: string): number | null {
  // Only a repo's own top folder: a plain folder inside another repo would otherwise count that repo's commits.
  if (!existsSync(join(folder, ".git"))) return null;
  try {
    const log = execFileSync("git", ["--no-pager", "-C", folder, "log", "--since=midnight", "--oneline"], {
      encoding: "utf8",
      timeout: GIT_WAITS_AT_MOST_MS,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return log.split("\n").filter((line) => line.trim() !== "").length;
  } catch {
    return null;
  }
}

const hasSteps = ({ plan }: ProjectPlan) => typeof plan !== "string" && plan.steps.length > 0;

/** Where a house's plan is, tried the way its whiteboard tries them; the first place when none has steps. */
function houseFolderOf(project: string, folders: readonly string[]): string | null {
  return folders.find((folder) => hasSteps(projectPlanOf(project, folder))) ?? folders[0] ?? null;
}

function stepsOf(project: string, folder: string | null): LedgerRow["steps"] {
  if (folder === null) return null;
  const { plan } = projectPlanOf(project, folder);
  if (typeof plan === "string" || plan.steps.length === 0) return null;
  return { done: plan.steps.filter((step) => step.state === "done").length, total: plan.steps.length };
}

/** The ledger, read fresh. Each folder's commits are counted once per read, however many projects share it. */
export function readLedger(places: LedgerPlaces, countCommits: CommitCounter = commitsToday): LedgerRow[] {
  const folders = new Map<string, string | null>();
  const add = (project: string, folder: string | null) => {
    if (!folders.has(project)) folders.set(project, folder);
  };

  for (const { project, folder } of projectFoldersOf(places).projects) add(project, folder);
  for (const house of places.houses) {
    if ("forSale" in house) continue;
    add(house.project, houseFolderOf(house.project, planFoldersOf(house, places)));
  }
  for (const { project, folder } of places.crewProjects) {
    if (basename(folder).toLowerCase() !== "private") add(project, resolve(folder));
  }
  for (const project of places.otherProjects ?? []) add(project, null);

  const counted = new Map<string, number | null>();
  const commitsIn = (folder: string) => {
    if (!counted.has(folder)) counted.set(folder, countCommits(folder));
    return counted.get(folder) ?? null;
  };

  return [...folders]
    .sort(([first], [second]) => first.toLowerCase().localeCompare(second.toLowerCase()))
    .map(([project, folder]) => ({
      project,
      steps: stepsOf(project, folder),
      commitsToday: folder === null ? null : commitsIn(folder),
    }));
}
