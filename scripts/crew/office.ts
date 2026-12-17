// The school office (docs/research/early-school-records.md): each crew member
// is a student, the hub is the teacher and office, the owner is the principal.
// It keeps the records an early-grades school would:
//   - report cards: per check window, each goal marked beginning / developing /
//     meeting / exceeding, appended to <member>/report-cards.jsonl
//   - the lifelong folder: <member>/folder.md, regenerated, with a permanent
//     section per stage (Pre-K to Career) from <member>/transcript.jsonl, and a
//     frozen copy in <member>/handoffs/ at every stage promotion, level-up or
//     role change. Stages come from classroomOf (school.ts); office only reads them
//   - the parent conference: a plain rundown for the owner, read out loud
//   - retention: core records stay forever, working files older than 90 days
//     move to <member>/archive/, never deleted
//   - the judge check: the blind then-vs-now judge scored on known-answer pairs
//   npm run crew:office            report cards + folders
//   npm run crew:conference        print the rundown
//   npm run crew:judge-check       score the judge (real model calls)
//   npm run crew:retention [-- --dry-run]
// Every command takes --school <crew-school folder>.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { hallNameOf } from "../hub/hall";
import { classroomOf, crewFileOf, levelOfUses, PROOF_FILE, provenUsesOf, type Classroom, type ClassroomGoal, type GoalProof } from "./goals";
import { askClaude, calendarIn, CHECK_MODEL, checkpointStatusOf, checksIn, dayPlus, localDayOf, windowOf as checkWindowOf, type CheckpointStatus } from "./role-check";
import { FIRST_STAGE, type StageNow } from "./stages";
import { crewMembersIn, rulesIn, SCHOOL_FOLDER } from "./school";
import { blindNamesOf, blindTextOf, blindVerdictOf, creationsIn, JUDGE_CHECK_FILE, JUDGE_TRUSTED_AT_LEAST, judgeOf, judgeTrustedIn, type CompareWorld, type Creation, type JudgeCheck, type JudgeCheckPair } from "./then-vs-now";
import { logShelfRead } from "./access-log";
import { appendLinesLocked, updateFileLocked, writeFileAtomic } from "./safe-write.mjs";

const AGENTS_FOLDER = join(homedir(), ".claude", "agents");
const DAY_MS = 24 * 60 * 60 * 1000;
export const WINDOW_DAYS = 28;
export const KEEP_WORKING_DAYS = 90;
export const REPORT_CARDS_FILE = "report-cards.jsonl";
export const FOLDER_FILE = "folder.md";
export const HANDOFFS_FOLDER = "handoffs";
export const ARCHIVE_FOLDER = "archive";
export const CALENDAR_FILE = "calendar.json";
export const TRANSCRIPT_FILE = "transcript.jsonl";
const JOBS_FILE = "jobs.jsonl";
const MEMBER_NAME = /^[a-z][a-z0-9-]*$/;
/** folder.md's first line: what the last folder said, so the next one can tell a level-up or role change. */
const FOLDER_STAMP = /^<!-- level: (\d+); role: (.*?)(?:; stage: (.*))? -->$/m;
/** A piece shorter than this has too little to weaken into a clearly worse copy. */
const KNOWN_PAIR_LETTERS_AT_LEAST = 400;

export type Mark = "beginning" | "developing" | "meeting" | "exceeding";
export type SchoolWindow = { name: string; start: string; end: string };
/** `label` is the mark in the stage's words (career: learning, doing it, owns it, teaches it). Cards filed before stages have no label, stage or voice. */
export type CardGoal = { id: string; goal: string; kind: string; done: number; steps: number; stepsThisWindow: number; mark: Mark; label?: string; looksLike: string };
export type Voice = "school marks" | "course grade" | "work review";
/** A check window's role check as the card tells it: "made up late" when the Mac was off, "missed" when too old to make up. */
export type CardCheckpoint = { window: string; status: CheckpointStatus };
export type ReportCard = { at: string; member: string; role: string; level: number; stage?: { name: string; band: string }; voice?: Voice; window: SchoolWindow; goals: CardGoal[]; exams: Classroom["exams"]["verdict"]; judgeTrusted: boolean; checkpoints?: CardCheckpoint[] };
/** A promotion, from classroomOf's stage history. */
export type StageMove = { from: string; to: string; at: string; reason: string };
/** One stage on the lifelong transcript; `to` is null while they're still in it. */
export type StageRecord = { stage: string; band: string; from: string; to: string | null; goalsMet: string[]; bestWork: { goal: string; ref: string; kind: string; at: string }[]; card: string; updated: string };
/** `closing`: on report day, the check window being reported, so cards cover the period that closed with it, not the one holding today. */
export type OfficeWorld = { schoolFolder: string; crewFile: string | null; now: Date; roleOf: (member: string) => string; closing?: number };

export function membersIn(schoolFolder: string): string[] {
  if (!existsSync(schoolFolder)) return [];
  return readdirSync(schoolFolder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && MEMBER_NAME.test(entry.name))
    .map((entry) => entry.name)
    .sort();
}

function jsonLinesIn(path: string): unknown[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").split("\n").flatMap((line) => {
    if (line.trim() === "") return [];
    try {
      return [JSON.parse(line) as unknown];
    } catch {
      return [];
    }
  });
}

const dayOf = (date: Date) => localDayOf(date.toISOString());

// ---- the calendar -------------------------------------------------------

