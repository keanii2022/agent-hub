// The crew's role check (step 142): proof the crew learns, measured. Each
// member answers its fixed tasks (config/role-checks.ts) as itself, its agent
// file as the whole system prompt. Step 142b makes it a fair test: the same
// tasks, model and day, once with the member's learned.md in the prompt and
// once without it or any earned rule, so the difference is what the lessons
// did. Answers are graded here by script, never by a model, and each run
// appends one line to data/crew-school/<member>/checks.jsonl.
//
// The school calendar (calendar.json, beside the shelves) sets when a member
// is checked, the way early grades run benchmark windows: the first check on a
// question set is the baseline, then one checkpoint in each fixed window every
// 4 weeks. Members on extra help (tier 2 in tiers.json) also get a progress
// check every week. With no calendar yet, the older rule stands: a check when
// it studied since a check a week old. The crew clock starts this after school
// runs; a hard cap stops a run before it can spend more than TOTAL_BUDGET_USD.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ROLE_CHECKS, type PassBar, type RoleTask } from "../../config/role-checks";
import { LOG_MAX_BYTES, appendCapped, tailOf } from "../../lib/hub/capped-log";
import { resultLineOf } from "../hub/ask-claude";
import { noteLoginOf } from "../hub/claude-login";
import { updateFileLocked, writeFileAtomic } from "./safe-write.mjs";

const HUB_FOLDER = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCHOOL_FOLDER = join(HUB_FOLDER, "data", "crew-school");
const AGENTS_FOLDER = join(homedir(), ".claude", "agents");
export const CHECK_MODEL = "haiku";
/** Per answer, and a member gives two (with and without lessons): far above what one should cost. */
export const MEMBER_BUDGET_USD = 0.04;
/** The whole run stops before a member could push spending past this; the full crew's 20 answers fit under it. */
export const TOTAL_BUDGET_USD = 0.9;
export const CHECK_AGAIN_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
const RUN_TIMEOUT_MS = 3 * 60 * 1000;
const SAID_LETTERS_KEPT = 400;
/** Only the end of a long log goes in: the newest lessons are the ones under test. */
const LOG_LETTERS_AT_MOST = 12_000;
export const CHECKS_FILE = "checks.jsonl";

export type TaskResult = { id: string; pass: boolean; missed: string[]; said: string };
/** `unread`: the start of a reply with no task headings in it, kept so a zero can be checked by eye. */
export type CheckSide = { passed: number; total: number; score: number; tasks: TaskResult[]; unread?: string };
/** The top-level score is with lessons; `without` is the same tasks with no lessons (null when there were none to take away). */
export type CheckRecord = CheckSide & { at: string; model: string; checks: string; lessons: number; without: CheckSide | null; costUsd: number | null; kind?: CheckKind; window?: string; late?: boolean };

/** `baseline`: first check on a question set. `checkpoint`: inside a calendar window. `progress`: any other check. */
export type CheckKind = "baseline" | "checkpoint" | "progress";
/** Days are the Mac's local calendar days, `YYYY-MM-DD`. A check after `end` still counts for the window until `finalizeBy`, when the window had none. */
export type CheckWindow = { id: string; start: string; end: string; finalizeBy: string };
export type SchoolCalendar = { startsOn: string; everyDays: number; openDays: number; finalizeDaysAfter: number; windows: CheckWindow[] };
export type Tier = 1 | 2;

export const CALENDAR_FILE = "calendar.json";
export const TIERS_FILE = "tiers.json";
export const WINDOW_EVERY_DAYS = 28;
export const WINDOW_OPEN_DAYS = 7;
export const FINALIZE_DAYS_AFTER = 2;
/** How many windows calendar.json lists ahead of today, so Keani can read the dates. */
const WINDOWS_LISTED_AHEAD = 13;

/** A local day `days` later; done on UTC dates so a clock change can't skip or repeat a day. */
export function dayPlus(day: string, days: number): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date + days)).toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
}

