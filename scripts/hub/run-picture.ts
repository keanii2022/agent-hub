// What a run built (step 104): /parallel and improvement rounds save a
// screenshot in the project's docs/screenshots/runs/. The phone's house sheet
// shows the newest one next to the run's last words. Read only: the hub never
// writes into a project.

import { readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { dirname, extname, join, sep } from "node:path";
import { roundWorktreeOf } from "./improve-round";

export const RUN_PICTURES_FOLDER = join("docs", "screenshots", "runs");
export const RUN_PICTURE_BYTES_AT_MOST = 20 * 1024 * 1024;

export const RUN_PICTURE_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

/** `round` is the improvement round's worktree; `main` is the project's own checkout. */
export type RunPictureFrom = "main" | "round";

export type RunPicture = { name: string; from: RunPictureFrom; at: string; url: string };

/** A plain file name with a picture ending: no folders, no dots up front, nothing to escape with. */
export function isRunPictureName(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) && !name.includes("..") && RUN_PICTURE_TYPES[extname(name).toLowerCase()] !== undefined;
}

function rootOf(folder: string, project: string, from: RunPictureFrom): string {
  return from === "main" ? folder : roundWorktreeOf(folder, project);
}

/** The runs folder's real path, only when it really sits inside its checkout (not a symlink out). */
function runsFolderOf(root: string): string | null {
  try {
    const realRoot = realpathSync(root);
    const runs = realpathSync(join(root, RUN_PICTURES_FOLDER));
    return runs.startsWith(realRoot + sep) && statSync(runs).isDirectory() ? runs : null;
  } catch {
    return null;
  }
}

/** The picture's real path, only when it's a file sitting directly in the runs folder. */
function pictureFileOf(runs: string, name: string): { file: string; modifiedMs: number; bytes: number } | null {
  if (!isRunPictureName(name)) return null;
  try {
    const file = realpathSync(join(runs, name));
    const facts = statSync(file);
    if (dirname(file) !== runs || !facts.isFile() || !isRunPictureName(file.slice(runs.length + 1))) return null;
    return { file, modifiedMs: facts.mtimeMs, bytes: facts.size };
  } catch {
    return null;
  }
}

/** The newest picture across the main checkout and the round's worktree: by modified time, then by name, since names start with the date and step. */
export function newestRunPictureOf(project: string, folder: string): RunPicture | null {
  let newest: { name: string; from: RunPictureFrom; modifiedMs: number } | null = null;
  for (const from of ["main", "round"] as const) {
    const runs = runsFolderOf(rootOf(folder, project, from));
    if (runs === null) continue;
    for (const name of readdirSync(runs)) {
      const picture = pictureFileOf(runs, name);
      if (picture === null) continue;
      const isNewer = newest === null || picture.modifiedMs > newest.modifiedMs || (picture.modifiedMs === newest.modifiedMs && name > newest.name);
      if (isNewer) newest = { name, from, modifiedMs: picture.modifiedMs };
    }
  }
  if (newest === null) return null;
  const { name, from, modifiedMs } = newest;
  // The modified time rides along so the phone fetches it again only when the picture changes.
  const url = `/api/houses/${encodeURIComponent(project)}/run-picture/${name}?from=${from}&v=${Math.floor(modifiedMs)}`;
  return { name, from, at: new Date(modifiedMs).toISOString(), url };
}

/** The picture's bytes and type, or null for anything that isn't a picture directly in that runs folder. */
export function runPictureBytesOf(project: string, folder: string, name: string, from: string | null): { bytes: Buffer; type: string } | null {
  if (from !== "main" && from !== "round") return null;
  const runs = runsFolderOf(rootOf(folder, project, from));
  if (runs === null) return null;
  const picture = pictureFileOf(runs, name);
  if (picture === null || picture.bytes > RUN_PICTURE_BYTES_AT_MOST) return null;
  try {
    return { bytes: readFileSync(picture.file), type: RUN_PICTURE_TYPES[extname(picture.file).toLowerCase()] };
  } catch {
    return null;
  }
}
