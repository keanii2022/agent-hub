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

export type RingProject = { project: string; object: string | null; build: ObjectStatus | null };
export type RingChange = { changed: true; ring: string[] } | { changed: false; reason: string };

function ringFileOf(dataFolder: string): string {
  return join(dataFolder, RING_FILE);
}

export function readRing(dataFolder: string): string[] {
  const file = ringFileOf(dataFolder);
  if (!existsSync(file)) return [...STARTING_RING];
  try {
    const saved: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (Array.isArray(saved)) return saved.filter((name): name is string => typeof name === "string");
  } catch {
    // A torn or hand-broken file falls back to the starting ring rather than an empty stage.
  }
  return [...STARTING_RING];
}

function writeRing(dataFolder: string, ring: readonly string[]): void {
  mkdirSync(dataFolder, { recursive: true });
  const file = ringFileOf(dataFolder);
  const fresh = `${file}.${process.pid}.tmp`;
  writeFileSync(fresh, `${JSON.stringify(ring, null, 2)}\n`);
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
    return { changed: false, reason: `${project} isn't a project that can go on the ring.` };
  }
  const ring = [...readRing(dataFolder), project];
  writeRing(dataFolder, ring);
  return { changed: true, ring };
}

/** Takes a project off the ring. Only the list changes; the project's own folder is never touched. */
export function removeFromRing(dataFolder: string, project: string): RingChange {
  const ring = readRing(dataFolder);
  if (!ring.includes(project)) return { changed: false, reason: `${project} isn't on the ring.` };
  const left = ring.filter((name) => name !== project);
  writeRing(dataFolder, left);
  return { changed: true, ring: left };
}

/** Each ring project with its 3D object's address (null for the glass stand-in until one is built) and how its build is going. */
export function ringProjectsOf(dataFolder: string): RingProject[] {
  const jobs = readObjectJobs(dataFolder);
  return readRing(dataFolder).map((project) => ({
    project,
    object: existsSync(objectFileOf(dataFolder, project)) ? `/api/objects/${project}.glb` : null,
    build: jobs[project]?.status ?? null,
  }));
}
