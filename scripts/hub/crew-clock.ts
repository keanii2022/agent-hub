// The crew clock (step 92): one clock runs the crew's whole day inside the
// step 68 share. launchd starts `npm run crew:clock` every few minutes
// (crew-clock-agent.ts); each tick starts at most one job, and only when the
// share is free and nothing the clock started is still running. A window that
// resets frees the share, so the next tick starts work again by itself.
// The clock never answers an approval: one nobody answers is denied when its
// time runs out (chat-approvals.ts), and the clock moves on.

import { execFileSync, spawn as spawnChild } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, openSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { hubDatabasePath, hubFrozenAt } from "../../lib/hub";
import { projectPlanOf } from "../../lib/hub/plans-on-disk";
import { deskNow } from "./chat-read";
import { frozenProjects, isRoundRunning, roundableHouses, startRound } from "./improve-round";
import { projectFoldersUnder, projectsFoldersFrom } from "../../lib/hub/street-file";
import type { StreetHouse } from "../../lib/village/houses/street";
import { logSkipOnce } from "./hub-events";
import { chatOfHouse, chatsFolderOf, isParallelRunning, runParallel, type ChatDesk } from "./talk-to-house";
import { crewPausedWords, restingNow } from "./window-budget";
import { claudeSaysSignedIn, signedOutPause } from "./claude-login";
import { SCHOOL_FOLDER, crewMembersIn, nextMemberOf, owedTodayOf, stateOf as schoolStateOf } from "../crew/school";
import { calendarIn, dueMembersIn, lastClosedWindowOn, localDayOf, reportedWindowIn } from "../crew/role-check";
import { hubDataFolderOf } from "../../lib/hub/hub-log";
import { nextNewReportOf } from "../../lib/hub/issue-status";
import { jobEndOf, logJobEnd, startClockScript } from "./job-ends";
import { finishFix, isFixRunning, startFix } from "./fix-report";
import { FIX_MODE_BUSY_WORDS, isFixModeRunning } from "./fix-mode-run";
import { trimInPlace } from "../../lib/hub/capped-log";
import { goalsIn } from "../crew/goals";
import { crewOf } from "./crew";
import { hallSelvesOf } from "./crew-card";
import { DEBRIEF_SCRIPT, debriefsDue, usageOf } from "./crew-debrief";
import { afterTick, askClaudeToChoose, chooseMoves, movesFolderOf, nextPickOf, readMovesState, saveMoves, sheetOf, type MoveEntry, type MovesState, type PickedJob } from "./crew-moves";
import { claudeHomeFrom } from "./talk-to-house";

/** Logs launchd appends to forever (the clock's own and the phone hub's); each tick keeps them under the cap. */
export const LAUNCHD_LOG_NAMES = ["crew-clock.log", "phone-hub.log"] as const;

export function trimLaunchdLogs(dataFolder: string): string[] {
  return LAUNCHD_LOG_NAMES.filter((name) => trimInPlace(join(dataFolder, name)));
}

export const PULSE_EVERY_MS = 2 * 60 * 60 * 1000;
/** A script the clock started that still looks alive after this long is taken as gone (its pid was reused). */
export const SCRIPT_RUNS_AT_MOST_MS = 60 * 60 * 1000;
export const MONEY_SCRIPT = "money:run";
export const PULSE_SCRIPT = "crew:pulse";
/** Every crew member's own learning and making, apart from any project. */
export const SCHOOL_SCRIPT = "crew:school";
/** The crew's role check (step 142): when the school calendar says a member is due; with no calendar, after school runs, a week apart at most. */
export const CHECK_SCRIPT = "crew:check";
export const CHECK_EVERY_MS = 7 * 24 * 60 * 60 * 1000;
/** A check that left someone due (a failed run, a member with no agent file) is tried again only after this, so it can't run every tick. */
export const CHECK_RETRY_AFTER_MS = 6 * 60 * 60 * 1000;
/** Once per check window, after its finalize-by day: report cards, then vs now, the conference and its push. */
export const REPORT_DAY_SCRIPT = "crew:report-day";
/** Moves old working files into archive/ (never deletes), once per window after report day. */
export const RETENTION_SCRIPT = "crew:retention";
/** After this long the clock stops waiting on a /parallel it started and goes on (the run itself keeps going until its own limit). */
export const BUILD_WAIT_AT_MOST_MS = 90 * 60 * 1000;
/** A house skipped for the same reason is told to the owner once in this long, not every tick. */
export const SKIP_TOLD_EVERY_MS = 6 * 60 * 60 * 1000;
/** Outreach by the hour of day it's due (steps 93 and 94). A missed slot still runs later the same day. */
export const OUTREACH_SLOTS: readonly { script: string; hour: number }[] = [
  { script: "crew:outreach", hour: 9 },
  { script: "crew:email", hour: 9 },
  { script: "crew:email", hour: 15 },
];

