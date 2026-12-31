// The phone's Learning sheet (step 113): each crew member's dated learning log
// and the files they kept under data/crew-school/<member>/, plus the hub
// report (how runs went, which buttons the owner uses). Files are served only
// from inside the school folder, by member name and a path inside their folder.
// Step 142 puts proof first: each member's role check scores over time, which
// task flipped and the lesson logged just before, and the owner's send-back
// notes with the rule written after and whether the next draft got through.

import { readdirSync, realpathSync, statSync } from "node:fs";
import { dirname, extname, join, resolve, sep } from "node:path";
import { ROLE_CHECKS, type RoleTask } from "../../config/role-checks";
import { jsonLinesOf } from "../../lib/hub/capped-log";
import { checksIn, localDayOf, type CheckRecord } from "../crew/role-check";
import { classroomOf, crewFileOf, levelOfUses, usesOf } from "../crew/goals";
import { candidatesIn, rulesIn, stateOf as schoolStateOf, type Candidate } from "../crew/school";
import { lastClassOf } from "../crew/last-class";
import { clockJobStillRunning, clockStateFileOf, readClockState, SCHOOL_SCRIPT } from "./crew-clock";
import { movesFolderOf } from "./crew-moves";
import { jobEndsSince, type JobEndEntry } from "./job-ends";
import { crewFeedbackFileOf, sendBacksFileOf, type ReworkArrived, type SentBack } from "./send-back";
import { hubDataFolderOf, hubReportOf } from "../../lib/hub/hub-log";
import { logOwnerTap } from "../../lib/hub/owner-log";
import { logPhoneCallEvents, reportIssue } from "../../lib/hub/call-log";
import { libraryOf } from "../../lib/crew/library";
import { logShelfRead } from "../crew/access-log";
import { latestConferenceIn, latestReportCardIn, folderSummaryIn } from "../crew/office";
import { JUDGE_NOT_TRUSTED, judgeTrustedIn } from "../crew/then-vs-now";

export type LibraryFileKind = "research" | "summary" | "creation";
export type LibraryEntry = { date: string; text: string };
export type LibraryFile = { path: string; kind: LibraryFileKind; bytes: number; changedMs: number };
/** Same shape as lib/crew/library.ts libraryOf, so either can feed the sheet. */
export type CrewLibrary = { agent: string; entries: LibraryEntry[]; files: LibraryFile[] }[];

const KIND_FOLDERS: [string, LibraryFileKind][] = [
  ["research", "research"],
  ["summaries", "summary"],
  ["creations", "creation"],
];
const LOG_FILES = ["learned.md", "learned-older.md"];
const PLAIN_NAME = /^[\w][\w.-]*$/;
const DATED_HEADING = /^#{1,3}\s+(\d{4}-\d{2}-\d{2})\b\s*(.*)$/;

export const ENTRIES_SHOWN_AT_MOST = 30;
export const FILES_SHOWN_AT_MOST = 100;
const ENTRY_LETTERS_AT_MOST = 3000;
export const FILE_BYTES_SERVED_AT_MOST = 25 * 1024 * 1024;

export function schoolFolderOf(chatsFolder: string): string {
  return join(hubDataFolderOf(chatsFolder), "crew-school");
}

const SUMMARY_LETTERS_AT_MOST = 220;
const WHY_LETTERS_AT_MOST = 200;
const WHY_LEAD = /^helps the operation:\s*/i;

function clipped(text: string, most: number): string {
  if (text.length <= most) return text;
  const cut = text.slice(0, most);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), most - 20)).replace(/[\s,;:.]+$/, "")}...`;
}

/** One `## <date> <topic>` entry read for a card: its topic, the first two sentences, and its "Helps the operation:" reason. */
export function lessonOf(text: string): { topic: string; summary: string; why: string } {
  const [topicLine = "", ...rest] = text.split("\n");
  const paragraphs = rest.join("\n").split(/\n\s*\n/).map((paragraph) => paragraph.trim()).filter((paragraph) => paragraph !== "");
  const why = paragraphs.find((paragraph) => WHY_LEAD.test(paragraph))?.replace(WHY_LEAD, "") ?? "";
  const body = paragraphs.find((paragraph) => !WHY_LEAD.test(paragraph) && !/^(sources?|title):/i.test(paragraph) && !paragraph.startsWith("- ")) ?? "";
  const sentences = body.replace(/\s+/g, " ").match(/(?:[^.!?]|[.!?](?!\s|$))+[.!?]+(?:\s|$)/g) ?? [body.replace(/\s+/g, " ")];
  return { topic: topicLine.trim() || "Lesson", summary: clipped(sentences.slice(0, 2).join("").trim(), SUMMARY_LETTERS_AT_MOST), why: clipped(why.replace(/\s+/g, " "), WHY_LETTERS_AT_MOST) };
}

