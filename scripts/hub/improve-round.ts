// Improvement rounds (step 67): once a house's plan is all done and nothing waits
// on the owner, the crew keeps going on its own in a side branch,
// meta/<project>-next, checked out in a worktree under the project's
// .claude/worktrees/ (never in the project's own folder, never main). One round
// builds, tries to break it, fixes, polishes and suggests what to add and cut,
// commits locally and appends a few plain lines to IMPROVEMENTS.md at the
// worktree's root: the running log that answers "what are you working on".
// The owner merges, cherry-picks or tosses the branch; a round never merges or
// pushes, and never waits on an approval: it runs with no permission tool, so
// anything its rule doesn't allow is simply refused and noted in the log.

import { hubEventsSince, type HubEvent } from "./hub-events";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { CREW_MISSION } from "../../config/crew-mission";
import type { HouseChatRule } from "../../config/houses";
import { crewChatRuleIn } from "../../lib/hub/crew-rules";
import { hubDataFolderOf, hubDigestOf, hubLogPlaceOf, hubReportOf } from "../../lib/hub/hub-log";
import { projectPlanOf } from "../../lib/hub/plans-on-disk";
import { isForSale } from "../../lib/village/houses/list";
import { folderGateSettingsOf } from "./folder-gate-settings";
import { houseNotePath } from "./house-notes";
import { notebookBlockOf } from "./crew-notebook";
import {
  PARALLEL_TIMEOUT_MS,
  PERMISSION_PROMPT_TOOL,
  carrierTokenOf,
  chatEnvironment,
  chatOfHouse,
  isRunning,
  leftByRun,
  mcpConfigFor,
  parallelRuleOf,
  readJson,
  readText,
  writeWhole,
  type ChatDesk,
  type EndedChat,
  type LeftByRun,
} from "./talk-to-house";
import { clockWordsOf, crewPausedWords, crewWindowOf, rememberWindowUse } from "./window-budget";

export const IMPROVEMENTS_FILE = "IMPROVEMENTS.md";
/** Same variable the mail crew reads: projects listed there never get a round. */
export const FROZEN_PROJECTS_VARIABLE = "HUB_FROZEN_PROJECTS";
// learn-rag-temp (2026-12-21, Keani: "keep this out of the hubs hands"): Keani builds it by hand to learn, so the crew never builds or rounds it.
const ALWAYS_FROZEN = ["data-operations", "learn-rag-temp"];
/** A project's name ends up in a branch name and a folder name, so only plain ones get a round. */
const PLAIN_PROJECT = /^[a-z0-9][a-z0-9._-]*$/i;

/** On top of the Parallel rule: a round's work stays on its own branch, on this machine. */
export const ROUND_DISALLOWED_TOOLS = [
  "Bash(git push:*)",
  "Bash(git merge:*)",
  "Bash(git rebase:*)",
  "Bash(git reset:*)",
  "Bash(git checkout:*)",
  "Bash(git switch:*)",
  "Bash(git cherry-pick:*)",
] as const;

export function roundBranchOf(project: string): string {
  return `meta/${project}-next`;
}

export function roundWorktreeOf(folder: string, project: string): string {
  return join(folder, ".claude", "worktrees", `meta-${project}-next`);
}

export function frozenProjects(environment: Record<string, string | undefined> = process.env): Set<string> {
  const listed = (environment[FROZEN_PROJECTS_VARIABLE] ?? "").split(",").map((name) => name.trim());
  return new Set([...ALWAYS_FROZEN, ...listed.filter((name) => name !== "")]);
}

/**
 * Houses that can get a round now: every plan step done (no ready step, none
 * waiting on the owner), not frozen, and the house's chat quiet.
 */
