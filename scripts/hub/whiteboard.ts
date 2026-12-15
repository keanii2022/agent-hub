// The phone's whiteboard (step 117): each crew member's own goals, newest
// lesson and how often their learning got used on real work this week, and
// who went to crew school today and what they took away (step 127).

import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { libraryOf } from "../../lib/crew/library";
import { rulesIn } from "../crew/school";
import { hallNameOf } from "./hall";
import { learningFileOf, type LearningFile } from "./phone-learning";

const GOAL_KINDS = ["learning", "money", "for Keani", "my own growth"] as const;
export type GoalKind = (typeof GOAL_KINDS)[number];
export type Goal = { goal: string; kind: GoalKind; steps: number; done: number; updated: string };
/** A creation: its path under the member's creations/ folder (forward slashes) and when it last changed. */
export type Made = { path: string; at: string };
/**
 * `learnedThisWeek`: dated learned.md entries from the last 7 days; `madeThisWeek`: creations/ files changed in them.
 * Step 130b, for the glance row: `learnedToday` (three words, or null without a school run today), `latestMade`
 * (any day), `newRule` (a rule promoted today, else null) and `lastActive` (newest of those three, ISO).
 */
export type WhiteboardMember = {
  agent: string; name: string; goals: Goal[]; newestLesson: string | null; usedThisWeek: number; learnedThisWeek: number; madeThisWeek: number;
  learnedToday: string | null; latestMade: Made | null; newRule: string | null; lastActive: string | null;
};
/** One school run today: who, when, one line on what they learned ("learned …") and a few-word headline of it. */
export type SchoolRun = { agent: string; name: string; at: string; line: string; headline: string };

const SCHOOL_LINE_LETTERS_AT_MOST = 400;
const HEADLINE_WORDS_AT_MOST = 5;
const GLANCE_WORDS_AT_MOST = 3;
const HEADLINE_LOOSE_ENDS = new Set(["a", "an", "the", "and", "or", "but", "so", "of", "to", "in", "on", "for", "with", "that", "which", "by", "at", "as", "is", "are", "my", "our", "your", "their", "its"]);

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function goalOf(item: unknown): Goal | null {
  if (typeof item !== "object" || item === null) return null;
  const { goal, kind, steps, done, updated } = item as Record<string, unknown>;
  if (typeof goal !== "string" || goal.trim() === "") return null;
  if (!GOAL_KINDS.includes(kind as GoalKind)) return null;
  if (typeof steps !== "number" || typeof done !== "number" || !Number.isFinite(steps) || !Number.isFinite(done)) return null;
  if (typeof updated !== "string") return null;
  return { goal, kind: kind as GoalKind, steps, done, updated };
}

function goalsIn(file: string): Goal[] {
  if (!existsSync(file)) return [];
  try {
    const list: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!Array.isArray(list)) return [];
    return list.map(goalOf).filter((goal): goal is Goal => goal !== null);
  } catch {
    return [];
  }
}

function usedSince(file: string, sinceMs: number, nowMs: number): number {
  if (!existsSync(file)) return 0;
  return readFileSync(file, "utf8").split("\n").filter((line) => {
    try {
      const at = Date.parse((JSON.parse(line) as { at?: unknown }).at as string);
      return at >= sinceMs && at <= nowMs;
    } catch {
      return false;
    }
  }).length;
}

