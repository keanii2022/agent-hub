// The phone's Learning sheet (step 113): each crew member's dated learning log
// and the files they kept under data/crew-school/<member>/, plus the hub
// report (how runs went, which buttons the owner uses). Files are served only
// from inside the school folder, by member name and a path inside their folder.

import { realpathSync, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { hubDataFolderOf, hubReportOf } from "../../lib/hub/hub-log";
import { logOwnerTap } from "../../lib/hub/owner-log";
import { logPhoneCallEvents, reportIssue } from "../../lib/hub/call-log";
import { libraryOf } from "../../lib/crew/library";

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
  const body = paragraphs.find((paragraph) => !WHY_LEAD.test(paragraph) && !/^sources?:/i.test(paragraph) && !paragraph.startsWith("- ")) ?? "";
  const sentences = body.replace(/\s+/g, " ").match(/[^.!?]+[.!?]+(\s|$)/g) ?? [body.replace(/\s+/g, " ")];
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

const phoneFileOf = (file: LibraryFile) => ({ path: file.path, kind: file.kind, bytes: file.bytes, at: new Date(file.changedMs).toISOString() });

/** The library trimmed for the phone: newest entries and files first, each file under the lesson it came from, the rest in `files`. */
export function phoneLearningOf(schoolFolder: string, readLibrary: (schoolFolder: string) => CrewLibrary = libraryOf) {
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
    return { file: real, type: type ?? "application/octet-stream", known: type !== undefined };
  } catch {
    return null;
  }
}

/** The JSON calls this file answers (GET /api/learning, GET /api/hub-report, POST /api/taps, POST /api/call-log, POST /api/report), or null when the call is someone else's. Call only after the pairing cookie is checked. */
export async function phoneLearningCallOf(method: string, path: string, readBody: () => Promise<Record<string, unknown> | null>, chatsFolder: string, phoneFolder: string): Promise<[number, unknown] | null> {
  if (method === "GET" && path === "/api/learning") return [200, phoneLearningOf(schoolFolderOf(chatsFolder))];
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