/** Window `number` (1 is the first after the baseline day): as listed in calendar.json when Keani moved it, else worked out from the start day. */
export function windowOf(calendar: SchoolCalendar, number: number): CheckWindow {
  const listed = calendar.windows[number - 1];
  if (listed?.id === `window-${number}`) return listed;
  const start = dayPlus(calendar.startsOn, calendar.everyDays * number);
  const end = dayPlus(start, calendar.openDays - 1);
  return { id: `window-${number}`, start, end, finalizeBy: dayPlus(end, calendar.finalizeDaysAfter) };
}

/** Window-N's number, or null for anything else. */
export function windowNumberOf(id: string): number | null {
  const number = /^window-(\d+)$/.exec(id)?.[1];
  return number === undefined ? null : Number(number);
}

/** A calendar starting on `startsOn` (the baseline day), listing windows through `through` and some ahead. */
export function calendarFrom(startsOn: string, through: string = startsOn): SchoolCalendar {
  const base = { startsOn, everyDays: WINDOW_EVERY_DAYS, openDays: WINDOW_OPEN_DAYS, finalizeDaysAfter: FINALIZE_DAYS_AFTER, windows: [] };
  const count = Math.max(0, Math.floor(daysBetween(startsOn, through) / WINDOW_EVERY_DAYS)) + WINDOWS_LISTED_AHEAD;
  return { ...base, windows: Array.from({ length: count }, (_, at) => windowOf(base, at + 1)) };
}

const isDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

/** A hand-moved window is kept when its dates make sense: in order, and after the window before it closed. */
function withListedWindows(calendar: SchoolCalendar, listed: unknown): SchoolCalendar {
  if (!Array.isArray(listed)) return calendar;
  const windows = [...calendar.windows];
  for (const window of listed as Partial<CheckWindow>[]) {
    const number = typeof window?.id === "string" ? windowNumberOf(window.id) : null;
    if (number === null || number < 1 || number > windows.length) continue;
    const { start, end, finalizeBy } = window;
    const before = number === 1 ? calendar.startsOn : windows[number - 2].finalizeBy;
    if (!isDay(start) || !isDay(end) || !isDay(finalizeBy) || !(before < start && start <= end && end <= finalizeBy)) {
      console.error(`calendar.json: ${window.id} has dates out of order (${start} to ${end}, finalize by ${finalizeBy}); kept the worked-out dates instead.`);
      continue;
    }
    windows[number - 1] = { id: window.id as string, start, end, finalizeBy };
  }
  return { ...calendar, windows };
}

export function calendarIn(schoolFolder: string): SchoolCalendar | null {
  try {
    const calendar = JSON.parse(readFileSync(join(schoolFolder, CALENDAR_FILE), "utf8")) as Partial<SchoolCalendar>;
    if (!isDay(calendar.startsOn)) return null;
    return withListedWindows(calendarFrom(calendar.startsOn), calendar.windows);
  } catch {
    return null;
  }
}

/** The calendar, written on first use (starting `today`) and extended so the list always runs ahead of today. */
export function ensureCalendar(schoolFolder: string, today: string): SchoolCalendar {
  const file = join(schoolFolder, CALENDAR_FILE);
  let kept = calendarFrom(today);
  updateFileLocked(file, (current: string | null) => {
    let stored: Partial<SchoolCalendar> = { startsOn: today };
    if (current !== null) {
      try {
        stored = JSON.parse(current) as Partial<SchoolCalendar>;
      } catch {
        // A damaged file must never restart school from today: every stamped window would point at new dates.
        const startsOn = /"startsOn"\s*:\s*"(\d{4}-\d{2}-\d{2})"/.exec(current)?.[1];
        const aside = `${file}.bad-${new Date().toISOString().replace(/[:.]/g, "-")}`;
        writeFileSync(aside, current);
        if (startsOn === undefined) throw new Error(`calendar.json is damaged and its start day can't be read; nothing was changed (a copy is at ${aside}). Fix startsOn by hand.`);
        console.error(`calendar.json was damaged; kept its start day ${startsOn}, rewrote the rest, and saved the damaged copy as ${aside}.`);
        stored = { startsOn };
      }
      if (!isDay(stored.startsOn)) throw new Error(`calendar.json has no readable startsOn; nothing was changed. Fix it by hand.`);
    }
    kept = withListedWindows(calendarFrom(stored.startsOn as string, today), stored.windows);
    return `${JSON.stringify(kept, null, 2)}\n`;
  });
  return kept;
}