function topicOf(text: string): string | null {
  const line = text.split("\n").map((piece) => piece.replace(/^#+/, "").trim()).find((piece) => piece !== "");
  return line ?? null;
}

function localDayOf(ms: number): string {
  const day = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
}

/** Each member's last school run, from school.json's `last` (agent to ISO time). */
function lastSchoolRunsIn(schoolFolder: string): Record<string, string> {
  try {
    const last = (JSON.parse(readFileSync(join(schoolFolder, "school.json"), "utf8")) as { last?: unknown }).last;
    if (typeof last !== "object" || last === null) return {};
    return Object.fromEntries(Object.entries(last).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  } catch {
    return {};
  }
}

/** The member's newest "crew school: <agent> …" line in the clock's log, without the files made and the Notion note. */
function schoolLogLineOf(logLines: readonly string[], agent: string): string | null {
  const prefix = `crew school: ${agent} `;
  const line = logLines.findLast((candidate) => candidate.startsWith(prefix));
  if (line === undefined) return null;
  const said = /^(.*?)(?:, made \S.*)?(?: \(missing:.*)?(?: Notion updated\.)?$/.exec(line.slice(prefix.length).trim())?.[1].trim() ?? "";
  if (said === "") return null;
  return said.length <= SCHOOL_LINE_LETTERS_AT_MOST ? said : `${said.slice(0, SCHOOL_LINE_LETTERS_AT_MOST - 1).trimEnd()}…`;
}

/**
 * A few words a glance can take: the lesson's first clause, without "learned"/"studied" or the member's own name
 * up front, at most five words, never ending on a loose "the" or "with".
 */
export function headlineOf(line: string, name: string = "", wordsAtMost: number = HEADLINE_WORDS_AT_MOST): string {
  let said = line.trim().replace(/^(?:learned|studied)\s+/i, "");
  if (name !== "") said = said.replace(new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+(?:learned\\s+|now\\s+)?`, "i"), "");
  said = said.replace(/^(?:I\s+)?(?:learned|studied)\s+/i, "").replace(/^(?:a|an|the)\s+/i, "");
  const clause = said.split(/[.:;,!?(—–]|\s-\s|\s(?:so|which|because|then)\s/)[0].trim();
  let words = clause.split(/\s+/).filter(Boolean);
  if (words.length === 1 && /^[\w-]+$/.test(words[0]) && words[0].includes("-")) words = words[0].split("-").filter(Boolean);
  let take = Math.min(words.length, wordsAtMost);
  if (wordsAtMost < HEADLINE_WORDS_AT_MOST) {
    // So few words can't drop a loose end, or "Reviews with a" becomes "Reviews": reach on to the next real word.
    while (take < words.length && take < HEADLINE_WORDS_AT_MOST && HEADLINE_LOOSE_ENDS.has(words[take - 1].toLowerCase())) take += 1;
  }
  const cut = words.length > take;
  words = words.slice(0, take);
  if (cut) while (words.length > 2 && HEADLINE_LOOSE_ENDS.has(words.at(-1)!.toLowerCase())) words.pop();
  const short = words.join(" ");
  if (short === "") return "";
  return `${short.charAt(0).toUpperCase()}${short.slice(1)}${cut ? "…" : ""}`;
}

/**
 * Who went to school today (by school.json) and what they learned: the clock log's line for their run,
 * else their newest learned.md topic. The log's lines carry no date, so school.json says whether it was today.
 */
function schoolTodayOf(schoolFolder: string, clockLog: string | undefined, newestLessons: ReadonlyMap<string, string | null>, nowMs: number): SchoolRun[] {
  const today = localDayOf(nowMs);
  const logLines = clockLog !== undefined && existsSync(clockLog) ? readFileSync(clockLog, "utf8").split("\n") : [];
  return Object.entries(lastSchoolRunsIn(schoolFolder))
    .filter(([, at]) => Number.isFinite(Date.parse(at)) && localDayOf(Date.parse(at)) === today)
    .sort((one, other) => Date.parse(other[1]) - Date.parse(one[1]))
    .flatMap(([agent, at]) => {
      const lesson = newestLessons.get(agent) ?? null;
      const line = schoolLogLineOf(logLines, agent) ?? (lesson === null ? null : `studied ${lesson}`);
      if (line === null) return [];
      const name = hallNameOf(agent);
      return [{ agent, name, at, line, headline: headlineOf(line, name) }];
    });
}

/** The rule promoted today (a lesson becomes a rule once it helped on two real jobs), else null. */
function newRuleOf(folder: string, nowMs: number): { rule: string; at: string } | null {
  const today = localDayOf(nowMs);
  const promoted = rulesIn(folder).filter((rule) => rule.promoted === today).at(-1);
  if (promoted === undefined) return null;
  // The promoted date has no time of day, so the file's change time stands in for when, for the row order.
  let changedMs = nowMs;
  try {
    changedMs = Math.min(statSync(join(folder, "rules.md")).mtimeMs, nowMs);
  } catch {}
  return { rule: promoted.rule, at: new Date(changedMs).toISOString() };
}

/** A creation to open from the whiteboard: only files under the member's creations/ folder, path-safe like the library's. */
export function madeFileOf(schoolFolder: string, agent: string, pieces: readonly string[]): LearningFile | null {
  if (pieces.length === 0) return null;
  return learningFileOf(schoolFolder, agent, ["creations", ...pieces]);
}

/** `clockLog`: the crew clock's log, where each school run says what was learned. */
export function whiteboardOf(schoolFolder: string, nowMs: number = Date.now(), clockLog?: string): { crew: WhiteboardMember[]; schoolToday: SchoolRun[] } {
  const weekStart = localDayOf(nowMs - WEEK_MS + 24 * 60 * 60 * 1000);
  const today = localDayOf(nowMs);
  const lastRuns = lastSchoolRunsIn(schoolFolder);
  const crew = libraryOf(schoolFolder).map(({ agent, entries, files }): WhiteboardMember => {
    const folder = join(schoolFolder, agent);
    const newestMade = files.filter((file) => file.kind === "creation" && file.changedMs <= nowMs).reduce<(typeof files)[number] | null>((best, file) => (best === null || file.changedMs > best.changedMs ? file : best), null);
    const latestMade = newestMade === null ? null : { path: newestMade.path.replace(/^creations\//, ""), at: new Date(newestMade.changedMs).toISOString() };
    const rule = newRuleOf(folder, nowMs);
    const ranAt = lastRuns[agent];
    const lastActive = [ranAt, latestMade?.at, rule?.at].filter((at): at is string => at !== undefined && Number.isFinite(Date.parse(at))).sort((one, other) => Date.parse(one) - Date.parse(other)).at(-1) ?? null;
    // learned-older.md is read first, so on a date tie the later entry is the newer one.
    const newest = entries.reduce<(typeof entries)[number] | null>((best, entry) => (best === null || entry.date >= best.date ? entry : best), null);
    return {
      agent,
      name: hallNameOf(agent),
      goals: goalsIn(join(folder, "goals.json")),
      newestLesson: newest === null ? null : topicOf(newest.text),
      usedThisWeek: usedSince(join(folder, "used.jsonl"), nowMs - WEEK_MS, nowMs),
      learnedThisWeek: entries.filter((entry) => entry.date >= weekStart && entry.date <= today).length,
      madeThisWeek: files.filter((file) => file.kind === "creation" && file.changedMs > nowMs - WEEK_MS && file.changedMs <= nowMs).length,
      learnedToday: null,
      latestMade,
      newRule: rule?.rule ?? null,
      lastActive,
    };
  });
  const newestLessons = new Map(crew.map((member) => [member.agent, member.newestLesson]));
  const schoolToday = schoolTodayOf(schoolFolder, clockLog, newestLessons, nowMs);
  for (const member of crew) {
    const run = schoolToday.find((each) => each.agent === member.agent);
    if (run !== undefined) member.learnedToday = headlineOf(run.line, member.name, GLANCE_WORDS_AT_MOST) || null;
  }
  return { crew, schoolToday };
}
