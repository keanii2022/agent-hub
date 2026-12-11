import { createHash } from "node:crypto";
import { existsSync, readdirSync, renameSync } from "node:fs";
import { join } from "node:path";

// The hub's notes for a house ("<house>.started.json", "<house>.approvals", ...)
// are named so two houses that differ only in case never share a file: the
// owner's disk (macOS by default) doesn't tell "Kite" from "kite" (step 63b).

/**
 * The house's part of a note's name. An all-lowercase house keeps its plain
 * name, as before; any other gets its lowercase name plus a short hash of the
 * exact one. "@" is never left plain by encodeURIComponent, so no house's plain
 * name can look like a hashed one.
 */
export function houseNoteName(project: string): string {
  const lower = project.toLowerCase();
  if (project === lower) return encodeURIComponent(project);
  return `${encodeURIComponent(lower)}@${createHash("sha256").update(project).digest("hex").slice(0, 8)}`;
}

/**
 * Where the house's note `ending` lives. A note an uppercase house kept under
 * its old plain name is moved to the new one the first time it's asked for;
 * only a file whose name matches exactly, so another house's note never moves.
 */
export function houseNotePath(folder: string, project: string, ending: string): string {
  const name = houseNoteName(project);
  const path = join(folder, `${name}${ending}`);
  const oldName = `${encodeURIComponent(project)}${ending}`;
  if (oldName === `${name}${ending}` || existsSync(path)) return path;
  try {
    if (readdirSync(folder).includes(oldName)) renameSync(join(folder, oldName), path);
  } catch {
    // No folder yet, or the note went away meanwhile: nothing to move.
  }
  return path;
}