/** The window numbers worth looking at around `day`: a hand-moved window stays near its worked-out place. */
function numbersAround(calendar: SchoolCalendar, day: string): number[] {
  const number = Math.floor(daysBetween(calendar.startsOn, day) / calendar.everyDays);
  return [number + 1, number, number - 1, number - 2].filter((each) => each >= 1);
}

/** The window open on `day` (start through finalize-by), or null. */
export function openWindowOn(calendar: SchoolCalendar, day: string): CheckWindow | null {
  for (const number of numbersAround(calendar, day)) {
    const window = windowOf(calendar, number);
    if (day >= window.start && day <= window.finalizeBy) return window;
  }
  return null;
}

/** The newest window whose finalize-by day is before `day`, or null when none has closed. */
export function lastClosedWindowOn(calendar: SchoolCalendar, day: string): CheckWindow | null {
  for (const number of numbersAround(calendar, day)) {
    const window = windowOf(calendar, number);
    if (window.finalizeBy < day) return window;
  }
  return null;
}

/** The marker report day writes once a window's report day finished, so a crash means it's tried again. */
export const REPORT_DAY_FILE = "report-day.json";

/** The newest window whose report day finished: the marker, or for schools from before it, the saved conference's window (office.ts CONFERENCE_FILE). */
export function reportedWindowIn(schoolFolder: string): string | null {
  for (const name of [REPORT_DAY_FILE, "conference.json"]) {
    try {
      const read = JSON.parse(readFileSync(join(schoolFolder, name), "utf8")) as { window?: unknown };
      if (typeof read.window === "string" && windowNumberOf(read.window) !== null) return read.window;
    } catch {
      // Missing or damaged: try the next.
    }
  }
  return null;
}

/** A check counts for `window` when it names it, or (saved before windows were stamped) falls inside it. */
export function checkedFor(checks: readonly CheckRecord[], window: CheckWindow): boolean {
  return checks.some((check) => check.window === window.id || (check.window === undefined && check.late !== true && localDayOf(check.at) >= window.start && localDayOf(check.at) <= window.finalizeBy));
}

/** A member enrolled before `window` opened, so a gap in it counts against them. */
function enrolledBefore(checks: readonly CheckRecord[], window: CheckWindow): boolean {
  return checks.some((check) => localDayOf(check.at) < window.start);
}

/** The window a makeup check is owed for on `day`: only the newest closed one, and only when it had no check (the Mac was off). */
export function makeupWindowOf(calendar: SchoolCalendar | null, checks: readonly CheckRecord[], day: string): CheckWindow | null {
  const window = calendar === null ? null : lastClosedWindowOn(calendar, day);
  if (window === null || !enrolledBefore(checks, window) || checkedFor(checks, window)) return null;
  return window;
}

export type CheckpointStatus = "on time" | "made up late" | "makeup due" | "missed" | "open" | "not enrolled";

/** How `window`'s checkpoint stands on `day`. A gap more than one window old can't be made up: it's missed. */
export function checkpointStatusOf(calendar: SchoolCalendar, checks: readonly CheckRecord[], window: CheckWindow, day: string): CheckpointStatus {
  const forWindow = checks.filter((check) => check.window === window.id);
  if (forWindow.some((check) => check.late !== true) || (forWindow.length === 0 && checkedFor(checks, window))) return "on time";
  if (forWindow.length > 0) return "made up late";
  if (!enrolledBefore(checks, window)) return "not enrolled";
  if (day <= window.finalizeBy) return "open";
  return lastClosedWindowOn(calendar, day)?.id === window.id ? "makeup due" : "missed";
}

/** The next window starting after `day`. */
export function nextWindowAfter(calendar: SchoolCalendar, day: string): CheckWindow {
  for (const number of numbersAround(calendar, day).reverse()) if (windowOf(calendar, number).start > day) return windowOf(calendar, number);
  return windowOf(calendar, Math.max(1, Math.floor(daysBetween(calendar.startsOn, day) / calendar.everyDays) + 2));
}

