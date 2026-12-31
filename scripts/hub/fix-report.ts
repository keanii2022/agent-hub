// Problem reports get fixed (step 123). The crew clock hands the oldest new
// report to Hexx: one headless run in a worktree of the hub on its own branch,
// fix/<report id>, made from the running copy's HEAD, so the copy the owner is
// using is never touched. The run diagnoses, fixes, tests and commits there;
// it never pushes or merges. When it ends the report is marked fixed (with
// its commit) or "needs you" (with why), and the clock logs one line the
// pulse and Notion both pick up.

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CREW_MISSION } from "../../config/crew-mission";
import { crewChatRuleIn } from "../../lib/hub/crew-rules";
import { hubDataFolderOf, hubLogPlaceOf } from "../../lib/hub/hub-log";
import { fullReportOf, markReport, reportsOf } from "../../lib/hub/issue-status";
import { isForSale } from "../../lib/village/houses/list";
import { folderGateSettingsOf } from "./folder-gate-settings";
import { houseNotePath } from "./house-notes";
import { realGit, roundArgsOf, roundRuleOf, type GitRunner } from "./improve-round";
import { carrierTokenOf, chatEnvironment, isRunning, leftByRun, mcpConfigFor, readJson, readText, writeWhole, type ChatDesk, type EndedChat, type LeftByRun } from "./talk-to-house";
import { crewPausedWords, rememberWindowUse } from "./window-budget";

export const FIX_PROJECT = "agent-hub";
export const FIXER = "hexx";
const FIX_TIMEOUT_MS = 60 * 60 * 1000;
/** The prompt carries the moments before the report, newest last, each cut short. */
const RECENT_EVENTS_IN_PROMPT = 60;
const EVENT_LETTERS_AT_MOST = 300;
const RESULT_LINE = /^\s*\**\s*(FIXED|NEEDS YOU)\s*\**\s*:\s*(.+)$/gim;

export function fixBranchOf(id: string): string {
  return `fix/${id}`;
}

export function fixWorktreeOf(repo: string, id: string): string {
  return join(repo, ".claude", "worktrees", `fix-${id}`);
}

type StartedFix = { runId: string; startedAt: string; pid: number; carrier?: string; report: string; worktree: string; base: string };

function fixFiles(chatsFolder: string) {
  return {
    started: houseNotePath(chatsFolder, FIX_PROJECT, ".fix.started.json"),
    done: houseNotePath(chatsFolder, FIX_PROJECT, ".fix.done.json"),
    stream: houseNotePath(chatsFolder, FIX_PROJECT, ".fix.stream.jsonl"),
    log: houseNotePath(chatsFolder, FIX_PROJECT, ".fix.log"),
  };
}

export function fixRunOf(chatsFolder: string): LeftByRun | null {
  return leftByRun(fixFiles(chatsFolder));
}

export function isFixRunning(chatsFolder: string): boolean {
  const files = fixFiles(chatsFolder);
  return isRunning(readJson<StartedFix>(files.started), readJson<EndedChat>(files.done));
}

export function fixPromptOf(report: { text: string; screen: string; at: string; recent: unknown[] }, branch: string): string {
  const recent = report.recent.slice(-RECENT_EVENTS_IN_PROMPT).map((event) => JSON.stringify(event).slice(0, EVENT_LETTERS_AT_MOST));
  return [
    CREW_MISSION,
    "",
    `Keani reported a problem from the phone at ${report.at}, on the "${report.screen}" screen:`,
    `"${report.text}"`,
    "",
    "What happened in the minutes before it (phone taps, call events, what Keani said), oldest first:",
    ...(recent.length === 0 ? ["(nothing logged)"] : recent),
    "",
    `You are on branch ${branch} in a worktree of agent-hub of your own; the copy Keani is running stays untouched.`,
    "1. Find the cause. Read only what the problem touches.",
    "2. Fix it, add or update a test that would have caught it, and run the tests and `npx tsc --noEmit -p .` quietly.",
    `3. Commit on this branch with a short message starting "Fix report:". Never push, merge, rebase, or switch branches. Never ask for approval: if something would need one, stop and say so.`,
    "End your final reply with exactly one plain line Keani can read on the phone:",
    "FIXED: <what was wrong and what you changed, in plain words>",
    "or, when you couldn't fix it or it needs Keani's call:",
    "NEEDS YOU: <why, in plain words>",
  ].join("\n");
}