export function roundableHouses(desk: ChatDesk): string[] {
  const frozen = frozenProjects(desk.environment);
  return desk.street.flatMap((house) => {
    if (house.folder === undefined || frozen.has(house.project) || !PLAIN_PROJECT.test(house.project)) return [];
    const { plan } = projectPlanOf(house.project, house.folder);
    if (typeof plan === "string" || plan.steps.length === 0 || plan.steps.some((step) => step.state !== "done")) return [];
    const chat = chatOfHouse(desk, house.project);
    return chat.running || chat.approvals.length > 0 ? [] : [house.project];
  });
}

const DIARY_LOOKS_BACK_MS = 7 * 24 * 60 * 60 * 1000;

/** How the hub went lately, from its diary: what timed out, got skipped or asked most. agent-hub's rounds work from this. */
export function hubDiaryOf(events: readonly HubEvent[]): string {
  if (events.length === 0) return "";
  const counted = (pick: (event: HubEvent) => string | null) => {
    const counts = new Map<string, number>();
    for (const event of events) {
      const key = pick(event);
      if (key !== null) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts].sort((one, other) => other[1] - one[1]).slice(0, 8).map(([key, count]) => `- ${count}× ${key}`);
  };
  const of = (kind: string) => (event: HubEvent) => (event.kind === kind ? `${event.project ?? "?"}: ${event.words.slice(0, 140)}` : null);
  return [
    "How the hub went lately (its diary, data/hub-events.jsonl in the running copy). Make the workflow better where this shows it breaking or stalling:",
    "Asked the owner most:",
    ...counted(of("asked")),
    "Ran out of time with no answer:",
    ...counted(of("timed_out")),
    "Skipped or stopped:",
    ...counted((event) => (event.kind === "skipped" || event.kind === "run_stopped" ? `${event.project ?? "?"}: ${event.words.slice(0, 160)}` : null)),
  ].join("\n").slice(0, 4000);
}

/** What agent-hub's rounds work from: the diary, then the training log's strengths and weaknesses and how the owner uses the phone (step 113). */
export function hubNotesOf(desk: Pick<ChatDesk, "chatsFolder" | "now">, phoneFolder: string = join(process.cwd(), "phone")): string {
  const diary = hubDiaryOf(hubEventsSince(desk.chatsFolder, new Date(desk.now.getTime() - DIARY_LOOKS_BACK_MS)));
  const digest = hubDigestOf(hubReportOf(hubDataFolderOf(desk.chatsFolder), phoneFolder, desk.now));
  return [diary, digest].filter((part) => part !== "").join("\n\n");
}

export function roundPromptOf(project: string, branch: string, day: string, hubDiary = "", crewNotes: readonly string[] = []): string {
  return [
    CREW_MISSION,
    "",
    `Improvement round for ${project}, ${day}. You are on branch ${branch} in a worktree of your own; the owner's approved version is main and stays untouched.`,
    `First read ${IMPROVEMENTS_FILE} here for what earlier rounds did. Then look at the whole finished project, not one-off features, and do one full round:`,
    "1. Build: pick the improvements that would help most and build them, in parallel where it helps.",
    "2. Break: try hard to break what's there and what you built.",
    "3. Fix what broke, then polish.",
    "4. Think: what should be added next, and what should be cut because it over-saturates the project.",
    "Rules: commit locally on this branch only. Never push, merge, rebase, or switch branches. Never ask for approval: if something would need one, skip it and note it in the log.",
    `Last, append to ${IMPROVEMENTS_FILE} a few plain lines under a "## ${day}" heading: what changed, why, what was cut, and suggestions for the owner. Commit that too.`,
    ...(hubDiary === "" ? [] : ["", hubDiary]),
    ...(crewNotes.length === 0 ? [] : ["", ...crewNotes]),
  ].join("\n");
}

/** Runs git with `args` in `cwd` and returns its output; throws when git fails. */
export type GitRunner = (args: readonly string[], cwd: string) => string;

export const realGit: GitRunner = (args, cwd) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

