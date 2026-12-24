import { existsSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { stepsBeforeLater } from "../../lib/hub/plans-on-disk";
import { newlyDoneIn, type FinishedStep } from "../../lib/hub/project-lines";
import type { PlanStep } from "../../lib/village/clipboard";
import { asyncCommandRunner, type AsyncCommandRunner } from "./chat-status";

// When a project's newest finished step was finished: the commit that first
// marks it done in the plan. Git is only read, never written (H3).

const COMMITS_LOOKED_AT = 60;
const LOOKING_TAKES_AT_MOST_MS = 5000;
/** The phone's panel waits this long for a date; a slower look finishes on its own and shows on the next read. */
const PANEL_WAITS_AT_MOST_MS = 800;
/** Committing a plan doesn't change its file, so a look that found no date is tried again after this. */
const NO_DATE_KEPT_MS = 60_000;

export type PlanPlace = { folder: string; path: string; steps: readonly PlanStep[] };

/** The newest finished step and when; null when git can't say. A step ticked but not committed yet has no date. */
export async function finishedStepIn({ folder, path, steps }: PlanPlace, run: AsyncCommandRunner = asyncCommandRunner): Promise<FinishedStep | null> {
  // Only a repo's own top folder: a plain folder inside another repo would otherwise be dated by that repo.
  if (!existsSync(join(folder, ".git"))) return null;
  const plan = relative(folder, path);
  const giveUpAt = Date.now() + LOOKING_TAKES_AT_MOST_MS;
  const log = await run("git", ["--no-optional-locks", "--no-pager", "log", `-n${COMMITS_LOOKED_AT}`, "--format=%H %cI", "--", plan], folder);
  if (log === null) return null;
  let newer = steps;
  let newerAt: string | null = null;
  for (const line of log.split("\n").filter((each) => each !== "")) {
    if (Date.now() > giveUpAt) return null;
    const [commit, committedAt] = line.split(" ") as [string, string];
    const text = await run("git", ["--no-optional-locks", "cat-file", "blob", `${commit}:./${plan}`], folder);
    if (text === null) return null;
    const older = stepsBeforeLater(text);
    // Before this the plan was written some other way, so it can't say what was done.
    if (older.length === 0) return null;
    const finished = newlyDoneIn(newer, older).at(-1);
    if (finished !== undefined) return { number: finished.number, name: finished.name, at: newerAt };
    newer = older;
    newerAt = committedAt;
  }
  return null;
}

type Look = { stamp: string; lookedAt: number; finished: FinishedStep | null; looking: Promise<void> | null };
const looks = new Map<string, Look>();

/** finishedStepIn, looked up again only once the plan file changes, and never holding the panel up for long. */
export async function finishedStepOf(place: PlanPlace, run: AsyncCommandRunner = asyncCommandRunner, now: () => number = Date.now): Promise<FinishedStep | null> {
  const facts = statSync(place.path, { throwIfNoEntry: false });
  if (facts === undefined) return null;
  const stamp = `${facts.size}@${facts.mtimeMs}`;
  let look = looks.get(place.path);
  const isStale = look?.looking === null && look.finished?.at == null && now() - look.lookedAt > NO_DATE_KEPT_MS;
  if (look === undefined || look.stamp !== stamp || isStale) {
    const fresh: Look = { stamp, lookedAt: now(), finished: null, looking: null };
    fresh.looking = finishedStepIn(place, run)
      .then((finished) => {
        fresh.finished = finished;
      })
      .catch(() => undefined)
      .finally(() => {
        fresh.looking = null;
      });
    looks.set(place.path, fresh);
    look = fresh;
  }
  if (look.looking !== null) {
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([look.looking, new Promise((done) => (timer = setTimeout(done, PANEL_WAITS_AT_MOST_MS)))]);
    clearTimeout(timer);
  }
  return look.finished;
}