/** When the member's record starts: their first check, else their first goal proof, else null. */
export function firstOnRecordOf(folder: string): Date | null {
  const stamps = [...checksIn(folder).map((check) => check.at), ...jsonLinesIn(join(folder, PROOF_FILE)).map((proof) => (proof as GoalProof)?.at)]
    .filter((at): at is string => typeof at === "string" && Number.isFinite(Date.parse(at)))
    .map((at) => Date.parse(at));
  return stamps.length === 0 ? null : new Date(Math.min(...stamps));
}

const localMidnightOf = (day: string) => new Date(`${day}T00:00:00`).toISOString();

/**
 * The report-card period holding `now`. With the school calendar, period n is
 * the four weeks that close with check window n (its id). Before the calendar
 * starts, 4-week periods count from the member's first record.
 */
export function windowOf(folder: string, schoolFolder: string, now: Date, closing?: number): SchoolWindow {
  const calendar = calendarIn(schoolFolder);
  const today = localDayOf(now.toISOString());
  if (calendar !== null && closing !== undefined) {
    const start = closing === 1 ? calendar.startsOn : checkWindowOf(calendar, closing - 1).start;
    return { name: `Window ${closing}`, start: localMidnightOf(start), end: localMidnightOf(checkWindowOf(calendar, closing).start) };
  }
  if (calendar !== null && calendar.startsOn <= today) {
    const index = Math.floor((Date.parse(today) - Date.parse(calendar.startsOn)) / DAY_MS / calendar.everyDays);
    const start = dayPlus(calendar.startsOn, index * calendar.everyDays);
    return { name: `Window ${index + 1}`, start: localMidnightOf(start), end: localMidnightOf(dayPlus(start, calendar.everyDays)) };
  }
  const first = firstOnRecordOf(folder) ?? now;
  const windowMs = WINDOW_DAYS * DAY_MS;
  const index = Math.max(0, Math.floor((now.getTime() - first.getTime()) / windowMs));
  const start = new Date(first.getTime() + index * windowMs);
  return { name: `Window ${index + 1}`, start: start.toISOString(), end: new Date(start.getTime() + windowMs).toISOString() };
}

/** The role checks of the window this period closes with and the one before it, so a gap that just went past making up shows as missed. */
export function cardCheckpointsOf(folder: string, schoolFolder: string, now: Date, closing?: number): CardCheckpoint[] {
  const calendar = calendarIn(schoolFolder);
  const today = localDayOf(now.toISOString());
  if (calendar === null || calendar.startsOn > today) return [];
  const index = closing ?? Math.floor((Date.parse(today) - Date.parse(calendar.startsOn)) / DAY_MS / calendar.everyDays);
  const checks = checksIn(folder);
  return [index - 1, index]
    .filter((number) => number >= 1)
    .map((number) => checkWindowOf(calendar, number))
    .map((window) => ({ window: window.id, status: checkpointStatusOf(calendar, checks, window, today) }))
    .filter((checkpoint) => checkpoint.status !== "not enrolled");
}

// ---- stages -------------------------------------------------------------

/** The stage from classroomOf (stages.ts sets it); missing means Pre-K since the first record. Only promotions count as moves; a move back cancels the promotion it undid. */
export function stageOf(room: Classroom, folder: string, now: Date): { stage: StageNow; history: StageMove[] } {
  const stage = room.stage ?? { ...FIRST_STAGE, since: (firstOnRecordOf(folder) ?? now).toISOString() };
  const history: StageMove[] = [];
  for (const event of room.stageHistory ?? []) {
    if (event.kind === "promoted" && event.from !== null) history.push({ from: event.from, to: event.to, at: event.at, reason: event.reason });
    if (event.kind === "moved-back") history.pop();
  }
  return { stage, history };
}

/** How the card reads: plain school marks through Elementary, a course grade for Middle to College, a work review in Career. */
export function voiceOf(band: string): Voice {
  if (band === "Career") return "work review";
  return ["Middle", "High", "College"].includes(band) ? "course grade" : "school marks";
}

const CAREER_LABELS: Record<Mark, string> = { beginning: "learning", developing: "doing it", meeting: "owns it", exceeding: "teaches it" };

export function labelOf(voice: Voice, mark: Mark): string {
  return voice === "work review" ? CAREER_LABELS[mark] : mark;
}

// ---- report cards -------------------------------------------------------

/** Four steps, like a standards-based card: none of the goal's steps backed by real work, some, half or more, all. */
export function markOf(done: number, steps: number): Mark {
  if (done <= 0) return "beginning";
  if (done >= steps) return "exceeding";
  return done * 2 >= steps ? "meeting" : "developing";
}

export function looksLikeOf(role: string, mark: Mark, goal: { goal: string; done: number; steps: number }, voice: Voice = "school marks"): string {
  const count = `${goal.done} of ${goal.steps} steps`;
  if (voice === "course grade") {
    const grades: Record<Mark, string> = {
      beginning: `not passing yet in "${goal.goal}": no graded work turned in for it.`,
      developing: `partial credit in "${goal.goal}": ${count} graded as real work, under half the course.`,
      meeting: `passing "${goal.goal}": ${count} graded as real work, half the course or more.`,
      exceeding: `top marks in "${goal.goal}": every step graded as real work.`,
    };
    return `As ${role}, ${grades[mark]}`;
  }
  if (voice === "work review") {
    const review: Record<Mark, string> = {
      beginning: `still learning "${goal.goal}": no real work on it yet.`,
      developing: `doing the work on "${goal.goal}": ${count} proven on real work.`,
      meeting: `owns "${goal.goal}": ${count} proven on real work, half or more.`,
      exceeding: `can teach "${goal.goal}": every step proven on real work.`,
    };
    return `As ${role}, ${review[mark]}`;
  }
  switch (mark) {
    case "beginning":
      return `As ${role}, no real work backs "${goal.goal}" yet: no job, creation or passed check counts toward it.`;
    case "developing":
      return `As ${role}, started on "${goal.goal}": ${count} backed by real work, under half.`;
    case "meeting":
      return `As ${role}, on track with "${goal.goal}": ${count} backed by real work, half or more.`;
    case "exceeding":
      return `As ${role}, finished "${goal.goal}": all ${goal.steps} steps backed by real work.`;
    default: {
      const missed: never = mark;
      return missed;
    }
  }
}