function gitSays(git: GitRunner, args: readonly string[], cwd: string): boolean {
  try {
    git(args, cwd);
    return true;
  } catch {
    return false;
  }
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** The round's worktree, made from the project's main when missing; or why it can't be used. */
export function ensureRoundWorktree(git: GitRunner, folder: string, project: string): { worktree: string } | { reason: string } {
  const worktree = roundWorktreeOf(folder, project);
  const branch = roundBranchOf(project);
  if (existsSync(worktree)) {
    let onBranch = "";
    try {
      onBranch = git(["rev-parse", "--abbrev-ref", "HEAD"], worktree).trim();
    } catch {
      // Not a worktree at all: refused below.
    }
    return onBranch === branch ? { worktree } : { reason: `${worktree} isn't on ${branch}, so no round runs there.` };
  }
  const hasBranch = gitSays(git, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], folder);
  if (!hasBranch) {
    const main = ["main", "master"].find((name) => gitSays(git, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`], folder));
    if (main === undefined) return { reason: `${project} has no main branch to start ${branch} from.` };
    mkdirSync(join(folder, ".claude", "worktrees"), { recursive: true });
    try {
      git(["worktree", "add", "-b", branch, worktree, main], folder);
    } catch {
      return { reason: `Couldn't make ${branch}'s worktree in ${project}.` };
    }
  } else {
    try {
      git(["worktree", "add", worktree, branch], folder);
    } catch {
      return { reason: `Couldn't check out ${branch} in a worktree of ${project}.` };
    }
  }
  const log = join(worktree, IMPROVEMENTS_FILE);
  if (!existsSync(log)) writeFileSync(log, `# Improvements to ${project}\n\nWhat each improvement round on ${branch} changed and why, newest last.\n`);
  return { worktree };
}

function roundFiles(chatsFolder: string, project: string) {
  return {
    started: houseNotePath(chatsFolder, project, ".round.started.json"),
    done: houseNotePath(chatsFolder, project, ".round.done.json"),
    stream: houseNotePath(chatsFolder, project, ".round.stream.jsonl"),
    log: houseNotePath(chatsFolder, project, ".round.log"),
  };
}

type StartedRound = { runId: string; startedAt: string; pid: number; worktree: string; carrier?: string };

export function roundRunOf(chatsFolder: string, project: string): LeftByRun | null {
  return leftByRun(roundFiles(chatsFolder, project));
}

export function isRoundRunning(chatsFolder: string, project: string): boolean {
  const files = roundFiles(chatsFolder, project);
  return isRunning(readJson<StartedRound>(files.started), readJson<EndedChat>(files.done));
}

/** The house's rule for a round: the Parallel allowances, minus anything that leaves the branch. */
export function roundRuleOf(rule: HouseChatRule): HouseChatRule {
  const parallel = parallelRuleOf(rule);
  const refused = new Set<string>(ROUND_DISALLOWED_TOOLS);
  return { allowedTools: parallel.allowedTools.filter((tool) => !refused.has(tool)), disallowedTools: [...parallel.disallowedTools, ...ROUND_DISALLOWED_TOOLS] };
}

/**
 * The words that start a round: headless main thread in a fresh session. Its
 * permission tool (when given) is unattended, so nothing ever waits on the
 * owner: it only lets through file tools inside the round's own folders.
 */
export function roundArgsOf(prompt: string, sessionId: string, rule: HouseChatRule, gateSettings?: string, mcpConfig?: string): string[] {
  return [
    "claude",
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--permission-mode",
    "manual",
    ...(gateSettings === undefined ? [] : ["--settings", gateSettings]),
    ...(mcpConfig === undefined ? [] : ["--mcp-config", mcpConfig, "--permission-prompt-tool", PERMISSION_PROMPT_TOOL]),
    "--session-id",
    sessionId,
    "--allowedTools",
    ...rule.allowedTools,
    "--disallowedTools",
    ...rule.disallowedTools,
    "--",
    prompt,
  ];
}

/** A round can run half an hour, so it starts only with this much of the crew's share still free; one that ran out of window mid-way was lost. */
export const ROUND_NEEDS_OF_WINDOW = 0.15;

/** Why a round shouldn't start this late in the window, or null when there's room. */
export function roundRoomWords(chatsFolder: string, now: Date): string | null {
  const window = crewWindowOf(chatsFolder, now);
  if (window.resetsAt === null || window.pushed || window.used <= window.share - ROUND_NEEDS_OF_WINDOW) return null;
  return `An improvement round runs long and the crew's near its share of this 5-hour window, so it waits. It can start after ${clockWordsOf(window.resetsAt)}.`;
}

export type RoundOptions = { git?: GitRunner; makeId?: () => string; carrierOf?: (pid: number) => string | null };

export type RoundOutcome = { started: true; worktree: string } | { started: false; reason: string };

function dayOf(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Starts one round in `project`'s improvement worktree, without waiting for it. */
export function startRound(desk: ChatDesk, project: string, { git = realGit, makeId = randomUUID, carrierOf = carrierTokenOf }: RoundOptions = {}): RoundOutcome {
  if (!PLAIN_PROJECT.test(project) || frozenProjects(desk.environment).has(project)) return { started: false, reason: `${project} doesn't get improvement rounds.` };
  const resting = crewPausedWords(desk.chatsFolder, desk.now);
  if (resting !== null) return { started: false, reason: resting };
  const noRoom = roundRoomWords(desk.chatsFolder, desk.now);
  if (noRoom !== null) return { started: false, reason: noRoom };
  const house = desk.street.find((picked) => picked.project === project);
  if (house?.folder === undefined || !isAbsolute(house.folder) || !isFolder(house.folder)) return { started: false, reason: `The hub doesn't know ${project}'s folder.` };
  const folder = realpathSync(house.folder);
  mkdirSync(desk.chatsFolder, { recursive: true });
  const files = roundFiles(desk.chatsFolder, project);
  if (isRunning(readJson<StartedRound>(files.started), readJson<EndedChat>(files.done))) return { started: false, reason: `A round is still running in ${project}.` };
  const made = ensureRoundWorktree(git, folder, project);
  if ("reason" in made) return { started: false, reason: made.reason };
  const entry = desk.houses.find((looked) => !isForSale(looked) && looked.project === project);
  const rule = roundRuleOf(entry?.chat ?? crewChatRuleIn(hubDataFolderOf(desk.chatsFolder)));
  const runId = makeId();
  const folders = { write: [made.worktree], read: [folder] };
  rememberWindowUse(desk.chatsFolder, readText(files.stream));
  writeFileSync(files.stream, "");
  const pid = desk.launch({
    runId,
    folder: realpathSync(made.worktree),
    command: roundArgsOf(
      roundPromptOf(project, roundBranchOf(project), dayOf(desk.now), project === "agent-hub" ? hubNotesOf(desk) : "", notebookBlockOf(hubDataFolderOf(desk.chatsFolder), { words: `${project} build break fix polish test review design`, asker: `improvement round: ${project}` })),
      makeId(),
      rule,
      folderGateSettingsOf(process.cwd(), folders.write, folders.read),
      mcpConfigFor({ chatsFolder: desk.chatsFolder, project, runId, agent: "polish", folders, unattended: true }),
    ),
    environment: chatEnvironment(desk.environment),
    streamFile: files.stream,
    logFile: files.log,
    doneFile: files.done,
    timeoutMs: PARALLEL_TIMEOUT_MS,
    notice: null,
    hubLog: hubLogPlaceOf(desk.chatsFolder, project, "improve round"),
  });
  const carrier = carrierOf(pid);
  writeWhole(files.started, { runId, startedAt: desk.now.toISOString(), pid, worktree: made.worktree, ...(carrier !== null && { carrier }) } satisfies StartedRound);
  return { started: true, worktree: made.worktree };
}
