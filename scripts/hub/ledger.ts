import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { LedgerRow } from "../../lib/village/ledger";
import {
  planFoldersOf,
  projectPlanOf,
  type HousePlans,
  type ProjectPlan,
} from "../../app/api/clipboard/plans-on-disk";

// The ledger's rows: one per house on the street, in street order, with its
// step bar from the hub's plan reader and how many commits its repo got today.
// Only the widget's refresh reads it: the web hub's code never starts a process (H11).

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
export function readLedger(places: HousePlans, countCommits: CommitCounter = commitsToday): LedgerRow[] {
  const counted = new Map<string, number | null>();
  const commitsIn = (folder: string) => {
    if (!counted.has(folder)) counted.set(folder, countCommits(folder));
    return counted.get(folder) ?? null;
  };

  return places.houses.flatMap((house) => {
    if ("forSale" in house) return [];
    const folder = houseFolderOf(house.project, planFoldersOf(house, places));
    return [{ project: house.project, steps: stepsOf(house.project, folder), commitsToday: folder === null ? null : commitsIn(folder) }];
  });
}