export type ClockJob = { kind: "build"; project: string } | { kind: "round"; project: string } | { kind: "script"; script: string; member?: string } | { kind: "fix"; report: string };

/** `headAtStart`: a build's house commit when it started, so its end can tell whether it built anything. */
export type ClockRunning = { job: ClockJob; startedAt: string; pid: number | null; headAtStart?: string };

export type ClockState = {
  lastPulseAt: string | null;
  /** Each outreach slot ("crew:email@15") with the day it last ran ("2026-12-14"). */
  slotsRan: Record<string, string>;
  running: ClockRunning | null;
  /** When each project's last improvement round (step 67) started. */
  lastRoundAt: Record<string, string>;
  /** When the money crew last started: rounds and money take turns once nothing is left to build. */
  lastMoneyAt: string | null;
  /** When each project's last /parallel was sent, so projects take turns and one that stops right away (a messy folder) isn't resent every tick. */
  lastBuildAt?: Record<string, string>;
  /** When the crew last went to school. */
  lastSchoolAt?: string | null;
  /** Whether the last work job was a build: builds and everything else take turns, so money and school always get time. */
  lastWasBuild?: boolean;
  /** School runs started on `day`: every crew member gets one a day ahead of the queue. */
  schoolToday?: { day: string; runs: number };
  /** Keani's Study now taps today (step 174), capped so boredom can't eat the plan. */
  studyNow?: { day: string; taps: number };
  /** When the role check last started. */
  lastCheckAt?: string | null;
  /** The check window whose report day last started, and when: a run that didn't finish is retried after REPORT_DAY_RETRY_MS. */
  reportDayFor?: string;
  reportDayAt?: string;
  /** The check window whose retention started, after its report day. */
  retentionFor?: string;
  /** Whether the last job was school, so a school slot never runs twice in a row and the rest keeps moving. */
  lastWasSchool?: boolean;
  /** Each project whose last clock build ended with no new commit, by its PLAN.md's hash then: what's left is on the owner, so it waits until the plan changes. */
  nothingToBuild?: Record<string, string>;
};

/** A run that ends early gets another go only after this, while the other projects have theirs. */
export const BUILD_AGAIN_AFTER_MS = 6 * 60 * 60 * 1000;

/**
 * What the clock can see right now: the houses /parallel could build, the houses done enough for a round, package.json's script names, how many crew members go to school, and the oldest problem report nobody picked up.
 * With the school calendar: `checksDue`, how many members the role check would test now, `closedWindow`, the newest check window past its finalize-by day, and `reportedWindow`, the newest one whose report day finished. All are left out when there's no calendar.
 */
export type ClockWorld = {
  buildable: readonly string[];
  roundable: readonly string[];
  scripts: ReadonlySet<string>;
  crewCount?: number;
  schoolOwed?: number;
  newReport?: string;
  checksDue?: number;
  closedWindow?: string;
  reportedWindow?: string;
  /** The oldest move a crew member picked that's still on their menu (step 170): it runs after the clock's fixed duties. */
  chosen?: ClockJob;
};

/** A report day that started but never marked its window done waits this long before it's tried again. */
export const REPORT_DAY_RETRY_MS = 60 * 60 * 1000;

export const EMPTY_CLOCK_STATE: ClockState = { lastPulseAt: null, slotsRan: {}, running: null, lastRoundAt: {}, lastMoneyAt: null };

