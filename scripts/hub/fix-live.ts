// Puts one approved fix on the phone (step 179). The phone hub starts this
// after the owner's yes, apart from itself, because the hub is what gets
// restarted. It pins the fix, restarts the hub and checks it answers; if it
// doesn't, the version from before goes back. Then it brings the fix into the
// branch in the hub's folder, only when that can't touch the owner's own
// unsaved work. It never pushes.
//   node --import ./scripts/hub/find-typescript.ts scripts/hub/fix-live.ts <repo> <data folder> <fix id>

import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { changeFix, readFix } from "../../lib/hub/fix-chats";
import { markReport } from "../../lib/hub/issue-status";
import { needsYou, pinnedCommitOf } from "./fix-mode";
import { fixWorktreeOf } from "./fix-report";
import { commandRun, HUB_AGENT_LABEL, liveFolderOf, pinLiveCopy, type CommandRun } from "./hub-agent";
import { realGit, type GitRunner } from "./improve-round";
import { hostAndPort, PHONE_HOST, PHONE_PORT } from "./phone-api";

export const ANSWERS_WITHIN_MS = 40_000;
const LOOK_EVERY_MS = 1000;
/** A hub that starts and falls over answers once or twice, so it has to keep answering. */
const ANSWERS_IN_A_ROW = 3;

export type FixLiveDoors = {
  git: GitRunner;
  /** Runs launchctl, and git and tar for the pinned copy. */
  run: CommandRun;
  uid: number;
  hubAnswers: () => Promise<boolean>;
  wait: (ms: number) => Promise<void>;
  now: () => Date;
};

function gitSays(git: GitRunner, args: readonly string[], cwd: string): boolean {
  try {
    git(args, cwd);
    return true;
  } catch {
    return false;
  }
}

/** Backs out of a merge that stopped halfway; nothing to do when it never began. */
function abortMerge(git: GitRunner, folder: string): void {
  if (gitSays(git, ["rev-parse", "--verify", "--quiet", "MERGE_HEAD"], folder)) gitSays(git, ["merge", "--abort"], folder);
}

/** The fix with whatever the phone runs now merged in, made in the fix's own copy; null when the two clash. */
function onTopOfLive(git: GitRunner, worktree: string, commit: string, live: string): string | null {
  if (gitSays(git, ["merge-base", "--is-ancestor", live, commit], worktree)) return commit;
  if (git(["rev-parse", "HEAD"], worktree).trim() !== commit) return null;
  if (!gitSays(git, ["merge", "--no-edit", "--no-autostash", "-m", "Bring in what the phone runs", live], worktree)) {
    abortMerge(git, worktree);
    return null;
  }
  return git(["rev-parse", "HEAD"], worktree).trim();
}

const namesIn = (output: string) => output.split("\0").filter((name) => name !== "");

/**
 * Merges the fix into the branch checked out in `repo`, and answers whether
 * it's in there now. It only starts a merge that is already known to be clean
 * and to leave every file with unsaved changes alone.
 */
export function mergeIntoBranch(git: GitRunner, repo: string, commit: string): boolean {
  try {
    if (gitSays(git, ["merge-base", "--is-ancestor", commit, "HEAD"], repo)) return true;
    if (!gitSays(git, ["symbolic-ref", "--quiet", "HEAD"], repo)) return false;
    if (gitSays(git, ["rev-parse", "--verify", "--quiet", "MERGE_HEAD"], repo)) return false;
    if (namesIn(git(["diff", "--cached", "--name-only", "-z"], repo)).length > 0) return false;
    const brought = namesIn(git(["diff", "--name-only", "--no-renames", "-z", `HEAD...${commit}`], repo));
    const unsaved = new Set(namesIn(git(["diff", "--name-only", "-z"], repo)));
    if (brought.some((name) => unsaved.has(name))) return false;
    // git overwrites a file it was told to ignore without a word, so a new file must not be there yet.
    const added = namesIn(git(["diff", "--name-only", "--no-renames", "--diff-filter=A", "-z", `HEAD...${commit}`], repo));
    if (added.some((name) => existsSync(join(repo, name)) && !gitSays(git, ["ls-files", "--error-unmatch", "--", name], repo))) return false;
    if (!gitSays(git, ["merge-tree", "--write-tree", "HEAD", commit], repo)) return false;
    if (gitSays(git, ["merge", "--no-edit", "--no-autostash", "-m", "Merge a fix from the phone", commit], repo)) return true;
    abortMerge(git, repo);
    return false;
  } catch {
    return false;
  }
}

