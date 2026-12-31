// Fix mode (step 179): the owner says what's wrong from the phone and Hexx
// starts on it at once, in a worktree made from the commit the phone runs, so
// a yes later carries only that fix. The phone hub moves fixes along
// (advanceFixes); the crew clock only stays out of the way. Runs use their own
// note files, so the clock's finishFix never takes one for its own.
// Nothing goes on the phone here: see fix-live.ts, which only a yes starts.

import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, openSync, readlinkSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { CREW_MISSION } from "../../config/crew-mission";
import type { HouseChatRule } from "../../config/houses";
import { reportIssue } from "../../lib/hub/call-log";
import { crewChatRuleIn } from "../../lib/hub/crew-rules";
import { allFixesIn, changeFix, claimFixFolder, fixModeFolderOf, readFix, saveFix, type FixMessage, type FixRecord } from "../../lib/hub/fix-chats";
import { hubDataFolderOf, hubLogPlaceOf } from "../../lib/hub/hub-log";
import { fullReportOf, markReport, reportIdOf } from "../../lib/hub/issue-status";
import { isForSale } from "../../lib/village/houses/list";
import { keepPictures, PICTURES_IN_WORKTREE, preparePictures } from "./fix-pictures";
import { closingWordsOf, ensureFixWorktree, FIX_PROJECT, FIXER, fixBranchOf, fixVerdictOf, fixWorktreeOf } from "./fix-report";
import { fixModeRunFiles, isFixModeRunning, type StartedFixModeRun } from "./fix-mode-run";
import { folderGateSettingsOf } from "./folder-gate-settings";
import { currentLiveOf, liveFolderOf } from "./hub-agent";
import { realGit, roundArgsOf, roundRuleOf, type GitRunner } from "./improve-round";
import { carrierTokenOf, chatEnvironment, isRunning, mcpConfigFor, readJson, readText, sessionFileOf, tookStartingLock, writeWhole, type ChatDesk, type EndedChat } from "./talk-to-house";
import { crewWindowOf, limitNameOf, rememberWindowUse, resetAfter, restingNow, UNKNOWN_RESET_REST_MS, untilWordsOf } from "./window-budget";

const FIX_TIMEOUT_MS = 60 * 60 * 1000;
const WORDS_AT_MOST = 2000;
const CREW_WORDS_AT_MOST = 1200;
const RECENT_EVENTS_IN_PROMPT = 60;
const EVENT_LETTERS_AT_MOST = 300;
const RETRIES_AT_MOST = 1;
/** fix-live.ts needs about two minutes at worst; past this it's taken as gone. */
export const GOING_LIVE_AT_MOST_MS = 10 * 60 * 1000;
const BEFORE_IT = "the fix before it";
const CUT_OFF_NUDGE = "You were cut off before you finished. Carry on where you left off.";

export type FixModeDoors = {
  git: GitRunner;
  /** The folder the hub's code runs from. */
  hubFolder: string;
  makeId: () => string;
  carrierOf: (pid: number) => string | null;
  /** Starts fix-live.ts for a fix the owner said yes to, without waiting for it. */
  goLive: (place: { hubFolder: string; repo: string; dataFolder: string; id: string }) => void;
};

/** launchd's hub is replaced while this runs, so it starts in a process group of its own and outlives it. */
export const startGoingLive: FixModeDoors["goLive"] = ({ hubFolder, repo, dataFolder, id }) => {
  const log = openSync(join(fixModeFolderOf(dataFolder), "live.log"), "a");
  const child = spawn(
    process.execPath,
    ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--disable-warning=ExperimentalWarning", "--import", "./scripts/hub/find-typescript.ts", "scripts/hub/fix-live.ts", repo, dataFolder, id],
    { cwd: hubFolder, detached: true, stdio: ["ignore", log, log] },
  );
  child.on("error", (problem) => console.error(`fix-live couldn't start: ${problem.message}`));
  child.unref();
  if (child.pid === undefined) throw new Error("The switch couldn't be started.");
};

export function fixModeDoorsOf(hubFolder: string, given: Partial<FixModeDoors> = {}): FixModeDoors {
  return { git: realGit, hubFolder, makeId: randomUUID, carrierOf: carrierTokenOf, goLive: startGoingLive, ...given };
}

const COMMIT = /^[0-9a-f]{40}$/;

