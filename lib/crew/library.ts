// The crew's one library (step 113): every crew member's learning, school runs
// and money crew alike, under data/crew-school/<agent>/:
//   learned.md (and learned-older.md)  dated log entries, `## <date> <topic>`
//   research/   raw sources, research/<topic>/<name>
//   summaries/  short write-ups, summaries/<topic>.md
//   creations/  what the member made from it (.md, .svg, Blender .py + .png)
// The library has one byte cap, shared fairly: raw research whose topic has a
// summary is dropped, then each member's oldest research while they're over
// their share. Log entries, summaries and creations are never dropped.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { moveToTrash, topicOf, type Trash } from "../money/shelf";

export const LIBRARY_PARTS = { research: "research", summaries: "summary", creations: "creation" } as const;
export type LibraryFileKind = (typeof LIBRARY_PARTS)[keyof typeof LIBRARY_PARTS];

export type LibraryEntry = { date: string; text: string };
/** `path` is relative to the agent's folder, with forward slashes. */
export type LibraryFile = { path: string; kind: LibraryFileKind; bytes: number; changedMs: number };
export type AgentLibrary = { agent: string; entries: LibraryEntry[]; files: LibraryFile[] };

export const LIBRARY_CAP_VARIABLE = "HUB_LIBRARY_CAP_MB";
export const LIBRARY_CAP_DEFAULT_MB = 1024;
const MB = 1024 * 1024;
const LOG_FILES = ["learned-older.md", "learned.md"];
const ENTRY_HEADING = /^## (\d{4}-\d{2}-\d{2})\b[ \t]*(.*)$/;

export function libraryCapFrom(environment: Record<string, string | undefined> = process.env): number {
  const chosen = Number(environment[LIBRARY_CAP_VARIABLE]?.trim());
  return Number.isFinite(chosen) && chosen > 0 ? Math.round(chosen * MB) : LIBRARY_CAP_DEFAULT_MB * MB;
}

/** The log's entries, oldest first: each `## <date> <topic>` heading and everything under it. */
export function entriesOf(log: string): LibraryEntry[] {
  const entries: LibraryEntry[] = [];
  for (const line of log.split("\n")) {
    const heading = ENTRY_HEADING.exec(line);
    if (heading !== null) entries.push({ date: heading[1], text: heading[2] });
    else if (entries.length > 0) entries[entries.length - 1].text += `\n${line}`;
  }
  return entries.map((entry) => ({ date: entry.date, text: entry.text.trim() }));
}

export function filesUnder(agentFolder: string, relative: string, kind: LibraryFileKind): LibraryFile[] {
  const here = join(agentFolder, relative);
  if (!existsSync(here)) return [];
  return readdirSync(here, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name.startsWith(".")) return [];
    const path = `${relative}/${entry.name}`;
    if (entry.isDirectory()) return filesUnder(agentFolder, path, kind);
    if (!entry.isFile()) return [];
    const stats = statSync(join(agentFolder, path));
    return [{ path, kind, bytes: stats.size, changedMs: stats.mtimeMs }];
  });
}

function agentsIn(schoolFolder: string): string[] {
  if (!existsSync(schoolFolder)) return [];
  return readdirSync(schoolFolder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort();
}

export function libraryOf(schoolFolder: string): AgentLibrary[] {
  return agentsIn(schoolFolder).map((agent) => {
    const folder = join(schoolFolder, agent);
    const entries = LOG_FILES.flatMap((name) => (existsSync(join(folder, name)) ? entriesOf(readFileSync(join(folder, name), "utf8")) : []));
    const files = Object.entries(LIBRARY_PARTS).flatMap(([part, kind]) => filesUnder(folder, part, kind));
    return { agent, entries, files };
  });
}

/** Every byte an agent's folder takes, log included. */
function agentBytes(schoolFolder: string, library: AgentLibrary): number {
  const logs = LOG_FILES.map((name) => join(schoolFolder, library.agent, name)).filter(existsSync);
  return library.files.reduce((sum, file) => sum + file.bytes, 0) + logs.reduce((sum, path) => sum + statSync(path).size, 0);
}

export type LibraryTrim = { drop: string[]; usedBytes: number; usedAfterBytes: number; capBytes: number };

/** What to drop (paths relative to the school folder): summarized research always, then each agent's oldest research while over its fair share of the cap. */
export function libraryTrimOf(schoolFolder: string, capBytes: number): LibraryTrim {
  const libraries = libraryOf(schoolFolder);
  const share = capBytes / Math.max(1, libraries.length);
  const drop: string[] = [];
  let usedBytes = 0;
  let usedAfterBytes = 0;
  for (const library of libraries) {
    const used = agentBytes(schoolFolder, library);
    usedBytes += used;
    const summarized = new Set(library.files.filter((file) => file.kind === "summary").map((file) => basename(file.path, extname(file.path))));
    const research = library.files
      .filter((file) => file.kind === "research")
      .map((file) => ({ file, summarized: summarized.has(topicOf(file.path)) }))
      .sort((a, b) => Number(b.summarized) - Number(a.summarized) || a.file.changedMs - b.file.changedMs);
    let left = used;
    for (const { file, summarized: done } of research) {
      if (!done && left <= share) break;
      drop.push(`${library.agent}/${file.path}`);
      left -= file.bytes;
    }
    usedAfterBytes += left;
  }
  return { drop, usedBytes, usedAfterBytes, capBytes };
}

/** Keeps the library under its cap, moving dropped research to the Trash. Answers the paths it trashed. */
export function trimLibrary(schoolFolder: string, capBytes: number = libraryCapFrom(), trash: Trash = moveToTrash): string[] {
  return libraryTrimOf(schoolFolder, capBytes).drop.filter((path) => trash(join(schoolFolder, path)));
}