async function restartedAndAnswers(doors: FixLiveDoors): Promise<boolean> {
  // kickstart -k ends the old hub before it starts the new one, so whatever answers after it is the new one.
  if (!doors.run("launchctl", ["kickstart", "-k", `gui/${doors.uid}/${HUB_AGENT_LABEL}`]).ok) return false;
  return keepsAnswering(doors);
}

async function keepsAnswering(doors: FixLiveDoors): Promise<boolean> {
  let inARow = 0;
  for (let waited = 0; waited < ANSWERS_WITHIN_MS; waited += LOOK_EVERY_MS) {
    await doors.wait(LOOK_EVERY_MS);
    inARow = (await doors.hubAnswers()) ? inARow + 1 : 0;
    if (inARow >= ANSWERS_IN_A_ROW) return true;
  }
  return false;
}

/** Whether the phone's hub answers now, with its pages and its calls (which turn an unpaired caller away). */
async function phoneHubAnswers(): Promise<boolean> {
  const hub = `http://${hostAndPort(PHONE_HOST, PHONE_PORT)}`;
  try {
    const [page, call] = await Promise.all(["/page-version", "/api/fixes"].map((path) => fetch(`${hub}${path}`, { signal: AbortSignal.timeout(3000) })));
    return page.status === 200 && call.status === 401;
  } catch {
    return false;
  }
}

/** Puts the version from before back, and answers how that went in the owner's words. */
async function wentBackWords(repo: string, before: string, doors: FixLiveDoors): Promise<string> {
  if (pinnedCommitOf(repo) === before) return "The hub couldn't make the new version, so your phone still runs the one before. Say \"try again\" or drop it.";
  let isBack = false;
  try {
    pinLiveCopy(repo, before, liveFolderOf(repo), doors.run);
    // When launchctl itself is what failed, the hub from before may never have stopped, so what counts is whether it answers.
    isBack = (await restartedAndAnswers(doors)) || (await keepsAnswering(doors));
  } catch (problem) {
    console.error(problem instanceof Error ? problem.message : String(problem));
  }
  return isBack
    ? "The app didn't start with this fix in it, so your phone is back on the version before. Tell Hexx to look at why it didn't start, or drop it."
    : "The app didn't start with this fix in it, and the version before isn't answering yet either. The hub on your Mac needs a look.";
}

export async function putFixLive({ repo, dataFolder, id }: { repo: string; dataFolder: string; id: string }, doors: FixLiveDoors): Promise<void> {
  const fix = readFix(dataFolder, id);
  if (fix === null || fix.state !== "going-live" || fix.commit === null) return;
  const before = pinnedCommitOf(repo);
  if (before === null) {
    needsYou(dataFolder, id, "The hub couldn't tell which version your phone runs, so it changed nothing.", doors.now());
    return;
  }
  let commit: string | null = null;
  try {
    commit = onTopOfLive(doors.git, fixWorktreeOf(repo, id), fix.commit, before);
  } catch (problem) {
    console.error(problem instanceof Error ? problem.message : String(problem));
  }
  if (commit === null) {
    needsYou(dataFolder, id, "This clashes with something newer on your phone, so it didn't go on. Drop it and report it again, and Hexx fixes it on the newer version.", doors.now());
    return;
  }
  changeFix(dataFolder, id, { commit }, doors.now());

  let isUp = false;
  try {
    pinLiveCopy(repo, commit, liveFolderOf(repo), doors.run);
    isUp = await restartedAndAnswers(doors);
  } catch (problem) {
    console.error(problem instanceof Error ? problem.message : String(problem));
  }
  if (!isUp) {
    needsYou(dataFolder, id, await wentBackWords(repo, before, doors), doors.now());
    return;
  }

  changeFix(dataFolder, id, { state: "live", note: "It's on your phone.", inBranch: false }, doors.now());
  markReport(dataFolder, id, "fixed", "It's on your phone.", doors.now(), commit.slice(0, 7));
  const inBranch = mergeIntoBranch(doors.git, repo, commit);
  changeFix(dataFolder, id, { inBranch, note: inBranch ? "It's on your phone." : "It's on your phone. It still has to be added to the project's main copy on your Mac." }, doors.now());
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [repo, dataFolder, id] = process.argv.slice(2);
  if (repo === undefined || dataFolder === undefined || id === undefined || process.getuid === undefined) {
    console.error("fix-live needs the repo, the data folder and a fix's id, on macOS.");
    process.exitCode = 1;
  } else {
    await putFixLive({ repo, dataFolder, id }, { git: realGit, run: commandRun, uid: process.getuid(), hubAnswers: phoneHubAnswers, wait: (ms) => new Promise((done) => setTimeout(done, ms)), now: () => new Date() });
  }
}