/** A lesson topic as the folder and file name the crew saves it under, e.g. "Test Pyramid" -> "test-pyramid". */
export function topicSlugOf(topic: string): string {
  return topic.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/** Whether a file came from this lesson: the lesson's text names it, or a folder or file name in its path is the topic's slug. */
export function fileIsFromLesson(path: string, lessonText: string, slug: string): boolean {
  const inPlace = path.slice(path.indexOf("/") + 1);
  if (lessonText.includes(inPlace)) return true;
  if (slug === "") return false;
  return path
    .split("/")
    .slice(1)
    .map((piece) => piece.replace(/\.[^.]+$/, "").toLowerCase())
    .some((name) => name === slug || name.startsWith(`${slug}-`));
}

export const RUNS_SHOWN_AT_MOST = 12;
export const FLIPS_SHOWN_AT_MOST = 6;
export const NOTES_SHOWN_AT_MOST = 5;

export type ProofLesson = { date: string; topic: string; summary: string };
export type CheckProof = {
  runs: { date: string; passed: number; total: number }[];
  latest: {
    date: string;
    passed: number;
    total: number;
    /** The same tasks answered the same day without lessons; null when there were none to take away. */
    without: number | null;
    tasks: { id: string; title: string; bar: string; pass: boolean; passWithout: boolean | null; said: string; lesson: ProofLesson | null }[];
  } | null;
  /** Tasks passed with lessons in the latest run minus the run before it; null with fewer than two runs. */
  change: number | null;
  /** Tasks where having the lessons changed the answer: `to` is how it went with them. */
  flips: { title: string; to: "pass" | "fail"; lesson: ProofLesson | null }[];
};

/**
 * A member's check history read as proof. The headline is the latest run's
 * same-day A/B: with lessons against without. A flip names the lesson its task
 * was written to test. Only runs of the same tasks as the latest go in the bars.
 */
export function checkProofOf(checks: readonly CheckRecord[], entries: readonly LibraryEntry[], tasks: readonly RoleTask[] = []): CheckProof {
  const newest = checks.at(-1);
  if (newest === undefined) return { runs: [], latest: null, change: null, flips: [] };
  const same = checks.filter((record) => record.checks === newest.checks);
  const taskOf = (id: string) => tasks.find((task) => task.id === id);
  const lessonFor = (id: string): ProofLesson | null => {
    const topic = taskOf(id)?.lesson?.toLowerCase();
    if (topic === undefined) return null;
    const entry = [...entries].sort((one, other) => other.date.localeCompare(one.date)).find((one) => lessonOf(one.text).topic.toLowerCase() === topic);
    return entry === undefined ? null : { date: entry.date, topic: lessonOf(entry.text).topic, summary: lessonOf(entry.text).summary };
  };
  const without = newest.without ?? null;
  const latestTasks = newest.tasks.map((task) => ({
    id: task.id,
    title: taskOf(task.id)?.title ?? task.id,
    bar: taskOf(task.id)?.bar ?? "",
    pass: task.pass,
    passWithout: without?.tasks.find((other) => other.id === task.id)?.pass ?? null,
    said: task.said,
    lesson: lessonFor(task.id),
  }));
  const flips = latestTasks
    .filter((task) => task.passWithout !== null && task.passWithout !== task.pass)
    .map((task) => ({ title: task.title, to: task.pass ? ("pass" as const) : ("fail" as const), lesson: task.lesson }));
  const previous = same.at(-2);
  return {
    runs: same.slice(-RUNS_SHOWN_AT_MOST).map((record) => ({ date: localDayOf(record.at), passed: record.passed, total: record.total })),
    latest: { date: localDayOf(newest.at), passed: newest.passed, total: newest.total, without: without?.passed ?? null, tasks: latestTasks },
    change: previous === undefined ? null : newest.passed - previous.passed,
    flips: flips.slice(0, FLIPS_SHOWN_AT_MOST),
  };
}

export type FeedbackNote = { at: string; project: string; title: string; stamp: string; note: string };
export type NextDraft = "followed" | "sent back again" | "waiting" | "not sent" | "kept" | "unknown";
export type NoteProof = { date: string; project: string; title: string; stamp: string; note: string; rule: { rule: string; lesson: string; date: string; earned: boolean } | null; next: NextDraft; version: number | null };

/**
 * The owner's notes to one member, newest first: the first rule the member
 * wrote on or after the note's day, and what happened to the reworked draft.
 * "followed" means the reworked version came back and wasn't sent back again.
 */
export function notesProofOf(
  member: string,
  notes: readonly FeedbackNote[],
  sendBacks: readonly (SentBack | ReworkArrived)[],
  entries: readonly LibraryEntry[],
  rules: readonly (Candidate & { earned: boolean })[],
): NoteProof[] {
  const lessons = [...entries].sort((one, other) => one.date.localeCompare(other.date));
  return [...notes]
    .sort((one, other) => other.at.localeCompare(one.at))
    .slice(0, NOTES_SHOWN_AT_MOST)
    .map((note) => {
      const date = localDayOf(note.at);
      let rule: NoteProof["rule"] = null;
      for (const entry of lessons) {
        if (entry.date < date) continue;
        const topic = lessonOf(entry.text).topic.toLowerCase();
        const found = rules.find((one) => one.lesson.toLowerCase() === topic);
        if (found !== undefined) {
          rule = { rule: found.rule, lesson: found.lesson, date: entry.date, earned: found.earned };
          break;
        }
      }
      const sent = sendBacks.find((one): one is SentBack => one.kind === "sent_back" && one.agent === member && one.at === note.at && one.note === note.note);
      // A note on a go, or a hall note, asks for no redo: it's kept for training only.
      let next: NextDraft = note.stamp === "go" || note.stamp === "note" ? "kept" : "unknown";
      if (sent !== undefined) {
        const sentAgain = sendBacks.some((one) => one.kind === "sent_back" && one.project === sent.project && one.request === sent.request && one.fromVersion === sent.toVersion);
        const arrived = sendBacks.some((one) => one.kind === "arrived" && one.id === sent.id);
        next = sent.outcome === "not sent" ? "not sent" : sentAgain ? "sent back again" : arrived ? "followed" : "waiting";
      }
      return { date, project: note.project, title: note.title, stamp: note.stamp, note: note.note, rule, next, version: sent?.toVersion ?? null };
    });
}

const ALL_OF_IT = new Date(0);

/** One member's proof from their school folder and the hub's send-back record. */
export function memberProofOf(schoolFolder: string, agent: string, entries: readonly LibraryEntry[]) {
  const folder = join(schoolFolder, agent);
  const dataFolder = dirname(schoolFolder);
  const rules = [...rulesIn(folder).map((rule) => ({ ...rule, earned: true })), ...candidatesIn(folder).map((candidate) => ({ ...candidate, earned: false }))];
  return {
    ...checkProofOf(checksIn(folder), entries, ROLE_CHECKS[agent]),
    notes: notesProofOf(agent, jsonLinesOf<FeedbackNote>(crewFeedbackFileOf(dataFolder, agent), ALL_OF_IT), jsonLinesOf<SentBack | ReworkArrived>(sendBacksFileOf(dataFolder), ALL_OF_IT), entries, rules),
  };
}

const phoneFileOf = (file: LibraryFile) => ({ path: file.path, kind: file.kind, bytes: file.bytes, at: new Date(file.changedMs).toISOString() });

/** The library trimmed for the phone: newest entries and files first, each file under the lesson it came from, the rest in `files`. */
export function phoneLearningOf(schoolFolder: string, readLibrary: (schoolFolder: string) => CrewLibrary = libraryOf, readProof: typeof memberProofOf = memberProofOf) {
  return {
    crew: readLibrary(schoolFolder).map(({ agent, entries, files }) => {
      const shownEntries = [...entries].sort((one, other) => other.date.localeCompare(one.date)).slice(0, ENTRIES_SHOWN_AT_MOST);
      const lessons = shownEntries.map((entry) => ({ entry, lesson: lessonOf(entry.text), files: [] as LibraryFile[] }));
      const other: LibraryFile[] = [];
      for (const file of [...files].sort((one, other) => other.changedMs - one.changedMs)) {
        const home = lessons.find(({ entry, lesson }) => fileIsFromLesson(file.path, entry.text, topicSlugOf(lesson.topic)));
        if (home === undefined) other.push(file);
        else home.files.push(file);
      }
      return {
        agent,
        lessons: entries.length,
        newest: shownEntries[0]?.date ?? null,
        entries: lessons.map(({ entry, lesson, files: lessonFiles }) => ({ date: entry.date, text: entry.text.slice(0, ENTRY_LETTERS_AT_MOST), ...lesson, files: lessonFiles.slice(0, FILES_SHOWN_AT_MOST).map(phoneFileOf) })),
        moreEntries: Math.max(0, entries.length - ENTRIES_SHOWN_AT_MOST),
        files: other.slice(0, FILES_SHOWN_AT_MOST).map(phoneFileOf),
        moreFiles: Math.max(0, other.length - FILES_SHOWN_AT_MOST),
        proof: readProof(schoolFolder, agent, entries),
      };
    }),
  };
}

const FILE_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".pdf": "application/pdf",
  ".md": "text/plain; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".py": "text/plain; charset=utf-8",
  ".json": "text/plain; charset=utf-8",
  ".csv": "text/plain; charset=utf-8",
  ".js": "text/plain; charset=utf-8",
  ".css": "text/plain; charset=utf-8",
  ".yaml": "text/plain; charset=utf-8",
  ".yml": "text/plain; charset=utf-8",
};