/** What a check at `at` counts as, given the earlier checks on the same question set and model. */
export function checkKindOf(calendar: SchoolCalendar | null, earlier: readonly CheckRecord[], at: string): { kind: CheckKind; window?: string } {
  if (earlier.length === 0) return { kind: "baseline" };
  const window = calendar === null ? null : openWindowOn(calendar, localDayOf(at));
  if (window === null) return { kind: "progress" };
  const late = localDayOf(at) > window.end;
  if (late && markedChecksOf(calendar, earlier).some((check) => check.window === window.id)) return { kind: "progress" };
  return { kind: "checkpoint", window: window.id };
}

const seriesKeyOf = (check: CheckRecord) => JSON.stringify([check.checks, check.model]);

/** The checks oldest first, each with its kind: kept as saved, or worked out from the calendar for lines saved before it. */
export function markedChecksOf(calendar: SchoolCalendar | null, checks: readonly CheckRecord[]): CheckRecord[] {
  const bySeries = new Map<string, CheckRecord[]>();
  return [...checks]
    .sort((one, other) => Date.parse(one.at) - Date.parse(other.at))
    .map((check) => {
      const earlier = bySeries.get(seriesKeyOf(check)) ?? [];
      const marked = check.kind === undefined ? { ...check, ...checkKindOf(calendar, earlier, check.at) } : check;
      bySeries.set(seriesKeyOf(check), [...earlier, marked]);
      return marked;
    });
}

/** The member's tier in tiers.json (Keani's override first), 1 when it has none. */
export function tierIn(schoolFolder: string, member: string): Tier {
  try {
    const entry = (JSON.parse(readFileSync(join(schoolFolder, TIERS_FILE), "utf8")) as Record<string, { tier?: unknown; override?: { tier?: unknown } | null }>)[member];
    const tier = entry?.override?.tier ?? entry?.tier;
    return tier === 2 ? 2 : 1;
  } catch {
    return 1;
  }
}

/** Which version of a member's tasks a run used: scores are only compared within the same tasks. */
export function checksVersionOf(tasks: readonly RoleTask[]): string {
  const shape = tasks.map((task) => [task.id, task.prompt, String(Object.values(task.pass))]);
  return createHash("sha256").update(JSON.stringify(shape)).digest("hex").slice(0, 10);
}

export function wordCountOf(text: string): number {
  return text.split(/\s+/).filter((piece) => /[\p{L}\p{N}]/u.test(piece)).length;
}

/** The ways an answer misses its bar, in plain words; empty means it passed. */
export function missesOf(answer: string, bar: PassBar): string[] {
  const said = answer.trim();
  if (said === "") return ["no answer"];
  const misses: string[] = [];
  for (const pattern of bar.all ?? []) if (!pattern.test(said)) misses.push(`missing ${pattern}`);
  if (bar.any !== undefined && !bar.any.some((pattern) => pattern.test(said))) misses.push(`none of ${bar.any.join(" ")}`);
  for (const pattern of bar.none ?? []) if (pattern.test(said)) misses.push(`has ${pattern}`);
  if (bar.maxWords !== undefined && wordCountOf(said) > bar.maxWords) misses.push(`${wordCountOf(said)} words, over ${bar.maxWords}`);
  const nonEmpty = said.split("\n").filter((line) => line.trim() !== "");
  if (bar.lines !== undefined && nonEmpty.length !== bar.lines) misses.push(`${nonEmpty.length} lines, not ${bar.lines}`);
  if (bar.lead !== undefined) {
    const lead = nonEmpty.slice(0, bar.lead.lines).join("\n");
    for (const pattern of bar.lead.all) if (!pattern.test(lead)) misses.push(`first ${bar.lead.lines} lines miss ${pattern}`);
  }
  return misses;
}

export function checkPromptOf(tasks: readonly RoleTask[]): string {
  return [
    `Role check: ${tasks.length} short tasks for your job. You have no tools; answer from what you know, as you would on real work.`,
    "Answer every task. Put each answer under its own heading line `### <task id>` and nothing before the first heading.",
    "",
    ...tasks.flatMap((task) => [`Task ${task.id}:`, task.prompt, ""]),
  ].join("\n");
}