/** The repo behind the folder a hub runs from, and the commit it runs when that folder is a pinned copy (<repo>/.live/<sha>). */
export function hubPlaceOf(hubFolder: string): { repo: string; sha: string | null } {
  const folder = existsSync(hubFolder) ? realpathSync(hubFolder) : resolve(hubFolder);
  const holder = dirname(folder);
  if (COMMIT.test(basename(folder)) && holder === liveFolderOf(dirname(holder))) return { repo: dirname(holder), sha: basename(folder) };
  return { repo: folder, sha: null };
}

/** The commit `.live/current` points at, or null when nothing is pinned. */
export function pinnedCommitOf(repo: string): string | null {
  try {
    const sha = basename(readlinkSync(currentLiveOf(liveFolderOf(repo))));
    return COMMIT.test(sha) ? sha : null;
  } catch {
    return null;
  }
}

/** What holds a fix up on Claude's side, in plain words: only the account's own limit, never the crew's share. */
export function limitWaitOf(chatsFolder: string, now: Date): string | null {
  const resting = restingNow(hubDataFolderOf(chatsFolder), now);
  if (resting !== null) return resetWordsOf(new Date(resting.until), now);
  const window = crewWindowOf(chatsFolder, now, 1);
  return window.paused && window.resetsAt !== null ? resetWordsOf(new Date(window.resetsAt * 1000), now) : null;
}

function resetWordsOf(until: Date, now: Date): string {
  return `Claude's limit resets ${untilWordsOf(until, now)}`;
}

function plainWords(words: unknown): string {
  return typeof words === "string" ? words.trim().slice(0, WORDS_AT_MOST) : "";
}

const RULES_FOR_THE_RUN = (branch: string): string[] => [
  `Commit on ${branch} with a short message starting "Fix report:". The repo is public: never put Keani's words, names or anything private in a commit, test or comment. Leave nothing the fix needs uncommitted. Never push, merge, rebase or switch branches. Never ask for approval: work with what you're allowed.`,
  `Pictures: save what the screen looked like before the fix as ${PICTURES_IN_WORKTREE}/before.png and after it as ${PICTURES_IN_WORKTREE}/after.png, both phone size (393 by 852), from a spec run with "npx playwright test" and stubbed routes the way e2e/versions does it. Never open the hub that's running. Don't commit them. If the problem isn't something you can see on screen, skip them.`,
  "While you work, say one short plain line each time you start something new, like \"Found it, now building it\": Keani sees the newest one live. No file names or code in it.",
  "Your whole final reply goes to Keani's phone. Say in 1 to 3 plain sentences what was wrong and what changed: no file names, no code, no test counts, no USED or LESSON lines. Then end with exactly one line:",
  "FIXED: <what's different now, in plain words>",
  "or NEEDS YOU: <the one thing Keani has to decide, or what you tried and why it didn't work>",
  "Use NEEDS YOU only when it's truly Keani's decision, or when you really tried and couldn't fix it. An engineering choice is yours: make it.",
];

export function fixModePromptOf(fix: Pick<FixRecord, "at" | "screen" | "text" | "messages">, recentEvents: readonly unknown[], branch: string): string {
  const recent = recentEvents.slice(-RECENT_EVENTS_IN_PROMPT).map((event) => JSON.stringify(event).slice(0, EVENT_LETTERS_AT_MOST));
  const talkSince = fix.messages.slice(1).map((message) => `${message.who === "you" ? "Keani" : "You"}: ${message.text}`);
  return [
    CREW_MISSION,
    "",
    `Keani is on the phone app and said something's wrong at ${fix.at}, on the "${fix.screen}" screen:`,
    `"${fix.text}"`,
    ...(talkSince.length === 0 ? [] : ["", "Said since then, oldest first:", ...talkSince]),
    "",
    "What happened in the minutes before it (phone taps, call events, what Keani said), oldest first:",
    ...(recent.length === 0 ? ["(nothing logged)"] : recent),
    "",
    `You are on branch ${branch} in a worktree of agent-hub of your own, made from the version on Keani's phone. Keani sees your fix only after saying yes, so just build it.`,
    "Find the cause, reading only what the problem touches. Fix it, add or update a test that would have caught it, and run the tests it touches and `npx tsc --noEmit -p .` quietly.",
    ...RULES_FOR_THE_RUN(branch),
  ].join("\n");
}

