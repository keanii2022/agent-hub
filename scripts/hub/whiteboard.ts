// The phone's whiteboard (step 117): each crew member's own goals, newest
// lesson and how often their learning got used on real work this week, and
// who went to crew school today and what they took away (step 127). Step 133: lesson
// titles, what's new since the phone last looked, payoffs on real work and the
// week's gallery of creations.

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { libraryOf, type LibraryEntry } from "../../lib/crew/library";
import { classroomOf, crewFileOf } from "../crew/goals";
import { changedNothing } from "../crew/after-task.mjs";
import { rulesIn, usedLinesIn, wordsOf } from "../crew/school";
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
  lessonTitle: string | null; payoffs: Payoff[]; askAbout: AskAbout | null;
};
/**
 * One school run today: who, when, one line on what they learned ("learned …"), a few-word headline of it,
 * and the lesson's title (its `Title:` line, else the headline).
 */
export type SchoolRun = { agent: string; name: string; at: string; line: string; headline: string; title: string; newSinceSeen: boolean };
/** A used.jsonl line: a lesson that paid off on real work. `result` is the line's result, else its how. */
export type Payoff = { lesson: string; title: string; project: string | null; result: string; at: string; newSinceSeen: boolean };
export type GalleryKind = "svg" | "png" | "md";
/** A creation from this week; `path` is under the member's creations/ folder, `url` opens it. */
export type GalleryItem = { agent: string; name: string; title: string; path: string; url: string; kind: GalleryKind; at: string; newSinceSeen: boolean };
/** How the phone asks a member about their lesson: the hall's existing send route, with the @mention already in `text`. */
export type AskAbout = { route: "/api/hall/send"; text: string };
export type Whiteboard = { crew: WhiteboardMember[]; schoolToday: SchoolRun[]; gallery: GalleryItem[]; payoffsThisWeek: number; seenAt: string | null };

const SCHOOL_LINE_LETTERS_AT_MOST = 400;
const HEADLINE_WORDS_AT_MOST = 5;
const GLANCE_WORDS_AT_MOST = 3;
const HEADLINE_LOOSE_ENDS = new Set(["a", "an", "the", "and", "or", "but", "so", "of", "to", "in", "on", "for", "with", "that", "which", "by", "at", "as", "is", "are", "my", "our", "your", "their", "its"]);

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const TITLE_WORDS_AT_MOST = 4;
const TITLE_LINE = /^Title:\s*(.+)$/m;
const PAYOFFS_SHOWN_AT_MOST = 5;
const GALLERY_KINDS: readonly string[] = ["svg", "png", "md"];
/** Where the phone's last look at the whiteboard is kept, in the hub's data folder. */
export const WHITEBOARD_SEEN_FILE = "whiteboard-seen.json";

function goalOf(item: unknown): Goal | null {
  if (typeof item !== "object" || item === null) return null;
  const { goal, kind, steps, done, updated } = item as Record<string, unknown>;
  if (typeof goal !== "string" || goal.trim() === "") return null;
  if (!GOAL_KINDS.includes(kind as GoalKind)) return null;
  if (typeof steps !== "number" || typeof done !== "number" || !Number.isFinite(steps) || !Number.isFinite(done)) return null;
  if (typeof updated !== "string") return null;
  return { goal, kind: kind as GoalKind, steps, done, updated };
}

/** Goals with `done` counted live from standing proof, not the number goals.json last saved. */
function liveGoalsOf(agent: string, schoolFolder: string, crewFile: string | null): Goal[] {
  return classroomOf(agent, schoolFolder, crewFile).goals.map(goalOf).filter((goal): goal is Goal => goal !== null);
}