export type LearningFile = { file: string; type: string; known: boolean };

/**
 * The file `pieces` names inside `agent`'s school folder, or null. Only a log
 * file or something under research/, summaries/ or creations/, never a dot
 * file, and its real path (links followed) must still be inside the school.
 */
export function learningFileOf(schoolFolder: string, agent: string, pieces: readonly string[]): LearningFile | null {
  if (!PLAIN_NAME.test(agent) || pieces.length === 0) return null;
  if (pieces.some((piece) => piece === "" || piece.startsWith(".") || piece.includes("/") || piece.includes("\\") || piece.includes("\0"))) return null;
  const inPlace = pieces.length === 1 ? LOG_FILES.includes(pieces[0]) : KIND_FOLDERS.some(([part]) => part === pieces[0]);
  if (!inPlace) return null;
  const school = resolve(schoolFolder);
  const asked = resolve(school, agent, ...pieces);
  if (!asked.startsWith(school + sep)) return null;
  try {
    const real = realpathSync(asked);
    if (!real.startsWith(realpathSync(school) + sep) || !statSync(real).isFile()) return null;
    const type = FILE_TYPES[extname(real).toLowerCase()];
    logShelfRead(school, { member: agent, reader: OWNER_READER, what: [pieces.join("/")], via: "phone" });
    return { file: real, type: type ?? "application/octet-stream", known: type !== undefined };
  } catch {
    return null;
  }
}

