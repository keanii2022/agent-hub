// The phone's Learning sheet (step 113): each crew member's dated learning log
// and the files they kept under data/crew-school/<member>/, plus the hub
// report (how runs went, which buttons the owner uses). Files are served only
// from inside the school folder, by member name and a path inside their folder.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { hubDataFolderOf, hubReportOf } from "../../lib/hub/hub-log";
import { logOwnerTap } from "../../lib/hub/owner-log";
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

/** learned.md's entries: each `## <date> <topic>` heading and what follows it. */
export function learnedEntriesOf(text: string): LibraryEntry[] {
  const entries: LibraryEntry[] = [];
  let current: { date: string; lines: string[] } | null = null;
  const close = () => {
    if (current !== null) entries.push({ date: current.date, text: current.lines.join("\n").trim() });
  };
  for (const line of text.split("\n")) {
    const heading = DATED_HEADING.exec(line);
    if (heading !== null) {
      close();
      current = { date: heading[1], lines: heading[2] === "" ? [] : [heading[2]] };
    } else current?.lines.push(line);
  }
  close();
  return entries;
}

function filesUnder(folder: string, part: string, kind: LibraryFileKind): LibraryFile[] {
  const root = join(folder, part);
  if (!existsSync(root)) return [];
  return (readdirSync(root, { recursive: true, encoding: "utf8" }) as string[]).flatMap((name) => {
    if (name.split(sep).some((piece) => piece.startsWith("."))) return [];
    const stats = statSync(join(root, name), { throwIfNoEntry: false });
    if (stats === undefined || !stats.isFile()) return [];
    return [{ path: `${part}/${name.split(sep).join("/")}`, kind, bytes: stats.size, changedMs: stats.mtimeMs }];
  });
}

/** Every crew member's folder under `schoolFolder`, read as it is: no entries and no files when they haven't learned anything yet. */
export function crewLibraryOf(schoolFolder: string): CrewLibrary {
  if (!existsSync(schoolFolder)) return [];
  return readdirSync(schoolFolder, { withFileTypes: true })
    .filter((each) => each.isDirectory() && PLAIN_NAME.test(each.name))
    .map((each) => each.name)
    .sort()
    .map((agent) => {
      const folder = join(schoolFolder, agent);
      const logs = LOG_FILES.map((name) => join(folder, name)).filter((path) => existsSync(path));
      const entries = logs.flatMap((path) => learnedEntriesOf(readFileSync(path, "utf8")));
      const files = KIND_FOLDERS.flatMap(([part, kind]) => filesUnder(folder, part, kind));
      return { agent, entries, files };
    });
}

/** The library trimmed for the phone: newest entries and files first. */
export function phoneLearningOf(schoolFolder: string, readLibrary: (schoolFolder: string) => CrewLibrary = libraryOf) {
  return {
    crew: readLibrary(schoolFolder).map(({ agent, entries, files }) => {
      const newestEntries = [...entries].sort((one, other) => other.date.localeCompare(one.date));
      const newestFiles = [...files].sort((one, other) => other.changedMs - one.changedMs);
      return {
        agent,
        entries: newestEntries.slice(0, ENTRIES_SHOWN_AT_MOST).map((entry) => ({ date: entry.date, text: entry.text.slice(0, ENTRY_LETTERS_AT_MOST) })),
        moreEntries: Math.max(0, entries.length - ENTRIES_SHOWN_AT_MOST),
        files: newestFiles.slice(0, FILES_SHOWN_AT_MOST).map((file) => ({ path: file.path, kind: file.kind, bytes: file.bytes, at: new Date(file.changedMs).toISOString() })),
        moreFiles: Math.max(0, files.length - FILES_SHOWN_AT_MOST),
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

/** The JSON calls this file answers (GET /api/learning, GET /api/hub-report, POST /api/taps), or null when the call is someone else's. Call only after the pairing cookie is checked. */
export async function phoneLearningCallOf(method: string, path: string, readBody: () => Promise<Record<string, unknown> | null>, chatsFolder: string, phoneFolder: string): Promise<[number, unknown] | null> {
  if (method === "GET" && path === "/api/learning") return [200, phoneLearningOf(schoolFolderOf(chatsFolder))];
  if (method === "GET" && path === "/api/hub-report") return [200, hubReportOf(hubDataFolderOf(chatsFolder), phoneFolder)];
  if (method === "POST" && path === "/api/taps") {
    const body = await readBody();
    if (body === null) return [400, { logged: false }];
    return logOwnerTap(hubDataFolderOf(chatsFolder), { button: body.button, label: body.label, screen: body.screen }) ? [200, { logged: true }] : [400, { logged: false }];
  }
  return null;
}
