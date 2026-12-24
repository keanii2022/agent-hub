import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { objectFileOf, readObjectJobs, type ObjectStatus } from "./object-build";
import { projectFoldersUnder } from "./street-file";

/** The project ring on the 3D home: real work only (Stage 5, Keani 2026-12-18). */
export const RING_FILE = "ring.json";

export const STARTING_RING: readonly string[] = ["boxcutter", "money-crew", "content-pipeline"];

/** The projects that built the workflow, plus frozen ones. They never go on the ring; Keani changes them from a Claude chat. */
export const OFF_RING: ReadonlySet<string> = new Set([
  "agent-hub",
  "approval-desk",
  "big-bro-pager",
  "phone-setup",
  "life-plan",
  "rag-by-hand",
  "data-operations",
  "data-ops-ampd",
]);

/** What each starting project is for, in a word; it shows under the project's name so the three never read as one kind of thing. */
export const STARTING_PURPOSES: Readonly<Record<string, string>> = { boxcutter: "business", "money-crew": "money", "content-pipeline": "portfolio" };

/** A ring entry is a project name, or `{ "project": name, "purpose": word }` when it says what it's for. */
type SavedEntry = { project: string; purpose: string | null };

export type RingProject = { project: string; object: string | null; build: ObjectStatus | null; purpose: string | null };
export type RingChange = { changed: true; ring: string[] } | { changed: false; reason: string };

function ringFileOf(dataFolder: string): string {
  return join(dataFolder, RING_FILE);
}

function entryOf(saved: unknown): SavedEntry | null {
  if (typeof saved === "string") return { project: saved, purpose: null };
  if (typeof saved !== "object" || saved === null) return null;
  const { project, purpose } = saved as Record<string, unknown>;
  if (typeof project !== "string") return null;
  return { project, purpose: typeof purpose === "string" && purpose.trim() !== "" ? purpose.trim() : null };
}

function readEntries(dataFolder: string): SavedEntry[] {
  const file = ringFileOf(dataFolder);
  const starting = () => STARTING_RING.map((project) => ({ project, purpose: null }));
  if (!existsSync(file)) return starting();
  try {
    const saved: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (Array.isArray(saved)) return saved.map(entryOf).filter((entry): entry is SavedEntry => entry !== null);
  } catch {
    // A torn or hand-broken file falls back to the starting ring rather than an empty stage.
  }
  return starting();
}

export function readRing(dataFolder: string): string[] {
  return readEntries(dataFolder).map((entry) => entry.project);
}

/** Writes the new order, keeping any purpose a project already had. */
function writeRing(dataFolder: string, ring: readonly string[]): void {
  const purposes = new Map(readEntries(dataFolder).map((entry) => [entry.project, entry.purpose]));
  const entries = ring.map((project) => {
    const purpose = purposes.get(project) ?? null;
    return purpose === null ? project : { project, purpose };
  });
  mkdirSync(dataFolder, { recursive: true });
  const file = ringFileOf(dataFolder);
  const fresh = `${file}.${process.pid}.tmp`;
  writeFileSync(fresh, `${JSON.stringify(entries, null, 2)}\n`);
  renameSync(fresh, file);
}

/** Project folders that can join the ring: not already on it, not a workflow or frozen project. */
export function ringCandidatesOf(dataFolder: string, projectsFolders: readonly string[]): string[] {
  const ring = readRing(dataFolder);
  return projectFoldersUnder(projectsFolders)
    .map(({ project }) => project)
    .filter((project) => !OFF_RING.has(project) && !ring.includes(project));
}

export function addToRing(dataFolder: string, project: string, projectsFolders: readonly string[]): RingChange {
  if (!ringCandidatesOf(dataFolder, projectsFolders).includes(project)) {
    return { changed: false, reason: `${project} isn't a project that can go on the stage.` };
  }
  const ring = [...readRing(dataFolder), project];
  writeRing(dataFolder, ring);
  return { changed: true, ring };
}

/** Takes a project off the ring. Only the list changes; the project's own folder is never touched. */
export function removeFromRing(dataFolder: string, project: string): RingChange {
  const ring = readRing(dataFolder);
  if (!ring.includes(project)) return { changed: false, reason: `${project} isn't on the stage.` };
  const left = ring.filter((name) => name !== project);
  writeRing(dataFolder, left);
  return { changed: true, ring: left };
}

/** Each ring project with its 3D object's address (null for the glass stand-in until one is built), how its build is going, and what it's for. */
export function ringProjectsOf(dataFolder: string): RingProject[] {
  const jobs = readObjectJobs(dataFolder);
  return readEntries(dataFolder).map(({ project, purpose }) => ({
    project,
    object: existsSync(objectFileOf(dataFolder, project)) ? `/api/objects/${project}.glb` : null,
    build: jobs[project]?.status ?? null,
    purpose: purpose ?? STARTING_PURPOSES[project] ?? null,
  }));
}
