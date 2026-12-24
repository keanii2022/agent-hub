import { lstatSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixFolderOf, type FixPicture } from "../../lib/hub/fix-chats";

// The before and after pictures of a fix (step 179). The run saves them in its
// own copy; the hub takes only real PNGs of a sane size into its data folder.

export const FIX_PICTURES: readonly FixPicture[] = ["before", "after"];
/** Where the run saves them, inside its worktree. */
export const PICTURES_IN_WORKTREE = ".fix-pictures";
const PICTURE_BYTES_AT_MOST = 8 * 1024 * 1024;
const PICTURE_SIDE_AT_MOST = 10_000;
const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_HEADER_BYTES = 33;

/** The picture's bytes when `file` is a real PNG of a sane size, else null. */
export function pngIn(file: string): Buffer | null {
  try {
    const looked = lstatSync(file);
    // A link could point the hub at a file outside the copy.
    if (!looked.isFile() || looked.size > PICTURE_BYTES_AT_MOST || looked.size < PNG_HEADER_BYTES) return null;
    const bytes = readFileSync(file);
    if (!bytes.subarray(0, PNG_START.length).equals(PNG_START) || bytes.toString("latin1", 12, 16) !== "IHDR") return null;
    const sides = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
    return sides.every((side) => side > 0 && side <= PICTURE_SIDE_AT_MOST) ? bytes : null;
  } catch {
    return null;
  }
}

/** Makes the run's picture folder. It ignores itself, so a `git add -A` can't commit the pictures. */
export function preparePictures(worktree: string): void {
  const folder = join(worktree, PICTURES_IN_WORKTREE);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, ".gitignore"), "*\n");
}

export function keepPictures(dataFolder: string, id: string, worktree: string): void {
  for (const name of FIX_PICTURES) {
    const bytes = pngIn(join(worktree, PICTURES_IN_WORKTREE, `${name}.png`));
    if (bytes === null) continue;
    const file = join(fixFolderOf(dataFolder, id), `${name}.png`);
    const draft = `${file}.${process.pid}.draft`;
    writeFileSync(draft, bytes);
    renameSync(draft, file);
  }
}

/** The picture's address on the hub, or null when there's none. The time in it makes the phone load a newer picture. */
export function pictureUrlOf(dataFolder: string, id: string, name: FixPicture): string | null {
  const file = join(fixFolderOf(dataFolder, id), `${name}.png`);
  if (pngIn(file) === null) return null;
  return `/api/fixes/${id}/${name}.png?v=${Math.round(statSync(file).mtimeMs)}`;
}
