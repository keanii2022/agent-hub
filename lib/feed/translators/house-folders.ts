import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import type { WakeableHouseEntry } from "../../../config/houses";

// Which house a folder on this computer counts as, from the `folders` a house
// lists. Only compares names: nothing here opens or touches the folder (H3).

/** A listed folder as a full path: a leading "~" is the home folder. */
export function fullFolder(folder: string, home: string = homedir()): string {
  if (folder === "~") return home;
  if (folder.startsWith("~/")) return join(home, folder.slice(2));
  return resolve(folder);
}

/**
 * The project of the house whose listed folder holds `folder`, or is it, or
 * null when no house claims it. The deepest listed folder wins, so a house can
 * claim a folder inside another house's.
 */
export function houseOfFolder(
  folder: string,
  houses: readonly WakeableHouseEntry[],
  home: string = homedir(),
): string | null {
  const wanted = fullFolder(folder, home);
  let best: { project: string; length: number } | null = null;
  for (const house of houses) {
    if ("forSale" in house) continue;
    for (const listed of house.folders ?? []) {
      const claimed = fullFolder(listed, home);
      if (wanted !== claimed && !wanted.startsWith(claimed + sep)) continue;
      if (best === null || claimed.length > best.length) best = { project: house.project, length: claimed.length };
    }
  }
  return best?.project ?? null;
}