const inWindow = (at: string, window: SchoolWindow) => Date.parse(window.start) <= Date.parse(at) && Date.parse(at) < Date.parse(window.end);

/** A member's card for the window holding `now`, counted live from standing proof. Reads only. */
export function reportCardOf(member: string, world: OfficeWorld, room: Classroom = classroomOf(member, world.schoolFolder, world.crewFile)): ReportCard {
  const folder = join(world.schoolFolder, member);
  const role = world.roleOf(member);
  const window = windowOf(folder, world.schoolFolder, world.now, world.closing);
  const checkpoints = cardCheckpointsOf(folder, world.schoolFolder, world.now, world.closing);
  const { stage } = stageOf(room, folder, world.now);
  const voice = voiceOf(stage.band);
  const goals = room.goals.map((goal): CardGoal => {
    const mark = markOf(goal.done, goal.steps);
    return {
      id: goal.id,
      goal: goal.goal,
      kind: goal.kind,
      done: goal.done,
      steps: goal.steps,
      stepsThisWindow: goal.proof.filter((proof) => inWindow(proof.at, window)).length,
      mark,
      label: labelOf(voice, mark),
      looksLike: looksLikeOf(role, mark, goal, voice),
    };
  });
  return {
    at: world.now.toISOString(),
    member,
    role,
    level: levelOfUses(provenUsesOf(folder, member, world.crewFile).length).level,
    stage: { name: stage.name, band: stage.band },
    voice,
    window,
    goals,
    exams: room.exams.verdict,
    judgeTrusted: judgeTrustedIn(world.schoolFolder),
    ...(checkpoints.length > 0 && { checkpoints }),
  };
}

function reportCardsIn(folder: string): ReportCard[] {
  return jsonLinesIn(join(folder, REPORT_CARDS_FILE)).filter(
    (item): item is ReportCard => typeof item === "object" && item !== null && typeof (item as ReportCard).at === "string" && Array.isArray((item as ReportCard).goals) && typeof (item as ReportCard).window?.start === "string",
  );
}

export function latestReportCardIn(folder: string): ReportCard | null {
  return reportCardsIn(folder).at(-1) ?? null;
}

/** One card per window: a rerun inside the same window replaces that window's card instead of adding another. */
export function saveReportCard(folder: string, card: ReportCard): void {
  updateFileLocked(join(folder, REPORT_CARDS_FILE), (current: string | null) => {
    const kept = (current ?? "").split("\n").filter((line) => {
      if (line.trim() === "") return false;
      try {
        return (JSON.parse(line) as ReportCard).window?.start !== card.window.start;
      } catch {
        return true;
      }
    });
    return `${[...kept, JSON.stringify(card)].join("\n")}\n`;
  });
}

/** "Window 2: 1 owns it, 2 learning", counted in the card's own words. */
export function cardSummaryOf(card: ReportCard): string {
  const counts = new Map<string, number>();
  for (const goal of card.goals) counts.set(goal.label ?? goal.mark, (counts.get(goal.label ?? goal.mark) ?? 0) + 1);
  return `${card.window.name}: ${counts.size === 0 ? "no goals" : [...counts].map(([label, count]) => `${count} ${label}`).join(", ")}`;
}

// ---- the lifelong folder ------------------------------------------------

/** The best work on a goal: the newest creation (a work sample), else the newest job, else the newest passed check. */
export function bestEvidenceOf(goal: ClassroomGoal): GoalProof | null {
  for (const kind of ["creation", "job", "exam"] as const) {
    const newest = goal.proof.filter((proof) => proof.kind === kind).sort((one, other) => other.at.localeCompare(one.at))[0];
    if (newest !== undefined) return newest;
  }
  return null;
}