const MEMBER_FOLDER = /^[a-z][a-z0-9-]*$/;
/** Files opened on the phone are the owner reading a shelf, which the access log keeps. */
const OWNER_READER = "owner";

/** Whether a class is going right now, and how the clock's last week of jobs ended. */
export type ClassNews = { goingSince: string | null; ends: readonly JobEndEntry[] };

const ENDS_LOOK_BACK_MS = 7 * 24 * 60 * 60 * 1000;

function classNewsOf(chatsFolder: string, now: Date): ClassNews {
  const running = readClockState(clockStateFileOf(chatsFolder)).running;
  const inClass = running !== null && running.job.kind === "script" && running.job.script === SCHOOL_SCRIPT && clockJobStillRunning(chatsFolder, running, now);
  return { goingSince: inClass ? running.startedAt : null, ends: jobEndsSince(movesFolderOf(hubDataFolderOf(chatsFolder)), new Date(now.getTime() - ENDS_LOOK_BACK_MS)) };
}

/** The newest report-day conference, when one ran, then every member with a shelf: their honest level (proven uses only), their classroom, school stage, help tier, next checkpoint, latest report card and folder summary when made, and whether the then-vs-now judge is trusted. Read-only. */
export function phoneClassroomOf(schoolFolder: string, crewFile: string | null = crewFileOf(), news: ClassNews = { goingSince: null, ends: [] }) {
  let names: string[];
  try {
    names = readdirSync(schoolFolder, { withFileTypes: true }).filter((entry) => entry.isDirectory() && MEMBER_FOLDER.test(entry.name)).map((entry) => entry.name).sort();
  } catch {
    names = [];
  }
  const judgeTrusted = judgeTrustedIn(schoolFolder);
  const conference = latestConferenceIn(schoolFolder);
  const classes = schoolStateOf(schoolFolder).last ?? {};
  return {
    ...(conference !== null && { conference }),
    crew: names.map((name) => {
      const folder = join(schoolFolder, name);
      const uses = usesOf(folder, name, crewFile);
      const provenUses = uses.proven.length;
      const { goals, exams, thenVsNow, stage, tier, calendar } = classroomOf(name, schoolFolder, crewFile);
      // An open window is the checkpoint to make now; otherwise the next one coming.
      const checkpoint = calendar === undefined ? null : calendar.current !== null ? { start: calendar.current.start, end: calendar.current.end, open: true } : { start: calendar.next.start, end: calendar.next.end, open: false };
      const reportCard = latestReportCardIn(folder);
      const summary = folderSummaryIn(folder);
      const lastClass = lastClassOf(schoolFolder, name, classes[name], news.goingSince, news.ends);
      return {
        name,
        ...levelOfUses(provenUses),
        provenUses,
        unchecked: uses.unchecked,
        goals,
        exams,
        thenVsNow: judgeTrusted ? thenVsNow : thenVsNow.map((each) => ({ ...each, judgeNote: JUDGE_NOT_TRUSTED })),
        judgeTrusted,
        ...(stage !== undefined && { stage }),
        ...(tier !== undefined && { tier: tier.now }),
        ...(checkpoint !== null && { checkpoint }),
        ...(reportCard !== null && { reportCard }),
        ...(lastClass !== null && { lastClass }),
        ...(summary !== null && { folder: summary }),
      };
    }),
  };
}