function usedSince(file: string, sinceMs: number, nowMs: number): number {
  if (!existsSync(file)) return 0;
  return readFileSync(file, "utf8").split("\n").filter((line) => {
    try {
      const used = JSON.parse(line) as { at?: unknown; how?: unknown };
      const at = Date.parse(used.at as string);
      return at >= sinceMs && at <= nowMs && !changedNothing(used.how);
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

/** The entry's `Title:` line, at most four words, or null when it has none. */
function titleLineOf(entryText: string): string | null {
  const said = TITLE_LINE.exec(entryText)?.[1].replace(/[`*_]/g, "").trim() ?? "";
  const words = said.split(/\s+/).filter(Boolean).slice(0, TITLE_WORDS_AT_MOST);
  return words.length === 0 ? null : words.join(" ");
}

/** A learned.md entry's title: its `Title:` line, else a few words of its topic. */
export function lessonTitleOf(entryText: string): string {
  return titleLineOf(entryText) ?? headlineOf(topicOf(entryText) ?? "", "", TITLE_WORDS_AT_MOST);
}

/** When the phone last closed the whiteboard (ISO), or null if it never has. */
export function seenAtIn(file: string): string | null {
  try {
    const seenAt = (JSON.parse(readFileSync(file, "utf8")) as { seenAt?: unknown }).seenAt;
    return typeof seenAt === "string" && Number.isFinite(Date.parse(seenAt)) ? seenAt : null;
  } catch {
    return null;
  }
}

export function markWhiteboardSeen(file: string, nowMs: number = Date.now()): { seenAt: string } {
  const seenAt = new Date(nowMs).toISOString();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ seenAt })}\n`);
  return { seenAt };
}

function isNewSince(at: string, seenAt: string | null): boolean {
  return seenAt === null || Date.parse(at) > Date.parse(seenAt);
}

/** The entry a used.jsonl lesson name points at: lesson names are written freely, so topics are matched by their words. */
function entryNamed(entries: readonly LibraryEntry[], lesson: string): LibraryEntry | undefined {
  const wanted = wordsOf(lesson);
  if (wanted === "") return undefined;
  return entries.findLast((entry) => wordsOf(topicOf(entry.text) ?? "") === wanted || wordsOf(titleLineOf(entry.text) ?? "") === wanted);
}

function payoffsOf(folder: string, entries: readonly LibraryEntry[], nowMs: number, seenAt: string | null): Payoff[] {
  return usedLinesIn(folder)
    .filter((used) => Number.isFinite(Date.parse(used.at)) && Date.parse(used.at) <= nowMs && (used.result ?? used.how) !== "")
    .sort((one, other) => Date.parse(other.at) - Date.parse(one.at))
    .slice(0, PAYOFFS_SHOWN_AT_MOST)
    .map((used) => {
      const entry = entryNamed(entries, used.lesson);
      const title = entry === undefined ? headlineOf(used.lesson, "", TITLE_WORDS_AT_MOST) : lessonTitleOf(entry.text);
      return { lesson: used.lesson, title, project: used.project, result: used.result ?? used.how, at: used.at, newSinceSeen: isNewSince(used.at, seenAt) };
    });
}

/** A creation's title: a .md's first heading, else the title of the lesson its topic folder is named for, else its file name. */
function galleryTitleOf(folder: string, path: string, kind: GalleryKind, entries: readonly LibraryEntry[]): string {
  if (kind === "md") {
    try {
      const heading = readFileSync(join(folder, path), "utf8").split("\n").find((line) => /^#{1,3}\s+\S/.test(line));
      if (heading !== undefined) return heading.replace(/^#+\s+/, "").trim();
    } catch {}
  }
  const pieces = path.split("/");
  const entry = pieces.length > 2 ? entryNamed(entries, pieces[1]) : undefined;
  if (entry !== undefined) return lessonTitleOf(entry.text);
  return headlineOf(basename(path, extname(path)).replace(/[-_]+/g, " "), "", TITLE_WORDS_AT_MOST);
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
function schoolTodayOf(schoolFolder: string, clockLog: string | undefined, newestLessons: ReadonlyMap<string, string | null>, todayTitles: ReadonlyMap<string, string | null>, nowMs: number, seenAt: string | null): SchoolRun[] {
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
      const headline = headlineOf(line, name);
      return [{ agent, name, at, line, headline, title: todayTitles.get(agent) ?? headline, newSinceSeen: isNewSince(at, seenAt) }];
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

/**
 * `clockLog`: the crew clock's log, where each school run says what was learned. `seenAt`: when the phone last
 * closed the whiteboard; items after it are flagged `newSinceSeen`, but the whole day is still returned.
 * `crewFile`: where job proof for goal steps is checked.
 */
export function whiteboardOf(schoolFolder: string, nowMs: number = Date.now(), clockLog?: string, seenAt: string | null = null, crewFile: string | null = crewFileOf()): Whiteboard {
  const weekStart = localDayOf(nowMs - WEEK_MS + 24 * 60 * 60 * 1000);
  const today = localDayOf(nowMs);
  // Entries are dated by the member's clock in UTC, so today's lesson can carry either date near midnight.
  const todayDates = new Set([today, new Date(nowMs).toISOString().slice(0, 10)]);
  const lastRuns = lastSchoolRunsIn(schoolFolder);
  const todayTitles = new Map<string, string | null>();
  const gallery: GalleryItem[] = [];
  const crew = libraryOf(schoolFolder).map(({ agent, entries, files }): WhiteboardMember => {
    const folder = join(schoolFolder, agent);
    const name = hallNameOf(agent);
    for (const file of files) {
      const kind = extname(file.path).slice(1).toLowerCase();
      if (file.kind !== "creation" || !GALLERY_KINDS.includes(kind) || file.changedMs <= nowMs - WEEK_MS || file.changedMs > nowMs) continue;
      const path = file.path.replace(/^creations\//, "");
      const at = new Date(file.changedMs).toISOString();
      const url = `/api/whiteboard/made/${encodeURIComponent(agent)}/${path.split("/").map(encodeURIComponent).join("/")}`;
      gallery.push({ agent, name, title: galleryTitleOf(folder, file.path, kind as GalleryKind, entries), path, url, kind: kind as GalleryKind, at, newSinceSeen: isNewSince(at, seenAt) });
    }
    const newestMade = files.filter((file) => file.kind === "creation" && file.changedMs <= nowMs).reduce<(typeof files)[number] | null>((best, file) => (best === null || file.changedMs > best.changedMs ? file : best), null);
    const latestMade = newestMade === null ? null : { path: newestMade.path.replace(/^creations\//, ""), at: new Date(newestMade.changedMs).toISOString() };
    const rule = newRuleOf(folder, nowMs);
    const ranAt = lastRuns[agent];
    const lastActive = [ranAt, latestMade?.at, rule?.at].filter((at): at is string => at !== undefined && Number.isFinite(Date.parse(at))).sort((one, other) => Date.parse(one) - Date.parse(other)).at(-1) ?? null;
    // learned-older.md is read first, so on a date tie the later entry is the newer one.
    const newest = entries.reduce<(typeof entries)[number] | null>((best, entry) => (best === null || entry.date >= best.date ? entry : best), null);
    todayTitles.set(agent, newest !== null && todayDates.has(newest.date) ? titleLineOf(newest.text) : null);
    const lessonTitle = newest === null ? null : lessonTitleOf(newest.text) || null;
    return {
      agent,
      name,
      goals: liveGoalsOf(agent, schoolFolder, crewFile),
      newestLesson: newest === null ? null : topicOf(newest.text),
      usedThisWeek: usedSince(join(folder, "used.jsonl"), nowMs - WEEK_MS, nowMs),
      learnedThisWeek: entries.filter((entry) => entry.date >= weekStart && entry.date <= today).length,
      madeThisWeek: files.filter((file) => file.kind === "creation" && file.changedMs > nowMs - WEEK_MS && file.changedMs <= nowMs).length,
      learnedToday: null,
      latestMade,
      newRule: rule?.rule ?? null,
      lastActive,
      lessonTitle,
      payoffs: payoffsOf(folder, entries, nowMs, seenAt),
      askAbout: lessonTitle === null ? null : { route: "/api/hall/send", text: `@${name} Tell me about your lesson: ${lessonTitle}` },
    };
  });
  const newestLessons = new Map(crew.map((member) => [member.agent, member.newestLesson]));
  const schoolToday = schoolTodayOf(schoolFolder, clockLog, newestLessons, todayTitles, nowMs, seenAt);
  for (const member of crew) {
    const run = schoolToday.find((each) => each.agent === member.agent);
    if (run !== undefined) member.learnedToday = todayTitles.get(member.agent) ?? (headlineOf(run.line, member.name, GLANCE_WORDS_AT_MOST) || null);
  }
  gallery.sort((one, other) => Date.parse(other.at) - Date.parse(one.at));
  const payoffsThisWeek = crew.reduce((sum, member) => sum + member.usedThisWeek, 0);
  return { crew, schoolToday, gallery, payoffsThisWeek, seenAt };
}