/** Each task's answer: the text under its `### <id>` heading, or "" when the reply has none. */
export function answersOf(reply: string, ids: readonly string[]): Record<string, string> {
  const answers: Record<string, string> = Object.fromEntries(ids.map((id) => [id, ""]));
  // Only task headings split the reply: an answer may have headings of its own.
  const headings = [...reply.matchAll(/^#{2,4}\s*(?:task[\s:-]+)?`?([\w-]+)`?:?\s*$/gim)].filter((heading) => heading[1].toLowerCase() in answers);
  headings.forEach((heading, index) => {
    const id = heading[1].toLowerCase();
    const end = headings[index + 1]?.index ?? reply.length;
    answers[id] = reply.slice(heading.index + heading[0].length, end).trim();
  });
  return answers;
}

export function gradeOf(reply: string, tasks: readonly RoleTask[]): CheckSide {
  const answers = answersOf(reply, tasks.map((task) => task.id));
  const results = tasks.map((task) => {
    const missed = missesOf(answers[task.id], task.pass);
    return { id: task.id, pass: missed.length === 0, missed, said: answers[task.id].slice(0, SAID_LETTERS_KEPT) };
  });
  const passed = results.filter((result) => result.pass).length;
  const side: CheckSide = { passed, total: tasks.length, score: Math.round((100 * passed) / tasks.length), tasks: results };
  return Object.values(answers).every((answer) => answer === "") ? { ...side, unread: reply.slice(0, SAID_LETTERS_KEPT) } : side;
}

export function checksIn(memberFolder: string): CheckRecord[] {
  const file = join(memberFolder, CHECKS_FILE);
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").flatMap((line) => {
    try {
      const record = JSON.parse(line) as CheckRecord;
      return typeof record.at === "string" && Array.isArray(record.tasks) ? [record] : [];
    } catch {
      return [];
    }
  });
}