/** The newest then-vs-now row, only when it counts: judged while the judge was trusted, on pieces a week or more apart. */
function countedJudgingOf(card: ReportCard, room: Classroom): Classroom["thenVsNow"][number] | null {
  const newest = room.thenVsNow[0] as (Classroom["thenVsNow"][number] & { judgeNote?: string }) | undefined;
  if (!card.judgeTrusted || newest === undefined || newest.judgeNote !== undefined || newest.tooSoon) return null;
  return newest;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Nov 15" for a YYYY-MM-DD day, with the year only when it isn't this one. */
function shortDayOf(day: string, today: string): string {
  const [year, month, date] = day.split("-");
  return `${MONTHS[Number(month) - 1]} ${Number(date)}${year === today.slice(0, 4) ? "" : `, ${year}`}`;
}

/** Unfinished goals the hub flagged stuck (no movement in two checkpoints), and unfinished goals past their due day. */
function stuckAndOverdueOf(card: ReportCard, room: Classroom): { stuck: CardGoal[]; overdue: { goal: CardGoal; due: string }[] } {
  const today = localDayOf(card.at);
  const open = card.goals.flatMap((goal) => {
    const live = room.goals.find((each) => each.id === goal.id);
    return goal.mark === "exceeding" || live === undefined ? [] : [{ goal, live }];
  });
  return {
    stuck: open.filter(({ live }) => live.stuck === true).map(({ goal }) => goal),
    overdue: open.flatMap(({ goal, live }) => (typeof live.due === "string" && live.due < today ? [{ goal, due: shortDayOf(live.due, today) }] : [])),
  };
}

export function strengthsOf(card: ReportCard, room: Classroom): string[] {
  const strengths = card.goals.filter((goal) => goal.mark === "meeting" || goal.mark === "exceeding").map((goal) => `${goal.goal}: ${goal.label ?? goal.mark}, ${goal.done} of ${goal.steps} steps`);
  const moved = card.goals.filter((goal) => goal.stepsThisWindow > 0 && goal.mark !== "meeting" && goal.mark !== "exceeding").map((goal) => `${goal.goal}: ${goal.stepsThisWindow} new step${goal.stepsThisWindow === 1 ? "" : "s"} since the last checkpoint`);
  const newestCheck = room.exams.series.find((series) => series.checks === room.exams.comparedOn?.checks && series.model === room.exams.comparedOn?.model)?.runs.at(-1);
  const exams = room.exams.verdict === "better" ? ["Role check score went up"] : newestCheck !== undefined && newestCheck.passed === newestCheck.total ? ["Passed every task on the latest role check"] : [];
  const judged = countedJudgingOf(card, room)?.winner === "newer" ? ["Newest work beat older work in a blind judging"] : [];
  return [...strengths, ...moved, ...exams, ...judged];
}

export function stuckSpotsOf(card: ReportCard, room: Classroom): string[] {
  const { stuck, overdue } = stuckAndOverdueOf(card, room);
  const stalled = card.goals
    .filter((goal) => goal.mark !== "exceeding" && goal.stepsThisWindow === 0)
    .map((goal) => `${goal.goal}: ${stuck.includes(goal) ? "stuck, no movement in two checkpoints" : "no new proof since the last checkpoint"} (${goal.done} of ${goal.steps})`);
  const late = overdue.map(({ goal, due }) => `${goal.goal}: was due ${due}, ${goal.done} of ${goal.steps} done`);
  const exams = room.exams.verdict === "worse" ? ["Role check score went down"] : [];
  const judged = countedJudgingOf(card, room)?.winner === "older" ? ["Older work beat the newest in a blind judging"] : [];
  return [...stalled, ...late, ...exams, ...judged];
}

/** Career only, résumé style: goals they own or teach, and the lessons proven on real jobs. */
export function trustedWithOf(card: ReportCard, rules: readonly { rule: string }[]): string[] {
  return [...card.goals.filter((goal) => goal.mark === "meeting" || goal.mark === "exceeding").map((goal) => `${goal.goal} (${goal.label ?? goal.mark})`), ...rules.map((rule) => rule.rule)];
}

/** This stage's line for transcript.jsonl, as it stands today. */
export function stageRecordOf(card: ReportCard, room: Classroom, stage: StageNow, now: Date): StageRecord {
  return {
    stage: stage.name,
    band: stage.band,
    from: stage.since,
    to: null,
    goalsMet: card.goals.filter((goal) => goal.mark === "exceeding").map((goal) => goal.goal),
    bestWork: room.goals.flatMap((goal) => {
      const proof = bestEvidenceOf(goal);
      return proof === null ? [] : [{ goal: goal.goal, ref: proof.ref, kind: proof.kind, at: proof.at }];
    }),
    card: cardSummaryOf(card),
    updated: now.toISOString(),
  };
}

export function transcriptIn(folder: string): StageRecord[] {
  return jsonLinesIn(join(folder, TRANSCRIPT_FILE)).filter((item): item is StageRecord => typeof item === "object" && item !== null && typeof (item as StageRecord).stage === "string" && Array.isArray((item as StageRecord).bestWork));
}

/**
 * Like a transcript, nothing here is ever dropped. The open stage's line is
 * refreshed while they're in it and closes when they move up; a stage passed
 * through between runs still gets a line, with its dates only.
 */
export function saveTranscript(folder: string, current: StageRecord, history: readonly StageMove[]): void {
  updateFileLocked(join(folder, TRANSCRIPT_FILE), (text: string | null) => {
    const records: StageRecord[] = [];
    // A damaged line is still part of the record: kept as-is so a hand fix can bring the stage back.
    const damaged: string[] = [];
    for (const line of (text ?? "").split("\n")) {
      if (line.trim() === "") continue;
      try {
        records.push(JSON.parse(line) as StageRecord);
      } catch {
        damaged.push(line);
      }
    }
    const ordered = [...history].sort((one, other) => one.at.localeCompare(other.at));
    ordered.forEach((move, index) => {
      const open = records.find((record) => record.stage === move.from && record.to === null);
      if (open !== undefined) open.to = move.at;
      else if (!records.some((record) => record.stage === move.from && record.to === move.at)) {
        records.push({ stage: move.from, band: "", from: ordered[index - 1]?.at ?? "", to: move.at, goalsMet: [], bestWork: [], card: "no report card filed in this stage", updated: current.updated });
      }
    });
    const at = records.findIndex((record) => record.stage === current.stage && record.to === null);
    if (at === -1) records.push(current);
    else records[at] = current;
    records.sort((one, other) => one.from.localeCompare(other.from));
    return `${[...records.map((record) => JSON.stringify(record)), ...damaged].join("\n")}\n`;
  });
}

const bullets = (lines: readonly string[], none: string) => (lines.length === 0 ? [`- ${none}`] : lines.map((line) => `- ${line}`));
const dateOrUnknown = (at: string | null) => (at === null ? "now" : at === "" ? "an earlier date" : at.slice(0, 10));

function stageSectionOf(record: StageRecord): string[] {
  return [
    `### ${record.stage}${record.band === "" ? "" : ` (${record.band})`}: ${dateOrUnknown(record.from)} to ${dateOrUnknown(record.to)}`,
    `Goals met: ${record.goalsMet.length === 0 ? "none yet" : record.goalsMet.join("; ")}.`,
    "Best work:",
    ...bullets(record.bestWork.map((work) => `${work.goal}: ${work.ref} (${work.kind}, ${work.at.slice(0, 10)})`), "none yet"),
    `Report card: ${record.card}.`,
    "",
  ];
}

export function folderTextOf(member: string, world: OfficeWorld, card: ReportCard, room: Classroom, transcript: readonly StageRecord[] = transcriptIn(join(world.schoolFolder, member))): string {
  const folder = join(world.schoolFolder, member);
  const uses = provenUsesOf(folder, member, world.crewFile).length;
  const { level, nextLevelAt } = levelOfUses(uses);
  const rules = rulesIn(folder);
  const { stage } = stageOf(room, folder, world.now);
  const trusted = card.voice === "work review" ? ["## What they can be trusted with", ...bullets(trustedWithOf(card, rules), "Nothing proven on real work yet."), ""] : [];
  const stages = [...transcript].sort((one, other) => other.from.localeCompare(one.from)).flatMap(stageSectionOf);
  return [
    `<!-- level: ${level}; role: ${card.role}; stage: ${stage.name} -->`,
    `# ${hallNameOf(member)}: lifelong folder`,
    "",
    `Role: ${card.role}. Level ${level}, from ${uses} proven use${uses === 1 ? "" : "s"}; level ${level + 1} at ${nextLevelAt}.`,
    `Stage: ${stage.name} (${stage.band}), since ${stage.since.slice(0, 10)}.`,
    `Updated ${dayOf(world.now)}, ${card.window.name} (${localDayOf(card.window.start)} to ${localDayOf(card.window.end)}).`,
    "",
    ...trusted,
    "## Proven lessons",
    ...bullets(rules.map((rule) => `${rule.rule} (${rule.lesson})`), "None proven yet."),
    "",
    "## Strengths",
    ...bullets(strengthsOf(card, room), "Nothing shown yet since the last checkpoint."),
    "",
    "## Stuck spots",
    ...bullets(stuckSpotsOf(card, room), "None right now."),
    "",
    "## Stage record (kept for life)",
    "",
    ...(stages.length === 0 ? ["No stages on record yet.", ""] : stages),
  ].join("\n");
}

/** folder.md without its stamp line, for the phone; null when there's no folder yet. */
export function folderSummaryIn(folder: string): string | null {
  const path = join(folder, FOLDER_FILE);
  if (!existsSync(path)) return null;
  return readFileSync(path, "utf8").replace(FOLDER_STAMP, "").trimStart();
}

const slugOf = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "stage";

/** Rewrites folder.md; on a stage promotion, level-up or role change the new page is also frozen into handoffs/. Returns the handoff file, if any. */
export function saveFolder(folder: string, text: string, today: string): string | null {
  const path = join(folder, FOLDER_FILE);
  const before = existsSync(path) ? FOLDER_STAMP.exec(readFileSync(path, "utf8")) : null;
  const after = FOLDER_STAMP.exec(text);
  writeFileAtomic(path, text);
  if (before === null || after === null) return null;
  const leveledUp = Number(after[1]) > Number(before[1]);
  const roleChanged = after[2] !== before[2];
  // Folders written before stages existed have no stage on their stamp: that isn't a promotion.
  const promoted = before[3] !== undefined && after[3] !== undefined && after[3] !== before[3];
  if (!promoted && !leveledUp && !roleChanged) return null;
  const handoffs = join(folder, HANDOFFS_FOLDER);
  const base = `${today}-${promoted ? slugOf(after[3]) : leveledUp ? `level-${after[1]}` : "new-role"}`;
  let name = `${base}.md`;
  for (let copy = 2; existsSync(join(handoffs, name)); copy += 1) name = `${base}-${copy}.md`;
  writeFileAtomic(join(handoffs, name), text);
  return join(HANDOFFS_FOLDER, name);
}

/** Report card, transcript and folder for every member; returns one plain line per member. */
export function fileRecords(world: OfficeWorld): string[] {
  return membersIn(world.schoolFolder).map((member) => {
    const folder = join(world.schoolFolder, member);
    const room = classroomOf(member, world.schoolFolder, world.crewFile);
    const card = reportCardOf(member, world, room);
    const { stage, history } = stageOf(room, folder, world.now);
    saveReportCard(folder, card);
    saveTranscript(folder, stageRecordOf(card, room, stage, world.now), history);
    const handoff = saveFolder(folder, folderTextOf(member, world, card, room), dayOf(world.now));
    return `${member}: ${stage.name}, ${cardSummaryOf(card)}${handoff === null ? "" : `; handoff saved (${handoff})`}`;
  });
}

// ---- the parent conference ----------------------------------------------

/** Text that reads well out loud: no symbols, slashes or brackets, just words, numbers and plain punctuation. */
export function spoken(text: string): string {
  return text
    .replace(/\+\+/g, " plus plus ")
    .replace(/%/g, " percent")
    .replace(/\+/g, " plus ")
    .replace(/&/g, " and ")
    .replace(/[_/\\]+/g, " ")
    .replace(/[^A-Za-z0-9 ,.:'?!-]+/g, " ")
    .replace(/\s+-\s+|\s-|-\s/g, " ")
    .replace(/\s+([,.:?!])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

const listed = (items: readonly string[]) => (items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** The goal to push next: the unfinished one closest to done, the earlier one on a tie. */
export function nextGoalOf(card: ReportCard): CardGoal | null {
  const open = card.goals.filter((goal) => goal.mark !== "exceeding");
  if (open.length === 0) return null;
  return open.reduce((best, goal) => (goal.done / goal.steps > best.done / best.steps ? goal : best));
}

/** "Sora is in Pre-K." or "Sora moved up to Kindergarten." when the move landed this window. */
export function stageSentenceOf(name: string, card: ReportCard, history: readonly StageMove[]): string {
  const stage = card.stage?.name ?? FIRST_STAGE.name;
  const career = card.voice === "work review";
  const move = [...history].sort((one, other) => one.at.localeCompare(other.at)).at(-1);
  if (move !== undefined && Date.parse(move.at) >= Date.parse(card.window.start)) {
    return career ? `${name} moved up to ${stage} in their career.` : `${name} moved up to ${stage}.`;
  }
  return career ? `${name} is at the ${stage} stage of their career.` : `${name} is in ${stage}.`;
}

export function conferenceParagraphOf(member: string, card: ReportCard, room: Classroom, history: readonly StageMove[] = []): string {
  const name = hallNameOf(member);
  const better = [
    ...card.goals.filter((goal) => goal.stepsThisWindow > 0).map((goal) => `${goal.goal} with ${goal.stepsThisWindow} new step${goal.stepsThisWindow === 1 ? "" : "s"}`),
    ...(room.exams.verdict === "better" ? ["their role check score"] : []),
    ...(countedJudgingOf(card, room)?.winner === "newer" ? ["the quality of their newest work, judged blind"] : []),
  ];
  const { stuck: flagged, overdue } = stuckAndOverdueOf(card, room);
  const notStarted = [
    ...card.goals.filter((goal) => goal.mark !== "exceeding" && goal.stepsThisWindow === 0 && goal.done === 0 && !flagged.includes(goal)).map((goal) => goal.goal),
    ...(room.exams.verdict === "worse" ? ["their role check score, which dropped"] : []),
  ];
  const stuck = [
    ...(notStarted.length === 0 ? [] : [`Stuck on ${listed(notStarted)}, with no real work on ${notStarted.length === 1 ? "it" : "them"} yet.`]),
    ...(flagged.length === 0 ? [] : [`${listed(flagged.map((goal) => goal.goal))} ${flagged.length === 1 ? "hasn't" : "haven't"} moved in two checkpoints, so ${flagged.length === 1 ? "it's" : "they're"} stuck.`]),
  ];
  const next = nextGoalOf(card);
  const windowWords = (id: string) => id.replace("-", " ");
  const gaps = (card.checkpoints ?? []).flatMap((checkpoint) =>
    checkpoint.status === "made up late" ? [`Made up the ${windowWords(checkpoint.window)} role check late.`] : checkpoint.status === "missed" ? [`Missed the ${windowWords(checkpoint.window)} role check.`] : [],
  );
  const sentences = [
    stageSentenceOf(name, card, history),
    `As our ${card.role}, they're at level ${card.level}.`,
    better.length === 0 ? "No new proof of growth since the last checkpoint." : `Got better at ${listed(better)}.`,
    ...(stuck.length === 0 ? ["Nothing stuck right now."] : stuck),
    ...overdue.map(({ goal, due }) => `${goal.goal} was due ${due}, ${goal.done} of ${goal.steps} done.`),
    ...gaps,
    card.goals.length === 0 ? "No goals set yet." : next === null ? "Every goal is done, so it's time to set a new one." : `Next goal: ${next.goal}, ${next.done} of ${next.steps} steps done.`,
  ];
  return spoken(sentences.join(" "));
}

/** One paragraph per member, live from the records. Writes nothing. */
export function conferenceOf(world: OfficeWorld): string {
  return membersIn(world.schoolFolder)
    .map((member) => {
      const room = classroomOf(member, world.schoolFolder, world.crewFile);
      const { history } = stageOf(room, join(world.schoolFolder, member), world.now);
      return conferenceParagraphOf(member, reportCardOf(member, world, room), room, history);
    })
    .join("\n\n");
}

/** The newest report-day rundown, kept beside the shelves so the classroom can read it. */
export const CONFERENCE_FILE = "conference.json";
export type SavedConference = { window: string; at: string; text: string };

export function saveConference(schoolFolder: string, conference: SavedConference): void {
  writeFileAtomic(join(schoolFolder, CONFERENCE_FILE), `${JSON.stringify(conference, null, 2)}\n`);
}

export function latestConferenceIn(schoolFolder: string): SavedConference | null {
  try {
    const read = JSON.parse(readFileSync(join(schoolFolder, CONFERENCE_FILE), "utf8")) as Partial<SavedConference>;
    return typeof read.window === "string" && typeof read.at === "string" && typeof read.text === "string" ? { window: read.window, at: read.at, text: read.text } : null;
  } catch {
    return null;
  }
}

// ---- retention ----------------------------------------------------------

export type Move = { member: string; kind: "jobs" | "creation"; from: string; to: string; lines?: number };

/** Working files past the keep window: jobs.jsonl lines, and creations no goal proof or transcript points at. The newest creation always stays; everything else (rules, goals, proof, cards, folder, transcript, handoffs) is core and never moves. */
export function retentionPlanOf(member: string, schoolFolder: string, now: Date): Move[] {
  const folder = join(schoolFolder, member);
  const cutoff = now.getTime() - KEEP_WORKING_DAYS * DAY_MS;
  const moves: Move[] = [];
  const oldJobs = jsonLinesIn(join(folder, JOBS_FILE)).filter((line) => {
    const at = (line as { at?: unknown })?.at;
    return typeof at === "string" && Date.parse(at) < cutoff;
  });
  if (oldJobs.length > 0) moves.push({ member, kind: "jobs", from: JOBS_FILE, to: join(ARCHIVE_FOLDER, JOBS_FILE), lines: oldJobs.length });
  const proven = new Set([...jsonLinesIn(join(folder, PROOF_FILE)).map((proof) => (proof as GoalProof)?.ref), ...transcriptIn(folder).flatMap((record) => record.bestWork.map((work) => work.ref))]);
  const creations: Creation[] = creationsIn(folder).sort((one, other) => other.madeMs - one.madeMs);
  for (const creation of creations.slice(1)) {
    if (creation.madeMs < cutoff && !proven.has(creation.ref)) moves.push({ member, kind: "creation", from: creation.ref, to: join(ARCHIVE_FOLDER, creation.ref) });
  }
  return moves;
}

function freeNameFor(path: string, now: Date): string {
  return existsSync(path) ? `${path}-${now.toISOString().replace(/[:.]/g, "-")}` : path;
}

/** Moves, never deletes. Old jobs lines land in the archive before they leave jobs.jsonl, so a crash between can only duplicate. */
export function applyMove(schoolFolder: string, move: Move, now: Date): void {
  const folder = join(schoolFolder, move.member);
  if (move.kind === "creation") {
    const target = freeNameFor(join(folder, move.to), now);
    mkdirSync(dirname(target), { recursive: true });
    renameSync(join(folder, move.from), target);
    return;
  }
  const cutoff = now.getTime() - KEEP_WORKING_DAYS * DAY_MS;
  const isOld = (line: string) => {
    try {
      const at = (JSON.parse(line) as { at?: unknown }).at;
      return typeof at === "string" && Date.parse(at) < cutoff;
    } catch {
      return false;
    }
  };
  const jobs = join(folder, JOBS_FILE);
  const old = readFileSync(jobs, "utf8").split("\n").filter((line) => line.trim() !== "" && isOld(line));
  if (old.length === 0) return;
  appendLinesLocked(join(folder, move.to), old);
  updateFileLocked(jobs, (current: string | null) => {
    const kept = (current ?? "").split("\n").filter((line) => line.trim() !== "" && !isOld(line));
    return kept.length === 0 ? "" : `${kept.join("\n")}\n`;
  });
}

export function retention(schoolFolder: string, now: Date, dryRun: boolean): Move[] {
  const moves = membersIn(schoolFolder).flatMap((member) => retentionPlanOf(member, schoolFolder, now));
  if (!dryRun) for (const move of moves) applyMove(schoolFolder, move, now);
  return moves;
}

// ---- the judge check ----------------------------------------------------

/**
 * A deliberately worse copy of a piece: code and list steps cut, each paragraph
 * down to its first sentence with numbers made vague. Prose files lose detail;
 * anything else keeps only its first quarter. Nothing is put in their place:
 * a stock filler line would let the judge spot the copy without judging it.
 */
export function weakenedOf(text: string): string {
  const sections = text.split(/^(?=--- file \d+ \()/m);
  return sections
    .map((section) => {
      const [header, ...body] = section.split("\n");
      const isFile = /^--- file \d+ \(/.test(header);
      const kind = /\(([^)]*)\)/.exec(header)?.[1] ?? "md";
      const lines = isFile ? body : [header, ...body];
      const weak = ["md", "txt", "no kind"].includes(kind) ? weakenedProse(lines) : lines.slice(0, Math.ceil(lines.length / 4));
      return (isFile ? [header, ...weak] : weak).join("\n");
    })
    .join("\n");
}

function weakenedProse(lines: readonly string[]): string[] {
  const out: string[] = [];
  let inCode = false;
  for (const line of lines) {
    if (line.trim().startsWith("```")) {
      inCode = !inCode;
      continue;
    }
    if (inCode || /^\s*([-*+]|\d+[.)])\s/.test(line)) continue;
    if (line.trim() === "") {
      if (out.length > 0 && out.at(-1)?.trim() !== "") out.push(line);
      continue;
    }
    if (/^#{1,6}\s/.test(line)) {
      out.push(line);
      continue;
    }
    const first = /^(.+?[.!?])(\s|$)/.exec(line.trim())?.[1] ?? line.trim();
    out.push(first.replace(/`[^`]*`/g, "the thing").replace(/\d+(\.\d+)?%?/g, "some"));
  }
  return out;
}

export type KnownPair = { member: string; ref: string; real: string; weak: string };

/** A fixed set: per member, the first creation by name with enough text to weaken. */
export function knownPairsIn(schoolFolder: string): KnownPair[] {
  return membersIn(schoolFolder).flatMap((member) => {
    const piece = creationsIn(join(schoolFolder, member))
      .sort((one, other) => one.ref.localeCompare(other.ref))
      .find((creation) => creation.text.length >= KNOWN_PAIR_LETTERS_AT_LEAST && weakenedOf(creation.text) !== creation.text);
    return piece === undefined ? [] : [{ member, ref: piece.ref, real: piece.text, weak: weakenedOf(piece.text) }];
  });
}

/** Runs the blind judge on every known pair and appends the score to judge-check.jsonl. Unsure and tie count as wrong; skipped runs don't count. */
export function runJudgeCheck(world: CompareWorld): JudgeCheck {
  const pairs: JudgeCheckPair[] = knownPairsIn(world.schoolFolder).map((pair) => {
    const judge = judgeOf(pair.member);
    const judgeFile = world.agentFileOf(judge);
    if (judgeFile === null) return { member: pair.member, ref: pair.ref, judge, result: "skipped", why: `no agent file for the judge (${judge})` };
    const names = blindNamesOf(world.schoolFolder, pair.member, judge);
    logShelfRead(world.schoolFolder, { member: pair.member, reader: judge, what: [pair.ref], via: "judge check", at: world.now });
    const verdict = blindVerdictOf(judgeFile, blindTextOf(world.roleOf(pair.member), names), blindTextOf(pair.real, names), blindTextOf(pair.weak, names), world.coin(), world.ask);
    if ("skipped" in verdict) return { member: pair.member, ref: pair.ref, judge, result: "skipped", why: verdict.skipped };
    const result = verdict.winner === "newer" ? "right" : verdict.winner === "unsure" ? "unsure" : "wrong";
    return { member: pair.member, ref: pair.ref, judge, result, why: verdict.why.replace(/\bthe newer piece\b/g, "the real piece").replace(/\bthe older piece\b/g, "the weakened copy") };
  });
  const counted = pairs.filter((pair) => pair.result !== "skipped");
  const correct = counted.filter((pair) => pair.result === "right").length;
  const accuracy = counted.length === 0 ? 0 : correct / counted.length;
  // Most of the known pairs must get a real answer: one lucky pick while the model is down isn't a score.
  const enoughCounted = counted.length > 0 && counted.length * 2 > pairs.length;
  const check: JudgeCheck = { at: world.now.toISOString(), model: CHECK_MODEL, correct, total: counted.length, accuracy, trusted: enoughCounted && accuracy >= JUDGE_TRUSTED_AT_LEAST, pairs };
  appendLinesLocked(join(world.schoolFolder, JUDGE_CHECK_FILE), [JSON.stringify(check)]);
  return check;
}

// ---- command line -------------------------------------------------------

function roleOfFrom(crew: ReturnType<typeof crewMembersIn>) {
  return (name: string) => crew.find((each) => each.name === name)?.role ?? "crew member";
}

function main(): void {
  const args = process.argv.slice(2);
  const at = args.indexOf("--school");
  if (at !== -1 && (args[at + 1] === undefined || args[at + 1].startsWith("--"))) {
    console.error("--school needs a folder after it.");
    process.exitCode = 1;
    return;
  }
  const schoolFolder = at === -1 ? SCHOOL_FOLDER : resolve(args[at + 1]);
  const command = args.find((arg, index) => !arg.startsWith("--") && (at === -1 || index !== at + 1));
  const crew = crewMembersIn(AGENTS_FOLDER);
  const world: OfficeWorld = { schoolFolder, crewFile: crewFileOf(), now: new Date(), roleOf: roleOfFrom(crew) };
  if (command === "records") {
    const filed = fileRecords(world);
    if (filed.length === 0) console.log(existsSync(schoolFolder) ? `No crew shelves in ${schoolFolder}.` : `No school folder at ${schoolFolder}.`);
    for (const line of filed) console.log(line);
  } else if (command === "conference") {
    console.log(conferenceOf(world));
  } else if (command === "retention") {
    const dryRun = args.includes("--dry-run");
    const moves = retention(schoolFolder, world.now, dryRun);
    if (moves.length === 0) console.log(`Nothing older than ${KEEP_WORKING_DAYS} days to move.`);
    for (const move of moves) console.log(`${dryRun ? "would move" : "moved"} ${move.member}/${move.from}${move.lines === undefined ? "" : ` (${move.lines} old lines)`} -> ${move.member}/${move.to}`);
  } else if (command === "judge-check") {
    const check = runJudgeCheck({
      schoolFolder,
      now: world.now,
      agentFileOf: (name) => {
        const file = join(AGENTS_FOLDER, `${name}.md`);
        return existsSync(file) && statSync(file).isFile() ? readFileSync(file, "utf8") : null;
      },
      roleOf: (name) => {
        const found = crew.find((each) => each.name === name);
        return found === undefined ? "crew member" : `${found.role}. ${found.job}`;
      },
      ask: askClaude,
      coin: () => Math.random() < 0.5,
    });
    for (const pair of check.pairs) console.log(`${pair.member} (${pair.ref}, judged by ${pair.judge}): ${pair.result}. ${pair.why}`);
    console.log(`Judge accuracy: ${check.correct} of ${check.total} (${Math.round(check.accuracy * 100)}%), ${check.trusted ? "trusted" : "judge not trusted yet"}.`);
  } else {
    console.error("Usage: office.ts records | conference | retention [--dry-run] | judge-check  [--school <crew-school folder>]");
    process.exitCode = 1;
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