function followUpPromptOf(fix: FixRecord): string {
  return [
    ...(fix.nudge === null ? [] : [fix.nudge]),
    ...(fix.unheard.length === 0 ? [] : ["Keani said, about the same fix:", ...fix.unheard.map((words) => `"${words}"`)]),
    "",
    "Same copy, same branch, same rules as before. Take a new after picture if the screen changed.",
    ...RULES_FOR_THE_RUN(fixBranchOf(fix.id)),
  ].join("\n");
}

/** Hexx's words for the phone: the reply without its verdict line and without the lines meant for the crew's own records. */
function crewWordsOf(closing: string): string {
  return closing
    .split("\n")
    .filter((line) => !/^\s*\**\s*(FIXED|NEEDS YOU|USED|LESSON)\s*\**\s*:/i.test(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, CREW_WORDS_AT_MOST);
}

/** Saves what the owner said as a problem report and a fix waiting to start. Null when they wrote nothing. */
export function openFix(chatsFolder: string, asked: { text: unknown; screen: unknown; about?: string }, now: Date): FixRecord | null {
  const text = plainWords(asked.text);
  if (text === "") return null;
  const dataFolder = hubDataFolderOf(chatsFolder);
  // The id is the report's own time, so a second report in the same millisecond moves on by one.
  // The folder comes before the report, so the clock never sees the report without it.
  let at = now;
  while (!claimFixFolder(dataFolder, reportIdOf(at.toISOString()))) at = new Date(at.getTime() + 1);
  const id = reportIdOf(at.toISOString());
  const screen = typeof asked.screen === "string" ? asked.screen.replace(/\s+/g, " ").trim().slice(0, 80) : "";
  const fix: FixRecord = {
    id,
    text,
    screen,
    ...(asked.about !== undefined && { about: asked.about }),
    at: at.toISOString(),
    updatedAt: at.toISOString(),
    state: "saved",
    note: "Saved.",
    waitsFor: null,
    messages: [{ who: "you", text, at: at.toISOString() }],
    unheard: [],
    nudge: null,
    retries: 0,
    sessionId: null,
    runId: null,
    base: null,
    commit: null,
    heldUntil: null,
    goingLiveAt: null,
    inBranch: null,
  };
  saveFix(dataFolder, fix);
  reportIssue(dataFolder, { text, screen }, at);
  markReport(dataFolder, id, "picked up", "Hexx has it, in fix mode.", at);
  return fix;
}

export type FixChange = { fix: FixRecord } | { reason: string };

/** Something the owner adds to a fix: it reaches the crew now, or when the run that's going ends. */
export function sayToFix(chatsFolder: string, fix: FixRecord, text: string, now: Date): FixChange {
  if (fix.state === "live") return { reason: "This one's already on your phone. Start a new one for anything else." };
  if (fix.state === "dropped") return { reason: "You dropped this one. Start a new one instead." };
  if (fix.state === "going-live") return { reason: "It's going on your phone right now. Give it a minute." };
  const dataFolder = hubDataFolderOf(chatsFolder);
  const said = { messages: [...fix.messages, { who: "you", text, at: now.toISOString() } satisfies FixMessage], unheard: [...fix.unheard, text], retries: 0 };
  if (fix.state === "working" || fix.state === "saved") return { fix: changeFix(dataFolder, fix.id, said, now) };
  markReport(dataFolder, fix.id, "picked up", "Hexx is back on it.", now);
  return { fix: changeFix(dataFolder, fix.id, { ...said, state: "saved", note: "Saved. Hexx picks it back up." }, now) };
}

/** Stops a fix for good. Its branch stays, so nothing Hexx built is lost. */
export function dropFix(chatsFolder: string, fix: FixRecord, now: Date): FixChange {
  if (fix.state === "live") return { reason: "This one's already on your phone, so it can't be dropped." };
  if (fix.state === "going-live") return { reason: "It's going on your phone right now, so it can't be dropped." };
  if (fix.state === "dropped") return { fix };
  const files = fixModeRunFiles(chatsFolder);
  const started = readJson<StartedFixModeRun>(files.started);
  if (started !== null && started.fix === fix.id && isRunning(started, readJson<EndedChat>(files.done))) {
    try {
      process.kill(started.pid, "SIGTERM");
    } catch {
      // It ended in between.
    }
  }
  const dataFolder = hubDataFolderOf(chatsFolder);
  markReport(dataFolder, fix.id, "fixed", "You dropped this one.", now);
  return { fix: changeFix(dataFolder, fix.id, { state: "dropped", note: "Dropped.", waitsFor: null, unheard: [], nudge: null }, now) };
}

/** The owner's yes: hands the fix to fix-live.ts. */
export function approveFix(chatsFolder: string, fix: FixRecord, doors: FixModeDoors, now: Date): FixChange {
  if (fix.state !== "ready" || fix.commit === null) return { reason: "This one isn't ready for a yes." };
  const { repo, sha } = hubPlaceOf(doors.hubFolder);
  if (sha === null) return { reason: "This hub isn't the one that runs your phone, so it can't switch it." };
  const dataFolder = realpathSync(hubDataFolderOf(chatsFolder));
  if (allFixesIn(dataFolder).some((other) => other.state === "going-live")) return { reason: "Another fix is going on your phone right now. Give it a minute, then say yes again." };
  const going = changeFix(dataFolder, fix.id, { state: "going-live", note: "Going on your phone now.", goingLiveAt: now.toISOString() }, now);
  try {
    doors.goLive({ hubFolder: doors.hubFolder, repo, dataFolder, id: fix.id });
  } catch {
    saveFix(dataFolder, fix);
    return { reason: "The hub couldn't start the switch. Your phone is unchanged. Say yes again to retry." };
  }
  return { fix: going };
}

/** Ends the turn of a run that's over: ready, needs the owner, or back in line. */
function settleRun(chatsFolder: string, fix: FixRecord, repo: string, git: GitRunner, now: Date): void {
  const dataFolder = hubDataFolderOf(chatsFolder);
  const files = fixModeRunFiles(chatsFolder);
  const started = readJson<StartedFixModeRun>(files.started);
  const done = readJson<EndedChat>(files.done);
  const wasNoted = started !== null && started.runId === fix.runId;
  const ended = wasNoted && done?.runId === started.runId ? done : null;
  const closing = wasNoted ? closingWordsOf(readText(files.stream)) : "";
  const verdict = fixVerdictOf(closing);
  const worktree = fixWorktreeOf(repo, fix.id);
  keepPictures(dataFolder, fix.id, worktree);

  const backInLine = (nudge: string | null, change: Partial<FixRecord> = {}) => changeFix(dataFolder, fix.id, { state: "saved", note: "Saved. Hexx picks it back up.", nudge, ...change }, now);
  const failureWords = `${closing}\n${ended === null ? "" : readText(files.log)}`;
  if (verdict === null && limitNameOf(failureWords) !== null) {
    const until = resetAfter(failureWords, now) ?? new Date(now.getTime() + UNKNOWN_RESET_REST_MS);
    backInLine(CUT_OFF_NUDGE, { heldUntil: until.toISOString() });
    return;
  }

  let commit: string | null = null;
  let leftOver = "";
  try {
    if (git(["rev-list", "--count", `${fix.base}..HEAD`], worktree).trim() !== "0") commit = git(["rev-parse", "HEAD"], worktree).trim();
    leftOver = git(["status", "--porcelain"], worktree).trim();
  } catch {
    commit = null;
  }
  const endedWell = ended?.exitCode === 0 && ended.stopped === undefined;
  const claimsFixed = verdict === null ? endedWell && commit !== null : verdict.fixed;
  const canRetry = fix.retries < RETRIES_AT_MOST;
  const timedOut = ended?.stopped === "timeout";

  const crewText = crewWordsOf(closing) || (verdict?.note ?? "");
  const messages: FixMessage[] = crewText === "" || (verdict === null && !endedWell) ? fix.messages : [...fix.messages, { who: "crew", text: crewText, at: now.toISOString() }];

  if (fix.unheard.length > 0) {
    backInLine(claimsFixed || verdict !== null ? null : CUT_OFF_NUDGE, { messages });
    return;
  }
  // The run can't delete files, so once it was asked, a stray new file it left out no longer holds the fix back.
  const isWhole = leftOver === "" || (!canRetry && leftOver.split("\n").every((line) => line.startsWith("??")));
  if (claimsFixed && commit !== null && isWhole) {
    markReport(dataFolder, fix.id, "picked up", "Fixed on a copy, waiting for your yes.", now);
    changeFix(dataFolder, fix.id, { state: "ready", note: "Ready. Say yes to put it on your phone.", commit, messages, retries: 0 }, now);
    return;
  }
  if (claimsFixed && leftOver !== "" && canRetry) {
    backInLine("You said it's fixed, but some changes in your copy aren't committed. Commit everything the fix needs, undo edits it doesn't need, and leave stray new files out. Then give your final reply again.", { retries: fix.retries + 1 });
    return;
  }
  if (verdict === null && !endedWell && !timedOut && canRetry) {
    backInLine(CUT_OFF_NUDGE, { retries: fix.retries + 1 });
    return;
  }
  const why =
    verdict !== null && !verdict.fixed
      ? verdict.note
      : claimsFixed && !isWhole
        ? "Hexx fixed it but left part of it unsaved, twice. Say what to do next."
        : claimsFixed
          ? "Hexx says it's fine now, but nothing in the app changed. Tell Hexx more, or drop it."
          : timedOut
            ? "Hexx worked on it for an hour and didn't finish. Say \"keep going\" or drop it."
            : endedWell
              ? "Hexx stopped without fixing it or saying why. Say more about it, or drop it."
              : "Hexx stopped twice before finishing. Say \"try again\" or drop it.";
  needsYou(dataFolder, fix.id, why, now, { messages });
}

export function needsYou(dataFolder: string, id: string, why: string, now: Date, change: Partial<FixRecord> = {}): FixRecord {
  const note = why.replace(/\s+/g, " ").trim();
  markReport(dataFolder, id, "needs you", note, now);
  return changeFix(dataFolder, id, { state: "needs-you", note, waitsFor: null, ...change }, now);
}

/** A switch whose script died halfway: the pinned copy says whether it got there. */
function settleLostSwitch(dataFolder: string, fix: FixRecord, repo: string, now: Date): void {
  if (now.getTime() - Date.parse(fix.goingLiveAt ?? fix.updatedAt) < GOING_LIVE_AT_MOST_MS) return;
  if (fix.commit !== null && pinnedCommitOf(repo) === fix.commit) {
    markReport(dataFolder, fix.id, "fixed", "It's on your phone.", now, fix.commit.slice(0, 7));
    changeFix(dataFolder, fix.id, { state: "live", note: "It's on your phone.", inBranch: false }, now);
    return;
  }
  needsYou(dataFolder, fix.id, "Putting it on your phone stopped halfway, so your phone still runs the version before it. Say \"try again\" and it comes back for a new yes.", now);
}

/** The before and after pictures come from Playwright, so it's allowed wherever the crew may run tests at all. */
function withPictureTool(rule: HouseChatRule): HouseChatRule {
  const mayTest = rule.allowedTools.includes("Bash(npm test:*)");
  return mayTest ? { ...rule, allowedTools: [...rule.allowedTools, "Bash(npx playwright test:*)"] } : rule;
}

function startFixModeRun(desk: ChatDesk, fix: FixRecord, repo: string, doors: FixModeDoors): void {
  const dataFolder = hubDataFolderOf(desk.chatsFolder);
  const made = ensureFixWorktree(doors.git, repo, fix.id, pinnedCommitOf(repo) ?? "HEAD");
  if ("reason" in made) throw new Error("Hexx couldn't get a copy of the app to work on. Say \"try again\" or drop it.");
  preparePictures(made.worktree);
  const worktree = realpathSync(made.worktree);
  const isResumed = fix.sessionId !== null && existsSync(sessionFileOf(desk.claudeHome, worktree, fix.sessionId));
  const sessionId = isResumed && fix.sessionId !== null ? fix.sessionId : doors.makeId();
  const prompt = isResumed ? followUpPromptOf(fix) : fixModePromptOf(fix, fullReportOf(dataFolder, fix.id)?.recent ?? [], fixBranchOf(fix.id));
  const entry = desk.houses.find((looked) => !isForSale(looked) && looked.project === FIX_PROJECT);
  const rule = withPictureTool(roundRuleOf(entry?.chat ?? crewChatRuleIn(dataFolder)));
  const runId = doors.makeId();
  const folders = { write: [made.worktree], read: [] };
  const files = fixModeRunFiles(desk.chatsFolder);
  mkdirSync(desk.chatsFolder, { recursive: true });
  rememberWindowUse(desk.chatsFolder, readText(files.stream));
  writeFileSync(files.stream, "");
  const [claude, print, ...rest] = roundArgsOf(
    prompt,
    sessionId,
    rule,
    folderGateSettingsOf(doors.hubFolder, folders.write, folders.read),
    mcpConfigFor({ chatsFolder: desk.chatsFolder, project: FIX_PROJECT, runId, agent: FIXER, folders, unattended: true }),
  );
  const session = isResumed ? rest.map((word, at) => (word === "--session-id" && rest[at + 1] === sessionId ? "--resume" : word)) : rest;
  const pid = desk.launch({
    runId,
    folder: worktree,
    command: [claude, print, "--agent", FIXER, ...session],
    environment: chatEnvironment(desk.environment),
    streamFile: files.stream,
    logFile: files.log,
    doneFile: files.done,
    timeoutMs: FIX_TIMEOUT_MS,
    notice: null,
    hubLog: hubLogPlaceOf(desk.chatsFolder, FIX_PROJECT, "fix mode"),
  });
  const carrier = doors.carrierOf(pid);
  writeWhole(files.started, { runId, startedAt: desk.now.toISOString(), pid, fix: fix.id, ...(carrier !== null && { carrier }) } satisfies StartedFixModeRun);
  changeFix(dataFolder, fix.id, { state: "working", note: "Hexx is on it.", waitsFor: null, unheard: [], nudge: null, heldUntil: null, sessionId, runId, base: fix.base ?? made.base }, desk.now);
}

/** A fix Hexx already started goes before one nobody has looked at, then the oldest. */
function nextInLine(waiting: readonly FixRecord[]): FixRecord | undefined {
  return waiting.find((fix) => fix.sessionId !== null) ?? waiting[0];
}

function tellWhatItWaitsFor(dataFolder: string, fix: FixRecord, waitsFor: string | null, now: Date): void {
  if (fix.waitsFor !== waitsFor) changeFix(dataFolder, fix.id, { waitsFor }, now);
}

/** Moves every fix along: ends runs that are over, then starts the next one when nothing holds it up. Safe to call as often as you like. */
export function advanceFixes(desk: ChatDesk, doors: FixModeDoors): void {
  const dataFolder = hubDataFolderOf(desk.chatsFolder);
  if (allFixesIn(dataFolder).every((fix) => !["saved", "working", "going-live"].includes(fix.state))) return;
  // Another hub on the same data folder may be doing the same.
  const lock = join(fixModeFolderOf(dataFolder), ".advancing");
  if (!tookStartingLock(lock)) return;
  try {
    const { repo } = hubPlaceOf(doors.hubFolder);
    const runGoing = isFixModeRunning(desk.chatsFolder);
    const runningId = runGoing ? readJson<StartedFixModeRun>(fixModeRunFiles(desk.chatsFolder).started)?.runId : undefined;
    for (const fix of allFixesIn(dataFolder)) {
      if (fix.state === "working" && fix.runId !== runningId) settleRun(desk.chatsFolder, fix, repo, doors.git, desk.now);
      if (fix.state === "going-live") settleLostSwitch(dataFolder, fix, repo, desk.now);
    }

    const fixes = allFixesIn(dataFolder);
    const waiting = fixes.filter((fix) => fix.state === "saved");
    const next = nextInLine(waiting);
    if (next === undefined) return;
    const heldUntil = waiting.map((fix) => Date.parse(fix.heldUntil ?? "")).filter((until) => until > desk.now.getTime());
    const limit = heldUntil.length > 0 ? resetWordsOf(new Date(Math.max(...heldUntil)), desk.now) : limitWaitOf(desk.chatsFolder, desk.now);
    // A switch in progress may still be undone, and a copy made from it would carry the undone fix.
    const isBusy = runGoing || fixes.some((fix) => fix.state === "going-live");
    if (limit === null && !isBusy) {
      try {
        startFixModeRun(desk, next, repo, doors);
      } catch (problem) {
        needsYou(dataFolder, next.id, problem instanceof Error && problem.message.startsWith("Hexx ") ? problem.message : "Hexx couldn't be started. Say \"try again\" or drop it.", desk.now);
        console.error(`Fix ${next.id} couldn't start: ${problem instanceof Error ? problem.message : String(problem)}`);
      }
    }
    for (const fix of waiting) {
      const now = readFix(dataFolder, fix.id);
      if (now?.state === "saved") tellWhatItWaitsFor(dataFolder, now, limit ?? BEFORE_IT, desk.now);
    }
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}