export function dayOf(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function slotKeyOf(slot: { script: string; hour: number }): string {
  return `${slot.script}@${slot.hour}`;
}

function dueSlots(state: ClockState, now: Date, scripts: ReadonlySet<string>) {
  return OUTREACH_SLOTS.filter((slot) => scripts.has(slot.script) && now.getHours() >= slot.hour && state.slotsRan[slotKeyOf(slot)] !== dayOf(now));
}

/** The project whose last round is oldest; one that never had a round comes first. */
function roundProjectOf(state: ClockState, roundable: readonly string[]): string | undefined {
  const startedAt = (project: string) => (state.lastRoundAt[project] === undefined ? -Infinity : Date.parse(state.lastRoundAt[project]));
  return [...roundable].sort((one, other) => startedAt(one) - startedAt(other))[0];
}

/** The buildable project sent /parallel longest ago (never first, street order breaking ties), skipping any sent too recently. */
function buildProjectOf(state: ClockState, now: Date, buildable: readonly string[]): string | undefined {
  const sentAt = (project: string) => {
    const at = state.lastBuildAt?.[project];
    return at === undefined ? -Infinity : Date.parse(at);
  };
  return [...buildable].filter((project) => now.getTime() - sentAt(project) >= BUILD_AGAIN_AFTER_MS).sort((one, other) => sentAt(one) - sentAt(other))[0];
}

function schoolRunsToday(state: ClockState, now: Date): number {
  return state.schoolToday?.day === dayOf(now) ? state.schoolToday.runs : 0;
}

/**
 * A member's daily school slot is owed: it goes ahead of builds, rounds and outreach, but never twice in a row.
 * With the school's own list (`schoolOwed`: members with no good run today), a run that made nothing is owed again;
 * counting runs alone let a failed run use up a member's day.
 */
function schoolSlotDue(state: ClockState, now: Date, world: ClockWorld): boolean {
  if (!world.scripts.has(SCHOOL_SCRIPT) || state.lastWasSchool === true) return false;
  return world.schoolOwed !== undefined ? world.schoolOwed > 0 : schoolRunsToday(state, now) < (world.crewCount ?? 0);
}

/** The role check is owed: the calendar says someone's due; with no calendar, the crew went to school since the last one, and that one is a week old. */
function checkDue(state: ClockState, now: Date, world: ClockWorld): boolean {
  if (!world.scripts.has(CHECK_SCRIPT)) return false;
  if (world.checksDue !== undefined) return world.checksDue > 0 && (!state.lastCheckAt || now.getTime() - Date.parse(state.lastCheckAt) >= CHECK_RETRY_AFTER_MS);
  if (!state.lastSchoolAt) return false;
  if (!state.lastCheckAt) return true;
  return Date.parse(state.lastSchoolAt) > Date.parse(state.lastCheckAt) && now.getTime() - Date.parse(state.lastCheckAt) >= CHECK_EVERY_MS;
}

/** Done is report day's own marker, never the clock's start stamp, so a crashed run is tried again. */
function reportDayDue(state: ClockState, now: Date, world: ClockWorld): boolean {
  if (!world.scripts.has(REPORT_DAY_SCRIPT) || world.closedWindow === undefined || world.reportedWindow === world.closedWindow) return false;
  if (state.reportDayFor !== world.closedWindow || !state.reportDayAt) return true;
  return now.getTime() - Date.parse(state.reportDayAt) >= REPORT_DAY_RETRY_MS;
}

function retentionDue(state: ClockState, world: ClockWorld): boolean {
  return world.scripts.has(RETENTION_SCRIPT) && world.closedWindow !== undefined && world.reportedWindow === world.closedWindow && state.retentionFor !== world.closedWindow;
}

function lastAnyRoundAt(state: ClockState): number | null {
  const times = Object.values(state.lastRoundAt).map((at) => Date.parse(at));
  return times.length === 0 ? null : Math.max(...times);
}

/** The job that isn't a build whose turn it is: the money crew, crew school or an improvement round, whichever started longest ago (money first, then school, when none has run). */
function restJobOf(state: ClockState, world: ClockWorld): ClockJob | null {
  const round = roundProjectOf(state, world.roundable);
  const lastRound = lastAnyRoundAt(state);
  const options: { job: ClockJob; at: number; order: number }[] = [];
  if (round !== undefined) options.push({ job: { kind: "round", project: round }, at: lastRound ?? -1, order: 0 });
  if (world.scripts.has(SCHOOL_SCRIPT)) options.push({ job: { kind: "script", script: SCHOOL_SCRIPT }, at: state.lastSchoolAt ? Date.parse(state.lastSchoolAt) : -2, order: 1 });
  if (world.scripts.has(MONEY_SCRIPT)) options.push({ job: { kind: "script", script: MONEY_SCRIPT }, at: state.lastMoneyAt ? Date.parse(state.lastMoneyAt) : -3, order: 2 });
  return options.sort((one, other) => one.at - other.at || one.order - other.order)[0]?.job ?? null;
}

/**
 * The one job the clock starts now: pulse when due, then the owner's oldest
 * new problem report, then a crew member's daily school slot, then an outreach slot that's due, then the role check, then a window's
 * report day and its retention, then the move a crew member picked, then build, then an
 * improvement round, school or the money crew, taking turns. With nothing to build and no round, the crew studies
 * past its daily slots (never twice in a row; the window share still caps it all).
 */
export function nextJob(state: ClockState, now: Date, world: ClockWorld): ClockJob | null {
  if (world.scripts.has(PULSE_SCRIPT) && (state.lastPulseAt === null || now.getTime() - Date.parse(state.lastPulseAt) >= PULSE_EVERY_MS)) {
    return { kind: "script", script: PULSE_SCRIPT };
  }
  if (world.newReport !== undefined) return { kind: "fix", report: world.newReport };
  if (schoolSlotDue(state, now, world)) return { kind: "script", script: SCHOOL_SCRIPT };
  const slot = dueSlots(state, now, world.scripts)[0];
  if (slot !== undefined) return { kind: "script", script: slot.script };
  if (checkDue(state, now, world)) return { kind: "script", script: CHECK_SCRIPT };
  if (reportDayDue(state, now, world)) return { kind: "script", script: REPORT_DAY_SCRIPT };
  if (retentionDue(state, world)) return { kind: "script", script: RETENTION_SCRIPT };
  if (world.chosen !== undefined) return world.chosen;
  const build = buildProjectOf(state, now, world.buildable);
  if (nothingToWorkOn(world, build) && world.scripts.has(SCHOOL_SCRIPT) && state.lastWasSchool !== true) return { kind: "script", script: SCHOOL_SCRIPT };
  const rest = restJobOf(state, world);
  if (build !== undefined && (state.lastWasBuild !== true || rest === null)) return { kind: "build", project: build };
  return rest;
}

function nothingToWorkOn(world: ClockWorld, build: string | undefined): boolean {
  return build === undefined && world.roundable.length === 0;
}

function roundStamped(state: ClockState, project: string, now: Date): ClockState {
  return { ...state, lastRoundAt: { ...state.lastRoundAt, [project]: now.toISOString() } };
}

/** The state after `job` started: a pulse is stamped, and every due slot of the same script counts as run today. */
export function startedState(state: ClockState, job: ClockJob, now: Date, pid: number | null, world: ClockWorld): ClockState {
  const running: ClockRunning = { job, startedAt: now.toISOString(), pid };
  // A report fix jumps the queue, so it leaves every turn where it was.
  if (job.kind === "fix") return { ...state, running };
  if (job.kind === "script" && job.script === PULSE_SCRIPT) return { ...state, lastPulseAt: now.toISOString(), running };
  if (job.kind === "script" && job.script === SCHOOL_SCRIPT) {
    const schoolToday = { day: dayOf(now), runs: schoolRunsToday(state, now) + 1 };
    // A slot that jumped the queue leaves the build/rest turn where it was.
    const lastWasBuild = schoolSlotDue(state, now, world) ? state.lastWasBuild : false;
    return { ...state, lastSchoolAt: now.toISOString(), lastWasBuild, schoolToday, lastWasSchool: true, running };
  }
  const notSchool = { ...state, lastWasSchool: false };
  // A check is small and weekly: like an outreach slot, it leaves the build/rest turn where it was.
  if (job.kind === "script" && job.script === CHECK_SCRIPT) return { ...notSchool, lastCheckAt: now.toISOString(), running };
  if (job.kind === "script" && job.script === REPORT_DAY_SCRIPT && reportDayDue(state, now, world)) return { ...notSchool, reportDayFor: world.closedWindow, reportDayAt: now.toISOString(), running };
  if (job.kind === "script" && job.script === RETENTION_SCRIPT && retentionDue(state, world)) return { ...notSchool, retentionFor: world.closedWindow, running };
  if (job.kind === "build") return { ...notSchool, lastWasBuild: true, running };
  if (job.kind === "round") return { ...roundStamped(notSchool, job.project, now), lastWasBuild: false, running };
  if (job.script === MONEY_SCRIPT) return { ...notSchool, lastMoneyAt: now.toISOString(), lastWasBuild: false, running };
  const slotsRan = { ...state.slotsRan };
  for (const slot of dueSlots(state, now, world.scripts)) if (slot.script === job.script) slotsRan[slotKeyOf(slot)] = dayOf(now);
  return { ...notSchool, slotsRan, running };
}

export type ClockDoors = {
  now: Date;
  state: ClockState;
  world: () => ClockWorld;
  /** Why crew work can't start now (the step 68 gate), or null when it can. */
  resting: () => string | null;
  stillRunning: (running: ClockRunning, now: Date) => boolean;
  /** Why the clock should stop waiting on a run that's still going (it sits on an ask, or ran too long), or null to keep waiting. */
  stuckWords?: (running: ClockRunning, now: Date) => string | null;
  /** Tells the owner, in the pulse, that something was skipped and why. */
  told?: (project: string, words: string) => void;
  startBuild: (project: string) => { started: true } | { started: false; reason: string };
  startRound: (project: string) => { started: true } | { started: false; reason: string };
  startScript: (script: string, member?: string) => number;
  /** Starts Hexx on a problem report; none when the clock can't fix reports. */
  startFix?: (report: string) => { started: true } | { started: false; reason: string };
  /** The house's current commit, or null when it can't be read. */
  headOf?: (project: string) => string | null;
  /** The hash of the house's PLAN.md now, or null when it has none. */
  planHashOf?: (project: string) => string | null;
  /** The crew member whose school turn is next (who studied longest ago), for the clock's words. */
  nextStudent?: () => string | null;
  /** Writes down how a job ended, or that the clock moved on while it kept going (`stuck` says why). */
  jobEnded?: (running: ClockRunning, stuck: string | null) => void;
  /** Marks the report of a fix run that ended. */
  fixEnded?: (running: ClockRunning) => void;
  save: (state: ClockState) => void;
};

export type ClockOutcome =
  | { outcome: "started"; job: ClockJob; words: string }
  | { outcome: "not_started"; job: ClockJob; words: string }
  | { outcome: "busy" | "resting" | "idle"; words: string };

export function jobWords(job: ClockJob): string {
  if (job.kind === "build") return `/parallel in ${job.project}`;
  if (job.kind === "fix") return `Hexx on your problem report`;
  if (job.kind === "round") return `an improvement round in ${job.project}`;
  return job.member === undefined ? job.script : `${job.script} for ${job.member}`;
}

/** After a clock build ends: no new commit means what's left needs the owner, so the plan as it stands is remembered and skipped. */
function buildEndedState(state: ClockState, running: ClockRunning, ended: boolean, doors: ClockDoors): ClockState {
  if (!ended || running.job.kind !== "build" || running.headAtStart === undefined) return state;
  const project = running.job.project;
  const { [project]: _forgotten, ...others } = state.nothingToBuild ?? {};
  const head = doors.headOf?.(project) ?? null;
  const planHash = doors.planHashOf?.(project) ?? null;
  if (head === null || head !== running.headAtStart || planHash === null) return { ...state, nothingToBuild: others };
  return { ...state, nothingToBuild: { ...others, [project]: planHash } };
}

/** One tick of the clock: starts at most one job. */
export function tickClock(doors: ClockDoors): ClockOutcome {
  const { now } = doors;
  const running = doors.state.running;
  const stillGoing = running !== null && doors.stillRunning(running, now);
  let stuck: string | null = null;
  if (running !== null && stillGoing) {
    stuck = doors.stuckWords?.(running, now) ?? null;
    if (stuck === null) return { outcome: "busy", words: `${jobWords(running.job)} is still running.` };
    const job = running.job;
    doors.told?.(job.kind === "script" ? job.script : job.kind === "fix" ? "agent-hub" : job.project, stuck);
  }
  const ended = running !== null && !stillGoing;
  const state = running === null ? doors.state : buildEndedState({ ...doors.state, running: null }, running, ended, doors);
  if (running !== null) doors.jobEnded?.(running, stuck);
  if (running?.job.kind === "fix") doors.fixEnded?.(running);
  // A finished run is forgotten even on a tick that starts nothing.
  const forgetFinished = () => {
    if (running !== null) doors.save(state);
  };
  const resting = doors.resting();
  if (resting !== null) {
    forgetFinished();
    return { outcome: "resting", words: resting };
  }
  const world = doors.world();
  const job = nextJob(state, now, world);
  if (job === null) {
    forgetFinished();
    return { outcome: "idle", words: "Nothing to start: no house has a step ready or is done enough for a round, and no crew script is set up." };
  }
  const extraStudy = job.kind === "script" && job.script === SCHOOL_SCRIPT && !schoolSlotDue(state, now, world) && nothingToWorkOn(world, buildProjectOf(state, now, world.buildable));
  // Asked before the run starts: school takes its turn first thing.
  const student = extraStudy ? ((job.kind === "script" ? job.member : undefined) ?? doors.nextStudent?.() ?? null) : null;
  let pid: number | null = null;
  if (job.kind === "build") {
    const sent = doors.startBuild(job.project);
    const stamped = { ...state, lastBuildAt: { ...state.lastBuildAt, [job.project]: now.toISOString() } };
    if (!sent.started) {
      doors.save(stamped);
      return { outcome: "not_started", job, words: sent.reason };
    }
    const started = startedState(stamped, job, now, pid, world);
    const headAtStart = doors.headOf?.(job.project) ?? null;
    doors.save(headAtStart === null || started.running === null ? started : { ...started, running: { ...started.running, headAtStart } });
    return { outcome: "started", job, words: `Started ${jobWords(job)}.` };
  } else if (job.kind === "fix") {
    const sent = doors.startFix?.(job.report) ?? { started: false, reason: "The clock can't start report fixes here." };
    if (!sent.started) {
      doors.save(state);
      return { outcome: "not_started", job, words: sent.reason };
    }
  } else if (job.kind === "round") {
    const sent = doors.startRound(job.project);
    if (!sent.started) {
      // Stamped anyway, so one project that can't take a round doesn't block the others.
      doors.save(roundStamped(state, job.project, now));
      return { outcome: "not_started", job, words: sent.reason };
    }
  } else {
    pid = doors.startScript(job.script, job.member);
  }
  doors.save(startedState(state, job, now, pid, world));
  return { outcome: "started", job, words: extraStudy ? `Nothing to build, so ${student ?? "the crew"}'s studying.` : `Started ${jobWords(job)}.` };
}

export function clockStateFileOf(chatsFolder: string): string {
  return join(dirname(chatsFolder), "crew-clock.json");
}

export function readClockState(file: string): ClockState {
  if (!existsSync(file)) return EMPTY_CLOCK_STATE;
  try {
    return { ...EMPTY_CLOCK_STATE, ...(JSON.parse(readFileSync(file, "utf8")) as Partial<ClockState>) };
  } catch {
    return EMPTY_CLOCK_STATE;
  }
}

/**
 * Every project the clock looks after: the street's houses first, then each
 * other project folder (the street only holds a few), never a frozen one.
 */
export function clockStreetOf(street: readonly StreetHouse[], others: readonly StreetHouse[], frozen: ReadonlySet<string>): StreetHouse[] {
  const named = new Set(street.map((house) => house.project));
  return [...street, ...others.filter((house) => !named.has(house.project))].filter((house) => !frozen.has(house.project));
}

export function planHashOf(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

/** Whether the PLAN.md in `folder` still has a step to build (one built and waiting for the owner to try doesn't hold up the rest). */
export function hasStepToBuild(project: string, folder: string): boolean {
  const { plan } = projectPlanOf(project, folder);
  return typeof plan !== "string" && plan.steps.some((step) => step.state === "current" || step.state === "not yet");
}

/**
 * A house /parallel can build now: some step is still to build, its chat is quiet, and the clock's last build
 * there didn't end with nothing built on this same plan (`nothingToBuild`, by plan hash).
 */
export function buildableHouses(desk: ChatDesk, told: (project: string, words: string) => void = () => {}, nothingToBuild: Readonly<Record<string, string>> = {}): string[] {
  return desk.street.flatMap((house) => {
    if (house.folder === undefined) return [];
    const { plan } = projectPlanOf(house.project, house.folder);
    if (typeof plan === "string") return [];
    if (!plan.steps.some((step) => step.state === "current" || step.state === "not yet")) return [];
    if (nothingToBuild[house.project] === planHashOf(plan.text)) {
      told(house.project, `Skipped ${house.project}: what's left needs you. The clock tries again once its PLAN.md changes.`);
      return [];
    }
    const chat = chatOfHouse(desk, house.project);
    if (chat.approvals.length > 0) told(house.project, `Skipped building ${house.project}: its chat is waiting on your answer (${chat.approvals.length} ${chat.approvals.length === 1 ? "ask" : "asks"}). Answer or stop it in the hub and the clock picks it up again.`);
    else if (chat.running) told(house.project, `Skipped building ${house.project} for now: a chat there is still running.`);
    return chat.running || chat.approvals.length > 0 ? [] : [house.project];
  });
}

/** The folder of the house a clock run waits on, if it's a house. */
function runningProjectOf(running: ClockRunning): string | null {
  return running.job.kind === "script" || running.job.kind === "fix" ? null : running.job.project;
}

/** Why the clock stops waiting on `running`: it sits on an ask nobody answered, or it's been going longer than the clock waits. */
export function stuckWordsOf(running: ClockRunning, now: Date, waitingAsks: (project: string) => string[]): string | null {
  const project = runningProjectOf(running);
  if (project === null) return null;
  const asks = waitingAsks(project);
  const what = running.job.kind === "build" ? "/parallel" : "the improvement round";
  if (asks.length > 0) return `Moved on from ${what} in ${project}: it's waiting on your answer (${asks[0]}${asks.length > 1 ? ` and ${asks.length - 1} more` : ""}). It keeps waiting there for you; the clock went on to other work.`;
  const minutes = Math.round((now.getTime() - Date.parse(running.startedAt)) / 60000);
  if (now.getTime() - Date.parse(running.startedAt) >= BUILD_WAIT_AT_MOST_MS) return `Moved on from ${what} in ${project}: still going after ${minutes} minutes. It keeps running; the clock went on to other work.`;
  return null;
}

/** agent-hub's own house for the clock: a worktree on its own branch, so the crew improves the hub without touching the copy that's running. */
export const CREW_HUB_BRANCH = "parallel/crew-hub";
export function crewHubHouseOf(repo: string, git: (args: readonly string[]) => string): StreetHouse | null {
  const folder = join(repo, ".claude", "worktrees", "crew-hub");
  try {
    if (!existsSync(folder)) {
      const branchExists = git(["branch", "--list", CREW_HUB_BRANCH]).trim() !== "";
      git(branchExists ? ["worktree", "add", folder, CREW_HUB_BRANCH] : ["worktree", "add", "-b", CREW_HUB_BRANCH, folder, "HEAD"]);
    }
    // The worktree shares the running copy's installed packages instead of a second install.
    if (!existsSync(join(folder, "node_modules")) && existsSync(join(repo, "node_modules"))) symlinkSync(join(repo, "node_modules"), join(folder, "node_modules"));
    return { project: "agent-hub", folder };
  } catch {
    return null;
  }
}

/** Who the role check would test and the newest closed check window, from the school calendar; nothing when there's no calendar, so the old weekly rule stands. */
export function calendarWorldOf(schoolFolder: string, now: Date): Pick<ClockWorld, "checksDue" | "closedWindow" | "reportedWindow"> {
  const calendar = calendarIn(schoolFolder);
  if (calendar === null) return {};
  const closed = lastClosedWindowOn(calendar, localDayOf(now.toISOString()));
  const reported = reportedWindowIn(schoolFolder);
  return { checksDue: dueMembersIn(schoolFolder, now).length, ...(closed !== null && { closedWindow: closed.id }), ...(reported !== null && { reportedWindow: reported }) };
}

function scriptNamesOf(repo: string): Set<string> {
  return new Set(Object.keys((JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts));
}

/** Whether a job the clock (or a Study now tap) started is still going. */
export function clockJobStillRunning(chatsFolder: string, running: ClockRunning, at: Date): boolean {
  if (running.job.kind === "build") return isParallelRunning(chatsFolder, running.job.project);
  if (running.job.kind === "round") return isRoundRunning(chatsFolder, running.job.project);
  if (running.job.kind === "fix") return isFixRunning(chatsFolder);
  return running.pid !== null && pidAlive(running.pid) && at.getTime() - Date.parse(running.startedAt) < SCRIPT_RUNS_AT_MOST_MS;
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Starts an npm script that outlives this tick, logging beside the clock. Returns its process id. */
function startDetached(repo: string, stateFile: string, script: string, args: readonly string[]): number {
  mkdirSync(dirname(stateFile), { recursive: true });
  const log = openSync(join(dirname(stateFile), "crew-clock.log"), "a");
  const child = spawnChild("npm", ["run", "--silent", script, ...(args.length === 0 ? [] : ["--", ...args])], { cwd: repo, detached: true, stdio: ["ignore", log, log] });
  child.unref();
  if (child.pid === undefined) throw new Error(`${script} couldn't be started.`);
  return child.pid;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const now = hubFrozenAt() ?? new Date();
  const chatsFolder = chatsFolderOf(hubDatabasePath());
  const stateFile = clockStateFileOf(chatsFolder);
  const repo = process.cwd();
  const live = deskNow();
  const crewHub = crewHubHouseOf(repo, (args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
  const others = projectFoldersUnder(projectsFoldersFrom()).filter((house) => house.project !== "agent-hub");
  const desk = { ...live, now, street: [...clockStreetOf(live.street.filter((house) => house.project !== "agent-hub"), others, frozenProjects()), ...(crewHub === null ? [] : [crewHub])] };
  const told = (project: string, words: string) => {
    logSkipOnce(chatsFolder, project, words, now, SKIP_TOLD_EVERY_MS);
  };
  const folderOf = (project: string) => desk.street.find((house) => house.project === project)?.folder;
  const state = readClockState(stateFile);
  trimLaunchdLogs(dirname(stateFile));
  // The crew builds agent-hub in its own worktree, whose PLAN.md lags the owner's: a step is only buildable if the owner's copy agrees.
  const buildable = () => buildableHouses(desk, told, state.nothingToBuild).filter((project) => project !== "agent-hub" || hasStepToBuild(project, repo));
  let world: ClockWorld | null = null;
  const worldNow = (): ClockWorld =>
    (world ??= { buildable: buildable(), roundable: roundableHouses(desk), scripts: scriptNamesOf(repo), crewCount: crewMembersIn().length, schoolOwed: owedTodayOf(crewMembersIn(), schoolStateOf(SCHOOL_FOLDER), now).length, newReport: nextNewReportOf(hubDataFolderOf(chatsFolder))?.id, ...calendarWorldOf(SCHOOL_FOLDER, now) });
  // A fix the owner asked for from the phone goes ahead of all crew work.
  // The crew's jobs need Claude, so none starts while the Mac is signed out. The status is asked at most once a tick, and only then.
  let signedIn: boolean | null | undefined;
  const waitsForLogin = () => signedOutPause(hubDataFolderOf(chatsFolder), now, () => (signedIn === undefined ? (signedIn = claudeSaysSignedIn()) : signedIn));
  const crewWaitsFor = () => (isFixModeRunning(chatsFolder) ? FIX_MODE_BUSY_WORDS : crewPausedWords(chatsFolder, now) ?? waitsForLogin());
  const movesFolder = movesFolderOf(hubDataFolderOf(chatsFolder));
  const crewNames: string[] = [];
  let moves: MovesState | null = null;
  let picked: PickedJob | null = null;
  const moveEntries: MoveEntry[] = [];
  // The crew's own picks never stop the clock: if choosing breaks, the clock runs its usual order.
  try {
    const claudeHome = claudeHomeFrom();
    const crew = crewOf(claudeHome);
    crewNames.push(...crew.map((agent) => agent.name));
    const selves = hallSelvesOf(claudeHome, crew);
    let current = readMovesState(movesFolder);
    const sheets = crew.map((agent) => sheetOf(agent.name, agent.display, selves.get(agent.name)?.card ?? [], goalsIn(join(SCHOOL_FOLDER, agent.name)), selves.get(agent.name)?.notes ?? [], worldNow(), current, now));
    // Choosing is a Claude run on the owner's plan, so it waits whenever the crew is resting.
    if (crewWaitsFor() === null) {
      const chosen = chooseMoves(sheets, current, now, (prompt) => askClaudeToChoose(prompt, chatsFolder));
      current = chosen.state;
      moveEntries.push(...chosen.entries);
      if (chosen.failed) console.error(`${now.toISOString()} The crew's Claude run to choose moves didn't answer; asked again next tick.`);
    }
    const next = nextPickOf(current, new Map(sheets.map((sheet) => [sheet.agent, sheet.menu])), now);
    moveEntries.push(...next.entries);
    moves = next.state;
    picked = next.next;
  } catch (problem) {
    console.error(`${now.toISOString()} Crew moves skipped: ${problem instanceof Error ? problem.message : String(problem)}`);
  }
  try {
    const outcome = tickClock({
      now,
      state,
      world: () => ({ ...worldNow(), ...(picked === null ? {} : { chosen: picked.job }) }),
      resting: () => {
        // An account limit is told once per reset, so the owner hears why the crew went quiet.
        const limit = restingNow(hubDataFolderOf(chatsFolder), now);
        if (limit !== null) told("agent-hub", limit.reason);
        const signedOut = waitsForLogin();
        if (signedOut !== null) told("agent-hub", signedOut);
        return crewWaitsFor();
      },
      stillRunning: (running, at) => clockJobStillRunning(chatsFolder, running, at),
      stuckWords: (running, at) => stuckWordsOf(running, at, (project) => chatOfHouse(desk, project).approvals.map((ask) => ask.plain)),
      told,
      nextStudent: () => {
        const member = nextMemberOf(crewMembersIn(), schoolStateOf(SCHOOL_FOLDER), now);
        return member === undefined ? null : member.name.charAt(0).toUpperCase() + member.name.slice(1);
      },
      headOf: (project) => {
        const folder = folderOf(project);
        if (folder === undefined) return null;
        try {
          return execFileSync("git", ["rev-parse", "HEAD"], { cwd: folder, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
        } catch {
          return null;
        }
      },
      planHashOf: (project) => {
        const folder = folderOf(project);
        const plan = folder === undefined ? "missing" : projectPlanOf(project, folder).plan;
        return typeof plan === "string" ? null : planHashOf(plan.text);
      },
      startBuild: (project) => {
        const sent = runParallel(desk, project, { unattended: true });
        return sent.sent ? { started: true } : { started: false, reason: sent.reason };
      },
      startRound: (project) => {
        const sent = startRound(desk, project);
        return sent.started ? { started: true } : { started: false, reason: sent.reason };
      },
      startFix: (report) => {
        const sent = startFix(desk, repo, report);
        return sent.started ? { started: true } : { started: false, reason: sent.reason };
      },
      jobEnded: (running, stuck) => {
        try {
          logJobEnd(movesFolder, running, stuck === null ? jobEndOf(chatsFolder, stateFile, running) : { how: "going", words: stuck, at: null });
        } catch (problem) {
          console.error(`${now.toISOString()} Couldn't write down how ${jobWords(running.job)} ended: ${problem instanceof Error ? problem.message : String(problem)}`);
        }
      },
      fixEnded: () => {
        const ended = finishFix(chatsFolder, now);
        // The pulse and the Notion log both read this line.
        if (ended !== null) console.log(`${now.toISOString()} ${JSON.stringify({ outcome: ended.fixed ? "fixed" : "needs_you", words: ended.words })}`);
      },
      startScript: (script, member) => startClockScript(repo, stateFile, script, member === undefined ? [] : ["--member", member]),
      save: (state) => {
        mkdirSync(dirname(stateFile), { recursive: true });
        writeFileSync(stateFile, `${JSON.stringify(state, null, 2)}\n`);
      },
    });
    console.log(`${now.toISOString()} ${JSON.stringify(outcome)}`);
    if (moves !== null) {
      const after = afterTick(moves, outcome, picked, crewNames, now);
      saveMoves(movesFolder, after.state, [...moveEntries, ...after.entries]);
    }
  } catch (problem) {
    console.error(problem instanceof Error ? problem.message : String(problem));
    process.exitCode = 1;
  }
  // Debriefs (step 173) use what's left of a window, so they don't wait on the crew's own share of it or on a job that's running.
  try {
    const places = { dataFolder: hubDataFolderOf(chatsFolder), claudeHome: claudeHomeFrom() };
    if (!isFixModeRunning(chatsFolder) && waitsForLogin() === null && debriefsDue(places, crewNames, usageOf(chatsFolder, now), now)) startDetached(repo, stateFile, DEBRIEF_SCRIPT, []);
  } catch (problem) {
    console.error(`${now.toISOString()} Debriefs skipped: ${problem instanceof Error ? problem.message : String(problem)}`);
  }
}