/** The run's own last FIXED / NEEDS YOU line, from its closing words. */
export function fixVerdictOf(closingWords: string): { fixed: boolean; note: string } | null {
  const lines = [...closingWords.matchAll(RESULT_LINE)];
  const last = lines.at(-1);
  if (last === undefined) return null;
  return { fixed: last[1].toUpperCase() === "FIXED", note: last[2].replace(/\*\*|`/g, "").trim() };
}

export function closingWordsOf(streamText: string): string {
  for (const line of streamText.split("\n").reverse()) {
    if (!line.includes('"type":"result"')) continue;
    try {
      const entry = JSON.parse(line) as { type?: string; result?: unknown };
      if (entry.type === "result" && typeof entry.result === "string") return entry.result;
    } catch {
      continue;
    }
  }
  return "";
}

/** The report's worktree on its own branch, made from commit `from` when missing. */
export function ensureFixWorktree(git: GitRunner, repo: string, id: string, from = "HEAD"): { worktree: string; base: string } | { reason: string } {
  const worktree = fixWorktreeOf(repo, id);
  const branch = fixBranchOf(id);
  try {
    if (!existsSync(worktree)) {
      mkdirSync(join(repo, ".claude", "worktrees"), { recursive: true });
      const hasBranch = git(["branch", "--list", branch], repo).trim() !== "";
      git(hasBranch ? ["worktree", "add", worktree, branch] : ["worktree", "add", "-b", branch, worktree, from], repo);
    }
    // Shares the running copy's installed packages, so the run can test without a second install.
    if (!existsSync(join(worktree, "node_modules")) && existsSync(join(repo, "node_modules"))) symlinkSync(join(repo, "node_modules"), join(worktree, "node_modules"));
    return { worktree, base: git(["rev-parse", "HEAD"], worktree).trim() };
  } catch {
    return { reason: `Couldn't make a worktree for ${branch}.` };
  }
}

export type FixOptions = { git?: GitRunner; makeId?: () => string; carrierOf?: (pid: number) => string | null };
export type FixOutcome = { started: true; worktree: string } | { started: false; reason: string };

/** Starts Hexx on report `id` without waiting for it, and marks the report picked up. */
export function startFix(desk: ChatDesk, repo: string, id: string, { git = realGit, makeId = randomUUID, carrierOf = carrierTokenOf }: FixOptions = {}): FixOutcome {
  const resting = crewPausedWords(desk.chatsFolder, desk.now);
  if (resting !== null) return { started: false, reason: resting };
  const dataFolder = hubDataFolderOf(desk.chatsFolder);
  const report = fullReportOf(dataFolder, id);
  if (report === undefined) return { started: false, reason: `Report ${id} isn't in the log anymore.` };
  const files = fixFiles(desk.chatsFolder);
  if (isRunning(readJson<StartedFix>(files.started), readJson<EndedChat>(files.done))) return { started: false, reason: "A report fix is still running." };
  const made = ensureFixWorktree(git, repo, id);
  if ("reason" in made) {
    markReport(dataFolder, id, "needs you", made.reason, desk.now);
    return { started: false, reason: made.reason };
  }
  const entry = desk.houses.find((looked) => !isForSale(looked) && looked.project === FIX_PROJECT);
  const rule = roundRuleOf(entry?.chat ?? crewChatRuleIn(hubDataFolderOf(desk.chatsFolder)));
  const runId = makeId();
  const folders = { write: [made.worktree], read: [] };
  mkdirSync(desk.chatsFolder, { recursive: true });
  rememberWindowUse(desk.chatsFolder, readText(files.stream));
  writeFileSync(files.stream, "");
  const [claude, print, ...rest] = roundArgsOf(
    fixPromptOf(report, fixBranchOf(id)),
    makeId(),
    rule,
    folderGateSettingsOf(repo, folders.write, folders.read),
    mcpConfigFor({ chatsFolder: desk.chatsFolder, project: FIX_PROJECT, runId, agent: FIXER, folders, unattended: true }),
  );
  const pid = desk.launch({
    runId,
    folder: realpathSync(made.worktree),
    command: [claude, print, "--agent", FIXER, ...rest],
    environment: chatEnvironment(desk.environment),
    streamFile: files.stream,
    logFile: files.log,
    doneFile: files.done,
    timeoutMs: FIX_TIMEOUT_MS,
    notice: null,
    hubLog: hubLogPlaceOf(desk.chatsFolder, FIX_PROJECT, "report fix"),
  });
  const carrier = carrierOf(pid);
  writeWhole(files.started, { runId, startedAt: desk.now.toISOString(), pid, report: id, worktree: made.worktree, base: made.base, ...(carrier !== null && { carrier }) } satisfies StartedFix);
  markReport(dataFolder, id, "picked up", "Hexx is on it.", desk.now);
  return { started: true, worktree: made.worktree };
}

/**
 * Marks the report of a fix run that ended: fixed when it left a commit on its
 * branch, else "needs you" with the run's own why. Answers the clock's line,
 * or null when there was nothing to mark.
 */
export function finishFix(chatsFolder: string, now: Date, git: GitRunner = realGit): { fixed: boolean; words: string } | null {
  const files = fixFiles(chatsFolder);
  const started = readJson<StartedFix>(files.started);
  if (started === null || isRunning(started, readJson<EndedChat>(files.done))) return null;
  const dataFolder = hubDataFolderOf(chatsFolder);
  const report = reportsOf(dataFolder).find((looked) => looked.id === started.report);
  if (report === undefined || report.status !== "picked up") return null;
  let commit: string | null = null;
  try {
    const head = git(["rev-parse", "--short", "HEAD"], started.worktree).trim();
    commit = git(["rev-list", "--count", `${started.base}..HEAD`], started.worktree).trim() === "0" ? null : head;
  } catch {
    commit = null;
  }
  const ended = readJson<EndedChat>(files.done);
  const verdict = fixVerdictOf(closingWordsOf(readText(files.stream)));
  const quoted = `"${report.text.slice(0, 60)}"`;
  if (commit !== null && verdict?.fixed !== false) {
    const note = verdict?.note ?? "Fixed and committed.";
    markReport(dataFolder, report.id, "fixed", `${note} (on branch ${fixBranchOf(report.id)}, waiting for you to merge)`, now, commit);
    return { fixed: true, words: `Fixed your report ${quoted}: ${note} (${commit}).` };
  }
  const why =
    verdict !== null && !verdict.fixed
      ? verdict.note
      : ended?.stopped === "timeout"
        ? "The fix ran out of time without a commit."
        : `The fix ended without a commit${ended?.exitCode != null ? ` (exit ${ended.exitCode})` : ""}.`;
  markReport(dataFolder, report.id, "needs you", why, now);
  return { fixed: false, words: `Report ${quoted} needs you: ${why}` };
}