/** The JSON calls this file answers (GET /api/learning, GET /api/classroom, GET /api/hub-report, POST /api/taps, POST /api/call-log, POST /api/report), or null when the call is someone else's. Call only after the pairing cookie is checked. */
export async function phoneLearningCallOf(method: string, path: string, readBody: () => Promise<Record<string, unknown> | null>, chatsFolder: string, phoneFolder: string): Promise<[number, unknown] | null> {
  if (method === "GET" && path === "/api/learning") return [200, phoneLearningOf(schoolFolderOf(chatsFolder))];
  if (method === "GET" && path === "/api/classroom") return [200, phoneClassroomOf(schoolFolderOf(chatsFolder), crewFileOf(), classNewsOf(chatsFolder, new Date()))];
  if (method === "GET" && path === "/api/hub-report") return [200, hubReportOf(hubDataFolderOf(chatsFolder), phoneFolder)];
  if (method === "POST" && path === "/api/taps") {
    const body = await readBody();
    if (body === null) return [400, { logged: false }];
    return logOwnerTap(hubDataFolderOf(chatsFolder), { button: body.button, label: body.label, screen: body.screen }) ? [200, { logged: true }] : [400, { logged: false }];
  }
  if (method === "POST" && path === "/api/call-log") {
    const body = await readBody();
    if (body === null) return [400, { logged: 0 }];
    return [200, { logged: logPhoneCallEvents(hubDataFolderOf(chatsFolder), body) }];
  }
  if (method === "POST" && path === "/api/report") {
    const body = await readBody();
    if (body === null) return [400, { saved: false }];
    return reportIssue(hubDataFolderOf(chatsFolder), { text: body.text, screen: body.screen }) ? [200, { saved: true }] : [400, { saved: false }];
  }
  return null;
}