/** The newest `## <date>` heading in the member's learning log, or null. */
export function newestLessonDateIn(memberFolder: string): string | null {
  const file = join(memberFolder, "learned.md");
  if (!existsSync(file)) return null;
  const dates = [...readFileSync(file, "utf8").matchAll(/^#{1,3}\s+(\d{4}-\d{2}-\d{2})\b/gm)].map((found) => found[1]);
  return dates.sort().at(-1) ?? null;
}

/** The Mac's own calendar day of a stored time: log headings are written in local days, stamps in UTC. */
export function localDayOf(iso: string): string {
  const at = new Date(iso);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

/**
 * Whether a member is due: never checked (the baseline), or a window is open
 * with no check in it yet, or the newest closed window had none (a makeup), or
 * on tier 2 a week since the last check. With no calendar: studied since a
 * check at least a week old.
 */
export function isDue(checks: readonly CheckRecord[], newestLesson: string | null, now: Date, calendar: SchoolCalendar | null = null, tier: Tier = 1): boolean {
  const last = checks.at(-1);
  if (last === undefined) return true;
  const weekOld = now.getTime() - Date.parse(last.at) >= CHECK_AGAIN_AFTER_MS;
  if (calendar === null) return weekOld && newestLesson !== null && newestLesson > localDayOf(last.at);
  const today = localDayOf(now.toISOString());
  const window = openWindowOn(calendar, today);
  if (window !== null && !checkedFor(checks, window)) return true;
  if (makeupWindowOf(calendar, checks, today) !== null) return true;
  return tier === 2 && weekOld;
}

/** The agent file without its front matter: who the member is and the rules it has earned. */
export function agentPromptOf(agentFile: string): string {
  return agentFile.replace(/^---\n[\s\S]*?\n---\n/, "").trim();
}

/** The member with nothing learned: the agent file with its rules block and Keani's notes block taken out. */
export function withoutLessonsPromptOf(agentFile: string): string {
  return agentPromptOf(agentFile)
    .replace(/<!-- lessons:start -->[\s\S]*?<!-- lessons:end -->\n*/, "")
    .replace(/<!-- notes:start -->[\s\S]*?<!-- notes:end -->\n*/, "")
    .trim();
}

/** The member with what it learned: the whole agent file plus its learning log. */
export function withLessonsPromptOf(agentFile: string, learned: string): string {
  return `${agentPromptOf(agentFile)}\n\n## Your learning log (learned.md)\nWhat you studied in your own training. Use it on real work.\n\n${learned.slice(-LOG_LETTERS_AT_MOST).trim()}`;
}

export function learnedIn(memberFolder: string): string {
  const file = join(memberFolder, "learned.md");
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}

const lessonCountOf = (learned: string) => (learned.match(/^#{1,3}\s+\d{4}-\d{2}-\d{2}\b/gm) ?? []).length;

/** No tools at all, the web included: an answer it could look up proves nothing it learned. The judge runs the same way. */
export function checkArgsOf(systemPrompt: string, prompt: string): string[] {
  return [
    "-p",
    "--output-format",
    "json",
    "--model",
    CHECK_MODEL,
    "--max-budget-usd",
    String(MEMBER_BUDGET_USD),
    "--system-prompt",
    systemPrompt,
    "--tools",
    "",
    "--strict-mcp-config",
    "--setting-sources",
    "project",
    "--no-session-persistence",
    "--",
    prompt,
  ];
}

export type ClaudeAnswer = { said: string; costUsd: number | null; failure: string | null };

export type CheckWorld = {
  schoolFolder: string;
  now: Date;
  agentFileOf: (member: string) => string | null;
  ask: (args: string[]) => ClaudeAnswer;
  members?: readonly string[];
};

/**
 * Adds one check line. Past the log cap it keeps the newer half like any log,
 * plus every baseline: growth is measured from them, so cutting one would
 * quietly move "since the start" to some later check.
 */
export function appendCheck(file: string, record: CheckRecord, maxBytes: number = LOG_MAX_BYTES): void {
  if (!existsSync(dirname(file))) return appendCapped(file, record, maxBytes);
  try {
    appendFileSync(file, `${JSON.stringify(record)}\n`);
    if (statSync(file).size > maxBytes) keepBaselinesTrimming(file, maxBytes);
  } catch (problem) {
    console.error(`${file}: check log not written (${problem instanceof Error ? problem.message : String(problem)}).`);
  }
}

function keepBaselinesTrimming(file: string, maxBytes: number): void {
  const newer = tailOf(file, maxBytes / 2);
  const kept = new Set(newer.split("\n"));
  const seen = new Set<string>();
  const baselines = readFileSync(file, "utf8").split("\n").filter((line) => {
    try {
      const check = JSON.parse(line) as CheckRecord;
      const first = !seen.has(seriesKeyOf(check));
      seen.add(seriesKeyOf(check));
      return (first || check.kind === "baseline") && !kept.has(line);
    } catch {
      return false;
    }
  });
  writeFileAtomic(file, [...baselines, newer.trimEnd()].filter((part) => part !== "").join("\n") + "\n");
}

/** Checks every due member in turn, keeping under the total cap: the log lines it ends with. */
export function runRoleChecks(world: CheckWorld): string[] {
  const lines: string[] = [];
  let spent = 0;
  const calendar = calendarIn(world.schoolFolder);
  for (const member of world.members ?? Object.keys(ROLE_CHECKS)) {
    const tasks = ROLE_CHECKS[member];
    if (tasks === undefined) continue;
    const folder = join(world.schoolFolder, member);
    const earlier = checksIn(folder);
    if (!isDue(earlier, newestLessonDateIn(folder), world.now, calendar, tierIn(world.schoolFolder, member))) continue;
    const agentFile = world.agentFileOf(member);
    if (agentFile === null) {
      lines.push(`${member}: skipped, no agent file.`);
      continue;
    }
    const learned = learnedIn(folder);
    const lessons = lessonCountOf(learned);
    const asks = lessons === 0 ? 1 : 2;
    if (spent + asks * MEMBER_BUDGET_USD > TOTAL_BUDGET_USD) {
      lines.push(`${member}: skipped, the run's $${TOTAL_BUDGET_USD} cap is reached ($${spent.toFixed(3)} spent).`);
      continue;
    }
    const prompt = checkPromptOf(tasks);
    // With no lessons both prompts would be the same, so one answer serves.
    const answers =
      lessons === 0
        ? [world.ask(checkArgsOf(withoutLessonsPromptOf(agentFile), prompt))]
        : [world.ask(checkArgsOf(withLessonsPromptOf(agentFile, learned), prompt)), world.ask(checkArgsOf(withoutLessonsPromptOf(agentFile), prompt))];
    spent += answers.reduce((sum, answer) => sum + (answer.costUsd ?? MEMBER_BUDGET_USD), 0);
    const failed = answers.find((answer) => answer.failure !== null || answer.said.trim() === "");
    if (failed !== undefined) {
      lines.push(`${member}: no check saved, the run failed (${failed.failure ?? "empty answer"}).`);
      continue;
    }
    const costs = answers.map((answer) => answer.costUsd);
    const at = world.now.toISOString();
    const version = checksVersionOf(tasks);
    // A makeup counts for the window it missed, marked late, so growth uses it and the report card says so.
    const makeup = makeupWindowOf(calendar, earlier, localDayOf(at));
    const record: CheckRecord = {
      at,
      model: CHECK_MODEL,
      checks: version,
      lessons,
      ...gradeOf(answers[0].said, tasks),
      without: lessons === 0 ? null : gradeOf(answers[1].said, tasks),
      costUsd: costs.includes(null) ? null : costs.reduce((sum: number, cost) => sum + (cost ?? 0), 0),
      ...(makeup !== null ? { kind: "checkpoint" as const, window: makeup.id, late: true } : checkKindOf(calendar, earlier.filter((check) => check.checks === version && check.model === CHECK_MODEL), at)),
    };
    appendCheck(join(folder, CHECKS_FILE), record);
    lines.push(
      record.without === null
        ? `${member}: ${record.passed} of ${record.total} passed (no lessons yet).`
        : `${member}: with lessons ${record.passed} of ${record.total}, without ${record.without.passed} of ${record.total}.`,
    );
  }
  lines.push(`role check: $${spent.toFixed(3)} spent.`);
  return lines;
}

/** The members a role check would test now: who's due, for the crew clock. */
export function dueMembersIn(schoolFolder: string, now: Date, members: readonly string[] = Object.keys(ROLE_CHECKS)): string[] {
  const calendar = calendarIn(schoolFolder);
  return members.filter((member) => {
    const folder = join(schoolFolder, member);
    return ROLE_CHECKS[member] !== undefined && isDue(checksIn(folder), newestLessonDateIn(folder), now, calendar, tierIn(schoolFolder, member));
  });
}

export function askClaude(args: string[]): ClaudeAnswer {
  // An empty folder, so no project's CLAUDE.md or settings ride along.
  const cwd = mkdtempSync(join(tmpdir(), "role-check-"));
  try {
    const ran = spawnSync("claude", args, { cwd, encoding: "utf8", timeout: RUN_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 });
    noteLoginOf(dirname(SCHOOL_FOLDER), resultLineOf(ran.stdout ?? ""));
    const failure = ran.error?.message ?? (ran.status === 0 ? null : `exit ${ran.status}`);
    try {
      const parsed = JSON.parse(ran.stdout ?? "") as { result?: string; total_cost_usd?: number; is_error?: boolean };
      return { said: parsed.result ?? "", costUsd: typeof parsed.total_cost_usd === "number" ? parsed.total_cost_usd : null, failure: failure ?? (parsed.is_error === true ? "claude said it failed" : null) };
    } catch {
      return { said: "", costUsd: null, failure: failure ?? "unreadable answer" };
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

function main(): void {
  const at = process.argv.indexOf("--school");
  const schoolFolder = at === -1 ? SCHOOL_FOLDER : resolve(process.argv[at + 1]);
  const lines = runRoleChecks({
    schoolFolder,
    now: new Date(),
    agentFileOf: (member) => {
      const file = join(AGENTS_FOLDER, `${member}.md`);
      return existsSync(file) ? readFileSync(file, "utf8") : null;
    },
    ask: askClaude,
  });
  for (const line of lines) console.log(line);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
